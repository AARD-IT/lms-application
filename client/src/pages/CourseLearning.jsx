import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  FileText,
  FolderOpen,
  Link as LinkIcon,
  ListVideo,
  Lock,
  NotebookPen,
  Presentation,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  getCourse,
  getCourseLessons,
  getCourseResources,
  getProgress,
  saveProgress,
  saveProgressKeepalive,
  streamUrl,
  toErrorMessage,
} from '../api/client';
import Badge from '../components/common/Badge.jsx';
import Button from '../components/common/Button.jsx';
import Logo from '../components/common/Logo.jsx';
import ProgressBar from '../components/common/ProgressBar.jsx';
import Tabs from '../components/common/Tabs.jsx';
import Curriculum from '../components/courses/Curriculum.jsx';
import CourseReviews from '../components/courses/CourseReviews.jsx';
import { safeExternalUrl } from '../utils/url.js';
import VideoPlayer from '../components/VideoPlayer.jsx';
import { openProtectedColabNotebook } from '../utils/colab.js';
import { ErrorState, LoadingState } from '../components/States.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { formatDuration } from '../utils/format.js';
import { resolveInitialResumeState } from '../utils/lessonPlayer.js';
import { computeCourseProgress, computeLessonPercent, mergeWatchedRanges, totalRangeSeconds } from '../utils/course.js';

/** Progress position is pushed to the API at most this often while playing. */
const SAVE_INTERVAL_MS = 5000;
const SEEK_SAVE_THROTTLE_MS = 1500;
const RETRY_DELAY_MS = 2500;

/** Per-lesson notes are local to the browser until a notes API exists. */
const notesKey = (lessonId) => `lms.notes.${lessonId}`;

const RESOURCE_ICON = { pdf: FileText, doc: FileText, slides: Presentation, link: LinkIcon };
const RESOURCE_LABEL = { pdf: 'PDF', doc: 'Document', slides: 'Slides', link: 'Link' };

/**
 * Merges a freshly fetched lesson list with any higher monotonic in-memory
 * progress (for example, an in-flight unmount flush from the lesson just left),
 * preventing stale GET responses from regressing sidebar progress.
 */
function mergeLessonListPreservingProgress(prevLessons = [], freshLessons = []) {
  const prevById = new Map((prevLessons || []).map((l) => [String(l._id), l]));
  return (freshLessons || []).map((fresh) => {
    const prev = prevById.get(String(fresh._id));
    if (!prev?.progress) return fresh;
    const pPrev = prev.progress;
    const pFresh = fresh.progress || {};
    const prevRanges = Array.isArray(pPrev.watchedRanges) ? pPrev.watchedRanges : [];
    const freshRanges = Array.isArray(pFresh.watchedRanges) ? pFresh.watchedRanges : [];
    const mergedRanges = mergeWatchedRanges([...prevRanges, ...freshRanges]);
    const prevDur = Math.max(Number(fresh.duration) || 0, Number(pFresh.duration) || 0, Number(pPrev.duration) || 0);
    const mergedRangeSec = prevDur > 0 ? Math.min(prevDur, totalRangeSeconds(mergedRanges)) : totalRangeSeconds(mergedRanges);
    const watchedSeconds = Math.max(
      Number(pFresh.watchedSeconds) || 0,
      Number(pPrev.watchedSeconds) || 0,
      Math.round(mergedRangeSec * 100) / 100
    );
    const percent = Math.max(
      Number(pFresh.percent) || 0,
      Number(pPrev.percent) || 0,
      computeLessonPercent(watchedSeconds, prevDur)
    );
    const prevTs = pPrev.updatedAt ? new Date(pPrev.updatedAt).getTime() : 0;
    const freshTs = pFresh.updatedAt ? new Date(pFresh.updatedAt).getTime() : 0;
    return {
      ...fresh,
      progress: {
        position: freshTs >= prevTs ? pFresh.position ?? pPrev.position ?? 0 : pPrev.position ?? 0,
        duration: prevDur,
        percent,
        watchedSeconds,
        watchedRanges: mergedRanges,
        completed: Boolean(pPrev.completed || pFresh.completed),
        updatedAt: freshTs >= prevTs ? pFresh.updatedAt || pPrev.updatedAt || null : pPrev.updatedAt || null,
      },
    };
  });
}

