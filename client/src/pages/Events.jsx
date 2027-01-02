import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  Lock,
  MapPin,
  Presentation,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  UploadCloud,
  User as UserIcon,
  Video,
  X,
} from 'lucide-react';
import {
  bookPlacementSlot,
  getEvent,
  getEvents,
  getPlacementSlotStatus,
  joinEvent,
  toErrorMessage,
} from '../api/client';
import { usePageMeta } from '../components/layout/DashboardLayout.jsx';
import { useNotifications } from '../context/NotificationContext.jsx';
import Badge from '../components/common/Badge.jsx';
import Button from '../components/common/Button.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import Modal from '../components/common/Modal.jsx';
import ProgressBar from '../components/common/ProgressBar.jsx';
import RichText from '../components/common/RichText.jsx';
import Skeleton from '../components/common/Skeleton.jsx';
import Tabs from '../components/common/Tabs.jsx';
import { ErrorState } from '../components/States.jsx';
import { hasRichText } from '../utils/sanitize.js';

const TYPES = {
  webinar: { label: 'Webinar', icon: Video, tone: 'primary' },
  workshop: { label: 'Workshop', icon: Presentation, tone: 'success' },
  program: { label: 'Program', icon: CalendarDays, tone: 'warning' },
  placement: { label: 'Placement', icon: UserIcon, tone: 'neutral' },
  other: { label: 'Event', icon: CalendarClock, tone: 'neutral' },
};

const SCOPES = [
  { value: 'all', label: 'All Events' },
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'ongoing', label: 'Ongoing' },
  { value: 'past', label: 'Past Events' },
  { value: 'placement', label: 'Placement Drive' },
];

const MODES = {
  online: { label: 'Online', icon: Video, color: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  offline: { label: 'In-Person / Offline', icon: MapPin, color: 'bg-amber-50 text-amber-700 border-amber-200' },
  hybrid: { label: 'Hybrid', icon: Sparkles, color: 'bg-purple-50 text-purple-700 border-purple-200' },
};

const PLACEMENT_TRACKS = ['SQL', 'Python', 'Data Science'];
const IST_TZ = 'Asia/Kolkata';
const dateFormat = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: IST_TZ };
const timeFormat = { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: IST_TZ };

/**
 * Authoritative timestamp-based event lifecycle calculation.
 * Never classifies an event as ongoing when endsAt is missing or has passed.
 */
function computeEventStatus(event, nowMs = Date.now()) {
  const startsMs = event?.startsAt ? new Date(event.startsAt).getTime() : NaN;
  const endsMs = event?.endsAt ? new Date(event.endsAt).getTime() : NaN;
  if (!Number.isFinite(startsMs)) return 'past';
  if (nowMs < startsMs) return 'upcoming';
  if (Number.isFinite(endsMs) && endsMs > startsMs) {
    return nowMs < endsMs ? 'ongoing' : 'past';
  }
  return 'past';
}

function isPlacementEvent(event) {
  return Boolean(event?.showInPlacementTab || event?.isPlacementWorkshop || event?.type === 'placement');
}

function requiresPlacementSlot(event) {
  return Boolean(
    event?.requiresSlotBooking ||
      event?.isPlacementWorkshop ||
      String(event?.type || '').toLowerCase() === 'placement'
  );
}

function isMultiDaySpan(starts, ends) {
  if (!ends) return false;
  const startDay = starts.toLocaleDateString('en-CA', { timeZone: IST_TZ });
  const endDay = ends.toLocaleDateString('en-CA', { timeZone: IST_TZ });
  return startDay !== endDay;
}

function formatEventSchedule(starts, ends) {
  if (isMultiDaySpan(starts, ends)) {
    return `${starts.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: IST_TZ,
    })} – ${ends.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: IST_TZ,
    })}`;
  }
  const timeRange = ends
    ? `${starts.toLocaleTimeString('en-IN', timeFormat)} – ${ends.toLocaleTimeString('en-IN', timeFormat)}`
    : starts.toLocaleTimeString('en-IN', timeFormat);
  return `${starts.toLocaleDateString('en-GB', dateFormat)} · ${timeRange} IST`;
}

function StatusBadge({ status }) {
  if (status === 'ongoing') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider text-emerald-800">
        <Radio className="h-3 w-3 animate-pulse text-emerald-600" />
        LIVE NOW
      </span>
    );
  }
  if (status === 'upcoming') {
    return <Badge tone="primary">Upcoming</Badge>;
  }
  return (
    <Badge tone="neutral" icon={CheckCircle2}>
      Completed / Past Event
    </Badge>
  );
}

