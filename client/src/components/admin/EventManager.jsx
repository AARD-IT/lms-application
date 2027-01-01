import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  Loader2,
  Mail,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  approveEventLearners,
  createEvent,
  deleteEvent,
  getAllEvents,
  getEventAudiences,
  previewEventNotifications,
  revokeEventLearnerApproval,
  toErrorMessage,
  updateEvent,
} from '../../api/client';
import Badge from '../common/Badge.jsx';
import Button from '../common/Button.jsx';
import Input from '../common/Input.jsx';
import Modal from '../common/Modal.jsx';
import RichTextEditor from '../common/RichTextEditor.jsx';
import ManualLearnerSelector from './ManualLearnerSelector.jsx';

/**
 * Admin CRUD & notification management for upcoming events — the backend behind
 * the student-facing /events page and dual-flow event emails.
 */

const TYPES = [
  { value: 'webinar', label: 'Webinar' },
  { value: 'workshop', label: 'Workshop' },
  { value: 'program', label: 'Program' },
  { value: 'placement', label: 'Placement drive' },
  { value: 'other', label: 'Other' },
];

const EMPTY = {
  title: '',
  type: 'webinar',
  mode: 'online',
  summary: '',
  descriptionHtml: '',
  startsAt: '',
  endsAt: '',
  location: '',
  joinUrl: '',
  host: '',
  courseId: '',
  audienceMode: 'all',
  targetBatches: [],
  promoBatches: [],
  thumbnailUrl: '',
  published: true,
};

const idOf = (ref) =>
  ref && typeof ref === 'object' ? String(ref._id || ref.id || '') : String(ref || '');

/**
 * <input type="datetime-local"> needs "YYYY-MM-DDTHH:mm" in LOCAL time.
 */
