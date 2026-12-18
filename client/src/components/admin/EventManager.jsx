import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Loader2,
  Pencil,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  createEvent,
  deleteEvent,
  getAllEvents,
  getEventAudiences,
  toErrorMessage,
  updateEvent,
} from '../../api/client';
import Badge from '../common/Badge.jsx';
import Button from '../common/Button.jsx';
import Input from '../common/Input.jsx';
import RichTextEditor from '../common/RichTextEditor.jsx';

/**
 * Admin CRUD for upcoming events — the backend behind the student-facing
 * /events page.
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
  targetBatches: [],
  promoBatches: [],
  thumbnailUrl: '',
  published: true,
};

const idOf = (ref) =>
  ref && typeof ref === 'object' ? String(ref._id || ref.id || '') : String(ref || '');

/**
 * <input type="datetime-local"> needs "YYYY-MM-DDTHH:mm" in LOCAL time.
 * toISOString() would shift by the timezone offset, so the offset is
 * subtracted first — otherwise editing an event silently moves it.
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
  disabledKeys = [],
  disabledReason = 'Selected for access',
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

  const disabledSet = new Set(disabledKeys);
  const selectableBatches = batches.filter((b) => b.identifier && !disabledSet.has(b.identifier));

  const toggle = (identifier) => {
    if (disabledSet.has(identifier)) return;
    const exists = selectedKeys.includes(identifier);
    onChange(exists ? selectedKeys.filter((k) => k !== identifier) : [...selectedKeys, identifier]);
  };

  const selectAll = () => {
    onChange(selectableBatches.map((b) => b.identifier));
  };

  const clearAll = () => {
    onChange([]);
  };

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
              const isDisabled = disabledSet.has(batch.identifier);
              const courseList = (batch.courses || []).map((c) => c.title).join(', ');
              return (
                <label
                  key={batch._id || batch.identifier}
                  className={`flex items-start gap-2.5 px-3 py-2.5 text-xs transition ${
                    isDisabled
                      ? 'cursor-not-allowed bg-ink-50/60 opacity-60'
                      : `cursor-pointer hover:bg-ink-50 ${checked ? 'bg-primary-50/40' : ''}`
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={isDisabled}
                    onChange={() => toggle(batch.identifier)}
                    className="mt-0.5 h-3.5 w-3.5 rounded border-ink-300 text-primary-600 focus:ring-primary-500/30 disabled:opacity-50"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-ink-900">{batch.name}</span>
                      {isDisabled ? (
                        <span className="shrink-0 text-[10.5px] font-medium text-primary-700">
                          {disabledReason}
                        </span>
                      ) : typeof batch.eligibleLearnerCount === 'number' ? (
                        <span className="shrink-0 text-[11px] text-ink-500">
                          {batch.eligibleLearnerCount} learner{batch.eligibleLearnerCount === 1 ? '' : 's'}
                        </span>
                      ) : null}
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
  const [saving, setSaving] = useState(false);
  // On by default: a new event is exactly what learners want to hear about.
  const [notifyStudents, setNotifyStudents] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [open, setOpen] = useState(false);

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

  const setTargetBatches = (nextBatches) => {
    setForm((prev) => ({
      ...prev,
      targetBatches: nextBatches,
      // Keep non-eligible promo batches cleanly disjoint from explicitly selected event-access batches
      promoBatches: (prev.promoBatches || []).filter((id) => !nextBatches.includes(id)),
    }));
  };

  const setPromoBatches = (nextPromoBatches) => {
    setForm((prev) => ({
      ...prev,
      promoBatches: nextPromoBatches,
    }));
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
    setNotifyStudents(true);
    setError('');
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
    setOpen(true);
    setError('');
    setNotice('');
    setNotifyStudents(event.published === false);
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
      targetBatches: savedList,
      promoBatches: savedPromoList,
      thumbnailUrl: event.thumbnailUrl || '',
      published: event.published !== false,
    });
  };

  const handleSubmit = async (submitEvent) => {
    submitEvent.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');

    try {
      const selectedKeys = Array.isArray(form.targetBatches) ? form.targetBatches.filter(Boolean) : [];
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

      const payload = {
        ...form,
        // datetime-local gives a local-time string; new Date() reads it as
        // local and the API stores the correct instant.
        startsAt: form.startsAt ? new Date(form.startsAt).toISOString() : '',
        endsAt: form.endsAt ? new Date(form.endsAt).toISOString() : '',
        courseId: form.courseId || null,
        targetBatches: selectedKeys,
        packageIds: resolvedPackageIds,
        promoBatches: selectedPromoKeys,
        promoPackageIds: resolvedPromoPackageIds,
        targetBatch: selectedKeys.length === 1 ? selectedKeys[0] : '',
        packageId: resolvedPackageIds.length === 1 ? resolvedPackageIds[0] : null,
        notifyStudents,
      };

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
              ? `; sent upgrade notice to ${nr.promoInAppSent ?? nr.promoTargetedCount} non-eligible learner(s)` +
                (nr.promoEmailSent ? ` (${nr.promoEmailSent} email(s))` : '')
              : '';
          setNotice(
            `Event saved (${nr.audienceLabel || 'All eligible learners'}): notified ${nr.inAppSent ?? nr.targetedCount ?? 0} eligible learner(s)` +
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
    } finally {
      setSaving(false);
    }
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

  return (
    <section id="events" className="admin-card scroll-mt-20 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-100 px-5 py-4 sm:px-6">
        <div className="flex items-center gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-ink-900">Upcoming events</h2>
            <p className="mt-0.5 text-[12.5px] text-ink-500">
              Webinars, workshops and sessions shown to learners under Upcoming Events.
            </p>
          </div>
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
        <form onSubmit={handleSubmit} className="space-y-4 border-b border-ink-100 bg-surface-muted p-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Title" required value={form.title} onChange={set('title')} placeholder="e.g. Live SQL doubt-clearing session" />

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

            <Input label="Location / Venue" value={form.location} onChange={set('location')} placeholder="Online / Zoom / Bangalore Campus" />
            <Input label="Host (optional)" value={form.host} onChange={set('host')} placeholder="e.g. Vasanth Kumar" />

            <Input
              label="Joining link"
              value={form.joinUrl}
              onChange={set('joinUrl')}
              placeholder="https://meet.google.com/…"
              hint="Revealed to students 24 hours before the start time."
            />

            <Input
              label="Banner / Thumbnail URL (optional)"
              value={form.thumbnailUrl}
              onChange={set('thumbnailUrl')}
              placeholder="https://images.unsplash.com/…"
            />

            <div>
              <label className="field-label" htmlFor="event-course">
                Course (optional)
              </label>
              <select id="event-course" className="field-input" value={form.courseId} onChange={set('courseId')}>
                <option value="">All courses</option>
                {courses.map((course) => (
                  <option key={course._id} value={course._id}>
                    {course.title}
                  </option>
                ))}
              </select>
            </div>

            <BatchMultiSelectField
              id="event-batch-trigger"
              label="Target Audience / Batch (optional)"
              hint="Selected batches receive full event announcement & authorized join access."
              batches={batches}
              batchesLoading={batchesLoading}
              batchesError={batchesError}
              onRetry={loadAudiences}
              selectedKeys={form.targetBatches}
              fallbackMap={editingBatchFallback}
              defaultLabel="All batches / packages"
              onChange={setTargetBatches}
            />

            <BatchMultiSelectField
              id="event-promo-batch-trigger"
              label="Notify Non-Eligible Batches (optional)"
              hint="Selected batches receive a separate upgrade notice without the meeting link."
              batches={batches}
              batchesLoading={batchesLoading}
              batchesError={batchesError}
              onRetry={loadAudiences}
              selectedKeys={form.promoBatches}
              fallbackMap={editingPromoFallback}
              defaultLabel="None (do not notify non-eligible batches)"
              disabledKeys={form.targetBatches}
              disabledReason="Receives event access"
              onChange={setPromoBatches}
            />
          </div>

          {(form.targetBatches.length > 0 || form.promoBatches.length > 0 || form.courseId) && (
            <p className="text-[12px] text-ink-500">
              {(() => {
                const selectedBatchLabels = form.targetBatches.map(
                  (key) => batches.find((b) => b.identifier === key)?.name || editingBatchFallback[key]?.name || key
                );
                const selectedPromoLabels = form.promoBatches.map(
                  (key) => batches.find((b) => b.identifier === key)?.name || editingPromoFallback[key]?.name || key
                );
                const selectedCourse = courses.find((c) => c._id === form.courseId);
                let accessText = 'Targets all eligible learners';
                if (selectedBatchLabels.length > 0 && selectedCourse) {
                  accessText = `Event access: ${selectedBatchLabels.join(' + ')} ∩ "${selectedCourse.title}"`;
                } else if (selectedBatchLabels.length > 0) {
                  accessText = `Event access: ${selectedBatchLabels.join(', ')}`;
                } else if (selectedCourse) {
                  accessText = `Event access: enrolled in "${selectedCourse.title}"`;
                }
                const promoText =
                  selectedPromoLabels.length > 0
                    ? ` · Informational upgrade notice: ${selectedPromoLabels.join(', ')} (eligible learners excluded automatically).`
                    : '.';
                return `${accessText}${promoText}`;
              })()}
            </p>
          )}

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
              placeholder="One line shown on the event card."
            />
          </div>

          <RichTextEditor
            label="Details (formatted)"
            value={form.descriptionHtml}
            onChange={(html) => setForm((prev) => ({ ...prev, descriptionHtml: html }))}
            placeholder="Agenda, what to prepare, who it is for…"
            minHeight="9rem"
          />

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
                Notify learners {editingId ? 'about updates' : ''}
              </label>
            </div>

            <Button type="submit" size="sm" loading={saving} disabled={saving}>
              <Save className="h-4 w-4" aria-hidden="true" />
              {editingId ? 'Save changes' : 'Create event'}
            </Button>
          </div>
        </form>
      )}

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
                  </div>
                  <p className="mt-0.5 text-xs text-ink-500">
                    {TYPES.find((t) => t.value === event.type)?.label || 'Event'} ·{' '}
                    {starts.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
                    {hasValidEnd ? ` – ${ends.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : ''}
                    {event.location ? ` · ${event.location}` : ''}
                    {!(Array.isArray(event.targetBatchNames) && event.targetBatchNames.length > 0) &&
                    !event.targetBatchName &&
                    !event.packageId?.name &&
                    !event.courseId?.title
                      ? ' · All eligible learners'
                      : ''}
                    {event.notificationDelivery?.targetedCount > 0
                      ? ` · Notified ${event.notificationDelivery.inAppSent ?? event.notificationDelivery.targetedCount} learner(s)` +
                        (event.notificationDelivery.emailSent > 0
                          ? ` (${event.notificationDelivery.emailSent} email${
                              event.notificationDelivery.emailSent === 1 ? '' : 's'
                            })`
                          : '')
                      : ''}
                    {event.notificationDelivery?.promoTargetedCount > 0
                      ? ` · Upgrade notice: ${
                          event.notificationDelivery.promoInAppSent ?? event.notificationDelivery.promoTargetedCount
                        } learner(s)` +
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