export default function CourseLearning() {
  const { courseId, lessonId } = useParams();
  const navigate = useNavigate();
  const { student, isAdmin } = useAuth();

  const [course, setCourse] = useState(null);
  const [lessons, setLessons] = useState([]);
  const [resumeAt, setResumeAt] = useState(0);
  const [resumedFromPos, setResumedFromPos] = useState(null);
  const [progressLoadFailed, setProgressLoadFailed] = useState(false);
  const [restartToken, setRestartToken] = useState(0);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState('');
  const [panelOpen, setPanelOpen] = useState(false);
  const [notes, setNotes] = useState('');
  const [resources, setResources] = useState([]);
  const [resourcesError, setResourcesError] = useState('');
  const [tab, setTab] = useState('resources');
  // Live watched duration, percentage, and playback position merged with saved server ranges while playing.
  const [liveSnapshot, setLiveSnapshot] = useState({ percent: 0, watchedSeconds: 0, position: 0 });

  const lessonsRef = useRef([]);
  const lastSavedAtByLessonRef = useRef(new Map());
  const saveSeqByLessonRef = useRef(new Map());
  const inFlightSaveByLessonRef = useRef(new Map());
  const pendingRetryByLessonRef = useRef(new Map());
  const retryTimersByLessonRef = useRef(new Map());
  const tabsRef = useRef(null);

  useEffect(() => {
    lessonsRef.current = lessons;
  }, [lessons]);

  useEffect(() => {
    const timers = retryTimersByLessonRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setProgressLoadFailed(false);
    setResumedFromPos(null);
    setRestartToken(0);
    setLiveSnapshot({ percent: 0, watchedSeconds: 0, position: 0 });

    const load = async () => {
      // Let any previous lesson's unmount flush finish before reading fresh course progress.
      const pendingFlushes = [...inFlightSaveByLessonRef.current.values()];
      if (pendingFlushes.length > 0) {
        await Promise.allSettled(pendingFlushes);
      }

      const [courseData, lessonData, progressData] = await Promise.all([
        getCourse(courseId),
        getCourseLessons(courseId),
        getProgress(lessonId).catch(() => ({ _loadFailed: true })),
      ]);
      if (cancelled) return;
      if (courseData.isSuspended) {
        setError(
          courseData.suspensionReason
            ? `Your access to this course is suspended: ${courseData.suspensionReason}`
            : 'Your access to this course is suspended'
        );
        setStatus('error');
        return;
      }
      const loadFailed = Boolean(progressData?._loadFailed);
      setProgressLoadFailed(loadFailed);

      const withActiveProgress = lessonData.map((l) =>
        l._id === lessonId && !loadFailed && progressData
          ? {
              ...l,
              progress: {
                position: progressData.position ?? l.progress?.position ?? 0,
                duration: Math.max(Number(l.duration) || 0, Number(progressData.duration) || 0, Number(l.progress?.duration) || 0),
                percent: Math.max(Number(progressData.percent) || 0, Number(l.progress?.percent) || 0),
                watchedSeconds: Math.max(Number(progressData.watchedSeconds) || 0, Number(l.progress?.watchedSeconds) || 0),
                watchedRanges: mergeWatchedRanges([
                  ...(Array.isArray(l.progress?.watchedRanges) ? l.progress.watchedRanges : []),
                  ...(Array.isArray(progressData.watchedRanges) ? progressData.watchedRanges : []),
                ]),
                completed: Boolean(progressData.completed ?? l.progress?.completed),
                updatedAt: progressData.updatedAt ?? l.progress?.updatedAt ?? null,
              },
            }
          : l
      );
      setCourse(courseData);
      setLessons((prev) => mergeLessonListPreservingProgress(prev, withActiveProgress));

      const activeLessonMeta = withActiveProgress.find((l) => String(l._id) === String(lessonId));
      // Finished lessons start from 0:00; if progress loading failed, block saves until learner plays.
      const initialResume = resolveInitialResumeState(
        loadFailed ? null : progressData,
        Number(activeLessonMeta?.duration) || 0
      );
      setResumeAt(initialResume.resumeAt);
      setResumedFromPos(initialResume.resumedFromPos);
      setStatus('ready');
    };

    load().catch((err) => {
      if (cancelled) return;
      setError(toErrorMessage(err));
      setStatus('error');
    });

    return () => {
      cancelled = true;
    };
  }, [courseId, lessonId]);

  // Study materials for the course, listed under the video.
  useEffect(() => {
    let cancelled = false;
    setResourcesError('');
    getCourseResources(courseId)
      .then((data) => !cancelled && setResources(data))
      .catch((err) => {
        if (cancelled) return;
        setResources([]);
        setResourcesError(toErrorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [courseId]);

  /** The "Resources" button: switch to the materials tab and bring it into view. */
  const openResources = () => {
    setTab('resources');
    requestAnimationFrame(() => tabsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  // Load whatever the student wrote against this lesson previously.
  useEffect(() => {
    try {
      setNotes(localStorage.getItem(notesKey(lessonId)) || '');
    } catch {
      setNotes('');
    }
    setPanelOpen(false);
  }, [lessonId]);

  const onNotesChange = (event) => {
    setNotes(event.target.value);
    try {
      localStorage.setItem(notesKey(lessonId), event.target.value);
    } catch {
      /* private mode — notes just won't persist */
    }
  };

  /** Re-reads the lesson list to keep progress and completion status fresh. */
  const refreshLessons = useCallback(
    () =>
      getCourseLessons(courseId)
        .then((fresh) => {
          setLessons((prev) => mergeLessonListPreservingProgress(prev, fresh));
          return fresh;
        })
        .catch(() => null),
    [courseId]
  );

  const flushProgressToServer = useCallback(
    (payload, { keepalive = false } = {}) => {
      const targetLessonId = String(payload.lessonId);
      const enrichedPayload = { ...payload, clientTs: payload.clientTs || Date.now() };
      const reqSeq = (saveSeqByLessonRef.current.get(targetLessonId) || 0) + 1;
      saveSeqByLessonRef.current.set(targetLessonId, reqSeq);
      lastSavedAtByLessonRef.current.set(targetLessonId, Date.now());

      const requestPromise = keepalive
        ? saveProgressKeepalive(enrichedPayload).then((data) => {
            if (!data) throw new Error('Keepalive progress save did not return data');
            return data;
          })
        : saveProgress(enrichedPayload);

      const trackedPromise = requestPromise
        .then((saved) => {
          pendingRetryByLessonRef.current.delete(targetLessonId);
          const timer = retryTimersByLessonRef.current.get(targetLessonId);
          if (timer) {
            clearTimeout(timer);
            retryTimersByLessonRef.current.delete(targetLessonId);
          }
          // Ignore stale out-of-order response overwriting newer position for THIS lesson,
          // while preserving monotonic watched totals and merged ranges.
          const latestSeq = saveSeqByLessonRef.current.get(targetLessonId) || reqSeq;
          const isStaleResponse = reqSeq < latestSeq;
          setLessons((prev) =>
            prev.map((l) => {
              if (String(l._id) !== targetLessonId) return l;
              const prevProg = l.progress || {};
              const nextDuration = Math.max(
                Number(l.duration) || 0,
                Number(prevProg.duration) || 0,
                Number(saved.duration) || 0
              );
              const mergedRanges = mergeWatchedRanges([
                ...(Array.isArray(prevProg.watchedRanges) ? prevProg.watchedRanges : []),
                ...(Array.isArray(saved.watchedRanges) ? saved.watchedRanges : []),
              ]);
              const nextWatchedSeconds = Math.max(
                Number(prevProg.watchedSeconds) || 0,
                Number(saved.watchedSeconds) || 0
              );
              const nextPercent = Math.max(
                Number(prevProg.percent) || 0,
                Number(saved.percent) || 0,
                computeLessonPercent(nextWatchedSeconds, nextDuration)
              );
              return {
                ...l,
                progress: {
                  position: isStaleResponse ? prevProg.position ?? saved.position : saved.position,
                  duration: nextDuration,
                  percent: nextPercent,
                  watchedSeconds: nextWatchedSeconds,
                  watchedRanges: mergedRanges,
                  completed: Boolean(prevProg.completed || saved.completed),
                  updatedAt: saved.updatedAt || prevProg.updatedAt,
                },
              };
            })
          );
          if (saved.justCompleted) refreshLessons();
          try {
            window.dispatchEvent(new CustomEvent('lms:progress-updated', { detail: saved }));
          } catch {
            /* ignore custom event errors */
          }
          return saved;
        })
        .catch(() => {
          // Allow immediate retry on next playback tick and schedule resilient background retry for this lesson.
          lastSavedAtByLessonRef.current.set(targetLessonId, 0);
          pendingRetryByLessonRef.current.set(targetLessonId, enrichedPayload);
          if (!retryTimersByLessonRef.current.has(targetLessonId)) {
            const timer = setTimeout(() => {
              retryTimersByLessonRef.current.delete(targetLessonId);
              const pending = pendingRetryByLessonRef.current.get(targetLessonId);
              if (pending) flushProgressToServer(pending);
            }, RETRY_DELAY_MS);
            retryTimersByLessonRef.current.set(targetLessonId, timer);
          }
          return null;
        })
        .finally(() => {
          if (inFlightSaveByLessonRef.current.get(targetLessonId) === trackedPromise) {
            inFlightSaveByLessonRef.current.delete(targetLessonId);
          }
        });

      inFlightSaveByLessonRef.current.set(targetLessonId, trackedPromise);
      return trackedPromise;
    },
    [refreshLessons]
  );

  /**
   * Real-time progress handler: merges prior saved watched ranges with the
   * current session's played spans (so resume/revisit never resets progress
   * and skipped portions never count), updates UI live, and throttles server saves.
   */
  const handleProgress = useCallback(
    (position, duration, force = false, watched = [], options = {}) => {
      if (!duration || !Number.isFinite(duration)) return;
      const targetLessonId = String(options?.lessonId || lessonId);

      const activeLesson = lessonsRef.current.find((l) => String(l._id) === targetLessonId);
      const savedRanges = Array.isArray(activeLesson?.progress?.watchedRanges)
        ? activeLesson.progress.watchedRanges
        : [];
      const merged = mergeWatchedRanges([...savedRanges, ...(Array.isArray(watched) ? watched : [])]);
      const effectiveDuration = Math.max(
        duration,
        Number(activeLesson?.duration) || 0,
        Number(activeLesson?.progress?.duration) || 0
      );
      const mergedSeconds = Math.min(effectiveDuration, Math.round(totalRangeSeconds(merged) * 100) / 100);
      const computedPercent = computeLessonPercent(mergedSeconds, effectiveDuration);

      if (targetLessonId === String(lessonId)) {
        setLiveSnapshot((prev) => {
          const nextSeconds = Math.max(
            prev.watchedSeconds,
            mergedSeconds,
            Number(activeLesson?.progress?.watchedSeconds) || 0
          );
          const nextPercent = Math.max(
            prev.percent,
            computedPercent,
            Number(activeLesson?.progress?.percent) || 0
          );
          const nextPosition = Number.isFinite(position) ? Math.max(0, position) : prev.position;
          if (
            nextSeconds === prev.watchedSeconds &&
            nextPercent === prev.percent &&
            nextPosition === prev.position
          ) {
            return prev;
          }
          return { watchedSeconds: nextSeconds, percent: nextPercent, position: nextPosition };
        });
      }

      const now = Date.now();
      const lastSavedAt = lastSavedAtByLessonRef.current.get(targetLessonId) || 0;
      const minInterval = options?.saveOnSeek ? SEEK_SAVE_THROTTLE_MS : SAVE_INTERVAL_MS;
      if (!force && now - lastSavedAt < minInterval) return;

      flushProgressToServer({ lessonId: targetLessonId, position, duration: effectiveDuration, watched }, options);
    },
    [lessonId, flushProgressToServer]
  );

  /** At the end of the video, flush final progress save and advance to the next lesson. */
  const handleEnded = async () => {
    const pending = inFlightSaveByLessonRef.current.get(String(lessonId));
    if (pending) await pending;
    const fresh = (await refreshLessons()) || lessonsRef.current;
    const at = fresh.findIndex((l) => l._id === lessonId);
    const upcoming = at >= 0 ? fresh[at + 1] : null;
    if (upcoming) navigate(`/learn/${courseId}/${upcoming._id}`);
  };

  const completedCount = useMemo(
    () => lessons.filter((l) => l.progress?.completed).length,
    [lessons]
  );

  if (status === 'loading') {
    return (
      <div className="grid min-h-screen place-items-center">
        <LoadingState label="Loading lesson…" />
      </div>
    );
  }
  if (status === 'error') {
    const isAccessDenied =
      error.toLowerCase().includes('access') ||
      error.toLowerCase().includes('not authorized') ||
      error.toLowerCase().includes('permission') ||
      error.toLowerCase().includes('suspended');

    if (isAccessDenied) {
      return (
        <div className="mx-auto flex min-h-[70vh] w-full max-w-2xl flex-col items-center justify-center p-6 text-center">
          <div className="card w-full border border-amber-200 bg-amber-50/90 p-8 shadow-sm">
            <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-amber-100 text-amber-700">
              <Lock className="h-7 w-7" aria-hidden="true" />
            </div>
            <h2 className="mt-4 text-xl font-bold text-amber-950">
              Access Restricted – Complete Payment or Obtain Course Authorization to Unlock
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-amber-800">
              {error ||
                'You do not have access to this course lessons. Complete payment or obtain course authorization to unlock full learning content.'}
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Button to={`/courses/${courseId}/enrol`} size="md">
                Unlock Course
                <ArrowRight className="h-4 w-4" />
              </Button>
              <Button to={`/courses/${courseId}`} variant="secondary" size="md">
                View Course Overview
              </Button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="mx-auto w-full max-w-2xl p-6">
        <ErrorState message={error} />
      </div>
    );
  }

  const index = lessons.findIndex((l) => l._id === lessonId);
  const lesson = lessons[index];

  if (!lesson) {
    return (
      <div className="mx-auto w-full max-w-2xl p-6">
        <ErrorState message="This lesson is not part of the course." />
      </div>
    );
  }

  const previous = index > 0 ? lessons[index - 1] : null;
  const next = index < lessons.length - 1 ? lessons[index + 1] : null;
  const isCompleted = Boolean(lesson.progress?.completed);
  const lessonDuration = Math.max(Number(lesson.duration) || 0, Number(lesson.progress?.duration) || 0);
  const lessonPosition = isCompleted
    ? lessonDuration
    : liveSnapshot.position > 0
      ? liveSnapshot.position
      : Number(lesson.progress?.position) || 0;
  const positionPercent =
    lessonDuration > 0 ? Math.min(100, Math.round((lessonPosition / lessonDuration) * 100)) : 0;
  // Live lesson values (monotonic across saved DB progress + current playback session).
  const lessonPercent = isCompleted ? 100 : Math.max(lesson.progress?.percent || 0, liveSnapshot.percent);
  const lessonWatchedSeconds = isCompleted
    ? Math.max(Number(lesson.duration) || 0, Number(lesson.progress?.watchedSeconds) || 0)
    : Math.max(Number(lesson.progress?.watchedSeconds) || 0, liveSnapshot.watchedSeconds);
  // The curriculum and course progress reflect live watched seconds immediately without page refresh.
  const listedLessons = lessons.map((l) =>
    l._id === lessonId && !isCompleted
      ? {
          ...l,
          progress: {
            ...l.progress,
            percent: lessonPercent,
            watchedSeconds: lessonWatchedSeconds,
            ...(liveSnapshot.position > 0 ? { position: liveSnapshot.position } : {}),
          },
        }
      : l
  );
  const coursePercent = computeCourseProgress(listedLessons);

  const goTo = (target) => navigate(`/learn/${courseId}/${target._id}`);

  const handleStartOver = () => {
    setResumedFromPos(null);
    setResumeAt(0);
    setRestartToken((t) => t + 1);
    setLiveSnapshot((prev) => ({ ...prev, position: 0 }));
  };

  const renderCurriculumPanel = ({ showClose = false } = {}) => (
    <>
      <div className="flex items-center justify-between gap-3 border-b border-ink-800 px-5 py-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
          <ListVideo className="h-4 w-4 text-primary-400" aria-hidden="true" />
          Course content
        </h2>
        <div className="flex items-center gap-2">
          <span className="text-xs tabular-nums text-ink-400">
            {completedCount}/{lessons.length}
          </span>
          {showClose && (
            <button
              type="button"
              onClick={() => setPanelOpen(false)}
              aria-label="Close course content"
              className="-mr-2 rounded-lg p-1.5 text-ink-400 transition hover:bg-ink-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 lg:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      <div className="border-b border-ink-800 px-5 py-4">
        <div className="mb-2 flex items-center justify-between text-xs">
          <span className="text-ink-400">Overall course progress</span>
          <span className="font-semibold tabular-nums text-white">{coursePercent}%</span>
        </div>
        <ProgressBar
          value={coursePercent}
          tone={coursePercent >= 100 ? 'success' : 'primary'}
          className="bg-ink-800"
          label={`${course.title} progress`}
        />
      </div>

      <div className="scrollbar-slim flex-1 overflow-y-auto">
        <Curriculum
          lessons={listedLessons}
          courseId={courseId}
          activeLessonId={lessonId}
          theme="dark"
        />
      </div>
    </>
  );

  return (
    <div className="flex min-h-screen flex-col">
      {/* --- Learning top bar ----------------------------------------- */}
      <header className="sticky top-0 z-30 border-b border-ink-800 bg-ink-900/95 backdrop-blur">
        <div className="flex h-14 items-center gap-3 px-4 sm:px-6">
          <Link
            to={`/my-courses/${courseId}`}
            className="inline-flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium text-ink-300 transition hover:bg-ink-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Back to course</span>
          </Link>

          <div className="mx-2 hidden h-5 w-px bg-ink-800 sm:block" />

          <Logo to="/dashboard" tone="light" compact className="shrink-0" />

          <div className="mx-2 hidden h-5 w-px bg-ink-800 sm:block" />

          <p className="min-w-0 flex-1 truncate text-sm font-semibold text-white">{course.title}</p>

          <span className="hidden items-center gap-2 text-xs text-ink-400 sm:flex">
            <span className="tabular-nums">{coursePercent}% complete</span>
          </span>

          <button
            type="button"
            onClick={() => setPanelOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-ink-800 px-3 py-2 text-[13px] font-semibold text-white transition hover:bg-ink-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 lg:hidden"
          >
            <ListVideo className="h-4 w-4" aria-hidden="true" />
            Lessons
          </button>
        </div>
      </header>

      <div className="flex flex-1 flex-col lg:flex-row">
        {/* --- Player + lesson detail --------------------------------- */}
        <div className="min-w-0 flex-1">
          <div className="bg-black">
            <div className="mx-auto max-w-6xl">
              <VideoPlayer
                key={lesson._id}
                lessonId={lesson._id}
                src={streamUrl(lesson._id)}
                startAt={resumeAt}
                restartToken={restartToken}
                requirePlayBeforeSave={progressLoadFailed}
                watermark={{ name: student?.name, label: 'AnalyticsAvenue EduTech' }}
                onProgress={handleProgress}
                onEnded={handleEnded}
                showDetails={isAdmin}
              />
            </div>
          </div>

          {resumedFromPos > 0 && !isCompleted && (
            <div className="border-b border-ink-800 bg-ink-900/95 text-ink-100">
              <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs sm:px-6">
                <div className="flex items-center gap-2">
                  <RotateCcw className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" />
                  <span>
                    Resumed from{' '}
                    <strong className="font-semibold tabular-nums text-white">
                      {formatDuration(resumedFromPos)}
                    </strong>
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleStartOver}
                    className="rounded-md bg-ink-800 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-ink-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                  >
                    Start over
                  </button>
                  <button
                    type="button"
                    onClick={() => setResumedFromPos(null)}
                    aria-label="Dismiss resume notice"
                    className="rounded-md p-1 text-ink-400 transition hover:bg-ink-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="bg-surface-muted">
            <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:py-7">
              <section className="card p-5 sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="primary">
                        Lesson {lesson.order} of {lessons.length}
                      </Badge>
                      <span className="text-xs text-ink-500">
                        {formatDuration(lesson.duration)}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-md bg-ink-100 px-2 py-0.5 text-xs font-medium text-ink-700 tabular-nums">
                        <FileText className="h-3.5 w-3.5 text-ink-500" aria-hidden="true" />
                        {Math.max(0, Math.floor(Number(lesson.studyMaterialCount) || 0))}{' '}
                        {Math.floor(Number(lesson.studyMaterialCount) || 0) === 1 ? 'interview activity' : 'interview activities'}
                      </span>
                    </div>
                    <h1 className="mt-3 text-xl font-bold tracking-tight text-ink-900 sm:text-2xl">
                      {lesson.title}
                    </h1>
                    {lesson.description && (
                      <p className="mt-2 max-w-3xl text-sm leading-relaxed text-ink-600">
                        {lesson.description}
                      </p>
                    )}
                  </div>

                  {isCompleted && (
                    <Badge tone="success" icon={CheckCircle2} className="px-2.5 py-1.5">
                      Completed
                    </Badge>
                  )}
                </div>

                <div className="mt-5">
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-ink-600">Video progress</span>
                    <div className="flex flex-wrap items-center gap-3">
                      {lessonPosition > 0 && lessonDuration > 0 && (
                        <span className="tabular-nums text-ink-500">
                          Position {formatDuration(lessonPosition)} / {formatDuration(lessonDuration)} ({positionPercent}%)
                        </span>
                      )}
                      <span className="font-semibold tabular-nums text-ink-900">{lessonPercent}% watched</span>
                    </div>
                  </div>
                  <ProgressBar
                    value={lessonPercent}
                    tone={isCompleted ? 'success' : 'primary'}
                    label={`${lesson.title} watched`}
                  />
                </div>

                <div className="mt-6 flex items-center justify-between gap-3 border-t border-ink-100 pt-5">
                  <Button
                    variant="secondary"
                    onClick={() => previous && goTo(previous)}
                    disabled={!previous}
                  >
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    <span className="hidden sm:inline">Previous</span>
                  </Button>

                  <Button variant="soft" onClick={openResources} aria-label={`Resources (${resources.length})`}>
                    <FolderOpen className="h-4 w-4" aria-hidden="true" />
                    Resources
                    <span className="rounded-md bg-white px-1.5 py-0.5 text-[11px] tabular-nums text-primary-700">
                      {resources.length}
                    </span>
                  </Button>

                  <Button
                    onClick={() => next && goTo(next)}
                    disabled={!next}
                  >
                    <span className="hidden sm:inline">Next lesson</span>
                    <span className="sm:hidden">Next</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              </section>

              {/* Inline lesson list below the player on mobile (in addition to the top-bar Lessons drawer). */}
              <section
                aria-label="Course lessons"
                className="overflow-hidden rounded-2xl border border-ink-800 bg-ink-900 shadow-sm lg:hidden"
              >
                {renderCurriculumPanel({ showClose: false })}
              </section>

              <section ref={tabsRef} className="scroll-mt-20">
                <Tabs
                  value={tab}
                  onChange={setTab}
                  tabs={[
                    { value: 'resources', label: 'Resources', count: resources.length },
                    { value: 'reviews', label: 'Reviews' },
                    { value: 'notes', label: 'Notes' },
                  ]}
                />

                {tab === 'resources' && (
                  <div className="card mt-4 p-5">
                    <div className="flex items-center gap-2">
                      <FolderOpen className="h-4 w-4 text-ink-400" aria-hidden="true" />
                      <h2 className="text-sm font-semibold text-ink-900">Learning materials for this course</h2>
                    </div>
                    {resourcesError ? (
                      <p className="mt-3 text-[13px] text-red-600">{resourcesError}</p>
                    ) : resources.length === 0 ? (
                      <p className="mt-3 text-[13px] leading-relaxed text-ink-600">
                        No interview activities have been added to this course yet. They will appear here, and
                        under Resources in the sidebar, as soon as they are.
                      </p>
                    ) : (
                      <ul className="mt-4 space-y-2">
                        {resources.map((resource) => {
                          const Icon = RESOURCE_ICON[resource.type] || FileText;
                          const maskedPath = resource.resourcePath || null;
                          const isColabDirect = Boolean(resource.openInColab && resource.colabLaunchPath);
                          return (
                            <li key={resource.id}>
                              {isColabDirect ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    openProtectedColabNotebook({ colabPath: resource.colabLaunchPath }).catch(
                                      (err) => setResourcesError(err.message)
                                    )
                                  }
                                  className="group flex w-full items-center gap-3 rounded-xl border border-ink-100 bg-white p-3.5 text-left transition hover:border-primary-200 hover:shadow-sm"
                                >
                                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-primary-50 text-primary-600">
                                    <Icon className="h-5 w-5" aria-hidden="true" />
                                  </span>
                                  <span className="min-w-0 flex-1">
                                    <span className="block truncate text-sm font-semibold text-ink-900">{resource.title}</span>
                                    <span className="block truncate text-xs text-ink-500">
                                      Google Colab
                                      {resource.description ? ` · ${resource.description}` : ''}
                                    </span>
                                  </span>
                                  <span className="inline-flex shrink-0 items-center gap-1 text-[13px] font-semibold text-primary-700 group-hover:text-primary-800">
                                    Open in Colab <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                                  </span>
                                </button>
                              ) : (
                                <Link
                                  to={maskedPath || '#'}
                                  aria-disabled={!maskedPath}
                                  className="group flex items-center gap-3 rounded-xl border border-ink-100 bg-white p-3.5 transition hover:border-primary-200 hover:shadow-sm"
                                >
                                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-primary-50 text-primary-600">
                                    <Icon className="h-5 w-5" aria-hidden="true" />
                                  </span>
                                  <span className="min-w-0 flex-1">
                                    <span className="block truncate text-sm font-semibold text-ink-900">{resource.title}</span>
                                    <span className="block truncate text-xs text-ink-500">
                                      {RESOURCE_LABEL[resource.type] || 'File'}
                                      {resource.description ? ` · ${resource.description}` : ''}
                                    </span>
                                  </span>
                                  <span className="inline-flex shrink-0 items-center gap-1 text-[13px] font-semibold text-primary-700 group-hover:text-primary-800">
                                    Open <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                                  </span>
                                </Link>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                )}

                {tab === 'reviews' && <CourseReviews courseId={courseId} className="mt-4" />}

                {tab === 'notes' && (
                  <div className="card mt-4 p-5">
                    <div className="flex items-center gap-2">
                      <NotebookPen className="h-4 w-4 text-ink-400" aria-hidden="true" />
                      <h2 className="text-sm font-semibold text-ink-900">Your notes</h2>
                    </div>
                    <label htmlFor="lesson-notes" className="sr-only">
                      Notes for this lesson
                    </label>
                    <textarea
                      id="lesson-notes"
                      value={notes}
                      onChange={onNotesChange}
                      rows={5}
                      placeholder="Jot down anything you want to remember from this lesson…"
                      className="field-input mt-3 resize-y leading-relaxed"
                    />
                    <p className="mt-2 text-[11px] text-ink-500">Saved in this browser.</p>
                  </div>
                )}
              </section>
            </div>
          </div>
        </div>

        {/* --- Curriculum panel: docked on desktop, drawer on mobile --- */}
        <aside className="hidden w-80 shrink-0 border-l border-ink-800 bg-ink-900 lg:flex xl:w-96">
          <div className="sticky top-14 flex h-[calc(100vh-3.5rem)] w-full flex-col">
            {renderCurriculumPanel({ showClose: false })}
          </div>
        </aside>

        <div
          className={`fixed inset-0 z-40 overflow-hidden lg:hidden ${panelOpen ? '' : 'pointer-events-none'}`}
          aria-hidden={!panelOpen}
        >
          <div
            onClick={() => setPanelOpen(false)}
            className={`absolute inset-0 bg-ink-950/60 transition-opacity duration-200 ${
              panelOpen ? 'opacity-100' : 'opacity-0'
            }`}
          />
          <div
            className={`absolute inset-y-0 right-0 flex w-80 max-w-[85vw] flex-col bg-ink-900 shadow-pop transition-transform duration-200 ease-out ${
              panelOpen ? 'translate-x-0' : 'translate-x-full'
            }`}
          >
            {renderCurriculumPanel({ showClose: true })}
          </div>
        </div>
      </div>

    </div>
  );
}