/** "in 3 days" / "tomorrow" / "today" — how soon this is. */
function countdown(startsAt, nowMs = Date.now()) {
  const ms = new Date(startsAt).getTime() - nowMs;
  if (ms < 0) return null;

  const days = Math.floor(ms / 86400000);
  if (days === 0) {
    const hours = Math.floor(ms / 3600000);
    return hours <= 1 ? 'starting soon' : `in ${hours} hours`;
  }
  if (days === 1) return 'tomorrow';
  if (days < 14) return `in ${days} days`;
  return null;
}

/**
 * "Book Your Slot" modal displaying real LMS SQL, Python, and Data Science
 * task completion & enforcing mentor-allocated task eligibility.
 */
function PlacementSlotModal({
  event,
  open,
  onClose,
  onSlotBooked,
  onJoin,
  joiningId,
  nowMs,
}) {
  const [slotStatus, setSlotStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const eventId = event?._id || event?.id;

  const loadSlotStatus = useCallback(async () => {
    if (!eventId) return;
    setLoading(true);
    setError('');
    try {
      const data = await getPlacementSlotStatus(eventId);
      setSlotStatus(data);
    } catch (err) {
      setError(toErrorMessage(err, 'Unable to load your task eligibility status.'));
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => {
    if (!open || !eventId) return undefined;
    loadSlotStatus();

    // Auto-refresh progress when returning from LMS Task Submission (/tasks)
    const onFocus = () => loadSlotStatus();
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') loadSlotStatus();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [open, eventId, loadSlotStatus]);

  const handleConfirmSlot = async () => {
    if (!eventId) return;
    setSubmitting(true);
    setError('');
    try {
      const booked = await bookPlacementSlot(eventId);
      setSlotStatus(booked);
      onSlotBooked?.(eventId, booked);
    } catch (err) {
      setError(toErrorMessage(err, 'Could not confirm your placement slot.'));
      if (err?.response?.data?.taskProgress) {
        setSlotStatus((prev) => ({
          ...(prev || {}),
          booked: false,
          taskProgress: err.response.data.taskProgress,
        }));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const progress = slotStatus?.taskProgress;
  const eligibilityStatus = progress?.eligibilityStatus || 'no_tasks_allocated';
  const isBooked = Boolean(slotStatus?.booked || event?.slotBooked);
  const isOngoing = event ? computeEventStatus(event, nowMs) === 'ongoing' : false;

  return (
    <Modal
      open={open}
      onClose={onClose}
      fixedLayout
      panelClassName="max-w-2xl"
      title="Book Your Placement Slot"
      description={event?.title || 'DATA ANALYTICS & DATA SCIENCE – PLACEMENT DRIVE!'}
      headerExtra={
        <Button type="button" size="sm" variant="secondary" onClick={loadSlotStatus} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </Button>
      }
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button type="button" variant="secondary" onClick={onClose}>
            Close
          </Button>

          <div className="flex flex-wrap items-center gap-2.5">
            {!loading && (
              <Button
                to="/tasks"
                size="sm"
                variant={!isBooked && eligibilityStatus === 'tasks_pending' ? 'primary' : 'soft'}
              >
                <UploadCloud className="h-4 w-4" aria-hidden="true" />
                Submit Tasks
              </Button>
            )}

            {!loading && isBooked ? (
              <>
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-700">
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  Slot Booked ✓
                </span>
                {isOngoing && event?.joinUrl && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => onJoin?.(event)}
                    loading={joiningId === eventId}
                  >
                    Join Drive
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                )}
              </>
            ) : !loading && eligibilityStatus === 'tasks_pending' ? (
              <Button type="button" size="sm" variant="secondary" disabled aria-disabled="true">
                <CalendarCheck className="h-4 w-4" aria-hidden="true" />
                Confirm My Slot
              </Button>
            ) : !loading && eligibilityStatus === 'no_tasks_allocated' ? (
              <Button type="button" size="sm" variant="secondary" disabled aria-disabled="true">
                Contact your mentor
              </Button>
            ) : !loading && eligibilityStatus === 'eligible' ? (
              <Button
                type="button"
                size="sm"
                variant="primary"
                loading={submitting}
                disabled={submitting}
                onClick={handleConfirmSlot}
              >
                <CalendarCheck className="h-4 w-4" aria-hidden="true" />
                Confirm My Slot
              </Button>
            ) : null}
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Required Placement Instructions */}
        <div className="rounded-xl border border-primary-100 bg-primary-50/60 p-4 text-sm leading-relaxed text-ink-800 space-y-1.5">
          <p>
            To participate in the upcoming placement drive, ensure you have completed all SQL, Python, and Data
            Science tasks allocated by your mentor.
          </p>
          <p>Update all your completed notebooks in the LMS Tasks Section.</p>
          <p className="font-medium text-ink-900">Verify that your submissions are up to date.</p>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-ink-500">
            <Loader2 className="h-5 w-5 animate-spin text-primary-600" />
            Checking your SQL, Python, and Data Science task progress...
          </div>
        ) : progress ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-ink-500">
                Your Mentor-Allocated Task Progress
              </h4>
              <span className="text-xs font-semibold tabular-nums text-ink-700">
                {progress.totalCompleted} / {progress.totalAllocated} completed
              </span>
            </div>

            <div className="space-y-3">
              {PLACEMENT_TRACKS.map((trackName) => {
                const track = progress.tracks?.[trackName] || {
                  domain: trackName,
                  completed: 0,
                  total: 0,
                  pendingTasks: [],
                };
                const pct = track.total > 0 ? Math.round((track.completed / track.total) * 100) : 0;
                const isDone = track.total > 0 && track.pendingTasks.length === 0;
                const taskSubjectUrl = `/tasks?domain=${encodeURIComponent(trackName)}`;

                return (
                  <Link
                    key={trackName}
                    to={taskSubjectUrl}
                    className="group block rounded-xl border border-ink-200 bg-white p-4 transition hover:border-primary-300 hover:bg-primary-50/20 hover:shadow-xs focus:outline-none focus:ring-2 focus:ring-primary-500/30"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-ink-900 group-hover:text-primary-700">
                          {trackName}
                        </span>
                        {track.total === 0 ? (
                          <Badge tone="neutral">No tasks allocated</Badge>
                        ) : isDone ? (
                          <Badge tone="success" icon={CheckCircle2}>
                            All submitted
                          </Badge>
                        ) : (
                          <Badge tone="warning">
                            {track.pendingTasks.length} pending
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold tabular-nums text-ink-700">
                          {track.completed} / {track.total}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary-600 group-hover:text-primary-700">
                          <span>Submit</span>
                          <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                        </span>
                      </div>
                    </div>

                    <div className="mt-2.5">
                      <ProgressBar
                        value={pct}
                        tone={isDone ? 'success' : 'primary'}
                        label={`${trackName} progress`}
                      />
                    </div>

                    {track.pendingTasks.length > 0 && (
                      <div className="mt-3 rounded-lg border border-amber-200/80 bg-amber-50/50 px-3 py-2">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-800">
                          Pending Tasks
                        </p>
                        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-amber-950">
                          {track.pendingTasks.map((task) => (
                            <li key={task.id}>
                              {task.title}
                              {task.status === 'needs_revision' ? ' (Needs revision — resubmit in Tasks)' : ''}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </Link>
                );
              })}
            </div>

            {/* Eligibility Result Banner */}
            {isBooked && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-900">
                <p className="flex items-center gap-1.5 font-bold text-emerald-800">
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  Slot Booked ✓
                </p>
                <p className="mt-1 leading-relaxed">
                  Your placement drive slot is confirmed
                  {slotStatus?.bookedAt
                    ? ` (${new Date(slotStatus.bookedAt).toLocaleString('en-IN', {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })})`
                    : ''}
                  . You are cleared to attend once the drive link becomes active.
                </p>
              </div>
            )}

            {!progress.hasAllocatedTasks ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
                <p className="font-bold">No tasks allocated yet. Please contact your mentor.</p>
                <p className="mt-1 leading-relaxed text-amber-900">
                  SQL, Python, and Data Science tasks must be assigned by your mentor before task progress can be verified.
                </p>
              </div>
            ) : !isBooked && eligibilityStatus === 'tasks_pending' ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
                <p className="font-bold">Slot booking disabled until all tasks are submitted</p>
                <p className="mt-1 leading-relaxed text-amber-900">
                  You still have {progress.totalPending} pending task{progress.totalPending === 1 ? '' : 's'}. Click{' '}
                  <strong>Submit Tasks</strong> or choose a subject card above to open the LMS Task Submission page, then
                  return here to see your updated progress.
                </p>
              </div>
            ) : !isBooked && eligibilityStatus === 'eligible' ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-900">
                <p className="font-bold text-emerald-800">All allocated tasks verified!</p>
                <p className="mt-1 leading-relaxed">
                  Book your placement drive slot using the button below.
                </p>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

function AccessRequiredModal({ event, open, onClose }) {
  if (!event) return null;

  const subject = `Upgrade request: ${event.title || 'Live Event'}`;
  const raiseTicketUrl = `/raise-ticket?subject=${encodeURIComponent(subject)}`;

  return (
    <Modal
      open={open}
      onClose={onClose}
      panelClassName="max-w-md p-6"
      title="Access Required"
      label="Access Required"
    >
      <div className="space-y-5">
        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50/75 p-4 text-sm leading-relaxed text-amber-950">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-amber-100 text-amber-700">
            <Lock className="h-4.5 w-4.5" aria-hidden="true" />
          </div>
          <p>
            You do not have access to this live event. Please contact our team on Monday to upgrade your plan and get access to upcoming events.
          </p>
        </div>

        <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" onClick={onClose} className="w-full sm:w-auto">
            Close
          </Button>
          <Button to={raiseTicketUrl} variant="primary" className="w-full sm:w-auto">
            Contact Team
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function EventDetailsModal({
  event,
  nowMs,
  onClose,
  onJoin,
  onGetAccess,
  onOpenSlotModal,
  joiningId,
  joinError,
}) {
  if (!event) return null;

  const starts = new Date(event.startsAt);
  const ends = event.endsAt ? new Date(event.endsAt) : null;
  const eventStatus = computeEventStatus(event, nowMs);
  const isOngoing = eventStatus === 'ongoing';
  const isPast = eventStatus === 'past';
  const hasEventAccess = event.hasAccess !== false;
  const needsSlot = requiresPlacementSlot(event);
  const slotBooked = Boolean(event.slotBooked);

  const { label: typeLabel, icon: TypeIcon, tone } = TYPES[event.type] || TYPES.other;
  const modeKey = (event.mode || 'online').toLowerCase();
  const modeInfo = MODES[modeKey] || MODES.online;
  const ModeIcon = modeInfo.icon;

  const scheduleText = formatEventSchedule(starts, ends);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 bg-ink-900/60 backdrop-blur-sm"
      />

      <motion.div
        role="dialog"
        aria-modal="true"
        initial={{ opacity: 0, scale: 0.95, y: 16 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 16 }}
        className="relative z-10 max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl sm:p-8"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close dialog"
          className="absolute right-4 top-4 rounded-lg p-2 text-ink-400 transition hover:bg-ink-100 hover:text-ink-700"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex flex-wrap items-center gap-2 pr-8">
          <StatusBadge status={eventStatus} />
          <Badge tone={tone} icon={TypeIcon}>
            {typeLabel}
          </Badge>
          {event.isPlacementWorkshop && <Badge tone="primary">Placement Workshop</Badge>}
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${modeInfo.color}`}
          >
            <ModeIcon className="h-3 w-3" />
            {modeInfo.label}
          </span>
        </div>

        <h2 className="mt-3 text-xl font-bold leading-snug text-ink-900 sm:text-2xl">{event.title}</h2>

        {event.summary && (
          <p className="mt-2 text-sm font-medium leading-relaxed text-ink-600">{event.summary}</p>
        )}

        <div className="mt-5 grid gap-3 rounded-xl border border-ink-100 bg-surface-muted p-4 text-xs sm:grid-cols-2">
          <div className="flex items-center gap-2.5 text-ink-700">
            <Calendar className="h-4 w-4 shrink-0 text-primary-600" />
            <span>
              <strong>Schedule:</strong> {scheduleText}
            </span>
          </div>

          {event.location && (
            <div className="flex items-center gap-2.5 text-ink-700">
              <MapPin className="h-4 w-4 shrink-0 text-primary-600" />
              <span>
                <strong>Venue/Location:</strong> {event.location}
              </span>
            </div>
          )}

          {event.host && (
            <div className="flex items-center gap-2.5 text-ink-700">
              <UserIcon className="h-4 w-4 shrink-0 text-primary-600" />
              <span>
                <strong>Mentor / Host:</strong> {event.host}
              </span>
            </div>
          )}
        </div>

        {hasRichText(event.descriptionHtml) && (
          <div className="mt-6 border-t border-ink-100 pt-5">
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-400">
              Event Details &amp; Agenda
            </h4>
            <RichText html={event.descriptionHtml} className="text-sm leading-relaxed" />
          </div>
        )}

        {!hasEventAccess && !isPast && (
          <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-900">
            <div className="flex items-start gap-2.5">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <div>
                <p className="font-semibold">Access Required</p>
                <p className="mt-1 leading-relaxed text-amber-800">
                  You do not have access to this live event. Please contact our team on Monday to upgrade your plan and get access to upcoming events.
                </p>
              </div>
            </div>
          </div>
        )}

        {joinError && (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
            {joinError}
          </div>
        )}

        <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-ink-100 pt-5">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>

          <div className="flex flex-wrap items-center gap-2.5">
            {!hasEventAccess && !isPast ? (
              <Button type="button" variant="primary" onClick={() => onGetAccess?.(event)}>
                Get Access
              </Button>
            ) : isPast ? (
              <Button variant="secondary" disabled aria-disabled="true">
                Session Ended
              </Button>
            ) : needsSlot ? (
              <>
                {slotBooked ? (
                  <>
                    <button
                      type="button"
                      onClick={() => onOpenSlotModal(event)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-700 transition hover:bg-emerald-100"
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      Slot Booked ✓
                    </button>
                    {isOngoing && event.joinUrl ? (
                      <Button
                        type="button"
                        onClick={() => onJoin(event)}
                        loading={joiningId === (event._id || event.id)}
                        variant="primary"
                      >
                        Join Session Now
                        <ExternalLink className="ml-1 h-4 w-4" />
                      </Button>
                    ) : event.joinUrlAvailableAt ? (
                      <span className="text-xs font-medium text-ink-500">
                        Joining link opens on{' '}
                        {new Date(event.joinUrlAvailableAt).toLocaleDateString('en-GB', {
                          day: 'numeric',
                          month: 'short',
                        })}
                      </span>
                    ) : null}
                  </>
                ) : (
                  <Button type="button" variant="primary" onClick={() => onOpenSlotModal(event)}>
                    <CalendarCheck className="h-4 w-4" aria-hidden="true" />
                    Book Your Slot
                  </Button>
                )}
              </>
            ) : isOngoing && event.joinUrl ? (
              <Button
                type="button"
                onClick={() => onJoin(event)}
                loading={joiningId === (event._id || event.id)}
                variant="primary"
                className="bg-primary-600 font-semibold text-white shadow-md"
              >
                Join Session Now
                <ExternalLink className="ml-1 h-4 w-4" />
              </Button>
            ) : event.joinUrlAvailableAt ? (
              <span className="text-xs font-medium text-ink-500">
                Joining link opens on{' '}
                {new Date(event.joinUrlAvailableAt).toLocaleDateString('en-GB', {
                  day: 'numeric',
                  month: 'short',
                })}
              </span>
            ) : (
              <span className="text-xs font-medium text-ink-500">
                Joining link activates when the session begins
              </span>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
}

function EventCard({
  event,
  nowMs,
  onOpenModal,
  onOpenSlotModal,
  onJoin,
  onGetAccess,
  joiningId,
  isUnread,
}) {
  const { label, icon: Icon, tone } = TYPES[event.type] || TYPES.other;
  const starts = new Date(event.startsAt);
  const ends = event.endsAt ? new Date(event.endsAt) : null;
  const eventStatus = computeEventStatus(event, nowMs);
  const isOngoing = eventStatus === 'ongoing';
  const isPast = eventStatus === 'past';
  const hasEventAccess = event.hasAccess !== false;
  const needsSlot = requiresPlacementSlot(event);
  const slotBooked = Boolean(event.slotBooked);
  const soon = eventStatus === 'upcoming' ? countdown(event.startsAt, nowMs) : null;

  const modeKey = (event.mode || 'online').toLowerCase();
  const modeInfo = MODES[modeKey] || MODES.online;
  const ModeIcon = modeInfo.icon;

  const scheduleText = formatEventSchedule(starts, ends);
  const isRecent =
    !isPast && nowMs - new Date(event.createdAt || event.startsAt).getTime() < 3 * 24 * 60 * 60 * 1000;

  return (
    <article
      className={`card flex h-full flex-col p-5 transition hover:shadow-md ${
        isUnread ? 'bg-amber-50/10 ring-2 ring-amber-400/80' : ''
      }`}
    >
      {/* Top Row: Date block + badges */}
      <div className="flex items-start gap-3.5">
        <div className="flex w-14 shrink-0 flex-col items-center rounded-xl border border-primary-100 bg-primary-50/70 px-2 py-2 text-center">
          <span className="text-[10px] font-bold uppercase tracking-wider text-primary-600">
            {starts.toLocaleDateString('en-GB', { month: 'short', timeZone: IST_TZ })}
          </span>
          <span className="mt-0.5 text-xl font-bold leading-none tabular-nums text-ink-900">
            {starts.toLocaleDateString('en-GB', { day: 'numeric', timeZone: IST_TZ })}
          </span>
          <span className="mt-0.5 text-[10px] font-medium text-ink-500">
            {starts.toLocaleDateString('en-GB', { weekday: 'short', timeZone: IST_TZ })}
          </span>
        </div>

        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <StatusBadge status={eventStatus} />

          {(isUnread || isRecent) && (
            <span className="rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white shadow-xs">
              NEW
            </span>
          )}

          <Badge tone={tone} icon={Icon}>
            {label}
          </Badge>

          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${modeInfo.color}`}
          >
            <ModeIcon className="h-3 w-3" />
            {modeInfo.label}
          </span>

          {soon && <Badge tone="warning">{soon}</Badge>}
        </div>
      </div>

      {/* Middle Body */}
      <div className="mt-4 flex flex-1 flex-col">
        <h3 className="text-base font-semibold leading-snug text-ink-900">{event.title}</h3>

        {event.summary && (
          <p className="mt-1.5 line-clamp-3 text-[13px] leading-relaxed text-ink-600">{event.summary}</p>
        )}

        <div className="mt-3 space-y-1.5 text-xs text-ink-500">
          <div className="flex items-start gap-1.5">
            <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-400" aria-hidden="true" />
            <span>{scheduleText}</span>
          </div>
          {event.location && (
            <div className="flex items-start gap-1.5">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-400" aria-hidden="true" />
              <span className="line-clamp-1">{event.location}</span>
            </div>
          )}
          {event.host && (
            <div className="flex items-start gap-1.5">
              <UserIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-400" aria-hidden="true" />
              <span className="line-clamp-1">Mentor: {event.host}</span>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Action Row — aligned at the bottom across every card */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-ink-100 pt-4">
        <Button size="sm" variant="secondary" onClick={() => onOpenModal(event)}>
          View Details
        </Button>

        {!hasEventAccess && !isPast ? (
          <Button type="button" size="sm" variant="primary" onClick={() => onGetAccess?.(event)}>
            Get Access
          </Button>
        ) : isPast ? (
          <Button size="sm" variant="secondary" disabled aria-disabled="true">
            Session Ended
          </Button>
        ) : needsSlot ? (
          slotBooked ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenSlotModal(event)}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100"
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                Slot Booked ✓
              </button>
              {isOngoing && event.joinUrl && (
                <Button
                  type="button"
                  onClick={() => onJoin(event)}
                  loading={joiningId === (event._id || event.id)}
                  size="sm"
                  variant="primary"
                >
                  Join
                  <ExternalLink className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              )}
            </div>
          ) : (
            <Button type="button" size="sm" variant="primary" onClick={() => onOpenSlotModal(event)}>
              <CalendarCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Book Your Slot
            </Button>
          )
        ) : isOngoing && event.joinUrl ? (
          <Button
            type="button"
            onClick={() => onJoin(event)}
            loading={joiningId === (event._id || event.id)}
            size="sm"
            variant="primary"
          >
            Join
            <ExternalLink className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        ) : event.joinUrlAvailableAt ? (
          <p className="text-[11px] font-medium text-ink-500">
            Link opens{' '}
            {new Date(event.joinUrlAvailableAt).toLocaleDateString('en-GB', {
              day: 'numeric',
              month: 'short',
            })}
          </p>
        ) : null}
      </div>
    </article>
  );
}

export default function Events() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab');
  const [scope, setScope] = useState(
    SCOPES.some((s) => s.value === initialTab) ? initialTab : 'all'
  );
  const [typeFilter, setTypeFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [events, setEvents] = useState([]);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState('');
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [slotModalEvent, setSlotModalEvent] = useState(null);
  const [accessRequiredEvent, setAccessRequiredEvent] = useState(null);
  const [joiningId, setJoiningId] = useState('');
  const [joinError, setJoinError] = useState('');

  const { notifications, markRead } = useNotifications();

  usePageMeta('Upcoming Events', 'Webinars, workshops and scheduled programmes.');

  const eventIdParam = searchParams.get('id');
  const initialSlotParamRef = useRef(searchParams.get('slot'));

  const openSlotModal = useCallback(
    (evt) => {
      const evtId = evt?._id || evt?.id;
      setSlotModalEvent(evt);
      if (evtId) {
        const next = new URLSearchParams(searchParams);
        next.set('slot', evtId);
        setSearchParams(next, { replace: true });
      }
    },
    [searchParams, setSearchParams]
  );

  const closeSlotModal = useCallback(() => {
    setSlotModalEvent(null);
    initialSlotParamRef.current = null;
    if (searchParams.get('slot')) {
      const next = new URLSearchParams(searchParams);
      next.delete('slot');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  // Tick every 30s so status badges and Join availability transition automatically over time.
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);

  const openAccessRequiredModal = useCallback((evt) => {
    setJoinError('');
    setSelectedEvent(null);
    setSlotModalEvent(null);
    setAccessRequiredEvent(evt || { title: 'Live Event' });
  }, []);

  const closeAccessRequiredModal = useCallback(() => {
    setAccessRequiredEvent(null);
    if (searchParams.get('id')) {
      const next = new URLSearchParams(searchParams);
      next.delete('id');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const handleOpenModal = useCallback(
    (evt) => {
      setJoinError('');
      setSelectedEvent(evt);
      const matchingNotifs = notifications.filter(
        (n) => n.type === 'event' && !n.read && (n.link?.includes(evt._id) || n.message?.includes(evt.title))
      );
      for (const notif of matchingNotifs) {
        markRead(notif.id);
      }
    },
    [notifications, markRead]
  );

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');

    const params = {};
    if (typeFilter) params.type = typeFilter;
    if (searchQuery.trim()) params.search = searchQuery.trim();

    const handleDirectEvent = (item) => {
      if (!item) return;
      const itemStatus = computeEventStatus(item);
      if (item.hasAccess === false && itemStatus !== 'past') {
        openAccessRequiredModal(item);
      } else {
        handleOpenModal(item);
      }
    };

    getEvents(scope, params)
      .then((data) => {
        if (cancelled) return;
        setEvents(data);
        setStatus('ready');

        if (eventIdParam) {
          const target = data.find((e) => e._id === eventIdParam || e.id === eventIdParam);
          if (target) {
            handleDirectEvent(target);
          } else {
            getEvent(eventIdParam)
              .then((item) => {
                if (!cancelled && item) handleDirectEvent(item);
              })
              .catch(() => {});
          }
        }
        const pendingSlotId = initialSlotParamRef.current;
        if (pendingSlotId) {
          initialSlotParamRef.current = null;
          const slotTarget = data.find((e) => e._id === pendingSlotId || e.id === pendingSlotId);
          if (slotTarget) {
            const slotStatus = computeEventStatus(slotTarget);
            if (slotTarget.hasAccess === false && slotStatus !== 'past') {
              openAccessRequiredModal(slotTarget);
            } else {
              setSlotModalEvent(slotTarget);
            }
          } else {
            getEvent(pendingSlotId)
              .then((item) => {
                if (!cancelled && item) {
                  const slotStatus = computeEventStatus(item);
                  if (item.hasAccess === false && slotStatus !== 'past') {
                    openAccessRequiredModal(item);
                  } else {
                    setSlotModalEvent(item);
                  }
                }
              })
              .catch(() => {});
          }
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(toErrorMessage(err));
        setStatus('error');
      });

    return () => {
      cancelled = true;
    };
  }, [scope, typeFilter, searchQuery, eventIdParam, handleOpenModal, openAccessRequiredModal]);

  const handleJoin = async (evt) => {
    const evtId = evt?._id || evt?.id;
    if (!evtId) return;
    if (evt?.hasAccess === false) {
      openAccessRequiredModal(evt);
      return;
    }
    setJoinError('');
    setJoiningId(evtId);
    try {
      const res = await joinEvent(evtId);
      if (res?.joinUrl) {
        window.open(res.joinUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      const code = err?.response?.data?.code;
      const requiresUpgrade = Boolean(err?.response?.data?.requiresUpgrade);
      if (err?.response?.status === 403 && (code === 'EVENT_ACCESS_DENIED' || requiresUpgrade)) {
        openAccessRequiredModal(evt);
        return;
      }
      setJoinError(toErrorMessage(err, 'Unable to open joining link for this event.'));
    } finally {
      setJoiningId('');
    }
  };

  const handleSlotBooked = (bookedEventId, bookingInfo) => {
    setEvents((prev) =>
      prev.map((ev) =>
        String(ev._id || ev.id) === String(bookedEventId)
          ? { ...ev, slotBooked: true, slotBookedAt: bookingInfo?.bookedAt || new Date().toISOString() }
          : ev
      )
    );
    setSelectedEvent((prev) =>
      prev && String(prev._id || prev.id) === String(bookedEventId)
        ? { ...prev, slotBooked: true, slotBookedAt: bookingInfo?.bookedAt || new Date().toISOString() }
        : prev
    );
    setSlotModalEvent((prev) =>
      prev && String(prev._id || prev.id) === String(bookedEventId)
        ? { ...prev, slotBooked: true, slotBookedAt: bookingInfo?.bookedAt || new Date().toISOString() }
        : prev
    );
  };

  const handleCloseModal = () => {
    setSelectedEvent(null);
    setJoinError('');
    if (searchParams.get('id')) {
      const next = new URLSearchParams(searchParams);
      next.delete('id');
      setSearchParams(next, { replace: true });
    }
  };

  /**
   * Re-evaluate active scope dynamically on `nowMs` too so an event crossing
   * its start/end boundary transitions live without stale results, sorted nearest date first.
   */
  const scopedEvents = useMemo(() => {
    const filtered = events.filter((event) => {
      if (scope === 'all') return true;
      if (scope === 'placement') return isPlacementEvent(event);
      return computeEventStatus(event, nowMs) === scope;
    });

    return filtered.slice().sort((a, b) => {
      const aStatus = computeEventStatus(a, nowMs);
      const bStatus = computeEventStatus(b, nowMs);
      const aPast = aStatus === 'past';
      const bPast = bStatus === 'past';
      if (aPast !== bPast) return aPast ? 1 : -1;

      const aStart = new Date(a.startsAt).getTime();
      const bStart = new Date(b.startsAt).getTime();
      return aPast ? bStart - aStart : aStart - bStart;
    });
  }, [events, scope, nowMs]);

  /** Grouped under a month heading (in IST) so cards scan chronologically. */
  const grouped = useMemo(() => {
    const buckets = new Map();
    for (const event of scopedEvents) {
      const key = new Date(event.startsAt).toLocaleDateString('en-GB', {
        month: 'long',
        year: 'numeric',
        timeZone: IST_TZ,
      });
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(event);
    }
    return [...buckets.entries()];
  }, [scopedEvents]);

  if (status === 'error') return <ErrorState message={error} />;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-ink-900">Upcoming Events &amp; Sessions</h2>
        <p className="mt-1 text-sm text-ink-500">
          Webinars, workshops, placement drives and scheduled programmes.
        </p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs tabs={SCOPES} value={scope} onChange={setScope} />

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:w-56">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search events…"
              className="field-input w-full py-1.5 pl-9 text-sm"
            />
          </div>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="Filter events by category"
            className="field-input py-1.5 text-sm sm:w-36"
          >
            <option value="">All categories</option>
            {Object.entries(TYPES).map(([value, info]) => (
              <option key={value} value={value}>
                {info.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {status === 'loading' ? (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-64 rounded-card" />
          ))}
        </div>
      ) : scopedEvents.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title={
            scope === 'past'
              ? 'No past events'
              : scope === 'ongoing'
                ? 'No ongoing events right now'
                : scope === 'placement'
                  ? 'No placement drives scheduled'
                  : 'Nothing scheduled yet'
          }
          description={
            scope === 'past'
              ? 'Events that have already taken place will be listed here.'
              : scope === 'ongoing'
                ? 'Live sessions currently in progress appear here.'
                : scope === 'placement'
                  ? 'Placement drives and workshops will appear here as they open.'
                  : 'When your instructors schedule a webinar, workshop or programme, it will show up here.'
          }
          action={<Button to="/dashboard">Back to dashboard</Button>}
        />
      ) : (
        <div className="space-y-8">
          {grouped.map(([month, items]) => (
            <section key={month}>
              <h3 className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-ink-400">
                {month}
              </h3>
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
                {items.map((event) => {
                  const isUnread = notifications.some(
                    (n) =>
                      n.type === 'event' &&
                      !n.read &&
                      (n.link?.includes(event._id) || n.message?.includes(event.title))
                  );
                  return (
                    <EventCard
                      key={event._id || event.id}
                      event={event}
                      nowMs={nowMs}
                      onOpenModal={handleOpenModal}
                      onOpenSlotModal={openSlotModal}
                      onJoin={handleJoin}
                      onGetAccess={openAccessRequiredModal}
                      joiningId={joiningId}
                      isUnread={isUnread}
                    />
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      <AnimatePresence>
        {selectedEvent && (
          <EventDetailsModal
            event={selectedEvent}
            nowMs={nowMs}
            onClose={handleCloseModal}
            onJoin={handleJoin}
            onGetAccess={openAccessRequiredModal}
            onOpenSlotModal={openSlotModal}
            joiningId={joiningId}
            joinError={joinError}
          />
        )}
      </AnimatePresence>

      <AccessRequiredModal
        event={accessRequiredEvent}
        open={Boolean(accessRequiredEvent)}
        onClose={closeAccessRequiredModal}
      />

      <PlacementSlotModal
        event={slotModalEvent}
        open={Boolean(slotModalEvent)}
        onClose={closeSlotModal}
        onSlotBooked={handleSlotBooked}
        onJoin={handleJoin}
        joiningId={joiningId}
        nowMs={nowMs}
      />
    </div>
  );
}