function toLocalInput(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function BatchMultiSelectField({
  id,
  label,
  hint,
  batches,
  batchesLoading,
  batchesError,
  onRetry,
  selectedKeys,
  fallbackMap = {},
  defaultLabel,
  overlapKeys = [],
  overlapTag = 'Mixed eligibility auto-filtered',
  onChange,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const handleOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [menuOpen]);

  const overlapSet = new Set(overlapKeys);
  const selectableBatches = batches.filter((b) => b.identifier);

  const toggle = (identifier) => {
    const exists = selectedKeys.includes(identifier);
    onChange(exists ? selectedKeys.filter((k) => k !== identifier) : [...selectedKeys, identifier]);
  };

  const selectAll = () => onChange(selectableBatches.map((b) => b.identifier));
  const clearAll = () => onChange([]);

  const labelForKey = (key) => {
    const found = batches.find((b) => b.identifier === key || String(b._id) === key);
    return found?.name || fallbackMap[key]?.name || key;
  };

  return (
    <div className="relative" ref={menuRef}>
      <div className="flex items-center justify-between gap-2">
        <label className="field-label" htmlFor={id}>
          {label}
        </label>
        {batchesLoading && (
          <span className="inline-flex items-center gap-1 text-[11px] text-ink-500">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            Loading...
          </span>
        )}
      </div>

      <button
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((prev) => !prev)}
        disabled={batchesLoading && batches.length === 0 && selectedKeys.length === 0}
        className="field-input flex w-full items-center justify-between gap-2 text-left"
      >
        <span className="truncate text-ink-800">
          {batchesLoading && batches.length === 0 && selectedKeys.length === 0
            ? 'Loading batches / packages...'
            : selectedKeys.length === 0
              ? defaultLabel
              : selectedKeys.length === 1
                ? labelForKey(selectedKeys[0])
                : `${selectedKeys.length} batches selected`}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-ink-400 transition-transform ${menuOpen ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      {hint && <p className="mt-1 text-[11.5px] text-ink-500">{hint}</p>}

      {selectedKeys.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {selectedKeys.map((key) => {
            const chipLabel = labelForKey(key);
            return (
              <span
                key={key}
                className="inline-flex items-center gap-1 rounded-full border border-primary-200 bg-primary-50 px-2.5 py-0.5 text-[11.5px] font-medium text-primary-700"
              >
                <span className="max-w-[14rem] truncate">{chipLabel}</span>
                <button
                  type="button"
                  onClick={() => toggle(key)}
                  className="rounded-full p-0.5 text-primary-600 hover:bg-primary-100 hover:text-primary-800"
                  aria-label={`Remove ${chipLabel}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            );
          })}
          <button
            type="button"
            onClick={clearAll}
            className="ml-1 text-[11px] font-semibold text-ink-500 underline hover:text-ink-800"
          >
            Clear all
          </button>
        </div>
      )}

      {menuOpen && (
        <div
          role="listbox"
          aria-multiselectable="true"
          className="absolute left-0 right-0 z-30 mt-1.5 overflow-hidden rounded-xl border border-ink-200 bg-white shadow-lg"
        >
          <div className="flex items-center justify-between gap-2 border-b border-ink-100 bg-ink-50/70 px-3 py-2 text-[11.5px]">
            <button
              type="button"
              onClick={selectAll}
              disabled={selectableBatches.length === 0}
              className="font-semibold text-primary-600 hover:text-primary-700 disabled:opacity-40"
            >
              Select All
            </button>
            <button
              type="button"
              onClick={clearAll}
              className="font-semibold text-ink-600 hover:text-ink-900"
            >
              Clear All
            </button>
          </div>

          <div className="max-h-64 divide-y divide-ink-100 overflow-y-auto">
            <button
              type="button"
              onClick={() => {
                clearAll();
                setMenuOpen(false);
              }}
              className={`flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs transition hover:bg-ink-50 ${
                selectedKeys.length === 0 ? 'bg-primary-50/60 font-semibold text-primary-800' : 'text-ink-700'
              }`}
            >
              <span>{defaultLabel}</span>
              {selectedKeys.length === 0 && <Check className="h-3.5 w-3.5 text-primary-600" />}
            </button>

            {batches.map((batch) => {
              const checked = selectedKeys.includes(batch.identifier);
              const hasOverlap = overlapSet.has(batch.identifier);
              const courseList = (batch.courses || []).map((c) => c.title).join(', ');
              return (
                <label
                  key={batch._id || batch.identifier}
                  className={`flex cursor-pointer items-start gap-2.5 px-3 py-2.5 text-xs transition hover:bg-ink-50 ${
                    checked ? 'bg-primary-50/40' : ''
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggle(batch.identifier)}
                    className="mt-0.5 h-3.5 w-3.5 rounded border-ink-300 text-primary-600 focus:ring-primary-500/30"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-ink-900">{batch.name}</span>
                      <div className="flex items-center gap-2">
                        {hasOverlap && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                            {overlapTag}
                          </span>
                        )}
                        {typeof batch.eligibleLearnerCount === 'number' && (
                          <span className="shrink-0 text-[11px] text-ink-500">
                            {batch.eligibleLearnerCount} active
                            {typeof batch.totalAssignedCount === 'number' &&
                            batch.totalAssignedCount > batch.eligibleLearnerCount
                              ? ` · ${batch.totalAssignedCount} total`
                              : ''}
                          </span>
                        )}
                      </div>
                    </div>
                    {courseList && (
                      <p className="mt-0.5 truncate text-[11px] text-ink-500" title={courseList}>
                        {courseList}
                      </p>
                    )}
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      )}

      {batchesError && (
        <div className="mt-1.5 flex items-center justify-between gap-2 text-[11.5px] text-red-700">
          <span>{batchesError}</span>
          <button
            type="button"
            onClick={onRetry}
            className="shrink-0 font-semibold underline hover:text-red-800"
          >
            Retry
          </button>
        </div>
      )}
    </div>
  );
}

const PAGE_SIZE = 20;

function statusBadgeTone(label = '') {
  const lower = String(label || '').toLowerCase();
  if (
    lower.includes('verified') ||
    lower.includes('enrolled (') ||
    lower.includes('sent') ||
    lower.includes('eligible ·')
  ) {
    return 'success';
  }
  if (
    lower.includes('failed') ||
    lower.includes('refunded') ||
    lower.includes('expired') ||
    lower.includes('revoked') ||
    lower.includes('not paid')
  ) {
    return 'danger';
  }
  if (
    lower.includes('pending') ||
    lower.includes('partial') ||
    lower.includes('awaiting') ||
    lower.includes('upgrade') ||
    lower.includes('due')
  ) {
    return 'warning';
  }
  if (lower.includes('queued')) return 'primary';
  return 'neutral';
}

function StudentAudienceDetailsModal({
  modalType,
  open,
  onClose,
  loading,
  error,
  previewData,
  onRefresh,
}) {
  const [search, setSearch] = useState('');
  const [packageFilter, setPackageFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage] = useState(1);

  useEffect(() => {
    setSearch('');
    setPackageFilter('all');
    setStatusFilter('all');
    setPage(1);
  }, [modalType, open]);

  const isEmailView = modalType === 'announcementEmails' || modalType === 'upgradeEmails';

  const rawRows = useMemo(() => {
    if (!previewData) return [];
    if (modalType === 'eligible') return previewData.eligibleStudents || [];
    if (modalType === 'nonEligible') return previewData.nonEligibleStudents || [];
    if (modalType === 'announcementEmails') return previewData.announcementDeliveryRecords || [];
    if (modalType === 'upgradeEmails') return previewData.upgradeDeliveryRecords || [];
    return [];
  }, [previewData, modalType]);

  const packageOptions = useMemo(() => {
    if (isEmailView) return [];
    return Array.from(new Set(rawRows.map((r) => r.packageName).filter(Boolean))).sort();
  }, [rawRows, isEmailView]);

  const statusOptions = useMemo(() => {
    if (isEmailView) {
      return Array.from(new Set(rawRows.map((r) => r.status).filter(Boolean))).sort();
    }
    return Array.from(new Set(rawRows.map((r) => r.paymentStatus).filter(Boolean))).sort();
  }, [rawRows, isEmailView]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rawRows.filter((row) => {
      if (q) {
        const hay = `${row.name || ''} ${row.email || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (!isEmailView && packageFilter !== 'all' && row.packageName !== packageFilter) {
        return false;
      }
      if (statusFilter !== 'all') {
        const val = isEmailView ? row.status : row.paymentStatus;
        if (val !== statusFilter) return false;
      }
      return true;
    });
  }, [rawRows, search, packageFilter, statusFilter, isEmailView]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedRows = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredRows.slice(start, start + PAGE_SIZE);
  }, [filteredRows, safePage]);

  const meta = useMemo(() => {
    if (modalType === 'eligible') {
      return {
        title: 'Eligible Students',
        subtitle: `${rawRows.length} student${rawRows.length === 1 ? '' : 's'} authorized for this event announcement & joining access`,
        empty: 'No eligible students match the current event audience.',
      };
    }
    if (modalType === 'nonEligible') {
      return {
        title: 'Non-Eligible Students',
        subtitle: `${rawRows.length} student${rawRows.length === 1 ? '' : 's'} in selected non-eligible batches receiving Access Required upgrade notice`,
        empty: 'No non-eligible students in the selected Section B batches.',
      };
    }
    if (modalType === 'announcementEmails') {
      return {
        title: 'Event Announcement Emails',
        subtitle: `${rawRows.length} unique recipient record${rawRows.length === 1 ? '' : 's'} for the event invitation email`,
        empty: 'No event announcement email records yet.',
      };
    }
    return {
      title: 'Access Upgrade Emails',
      subtitle: `${rawRows.length} unique recipient record${rawRows.length === 1 ? '' : 's'} for the Access Required upgrade notification`,
      empty: 'No access upgrade email records yet.',
    };
  }, [modalType, rawRows.length]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      fixedLayout
      panelClassName="max-w-5xl"
      title={meta.title}
      description={meta.subtitle}
      headerExtra={
        <div className="flex items-center gap-2">
          <Badge tone={modalType === 'nonEligible' || modalType === 'upgradeEmails' ? 'warning' : 'primary'}>
            Total: {rawRows.length}
          </Badge>
          <Button type="button" size="sm" variant="secondary" onClick={onRefresh} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </Button>
        </div>
      }
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-ink-500">
            {filteredRows.length === 0
              ? 'Showing 0 records'
              : `Showing ${(safePage - 1) * PAGE_SIZE + 1}–${Math.min(
                  safePage * PAGE_SIZE,
                  filteredRows.length
                )} of ${filteredRows.length} record${filteredRows.length === 1 ? '' : 's'}`}
          </div>

          <div className="flex items-center gap-2">
            {totalPages > 1 && (
              <div className="flex items-center gap-1.5 mr-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={safePage <= 1}
                  aria-label="Previous page"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <span className="px-2 text-xs font-medium tabular-nums text-ink-700">
                  Page {safePage} of {totalPages}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={safePage >= totalPages}
                  aria-label="Next page"
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            )}

            <Button type="button" variant="secondary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Search & Filter Controls */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-[220px] flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search by student name or email…"
              className="field-input pl-9 text-xs"
            />
          </div>

          {!isEmailView && packageOptions.length > 0 && (
            <select
              aria-label="Filter by LMS package or tier"
              value={packageFilter}
              onChange={(e) => {
                setPackageFilter(e.target.value);
                setPage(1);
              }}
              className="field-input w-auto min-w-[190px] text-xs"
            >
              <option value="all">All Packages / Tiers</option>
              {packageOptions.map((pkg) => (
                <option key={pkg} value={pkg}>
                  {pkg}
                </option>
              ))}
            </select>
          )}

          {statusOptions.length > 0 && (
            <select
              aria-label={isEmailView ? 'Filter by delivery status' : 'Filter by payment status'}
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="field-input w-auto min-w-[165px] text-xs"
            >
              <option value="all">{isEmailView ? 'All Delivery Statuses' : 'All Payment Statuses'}</option>
              {statusOptions.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          )}
        </div>

        {error && (
          <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-ink-500">
            <Loader2 className="h-5 w-5 animate-spin text-primary-600" />
            Loading live records from LMS database...
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-ink-200 bg-surface-muted px-6 py-10 text-center text-sm text-ink-500">
            {rawRows.length === 0 ? meta.empty : 'No records match your search or filters.'}
          </div>
        ) : isEmailView ? (
          <div className="overflow-x-auto rounded-xl border border-ink-200">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Student Name</th>
                  <th>Email Address</th>
                  <th>Delivery Status</th>
                  <th>Sent Date</th>
                </tr>
              </thead>
              <tbody>
                {pagedRows.map((row, idx) => (
                  <tr key={`${row.studentId || row.email}-${idx}`}>
                    <td className="font-medium text-ink-900">{row.name || '—'}</td>
                    <td className="text-ink-600">{row.email || '—'}</td>
                    <td>
                      <Badge tone={statusBadgeTone(row.status)}>
                        {row.status === 'queued'
                          ? 'Queued (Ready to Send)'
                          : row.status === 'sent'
                            ? 'Sent'
                            : row.status === 'failed'
                              ? 'Failed'
                              : row.status || 'Logged'}
                      </Badge>
                      {row.error && <p className="mt-1 text-[11px] text-red-600">{row.error}</p>}
                    </td>
                    <td className="whitespace-nowrap text-xs text-ink-600">
                      {row.sentAt
                        ? new Date(row.sentAt).toLocaleString('en-IN', {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })
                        : 'Pending dispatch'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-ink-200">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Student Name</th>
                  <th>Email Address</th>
                  <th>{modalType === 'nonEligible' ? 'Current LMS Package / Tier' : 'LMS Package / Tier'}</th>
                  <th>Enrollment Status</th>
                  <th>Payment Status</th>
                  <th>{modalType === 'nonEligible' ? 'Reason for Ineligibility' : 'Event Access Status'}</th>
                </tr>
              </thead>
              <tbody>
                {pagedRows.map((row) => (
                  <tr key={row.studentId || row.email}>
                    <td className="font-medium text-ink-900">{row.name || '—'}</td>
                    <td className="text-ink-600">{row.email || '—'}</td>
                    <td className="text-ink-800">{row.packageName || 'No Package Assigned'}</td>
                    <td>
                      <Badge tone={statusBadgeTone(row.enrollmentStatus)}>{row.enrollmentStatus}</Badge>
                    </td>
                    <td>
                      <Badge tone={statusBadgeTone(row.paymentStatus)}>{row.paymentStatus}</Badge>
                    </td>
                    <td className="max-w-xs text-xs leading-relaxed">
                      {modalType === 'nonEligible' ? (
                        <span className="text-ink-700">{row.ineligibilityReason || 'Not eligible'}</span>
                      ) : (
                        <Badge tone="primary">{row.accessStatus || 'Eligible'}</Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
}

export default function EventManager({ courses = [], onChanged }) {
  const [events, setEvents] = useState([]);
  const [batches, setBatches] = useState([]);
  const [batchesLoading, setBatchesLoading] = useState(true);
  const [batchesError, setBatchesError] = useState('');
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(EMPTY);
  const [editingId, setEditingId] = useState(null);
  const [editingBatchFallback, setEditingBatchFallback] = useState({});
  const [editingPromoFallback, setEditingPromoFallback] = useState({});
  const [manualApprovals, setManualApprovals] = useState([]);
  const [approvingBusy, setApprovingBusy] = useState(false);
  const [revokingId, setRevokingId] = useState(null);
  const [learnerRefreshToken, setLearnerRefreshToken] = useState(0);
  const [saving, setSaving] = useState(false);
  const [notifyStudents, setNotifyStudents] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [open, setOpen] = useState(false);

  // Live backend counts + preview & student details modal state
  const [previewData, setPreviewData] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [previewTab, setPreviewTab] = useState('eligible');
  const [awaitingSendConfirm, setAwaitingSendConfirm] = useState(false);
  const [detailsModalType, setDetailsModalType] = useState(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState('');

  const load = () =>
    getAllEvents()
      .then(setEvents)
      .catch((err) => setError(toErrorMessage(err)))
      .finally(() => setLoading(false));

  const loadAudiences = useCallback(async () => {
    setBatchesLoading(true);
    setBatchesError('');
    try {
      const res = await getEventAudiences();
      const list = Array.isArray(res?.batches) ? res.batches : Array.isArray(res) ? res : [];
      setBatches(list);
    } catch (err) {
      setBatchesError(toErrorMessage(err, 'Failed to load batch/category options.'));
    } finally {
      setBatchesLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    loadAudiences();
  }, [loadAudiences]);

  useEffect(() => {
    if (open && batches.length === 0 && !batchesLoading) {
      loadAudiences();
    }
  }, [open, batches.length, batchesLoading, loadAudiences]);

  const buildPayload = useCallback(
    (overrideNotify) => {
      const effectiveAudienceMode =
        form.audienceMode === 'none'
          ? 'none'
          : (Array.isArray(form.targetBatches) && form.targetBatches.filter(Boolean).length > 0) || Boolean(form.courseId)
            ? 'batches'
            : 'all';

      const selectedKeys =
        effectiveAudienceMode === 'none'
          ? []
          : Array.isArray(form.targetBatches)
            ? form.targetBatches.filter(Boolean)
            : [];
      const resolvedPackageIds = selectedKeys
        .map((key) => {
          const found = batches.find((b) => b.identifier === key || String(b._id) === key);
          return found?._id || editingBatchFallback[key]?._id || null;
        })
        .filter(Boolean);

      const selectedPromoKeys = Array.isArray(form.promoBatches) ? form.promoBatches.filter(Boolean) : [];
      const resolvedPromoPackageIds = selectedPromoKeys
        .map((key) => {
          const found = batches.find((b) => b.identifier === key || String(b._id) === key);
          return found?._id || editingPromoFallback[key]?._id || null;
        })
        .filter(Boolean);

      return {
        ...form,
        audienceMode: effectiveAudienceMode,
        startsAt: form.startsAt ? new Date(form.startsAt).toISOString() : '',
        endsAt: form.endsAt ? new Date(form.endsAt).toISOString() : '',
        courseId: effectiveAudienceMode === 'none' ? null : form.courseId || null,
        targetBatches: selectedKeys,
        packageIds: resolvedPackageIds,
        promoBatches: selectedPromoKeys,
        promoPackageIds: resolvedPromoPackageIds,
        targetBatch: selectedKeys.length === 1 ? selectedKeys[0] : '',
        packageId: resolvedPackageIds.length === 1 ? resolvedPackageIds[0] : null,
        manuallyApprovedLearners: manualApprovals.map((a) => String(a.studentId || a._id || a)),
        notifyStudents: overrideNotify !== undefined ? overrideNotify : notifyStudents,
        ...(editingId ? { eventId: editingId } : {}),
      };
    },
    [form, batches, editingBatchFallback, editingPromoFallback, manualApprovals, notifyStudents, editingId]
  );

  const fetchPreview = useCallback(
    async ({ includeDetails = false } = {}) => {
      const shouldIncludeDetails = includeDetails || Boolean(detailsModalType);
      setPreviewLoading(true);
      if (shouldIncludeDetails) setDetailsLoading(true);
      setPreviewError('');
      setDetailsError('');
      try {
        const data = await previewEventNotifications({
          ...buildPayload(),
          includeDetails: shouldIncludeDetails,
        });
        setPreviewData(data);
        return data;
      } catch (err) {
        const msg = toErrorMessage(err, 'Could not load notification preview counts.');
        setPreviewError(msg);
        if (shouldIncludeDetails) setDetailsError(msg);
        return null;
      } finally {
        setPreviewLoading(false);
        if (shouldIncludeDetails) setDetailsLoading(false);
      }
    },
    [buildPayload, detailsModalType]
  );

  // Keep Section A & Section B student counts (and open details drawer) synchronized dynamically.
  useEffect(() => {
    if (!open) return undefined;
    const timer = setTimeout(() => {
      fetchPreview();
    }, 280);
    return () => clearTimeout(timer);
  }, [open, fetchPreview]);

  const setTargetBatches = (nextBatches) => {
    setForm((prev) => ({
      ...prev,
      targetBatches: nextBatches,
      audienceMode: nextBatches.length > 0 ? 'batches' : prev.audienceMode === 'none' ? 'none' : 'all',
    }));
  };

  const setAudienceMode = (nextMode) => {
    setForm((prev) => ({
      ...prev,
      audienceMode: nextMode,
      ...(nextMode === 'none'
        ? { targetBatches: [], courseId: '' }
        : nextMode === 'all'
          ? { targetBatches: [] }
          : {}),
    }));
  };

  const handleManualApprove = async (selectedItems = [], { notifyLearners = false } = {}) => {
    const ids = selectedItems.map((item) => String(item.studentId)).filter(Boolean);
    if (ids.length === 0) return false;

    if (editingId) {
      setApprovingBusy(true);
      setError('');
      try {
        const updated = await approveEventLearners(editingId, {
          studentIds: ids,
          notifyLearners: Boolean(notifyLearners),
        });
        const metaMap = new Map(selectedItems.map((item) => [String(item.studentId), item]));
        const nextApprovals = (updated.manuallyApprovedLearners || []).map((entry) => {
          const sid = String(entry.studentId || entry._id || entry);
          const known = metaMap.get(sid);
          return {
            ...entry,
            studentId: sid,
            name: known?.name || entry.name || '',
            email: known?.email || entry.email || '',
          };
        });
        setManualApprovals(nextApprovals);
        setEvents((prev) => prev.map((e) => (e._id === editingId ? updated : e)));
        setLearnerRefreshToken((v) => v + 1);
        const sentNote =
          updated.notificationResult?.emailSent > 0
            ? ` and emailed ${updated.notificationResult.emailSent} newly approved learner(s)`
            : '';
        setNotice(
          `Approved ${updated.newlyApprovedIds?.length ?? ids.length} learner(s) for this event only${sentNote}.`
        );
        return true;
      } catch (err) {
        setError(toErrorMessage(err, 'Failed to approve selected learners.'));
        return false;
      } finally {
        setApprovingBusy(false);
      }
    }

    // Creating a new event: stage approvals locally; server stamps approvedBy & approvedAt on create.
    setManualApprovals((prev) => {
      const byId = new Map(prev.map((a) => [String(a.studentId), a]));
      for (const item of selectedItems) {
        const sid = String(item.studentId);
        if (!byId.has(sid)) {
          byId.set(sid, {
            studentId: sid,
            name: item.name || '',
            email: item.email || '',
            packageName: item.packageName || '',
            wasEligibleAtApproval: Boolean(item.eligible),
          });
        }
      }
      return Array.from(byId.values());
    });
    setNotice(
      `Staged ${ids.length} learner(s) for event-only approval. They will be saved when you create the event.`
    );
    return true;
  };

  const handleManualRevoke = async (studentId) => {
    const sid = String(studentId || '');
    if (!sid) return false;

    if (editingId) {
      setRevokingId(sid);
      setError('');
      try {
        const updated = await revokeEventLearnerApproval(editingId, sid);
        const prevMetaById = new Map(manualApprovals.map((a) => [String(a.studentId), a]));
        setManualApprovals(
          (updated.manuallyApprovedLearners || []).map((entry) => {
            const id = String(entry.studentId || entry._id || entry);
            const prevMeta = prevMetaById.get(id);
            return {
              ...entry,
              studentId: id,
              name: prevMeta?.name || entry.name || '',
              email: prevMeta?.email || entry.email || '',
            };
          })
        );
        setEvents((prev) => prev.map((e) => (e._id === editingId ? updated : e)));
        setLearnerRefreshToken((v) => v + 1);
        setNotice('Manual event approval revoked. Joining link access has been removed immediately.');
        return true;
      } catch (err) {
        setError(toErrorMessage(err, 'Failed to revoke event approval.'));
        return false;
      } finally {
        setRevokingId(null);
      }
    }

    setManualApprovals((prev) => prev.filter((a) => String(a.studentId) !== sid));
    setNotice('Removed learner from staged event approvals.');
    return true;
  };

  const setPromoBatches = (nextPromoBatches) => {
    setForm((prev) => ({ ...prev, promoBatches: nextPromoBatches }));
  };

  const set = (key) => (event) => {
    const target = event.target;
    setForm((prev) => ({
      ...prev,
      [key]: target.type === 'checkbox' ? target.checked : target.value,
    }));
  };

  const reset = () => {
    setForm(EMPTY);
    setEditingId(null);
    setEditingBatchFallback({});
    setEditingPromoFallback({});
    setManualApprovals([]);
    setNotifyStudents(true);
    setError('');
    setPreviewData(null);
    setPreviewError('');
    setPreviewModalOpen(false);
    setAwaitingSendConfirm(false);
    setDetailsModalType(null);
    setDetailsError('');
  };

  const startEdit = (event) => {
    const savedList = [];
    const fallbackMap = {};

    if (Array.isArray(event.packageIds) && event.packageIds.length > 0) {
      event.packageIds.forEach((p, idx) => {
        const key = (typeof p === 'object' ? p.identifier : event.targetBatches?.[idx]) || idOf(p);
        const name = (typeof p === 'object' ? p.name : event.targetBatchNames?.[idx]) || key;
        const pkgId = idOf(p);
        if (key && !savedList.includes(key)) {
          savedList.push(key);
          fallbackMap[key] = { _id: pkgId || null, name };
        }
      });
    } else if (Array.isArray(event.targetBatches) && event.targetBatches.length > 0) {
      event.targetBatches.forEach((ident, idx) => {
        const key = String(ident || '').trim();
        if (key && !savedList.includes(key)) {
          savedList.push(key);
          fallbackMap[key] = { _id: null, name: event.targetBatchNames?.[idx] || key };
        }
      });
    } else {
      const legacyIdent = event.targetBatch || event.packageId?.identifier || idOf(event.packageId) || '';
      if (legacyIdent) {
        savedList.push(legacyIdent);
        fallbackMap[legacyIdent] = {
          _id: idOf(event.packageId) || null,
          name: event.targetBatchName || event.packageId?.name || legacyIdent,
        };
      }
    }

    const savedPromoList = [];
    const promoFallbackMap = {};
    if (Array.isArray(event.promoPackageIds) && event.promoPackageIds.length > 0) {
      event.promoPackageIds.forEach((p, idx) => {
        const key = (typeof p === 'object' ? p.identifier : event.promoBatches?.[idx]) || idOf(p);
        const name = (typeof p === 'object' ? p.name : event.promoBatchNames?.[idx]) || key;
        const pkgId = idOf(p);
        if (key && !savedPromoList.includes(key)) {
          savedPromoList.push(key);
          promoFallbackMap[key] = { _id: pkgId || null, name };
        }
      });
    } else if (Array.isArray(event.promoBatches) && event.promoBatches.length > 0) {
      event.promoBatches.forEach((ident, idx) => {
        const key = String(ident || '').trim();
        if (key && !savedPromoList.includes(key)) {
          savedPromoList.push(key);
          promoFallbackMap[key] = { _id: null, name: event.promoBatchNames?.[idx] || key };
        }
      });
    }

    setEditingId(event._id);
    setEditingBatchFallback(fallbackMap);
    setEditingPromoFallback(promoFallbackMap);
    setManualApprovals(
      Array.isArray(event.manuallyApprovedLearners)
        ? event.manuallyApprovedLearners.map((entry) => ({
            ...entry,
            studentId: String(entry.studentId?._id || entry.studentId || entry._id || entry),
          }))
        : []
    );
    setOpen(true);
    setError('');
    setNotice('');
    setNotifyStudents(event.published === false);
    const loadedMode =
      event.audienceMode === 'none'
        ? 'none'
        : savedList.length > 0 || Boolean(idOf(event.courseId))
          ? 'batches'
          : 'all';
    setForm({
      title: event.title || '',
      type: event.type || 'webinar',
      mode: event.mode || 'online',
      summary: event.summary || '',
      descriptionHtml: event.descriptionHtml || '',
      startsAt: toLocalInput(event.startsAt),
      endsAt: toLocalInput(event.endsAt),
      location: event.location || '',
      joinUrl: event.joinUrl || '',
      host: event.host || '',
      courseId: idOf(event.courseId),
      audienceMode: loadedMode,
      targetBatches: savedList,
      promoBatches: savedPromoList,
      thumbnailUrl: event.thumbnailUrl || '',
      published: event.published !== false,
    });
  };

  const commitSave = async (overrideNotify) => {
    setSaving(true);
    setError('');
    setNotice('');

    try {
      const payload = buildPayload(overrideNotify);
      const saved = editingId
        ? await updateEvent(editingId, payload)
        : await createEvent(payload);

      if (editingId) {
        setEvents((prev) => prev.map((e) => (e._id === editingId ? saved : e)));
      } else {
        setEvents((prev) => [saved, ...prev]);
      }

      if (saved?.notificationResult) {
        const nr = saved.notificationResult;
        if (nr.skippedDuplicate) {
          setNotice(`Event saved. Notifications were already sent to ${nr.audienceLabel || 'this audience'}.`);
        } else {
          const promoText =
            nr.promoTargetedCount > 0
              ? `; sent Access Required upgrade notice to ${nr.promoInAppSent ?? nr.promoTargetedCount} non-eligible student(s)` +
                (nr.promoEmailSent ? ` (${nr.promoEmailSent} email(s))` : '')
              : '';
          setNotice(
            `Event saved (${nr.audienceLabel || 'All eligible learners'}): notified ${nr.inAppSent ?? nr.targetedCount ?? 0} eligible student(s)` +
              (nr.emailSent ? ` (${nr.emailSent} email(s))` : '') +
              promoText +
              '.'
          );
        }
      } else {
        setNotice(editingId ? 'Event updated successfully.' : 'Event created successfully.');
      }

      reset();
      setOpen(false);
      onChanged?.();
    } catch (err) {
      setError(toErrorMessage(err));
      setPreviewModalOpen(false);
      setAwaitingSendConfirm(false);
    } finally {
      setSaving(false);
    }
  };

  const openEmailPreviewModal = async (initialTab = 'eligible', forConfirm = false) => {
    setError('');
    setPreviewTab(initialTab);
    setAwaitingSendConfirm(forConfirm);
    setPreviewModalOpen(true);
    await fetchPreview();
  };

  const openDetailsModal = async (type) => {
    setDetailsModalType(type);
    await fetchPreview({ includeDetails: true });
  };

  const handleFormSubmit = async (submitEvent) => {
    submitEvent.preventDefault();
    setError('');
    if (!form.title.trim()) {
      setError('Event title is required.');
      return;
    }
    if (!form.startsAt) {
      setError('A valid start date/time is required.');
      return;
    }
    if (form.published && notifyStudents) {
      await openEmailPreviewModal('eligible', true);
      return;
    }
    await commitSave(false);
  };

  const handleDelete = async (event) => {
    if (!window.confirm(`Delete "${event.title}"?`)) return;
    try {
      await deleteEvent(event._id);
      setEvents((prev) => prev.filter((e) => e._id !== event._id));
    } catch (err) {
      setError(toErrorMessage(err));
    }
  };

  const now = Date.now();
  const activeEmailPreview =
    previewTab === 'upgrade' ? previewData?.previews?.upgradeEmail : previewData?.previews?.eligibleEmail;

  return (
    <section id="events" className="admin-card scroll-mt-20 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-100 px-5 py-4 sm:px-6">
        <div>
          <h2 className="text-[15px] font-semibold text-ink-900">Upcoming events</h2>
          <p className="mt-0.5 text-[12.5px] text-ink-500">
            Schedule webinars, workshops, and placement drives with separate eligible and upgrade email flows.
          </p>
        </div>

        <Button
          size="sm"
          variant={open ? 'secondary' : 'primary'}
          onClick={() => {
            if (open) reset();
            setOpen((v) => !v);
          }}
        >
          {open ? (
            <>
              <X className="h-4 w-4" aria-hidden="true" />
              Cancel
            </>
          ) : (
            <>
              <Plus className="h-4 w-4" aria-hidden="true" />
              New event
            </>
          )}
        </Button>
      </div>

      {error && (
        <div className="flex items-center gap-2 border-b border-red-100 bg-red-50 px-6 py-3 text-[13px] text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          {error}
        </div>
      )}

      {notice && (
        <div className="flex items-center justify-between gap-2 border-b border-emerald-100 bg-emerald-50 px-6 py-3 text-[13px] text-emerald-800">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice('')}
            className="rounded p-1 text-emerald-700 hover:bg-emerald-100"
            aria-label="Dismiss notice"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {open && (
        <form onSubmit={handleFormSubmit} className="space-y-5 border-b border-ink-100 bg-surface-muted p-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Title"
              required
              value={form.title}
              onChange={set('title')}
              placeholder="e.g. National Level Placement Drive"
            />

            <div>
              <label className="field-label" htmlFor="event-type">
                Type
              </label>
              <select id="event-type" className="field-input" value={form.type} onChange={set('type')}>
                {TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="field-label" htmlFor="event-mode">
                Mode
              </label>
              <select id="event-mode" className="field-input" value={form.mode} onChange={set('mode')}>
                <option value="online">Online</option>
                <option value="offline">In-Person / Offline</option>
                <option value="hybrid">Hybrid</option>
              </select>
            </div>

            <Input
              label="Starts at"
              type="datetime-local"
              required
              value={form.startsAt}
              onChange={set('startsAt')}
            />
            <Input
              label="Ends at (optional)"
              type="datetime-local"
              value={form.endsAt}
              onChange={set('endsAt')}
            />

            <Input
              label="Location / Venue"
              value={form.location}
              onChange={set('location')}
              placeholder="Online / Google Meet / Bangalore Campus"
            />
            <Input label="Host (optional)" value={form.host} onChange={set('host')} placeholder="e.g. Analytics Avenue" />

            <Input
              label="Joining link"
              value={form.joinUrl}
              onChange={set('joinUrl')}
              placeholder="https://meet.google.com/…"
              hint="Revealed only to eligible students 24 hours before the start time."
            />

            <Input
              label="Banner / Thumbnail URL (optional)"
              value={form.thumbnailUrl}
              onChange={set('thumbnailUrl')}
              placeholder="https://images.unsplash.com/…"
            />
          </div>

          {/* Two clearly separated Notification & Access Audience sections */}
          <div className="grid gap-4 lg:grid-cols-2">
            {/* Section A – Event Access Audience */}
            <div className="flex flex-col justify-between rounded-xl border border-primary-200 bg-white p-4 shadow-xs">
              <div className="space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-primary-100 pb-3">
                  <div>
                    <h3 className="text-sm font-bold text-ink-900">Section A – Event Access Audience</h3>
                    <p className="text-[11.5px] text-ink-500">Eligible package / course access group</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openDetailsModal('eligible')}
                    className="inline-flex items-center gap-1.5 rounded-full border border-primary-200 bg-primary-50 px-2.5 py-1 text-xs font-semibold text-primary-700 transition hover:bg-primary-100"
                    title="View eligible students list"
                  >
                    <Users className="h-3.5 w-3.5" aria-hidden="true" />
                    Eligible students:{' '}
                    {previewLoading && !previewData ? '…' : previewData?.eligibleCount ?? '—'}
                  </button>
                </div>

                <div>
                  <label className="field-label" htmlFor="event-audience-mode">
                    Audience mode
                  </label>
                  <select
                    id="event-audience-mode"
                    className="field-input"
                    value={form.audienceMode}
                    onChange={(e) => setAudienceMode(e.target.value)}
                  >
                    <option value="all">All eligible batches</option>
                    <option value="batches">Selected batches / course</option>
                    <option value="none">None (manual selection only)</option>
                  </select>
                </div>

                {form.audienceMode === 'none' ? (
                  <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-2.5 text-[11.5px] leading-relaxed text-indigo-900">
                    <strong>Section A is set to None.</strong> No batch-based learners are included automatically.
                    Only learners manually approved in <strong>Section C</strong> below will receive access and the invitation email.
                  </div>
                ) : (
                  <>
                    <BatchMultiSelectField
                      id="event-batch-trigger"
                      label="Select eligible batches / packages"
                      hint="Leave on 'All eligible batches' for all verified paid access, or select specific batches."
                      batches={batches}
                      batchesLoading={batchesLoading}
                      batchesError={batchesError}
                      onRetry={loadAudiences}
                      selectedKeys={form.targetBatches}
                      fallbackMap={editingBatchFallback}
                      defaultLabel="All eligible batches"
                      onChange={setTargetBatches}
                    />

                    <div>
                      <label className="field-label" htmlFor="event-course">
                        Course restriction (optional)
                      </label>
                      <select
                        id="event-course"
                        className="field-input"
                        value={form.courseId}
                        onChange={(e) => {
                          const val = e.target.value;
                          setForm((prev) => ({
                            ...prev,
                            courseId: val,
                            audienceMode:
                              val || prev.targetBatches.length > 0
                                ? 'batches'
                                : prev.audienceMode === 'none'
                                  ? 'none'
                                  : 'all',
                          }));
                        }}
                      >
                        <option value="">All courses</option>
                        {courses.map((course) => (
                          <option key={course._id} value={course._id}>
                            {course.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}
              </div>

              <div className="mt-4 flex items-start gap-2 rounded-lg border border-primary-100 bg-primary-50/60 px-3 py-2.5 text-[11.5px] leading-relaxed text-primary-900">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary-600" aria-hidden="true" />
                <span>
                  Only students with verified payment, enrollment, and active access receive the full event announcement email and authorized joining access.
                </span>
              </div>
            </div>

            {/* Section B – Non-Eligible Student Notifications */}
            <div className="flex flex-col justify-between rounded-xl border border-amber-200 bg-amber-50/35 p-4 shadow-xs">
              <div className="space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200/70 pb-3">
                  <div>
                    <h3 className="text-sm font-bold text-ink-900">Section B – Non-Eligible Student Notifications</h3>
                    <p className="text-[11.5px] text-ink-600">Access upgrade notice only (no event invite)</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openDetailsModal('nonEligible')}
                    className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-100/80 px-2.5 py-1 text-xs font-semibold text-amber-900 transition hover:bg-amber-200/80"
                    title="View non-eligible students list"
                  >
                    <Users className="h-3.5 w-3.5" aria-hidden="true" />
                    Non-eligible students:{' '}
                    {previewLoading && !previewData ? '…' : previewData?.nonEligibleCount ?? '—'}
                  </button>
                </div>

                <BatchMultiSelectField
                  id="event-promo-batch-trigger"
                  label="Notify batches / packages needing upgrade or payment"
                  hint="Each student is classified individually so eligible students in a mixed batch never receive this email."
                  batches={batches}
                  batchesLoading={batchesLoading}
                  batchesError={batchesError}
                  onRetry={loadAudiences}
                  selectedKeys={form.promoBatches}
                  fallbackMap={editingPromoFallback}
                  defaultLabel="None (do not send access upgrade notifications)"
                  overlapKeys={form.targetBatches}
                  overlapTag="Eligible students auto-excluded"
                  onChange={setPromoBatches}
                />
              </div>

              <div className="mt-4 space-y-2.5">
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-100/50 px-3 py-2.5 text-[11.5px] leading-relaxed text-amber-950">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                  <span>
                    Students in these batches receive ONLY the <strong>Access Required</strong> upgrade notification prompting package upgrade &amp; payment — never the event invitation or joining link.
                  </span>
                </div>

                <div className="flex justify-end">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => openEmailPreviewModal('upgrade', false)}
                  >
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    Preview Upgrade Email
                  </Button>
                </div>
              </div>
            </div>
          </div>

          {/* Section C – Select Learners Manually (works alone or with Sections A & B) */}
          <ManualLearnerSelector
            editingId={editingId}
            audienceMode={form.audienceMode}
            targetBatches={form.targetBatches}
            packageIds={
              form.audienceMode === 'none'
                ? []
                : form.targetBatches
                    .map((key) => batches.find((b) => b.identifier === key || String(b._id) === key)?._id || editingBatchFallback[key]?._id || null)
                    .filter(Boolean)
            }
            courseId={form.audienceMode === 'none' ? null : form.courseId || null}
            promoBatches={form.promoBatches}
            promoPackageIds={form.promoBatches
              .map((key) => batches.find((b) => b.identifier === key || String(b._id) === key)?._id || editingPromoFallback[key]?._id || null)
              .filter(Boolean)}
            courses={courses}
            approvedLearners={manualApprovals}
            onApprove={handleManualApprove}
            onRevoke={handleManualRevoke}
            approvingBusy={approvingBusy}
            revokingId={revokingId}
            refreshToken={learnerRefreshToken}
          />

          <div>
            <label className="field-label" htmlFor="event-summary">
              Short summary
            </label>
            <textarea
              id="event-summary"
              className="field-input min-h-[60px] resize-y"
              value={form.summary}
              onChange={set('summary')}
              maxLength={240}
              placeholder="One line shown on the event card and announcement."
            />
          </div>

          <RichTextEditor
            label="Details (formatted)"
            value={form.descriptionHtml}
            onChange={(html) => setForm((prev) => ({ ...prev, descriptionHtml: html }))}
            placeholder="Agenda, what to prepare, who it is for…"
            minHeight="9rem"
          />

          {/* Live Email Distribution Summary Bar */}
          <div className="rounded-xl border border-ink-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Mail className="h-4 w-4 text-primary-600" aria-hidden="true" />
                <span className="text-xs font-semibold uppercase tracking-wide text-ink-700">
                  Notification Dispatch Summary
                </span>
                {previewLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-400" />}
              </div>
              <Button
                type="button"
                size="sm"
                variant="soft"
                onClick={() => openEmailPreviewModal('eligible', false)}
              >
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                Preview Both Email Templates
              </Button>
            </div>

            {previewError ? (
              <p className="mt-2 text-xs text-red-600">{previewError}</p>
            ) : (
              <>
              <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <button
                  type="button"
                  onClick={() => openDetailsModal('eligible')}
                  className="group rounded-lg border border-ink-200 bg-surface-muted px-3 py-2 text-left transition hover:border-primary-300 hover:bg-primary-50/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                >
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-[11px] font-medium text-ink-600 group-hover:text-primary-700">
                      Eligible by batch
                    </p>
                    <span className="text-[10px] font-semibold text-primary-600 opacity-80 group-hover:opacity-100">
                      View →
                    </span>
                  </div>
                  <p className="mt-0.5 text-base font-bold tabular-nums text-ink-900">
                    {previewData?.eligibleByBatchCount ?? '—'}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => openDetailsModal('eligible')}
                  className="group rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-left transition hover:border-emerald-400 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                >
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-[11px] font-medium text-emerald-800">
                      Manually approved
                    </p>
                    <span className="text-[10px] font-semibold text-emerald-700 opacity-80 group-hover:opacity-100">
                      View →
                    </span>
                  </div>
                  <p className="mt-0.5 text-base font-bold tabular-nums text-emerald-900">
                    {previewData?.manuallyApprovedCount ?? manualApprovals.length}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => openDetailsModal('nonEligible')}
                  className="group rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-left transition hover:border-amber-400 hover:bg-amber-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                >
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-[11px] font-medium text-amber-800">Upgrade notices</p>
                    <span className="text-[10px] font-semibold text-amber-800 opacity-80 group-hover:opacity-100">
                      View →
                    </span>
                  </div>
                  <p className="mt-0.5 text-base font-bold tabular-nums text-amber-900">
                    {previewData?.upgradeNoticeCount ?? previewData?.nonEligibleCount ?? '—'}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => openDetailsModal('announcementEmails')}
                  className="group rounded-lg border border-primary-200 bg-primary-50/50 px-3 py-2 text-left transition hover:border-primary-400 hover:bg-primary-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                >
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-[11px] font-medium text-primary-700">Total unique recipients</p>
                    <span className="text-[10px] font-semibold text-primary-700 opacity-80 group-hover:opacity-100">
                      Logs →
                    </span>
                  </div>
                  <p className="mt-0.5 text-base font-bold tabular-nums text-primary-800">
                    {previewData?.totalUniqueRecipients ?? '—'}
                  </p>
                </button>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-500">
                <span>
                  Announcement emails:{' '}
                  <button
                    type="button"
                    onClick={() => openDetailsModal('announcementEmails')}
                    className="font-semibold text-primary-700 underline hover:text-primary-900"
                  >
                    {previewData?.eventAnnouncementEmailCount ?? '—'}
                  </button>
                  {' · '}Upgrade emails:{' '}
                  <button
                    type="button"
                    onClick={() => openDetailsModal('upgradeEmails')}
                    className="font-semibold text-amber-800 underline hover:text-amber-950"
                  >
                    {previewData?.upgradeNotificationEmailCount ?? '—'}
                  </button>
                </span>
                {editingId && (
                  <span className="text-ink-500">Editing emails only newly added learners.</span>
                )}
              </div>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-5">
              <label className="flex items-center gap-2.5 text-[13px] text-ink-700">
                <input
                  type="checkbox"
                  checked={form.published}
                  onChange={set('published')}
                  className="h-4 w-4 rounded border-ink-300 text-primary-600 focus:ring-primary-500/30"
                />
                Published
              </label>

              <label className="flex items-center gap-2.5 text-[13px] text-ink-700">
                <input
                  type="checkbox"
                  checked={notifyStudents}
                  onChange={(e) => setNotifyStudents(e.target.checked)}
                  className="h-4 w-4 rounded border-ink-300 text-primary-600 focus:ring-primary-500/30"
                />
                Notify students {editingId ? 'about updates' : ''}
              </label>
            </div>

            <Button type="submit" size="sm" loading={saving} disabled={saving}>
              <Save className="h-4 w-4" aria-hidden="true" />
              {form.published && notifyStudents
                ? editingId
                  ? 'Review & Save Changes'
                  : 'Review & Send Notifications'
                : editingId
                  ? 'Save changes'
                  : 'Save draft'}
            </Button>
          </div>
        </form>
      )}

      {/* Email Preview & Confirmation Modal */}
      <Modal
        open={previewModalOpen}
        onClose={() => {
          setPreviewModalOpen(false);
          setAwaitingSendConfirm(false);
        }}
        fixedLayout
        panelClassName="max-w-3xl"
        title={
          awaitingSendConfirm
            ? 'Confirm Event Notification Distribution'
            : 'Event Email Templates Preview'
        }
        description="Verify exact recipient counts and inspect both templates before notifications are delivered."
        footer={
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setPreviewModalOpen(false);
                setAwaitingSendConfirm(false);
              }}
              disabled={saving}
            >
              {awaitingSendConfirm ? 'Back to Edit' : 'Close'}
            </Button>

            {awaitingSendConfirm && (
              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={saving}
                  onClick={() => commitSave(false)}
                >
                  Save Without Sending
                </Button>
                <Button
                  type="button"
                  loading={saving}
                  disabled={saving || previewLoading}
                  onClick={() => commitSave(true)}
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  {editingId ? 'Confirm & Update (Send Emails)' : 'Confirm & Create (Send Emails)'}
                </Button>
              </div>
            )}
          </div>
        }
      >
        <div className="space-y-4">
          {previewLoading && !previewData ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-ink-500">
              <Loader2 className="h-5 w-5 animate-spin text-primary-600" />
              Calculating eligible and non-eligible recipients...
            </div>
          ) : (
            <>
              {/* Summary Strip */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-ink-100 bg-surface-muted p-3">
                  <p className="text-[11px] font-medium text-ink-500">Eligible by batch</p>
                  <p className="mt-0.5 text-xl font-bold tabular-nums text-ink-900">
                    {previewData?.eligibleByBatchCount ?? 0}
                  </p>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
                  <p className="text-[11px] font-medium text-emerald-800">Manually approved</p>
                  <p className="mt-0.5 text-xl font-bold tabular-nums text-emerald-900">
                    {previewData?.manuallyApprovedCount ?? 0}
                  </p>
                </div>
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                  <p className="text-[11px] font-medium text-amber-800">Upgrade notices</p>
                  <p className="mt-0.5 text-xl font-bold tabular-nums text-amber-900">
                    {previewData?.upgradeNoticeCount ?? previewData?.nonEligibleCount ?? 0}
                  </p>
                </div>
                <div className="rounded-xl border border-primary-200 bg-primary-50/70 p-3">
                  <p className="text-[11px] font-medium text-primary-700">Total unique recipients</p>
                  <p className="mt-0.5 text-xl font-bold tabular-nums text-primary-800">
                    {previewData?.totalUniqueRecipients ?? 0}
                  </p>
                </div>
              </div>
              {editingId && (
                <p className="text-xs text-ink-600">
                  Editing an event sends emails <strong>only to newly added learners</strong> ({previewData?.plannedAnnouncementEmailCount ?? 0} invitation, {previewData?.plannedUpgradeEmailCount ?? 0} upgrade notice).
                </p>
              )}

              {previewData?.overlapExcludedCount > 0 && (
                <p className="text-xs text-ink-600">
                  {previewData.overlapExcludedCount} eligible student(s) in overlapping batches were automatically excluded from receiving the Access Upgrade email so no student receives both emails.
                </p>
              )}

              {previewData && !previewData.notificationsEnabled && (
                <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                  <AlertCircle className="h-4 w-4 shrink-0 text-amber-700" />
                  <span>
                    New Event learner notifications are currently switched OFF in Admin Settings, so 0 emails will be sent.
                  </span>
                </div>
              )}

              {/* Template switcher tabs */}
              <div className="flex flex-wrap gap-2 border-b border-ink-100 pb-3">
                <button
                  type="button"
                  onClick={() => setPreviewTab('eligible')}
                  className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                    previewTab === 'eligible'
                      ? 'bg-primary-600 text-white shadow-xs'
                      : 'border border-ink-200 bg-white text-ink-700 hover:bg-ink-50'
                  }`}
                >
                  Eligible: Event Announcement ({previewData?.eventAnnouncementEmailCount ?? 0})
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewTab('upgrade')}
                  className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                    previewTab === 'upgrade'
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'border border-ink-200 bg-white text-ink-700 hover:bg-ink-50'
                  }`}
                >
                  Non-Eligible: Access Upgrade ({previewData?.upgradeNotificationEmailCount ?? 0})
                </button>
              </div>

              {/* Active Email Template Preview */}
              {activeEmailPreview && (
                <div className="overflow-hidden rounded-xl border border-ink-200 bg-white">
                  <div className="space-y-1.5 border-b border-ink-100 bg-surface-muted px-4 py-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-medium text-ink-500">Subject: </span>
                        <span className="font-semibold text-ink-900">{activeEmailPreview.subject}</span>
                      </div>
                      {previewTab === 'eligible' ? (
                        <Badge tone={activeEmailPreview.includesJoinUrl ? 'success' : 'primary'}>
                          {activeEmailPreview.includesJoinUrl
                            ? 'Joining link included (<=24h)'
                            : 'Joining link gated (24h rule)'}
                        </Badge>
                      ) : (
                        <Badge tone="warning">No meeting link or event access</Badge>
                      )}
                    </div>
                    <p className="text-[11px] text-ink-500">
                      Recipients:{' '}
                      {previewTab === 'eligible'
                        ? `${previewData?.audienceLabel || 'Eligible students'} (${previewData?.eventAnnouncementEmailCount ?? 0} email(s))`
                        : `${previewData?.promoAudienceLabel || 'Selected non-eligible batches'} (${previewData?.upgradeNotificationEmailCount ?? 0} email(s))`}
                    </p>
                  </div>

                  <iframe
                    title={previewTab === 'eligible' ? 'Eligible event email preview' : 'Access upgrade email preview'}
                    sandbox=""
                    srcDoc={activeEmailPreview.html}
                    className="h-80 w-full border-0 bg-white"
                  />
                </div>
              )}
            </>
          )}
        </div>
      </Modal>

      {/* Interactive Student List & Email Delivery Details Modal */}
      <StudentAudienceDetailsModal
        modalType={detailsModalType}
        open={Boolean(detailsModalType)}
        onClose={() => setDetailsModalType(null)}
        loading={detailsLoading}
        error={detailsError}
        previewData={previewData}
        onRefresh={() => fetchPreview({ includeDetails: true })}
      />

      {loading ? (
        <div className="flex items-center gap-2 p-6 text-sm text-ink-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading events...
        </div>
      ) : events.length === 0 ? (
        <p className="p-6 text-sm text-ink-500">
          No events yet. Create one and it appears under Upcoming Events for students.
        </p>
      ) : (
        <div className="divide-y divide-ink-100">
          {events.map((event) => {
            const starts = new Date(event.startsAt);
            const ends = event.endsAt ? new Date(event.endsAt) : null;
            const hasValidEnd = Boolean(ends && ends.getTime() > starts.getTime());
            const isUpcoming = starts.getTime() > now;
            const isOngoing = hasValidEnd && starts.getTime() <= now && now < ends.getTime();
            const isPast = !isUpcoming && !isOngoing;
            const mode = (event.mode || 'online').toLowerCase();

            return (
              <div
                key={event._id}
                className="flex flex-col gap-3 px-6 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-medium text-ink-900">{event.title}</p>
                    <Badge tone={mode === 'offline' ? 'warning' : mode === 'hybrid' ? 'primary' : 'success'}>
                      {mode.toUpperCase()}
                    </Badge>
                    {event.published === false && <Badge tone="neutral">Draft</Badge>}
                    {isOngoing && <Badge tone="success">LIVE NOW</Badge>}
                    {isUpcoming && <Badge tone="primary">Upcoming</Badge>}
                    {isPast && <Badge tone="neutral">Past</Badge>}
                    {(() => {
                      const batchLabels =
                        Array.isArray(event.targetBatchNames) && event.targetBatchNames.length > 0
                          ? event.targetBatchNames
                          : Array.isArray(event.packageIds) && event.packageIds.length > 0
                            ? event.packageIds.map((p) => p?.name).filter(Boolean)
                            : event.targetBatchName || event.packageId?.name
                              ? [event.targetBatchName || event.packageId?.name]
                              : [];
                      const promoLabels =
                        Array.isArray(event.promoBatchNames) && event.promoBatchNames.length > 0
                          ? event.promoBatchNames
                          : Array.isArray(event.promoPackageIds) && event.promoPackageIds.length > 0
                            ? event.promoPackageIds.map((p) => p?.name).filter(Boolean)
                            : [];
                      return (
                        <>
                          {batchLabels.map((lbl) => (
                            <Badge key={lbl} tone="primary">
                              {lbl}
                            </Badge>
                          ))}
                          {promoLabels.map((lbl) => (
                            <Badge key={`promo-${lbl}`} tone="warning">
                              Upgrade notice: {lbl}
                            </Badge>
                          ))}
                        </>
                      );
                    })()}
                    {event.courseId?.title && <Badge tone="neutral">{event.courseId.title}</Badge>}
                    {event.audienceMode === 'none' && <Badge tone="warning">Manual only</Badge>}
                    {Array.isArray(event.manuallyApprovedLearners) && event.manuallyApprovedLearners.length > 0 && (
                      <Badge tone="success">
                        +{event.manuallyApprovedLearners.length} manually approved
                      </Badge>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-ink-500">
                    {TYPES.find((t) => t.value === event.type)?.label || 'Event'} ·{' '}
                    {starts.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
                    {hasValidEnd ? ` – ${ends.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : ''}
                    {event.location ? ` · ${event.location}` : ''}
                    {event.audienceMode === 'none'
                      ? ' · Section A: None'
                      : !(Array.isArray(event.targetBatchNames) && event.targetBatchNames.length > 0) &&
                          !event.targetBatchName &&
                          !event.packageId?.name &&
                          !event.courseId?.title
                        ? ' · All eligible learners'
                        : ''}
                    {event.notificationDelivery?.targetedCount > 0
                      ? ` · Eligible notified: ${event.notificationDelivery.inAppSent ?? event.notificationDelivery.targetedCount}` +
                        (event.notificationDelivery.emailSent > 0
                          ? ` (${event.notificationDelivery.emailSent} email${
                              event.notificationDelivery.emailSent === 1 ? '' : 's'
                            })`
                          : '')
                      : ''}
                    {event.notificationDelivery?.promoTargetedCount > 0
                      ? ` · Upgrade notice: ${
                          event.notificationDelivery.promoInAppSent ?? event.notificationDelivery.promoTargetedCount
                        }` +
                        (event.notificationDelivery.promoEmailSent > 0
                          ? ` (${event.notificationDelivery.promoEmailSent} email${
                              event.notificationDelivery.promoEmailSent === 1 ? '' : 's'
                            })`
                          : '')
                      : ''}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => startEdit(event)}
                    aria-label={`Edit ${event.title}`}
                    className="rounded-lg p-2 text-ink-400 transition hover:bg-primary-50 hover:text-primary-600"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(event)}
                    aria-label={`Delete ${event.title}`}
                    className="rounded-lg p-2 text-ink-400 transition hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
