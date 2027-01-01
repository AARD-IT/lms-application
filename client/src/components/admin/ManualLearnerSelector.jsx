import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Search,
  ShieldAlert,
  UserCheck,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import { listEventSelectionLearners, toErrorMessage } from '../../api/client';
import Badge from '../common/Badge.jsx';
import Button from '../common/Button.jsx';
import Modal from '../common/Modal.jsx';

const PAGE_SIZE = 15;

function paymentTone(label = '') {
  const lower = String(label || '').toLowerCase();
  if (lower.includes('verified')) return 'success';
  if (lower.includes('pending') || lower.includes('partial') || lower.includes('due')) return 'warning';
  if (lower.includes('not paid') || lower.includes('failed') || lower.includes('refunded')) return 'danger';
  return 'neutral';
}

function accessTone(label = '', eligible = false) {
  if (eligible) return 'success';
  const lower = String(label || '').toLowerCase();
  if (lower.includes('upgrade') || lower.includes('pending') || lower.includes('partial')) return 'warning';
  return 'neutral';
}

function formatApprovedMeta(entry) {
  const parts = [];
  if (entry?.approvedByName) parts.push(`by ${entry.approvedByName}`);
  if (entry?.approvedAt) {
    const d = new Date(entry.approvedAt);
    if (!Number.isNaN(d.getTime())) {
      parts.push(d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }));
    }
  }
  return parts.join(' · ');
}

export default function ManualLearnerSelector({
  editingId = null,
  audienceMode = 'all',
  targetBatches = [],
  packageIds = [],
  courseId = null,
  promoBatches = [],
  promoPackageIds = [],
  courses = [],
  approvedLearners = [],
  onApprove,
  onRevoke,
  approvingBusy = false,
  revokingId = null,
  refreshToken = 0,
}) {
  const [eligibilityTab, setEligibilityTab] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [batchFilter, setBatchFilter] = useState('all');
  const [courseFilter, setCourseFilter] = useState('all');
  const [page, setPage] = useState(1);

  const [data, setData] = useState({
    learners: [],
    total: 0,
    page: 1,
    pageSize: PAGE_SIZE,
    totalPages: 1,
    counts: { all: 0, eligible: 0, nonEligible: 0 },
    filteredIds: [],
    filteredItems: [],
    filterOptions: { batches: [], courses: [] },
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Persisted selection map across tab, search, filter, and page changes
  const [selectedMap, setSelectedMap] = useState({});
  // Cache of known learner metadata so approved chips stay readable even if not on current page
  const [knownLearnerMap, setKnownLearnerMap] = useState({});

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [notifyNewlyApproved, setNotifyNewlyApproved] = useState(true);
  const [revokeTarget, setRevokeTarget] = useState(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchInput);
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const approvedMap = useMemo(() => {
    const map = new Map();
    for (const item of approvedLearners || []) {
      const sid = String(item?.studentId || item?._id || item || '');
      if (sid) map.set(sid, item);
    }
    return map;
  }, [approvedLearners]);

  const approvedIdList = useMemo(() => Array.from(approvedMap.keys()), [approvedMap]);

  const fetchLearners = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await listEventSelectionLearners({
        ...(editingId ? { eventId: editingId } : {}),
        audienceMode,
        targetBatches,
        packageIds,
        courseId: courseId || null,
        promoBatches,
        promoPackageIds,
        manuallyApprovedLearners: approvedIdList,
        eligibilityTab,
        search: debouncedSearch,
        batchFilter,
        courseFilter,
        page,
        pageSize: PAGE_SIZE,
      });
      setData(res);
      setKnownLearnerMap((prev) => {
        const next = { ...prev };
        for (const row of res.learners || []) {
          next[row.studentId] = {
            studentId: row.studentId,
            name: row.name,
            email: row.email,
            packageName: row.packageName,
            eligible: row.eligible,
          };
        }
        for (const item of res.filteredItems || []) {
          next[item.studentId] = {
            ...(next[item.studentId] || {}),
            studentId: item.studentId,
            name: item.name,
            email: item.email,
            packageName: item.packageName,
            eligible: item.eligible,
          };
        }
        return next;
      });
    } catch (err) {
      setError(toErrorMessage(err, 'Failed to load learners for manual selection.'));
    } finally {
      setLoading(false);
    }
  }, [
    editingId,
    audienceMode,
    targetBatches,
    packageIds,
    courseId,
    promoBatches,
    promoPackageIds,
    approvedIdList,
    eligibilityTab,
    debouncedSearch,
    batchFilter,
    courseFilter,
    page,
    refreshToken,
  ]);

  useEffect(() => {
    fetchLearners();
  }, [fetchLearners]);

  const selectedItems = useMemo(() => Object.values(selectedMap), [selectedMap]);
  const selectedCount = selectedItems.length;

  const nonEligibleSelected = useMemo(
    () => selectedItems.filter((item) => !item.eligible),
    [selectedItems]
  );

  const pageIds = useMemo(() => (data.learners || []).map((r) => r.studentId), [data.learners]);
  const allPageSelected = pageIds.length > 0 && pageIds.every((id) => Boolean(selectedMap[id]));
  const allFilteredSelected =
    (data.filteredIds || []).length > 0 && data.filteredIds.every((id) => Boolean(selectedMap[id]));

  const toggleOne = (row) => {
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (next[row.studentId]) {
        delete next[row.studentId];
      } else {
        next[row.studentId] = {
          studentId: row.studentId,
          name: row.name,
          email: row.email,
          packageName: row.packageName,
          eligible: row.eligible,
        };
      }
      return next;
    });
  };

  const togglePage = () => {
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (allPageSelected) {
        for (const id of pageIds) delete next[id];
      } else {
        for (const row of data.learners || []) {
          next[row.studentId] = {
            studentId: row.studentId,
            name: row.name,
            email: row.email,
            packageName: row.packageName,
            eligible: row.eligible,
          };
        }
      }
      return next;
    });
  };

  const selectAllFiltered = () => {
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (allFilteredSelected) {
        for (const id of data.filteredIds || []) delete next[id];
      } else {
        for (const item of data.filteredItems || []) {
          next[item.studentId] = {
            studentId: item.studentId,
            name: item.name,
            email: item.email,
            packageName: item.packageName,
            eligible: item.eligible,
          };
        }
      }
      return next;
    });
  };

  const removeSelected = (studentId) => {
    setSelectedMap((prev) => {
      const next = { ...prev };
      delete next[studentId];
      return next;
    });
  };

  const clearSelected = () => setSelectedMap({});

  const executeApprove = async (notifyFlag) => {
    const ok = await onApprove?.(selectedItems, { notifyLearners: notifyFlag });
    if (ok !== false) {
      setConfirmOpen(false);
      setSelectedMap({});
    }
  };

  const handleApproveClick = () => {
    if (selectedCount === 0) return;
    if (nonEligibleSelected.length > 0) {
      setConfirmOpen(true);
      return;
    }
    executeApprove(Boolean(editingId));
  };

  const confirmRevoke = async () => {
    if (!revokeTarget) return;
    const ok = await onRevoke?.(revokeTarget.studentId);
    if (ok !== false) {
      setRevokeTarget(null);
    }
  };

  const batchOptions = data.filterOptions?.batches || [];
  const courseOptions =
    (data.filterOptions?.courses || []).length > 0
      ? data.filterOptions.courses
      : courses.map((c) => ({ _id: String(c._id), title: c.title }));

  return (
    <div className="rounded-xl border border-indigo-200 bg-white p-4 shadow-xs space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-indigo-100 pb-3">
        <div>
          <h3 className="text-sm font-bold text-ink-900">Section C – Select Learners Manually</h3>
          <p className="mt-0.5 text-[11.5px] text-ink-500">
            Works alone (when Section A is set to &ldquo;None&rdquo;) or together with Sections A &amp; B.
            Manual approval applies to <strong>this event only</strong> and never changes a learner&rsquo;s package, payment status, or other LMS access.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={approvedIdList.length > 0 ? 'success' : 'neutral'}>
            <UserCheck className="mr-1 h-3 w-3" aria-hidden="true" />
            Manually approved: {approvedIdList.length}
          </Badge>
          {selectedCount > 0 && (
            <Badge tone="primary">
              <Users className="mr-1 h-3 w-3" aria-hidden="true" />
              Selected: {selectedCount}
            </Badge>
          )}
        </div>
      </div>

      {/* Currently Manually Approved List */}
      {approvedIdList.length > 0 && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/55 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
              Approved for this event ({approvedIdList.length})
            </span>
            <span className="text-[11px] text-emerald-800">
              Excluded from &ldquo;Access Required&rdquo; upgrade notices
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {approvedIdList.map((sid) => {
              const entry = approvedMap.get(sid);
              const known = knownLearnerMap[sid];
              const displayName = entry?.name || known?.name || entry?.email || known?.email || sid;
              const displayEmail = entry?.email || known?.email || '';
              const metaText = formatApprovedMeta(entry);
              const wasNonEligible = entry?.wasEligibleAtApproval === false;
              return (
                <div
                  key={sid}
                  className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-[11.5px] shadow-2xs"
                  title={metaText ? `Approved ${metaText}` : 'Pending save with event'}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-ink-900 truncate max-w-[12rem]">{displayName}</span>
                      {wasNonEligible && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                          Override
                        </span>
                      )}
                    </div>
                    <p className="truncate text-[10.5px] text-ink-500 max-w-[18rem]">
                      {displayEmail && displayEmail !== displayName ? `${displayEmail} · ` : ''}
                      {metaText || 'Staged — saved on submit'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setRevokeTarget({
                        studentId: sid,
                        name: displayName,
                        email: displayEmail,
                      })
                    }
                    disabled={revokingId === sid}
                    className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                    title="Revoke event approval and joining access"
                  >
                    {revokingId === sid ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <UserMinus className="h-3 w-3" />
                    )}
                    Revoke
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Eligibility Tabs + Search + Filters */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-lg border border-ink-200 bg-surface-muted p-0.5">
            {[
              { id: 'all', label: 'All', count: data.counts?.all ?? 0 },
              { id: 'eligible', label: 'Eligible', count: data.counts?.eligible ?? 0 },
              { id: 'non_eligible', label: 'Non-eligible', count: data.counts?.nonEligible ?? 0 },
            ].map((tab) => {
              const active = eligibilityTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setEligibilityTab(tab.id);
                    setPage(1);
                  }}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'bg-white text-ink-900 shadow-xs'
                      : 'text-ink-600 hover:text-ink-900'
                  }`}
                >
                  {tab.label}{' '}
                  <span className="ml-1 tabular-nums text-[11px] opacity-75">({tab.count})</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={selectAllFiltered}
              disabled={(data.filteredIds || []).length === 0 || loading}
            >
              {allFilteredSelected
                ? `Unselect filtered (${data.filteredIds?.length || 0})`
                : `Select all filtered (${data.filteredIds?.length || 0})`}
            </Button>

            {selectedCount > 0 && (
              <Button
                type="button"
                size="sm"
                onClick={handleApproveClick}
                loading={approvingBusy}
                disabled={approvingBusy}
              >
                <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Approve for event ({selectedCount})
              </Button>
            )}
          </div>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-3">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by name or email…"
              className="field-input pl-8 text-xs"
            />
          </div>

          <select
            aria-label="Filter learners by batch"
            value={batchFilter}
            onChange={(e) => {
              setBatchFilter(e.target.value);
              setPage(1);
            }}
            className="field-input text-xs"
          >
            <option value="all">All batches / packages</option>
            <option value="__none__">No package assigned</option>
            {batchOptions.map((b) => (
              <option key={b.identifier} value={b.identifier}>
                {b.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter learners by course"
            value={courseFilter}
            onChange={(e) => {
              setCourseFilter(e.target.value);
              setPage(1);
            }}
            className="field-input text-xs"
          >
            <option value="all">All courses</option>
            {courseOptions.map((c) => (
              <option key={c._id} value={c._id}>
                {c.title}
              </option>
            ))}
          </select>
        </div>

        {/* Removable selected chips (persist across filter/page changes) */}
        {selectedCount > 0 && (
          <div className="rounded-lg border border-primary-100 bg-primary-50/50 px-3 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11px] font-semibold text-primary-900">
                Selected ({selectedCount}):
              </span>
              {selectedItems.map((item) => (
                <span
                  key={item.studentId}
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                    item.eligible
                      ? 'border-emerald-200 bg-white text-emerald-800'
                      : 'border-amber-200 bg-amber-50 text-amber-900'
                  }`}
                >
                  <span className="max-w-[11rem] truncate">{item.name || item.email}</span>
                  {!item.eligible && (
                    <span className="text-[9.5px] font-semibold uppercase tracking-wide text-amber-700">
                      Non-elig
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => removeSelected(item.studentId)}
                    className="rounded-full p-0.5 hover:bg-black/10"
                    aria-label={`Remove ${item.name || item.email} from selection`}
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </span>
              ))}
              <button
                type="button"
                onClick={clearSelected}
                className="ml-auto text-[11px] font-semibold text-ink-500 underline hover:text-ink-800"
              >
                Clear selection
              </button>
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Learners Table */}
      <div className="overflow-x-auto rounded-xl border border-ink-200">
        {loading && (data.learners || []).length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-ink-500">
            <Loader2 className="h-4 w-4 animate-spin text-primary-600" />
            Loading learners...
          </div>
        ) : (data.learners || []).length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-ink-500">
            No learners match the current search and filters.
          </div>
        ) : (
          <table className="admin-table text-xs">
            <thead>
              <tr>
                <th className="w-9">
                  <input
                    type="checkbox"
                    checked={allPageSelected}
                    onChange={togglePage}
                    aria-label="Select all learners on this page"
                    className="h-3.5 w-3.5 rounded border-ink-300 text-primary-600 focus:ring-primary-500/30"
                  />
                </th>
                <th>Learner</th>
                <th>Batch / Package</th>
                <th>Payment</th>
                <th>Access status</th>
                <th>Eligibility</th>
                <th className="text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {data.learners.map((row) => {
                const checked = Boolean(selectedMap[row.studentId]);
                const approvedEntry = approvedMap.get(row.studentId);
                const isApproved = Boolean(approvedEntry);
                const metaText = isApproved ? formatApprovedMeta(approvedEntry) : '';
                return (
                  <tr key={row.studentId} className={checked ? 'bg-primary-50/35' : ''}>
                    <td>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleOne(row)}
                        aria-label={`Select ${row.name || row.email}`}
                        className="h-3.5 w-3.5 rounded border-ink-300 text-primary-600 focus:ring-primary-500/30"
                      />
                    </td>
                    <td>
                      <p className="font-medium text-ink-900">{row.name || '—'}</p>
                      <p className="text-[11px] text-ink-500">{row.email || '—'}</p>
                    </td>
                    <td className="text-ink-700">{row.packageName || 'No Package Assigned'}</td>
                    <td>
                      <Badge tone={paymentTone(row.paymentStatus)}>{row.paymentStatus}</Badge>
                    </td>
                    <td className="max-w-[14rem]">
                      <Badge tone={accessTone(row.accessStatus, row.eligible)}>
                        {row.accessStatus}
                      </Badge>
                      {!row.eligible && row.ineligibilityReason && (
                        <p className="mt-0.5 text-[10.5px] leading-snug text-ink-500">
                          {row.ineligibilityReason}
                        </p>
                      )}
                    </td>
                    <td>
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge tone={row.eligible ? 'success' : 'warning'}>
                          {row.eligible ? 'Eligible' : 'Non-eligible'}
                        </Badge>
                        {isApproved && (
                          <Badge tone="primary">Approved</Badge>
                        )}
                      </div>
                      {isApproved && metaText && (
                        <p className="mt-0.5 text-[10.5px] text-ink-500">{metaText}</p>
                      )}
                    </td>
                    <td className="text-right">
                      {isApproved ? (
                        <button
                          type="button"
                          onClick={() =>
                            setRevokeTarget({
                              studentId: row.studentId,
                              name: row.name,
                              email: row.email,
                            })
                          }
                          disabled={revokingId === row.studentId}
                          className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                        >
                          {revokingId === row.studentId ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <UserMinus className="h-3 w-3" />
                          )}
                          Revoke
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => toggleOne(row)}
                          className="text-[11px] font-semibold text-primary-600 hover:text-primary-800"
                        >
                          {checked ? 'Selected' : 'Select'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-500">
        <span>
          {data.total === 0
            ? 'Showing 0 learners'
            : `Showing ${(data.page - 1) * data.pageSize + 1}–${Math.min(
                data.page * data.pageSize,
                data.total
              )} of ${data.total} learner${data.total === 1 ? '' : 's'}`}
        </span>

        {data.totalPages > 1 && (
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={data.page <= 1 || loading}
              aria-label="Previous learner page"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <span className="px-2 font-medium tabular-nums text-ink-700">
              Page {data.page} of {data.totalPages}
            </span>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
              disabled={data.page >= data.totalPages || loading}
              aria-label="Next learner page"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}
      </div>

      {/* Non-Eligible Approval Confirmation Modal */}
      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        panelClassName="max-w-lg"
        title="Confirm Event-Only Approval"
        description="One or more selected learners are currently non-eligible for this event."
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setConfirmOpen(false)} disabled={approvingBusy}>
              Cancel
            </Button>
            <Button type="button" onClick={() => executeApprove(notifyNewlyApproved)} loading={approvingBusy}>
              <UserCheck className="h-4 w-4" aria-hidden="true" />
              Confirm Approval ({selectedCount})
            </Button>
          </div>
        }
      >
        <div className="space-y-3 text-xs text-ink-700">
          <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-amber-950">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <span>
              Approving grants access to <strong>this event only</strong> (including invitation &amp; joining link).
              It will <strong>not</strong> change their package, payment status, or any other LMS access.
              Your admin account and timestamp will be recorded.
            </span>
          </div>

          <div>
            <p className="mb-1.5 font-semibold text-ink-900">
              Non-eligible learner{nonEligibleSelected.length === 1 ? '' : 's'} being approved ({nonEligibleSelected.length}):
            </p>
            <ul className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-ink-200 bg-surface-muted p-2.5">
              {nonEligibleSelected.map((item) => (
                <li key={item.studentId} className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium text-ink-900">{item.name || item.email}</span>
                  <span className="shrink-0 text-[11px] text-ink-500">{item.packageName}</span>
                </li>
              ))}
            </ul>
          </div>

          {editingId && (
            <label className="flex items-center gap-2 pt-1 text-xs text-ink-700">
              <input
                type="checkbox"
                checked={notifyNewlyApproved}
                onChange={(e) => setNotifyNewlyApproved(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-ink-300 text-primary-600 focus:ring-primary-500/30"
              />
              Email event invitation to newly approved learner(s) only
            </label>
          )}
        </div>
      </Modal>

      {/* Revoke Confirmation Modal */}
      <Modal
        open={Boolean(revokeTarget)}
        onClose={() => setRevokeTarget(null)}
        panelClassName="max-w-md"
        title="Revoke Manual Event Approval"
        description="This immediately removes the learner's joining link access for this event."
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setRevokeTarget(null)} disabled={Boolean(revokingId)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              onClick={confirmRevoke}
              loading={Boolean(revokingId)}
            >
              Revoke Access
            </Button>
          </div>
        }
      >
        <p className="text-xs leading-relaxed text-ink-700">
          Revoke manual event approval for <strong>{revokeTarget?.name || revokeTarget?.email}</strong>?
          Their package, payment status, and other LMS access will remain unchanged.
        </p>
      </Modal>
    </div>
  );
}
