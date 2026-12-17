const Lesson = require('../models/Lesson');
const Progress = require('../models/Progress');
const settingsService = require('./settingsService');

/**
 * Watch tracking and sequential lesson unlocking.
 *
 * WATCHED TIME
 * The player reports the spans of the video it actually played (the
 * browser's `video.played` ranges). They are merged with what was stored
 * before, and a lesson's percent is the share of the video those spans cover
 * — so dragging the seek bar to the end does not count as watching it.
 *
 * Credited time is also capped by how much wall-clock time has passed since
 * the learner's first report for the lesson, so a hand-made API call cannot
 * claim a whole video at once.
 *
 * SEQUENTIAL UNLOCKING  (Settings → learning.sequentialLessons, on by default)
 * A learner can open every lesson they have completed, plus the first one
 * they have not. Everything after that stays locked until the lesson before
 * it is completed. Staff are never locked out. Enforced here on the API —
 * lesson details, the video stream and progress saves — not just in the UI.
 */

const MAX_RANGES = 200;
// Spans closer together than this are merged (seek jitter, timeupdate granularity).
const MERGE_GAP_SECONDS = 0.5;
// Coverage this close to the full duration counts as the whole video.
const END_TOLERANCE_SECONDS = 1;
// The longest lesson video we accept a report for.
const MAX_DURATION_SECONDS = 24 * 60 * 60;

// Total watched time a row may hold: this much, plus CREDIT_RATE seconds per
// wall-clock second since its first report (2x playback speed plus jitter).
// The player's first report goes out within a second of pressing play.
const FIRST_REPORT_CREDIT_SECONDS = 90;
const CREDIT_RATE = 2.2;

/* --------------------------------------------------------------- ranges */

/** Sorted, merged copy of [{ start, end }] spans. */
function mergeRanges(ranges) {
  const sorted = ranges
    .filter((r) => Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start)
    .map((r) => ({ start: r.start, end: r.end }))
    .sort((a, b) => a.start - b.start);

  const merged = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end + MERGE_GAP_SECONDS) last.end = Math.max(last.end, range.end);
    else merged.push(range);
  }
  return merged;
}

/** Whatever the client sent → valid spans inside [0, duration], merged. */
function normaliseRanges(raw, duration) {
  if (!Array.isArray(raw)) return [];
  const spans = [];
  for (const item of raw.slice(0, 1000)) {
    const start = Number(Array.isArray(item) ? item[0] : item?.start);
    const end = Number(Array.isArray(item) ? item[1] : item?.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    spans.push({ start: Math.max(0, start), end: Math.min(duration, end) });
  }
  return mergeRanges(spans);
}

/** Parts of `ranges` not already covered by `covered` (both merged). */
function subtractRanges(ranges, covered) {
  const out = [];
  for (const range of ranges) {
    let cursor = range.start;
    for (const c of covered) {
      if (c.end <= cursor) continue;
      if (c.start >= range.end) break;
      if (c.start > cursor) out.push({ start: cursor, end: c.start });
      cursor = Math.max(cursor, c.end);
      if (cursor >= range.end) break;
    }
    if (cursor < range.end) out.push({ start: cursor, end: range.end });
  }
  return out;
}

const totalLength = (ranges) => ranges.reduce((sum, r) => sum + (r.end - r.start), 0);

/** Keeps the list bounded by joining the spans with the smallest gaps between them. */
function limitRangeCount(ranges) {
  const list = ranges.map((r) => ({ ...r }));
  while (list.length > MAX_RANGES) {
    let smallest = 0;
    for (let i = 1; i < list.length - 1; i += 1) {
      if (list[i + 1].start - list[i].end < list[smallest + 1].start - list[smallest].end) smallest = i;
    }
    list[smallest].end = list[smallest + 1].end;
    list.splice(smallest + 1, 1);
  }
  return list;
}

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * The duration to measure the lesson against. The browser's figure is used,
 * unless it is less than half of Drive's own metadata for the file — that
 * only happens when the report was tampered with or the stream is broken.
 */
function effectiveDuration(reported, lesson) {
  const metadata = Number(lesson?.duration) || 0;
  if (metadata > 0 && reported < metadata * 0.5) return metadata;
  return reported;
}

/**
 * Applies one progress report from the player to the stored row.
 *
 *   existing  the Progress document, or null on the first report
 *   report    { position, duration, watched } from the request body
 *   lesson    the Lesson (for its Drive duration)
 *
 * Returns { position, duration, watchedRanges, watchedSeconds, percent }, or
 * { error } when the report has no usable duration.
 */
function applyWatchReport(existing, report, lesson, now = Date.now()) {
  const reported = Number(report?.duration);
  if (!Number.isFinite(reported) || reported <= 0 || reported > MAX_DURATION_SECONDS) {
    return { error: 'A valid video duration is required' };
  }
  const duration = Math.max(Number(existing?.duration) || 0, effectiveDuration(reported, lesson));

  const rawPosition = Number(report?.position);
  const position = Number.isFinite(rawPosition) ? Math.min(Math.max(0, rawPosition), duration) : 0;

  // Rows saved before watch tracking have no watchedRanges at all (an empty
  // list is a tracked row that has not played anything yet). They only know
  // the furthest position; count everything up to it as watched so nobody
  // loses the progress they had.
  const legacy = Boolean(existing) && existing.watchedRanges == null;
  const stored = normaliseRanges(
    legacy
      ? existing.position > 0
        ? [{ start: 0, end: existing.position }]
        : []
      : (existing?.watchedRanges || []).map((r) => ({ start: r.start, end: r.end })),
    duration
  );

  // A player from before watch tracking (a cached old page) sends only its
  // position; read that the old way, as "watched from the start to here".
  // The time cap below still applies to it.
  const claimed = normaliseRanges(Array.isArray(report?.watched) ? report.watched : [[0, position]], duration);
  const fresh = subtractRanges(claimed, stored);

  // Watched time can only grow as fast as real time passes, measured from the
  // row's first report — so repeated or hand-made calls gain nothing extra.
  // Legacy rows predate the limit and are left uncapped.
  const createdAt = existing?.createdAt ? new Date(existing.createdAt).getTime() : null;
  const allowedTotal = !existing
    ? FIRST_REPORT_CREDIT_SECONDS
    : createdAt === null || legacy
      ? Infinity
      : FIRST_REPORT_CREDIT_SECONDS + (Math.max(0, now - createdAt) / 1000) * CREDIT_RATE;
  let budget = Math.max(0, allowedTotal - totalLength(stored));

  const credited = [];
  for (const span of fresh) {
    if (budget <= 0) break;
    const length = span.end - span.start;
    if (length <= budget) {
      credited.push(span);
      budget -= length;
    } else {
      credited.push({ start: span.start, end: span.start + budget });
      budget = 0;
    }
  }

  const watchedRanges = limitRangeCount(mergeRanges([...stored, ...credited])).map((r) => ({
    start: round2(r.start),
    end: round2(r.end),
  }));
  const watchedSeconds = Math.min(duration, totalLength(watchedRanges));
  const rawPercent = duration > 0 ? (watchedSeconds / duration) * 100 : 0;
  const endTolerance = Math.max(1.5, Math.min(5, duration * 0.002));
  let percent = 0;
  if (duration - watchedSeconds <= endTolerance) {
    percent = 100;
  } else if (watchedSeconds > 0) {
    percent = Math.min(99, Math.max(1, Math.round(rawPercent)));
  }

  return { position: round2(position), duration: round2(duration), watchedRanges, watchedSeconds: round2(watchedSeconds), percent };
}

/**
 * Shared duration-based overall course progress calculation used consistently
 * across course listings, learner dashboard, video player header/sidebar,
 * and admin learner progress reports:
 *
 *   Course Progress % = (Effective Watched Duration across lessons / Total Course Duration) × 100
 *
 * - Incomplete lessons contribute their actual `watchedSeconds` (clamped to duration).
 * - Completed lessons contribute full lesson duration so completing all lessons reaches 100%.
 * - Whenever any valid watched progress exists (> 0s), returns at least 1% rather than 0%.
 */
function computeCourseProgress(lessons = [], progressRows = []) {
  const lessonList = Array.isArray(lessons) ? lessons : [];
  if (!lessonList.length) {
    return {
      lessonCount: 0,
      completedLessons: 0,
      watchedSeconds: 0,
      totalDuration: 0,
      progress: 0,
    };
  }

  const byLesson = new Map();
  for (const row of progressRows || []) {
    if (row?.lessonId) byLesson.set(String(row.lessonId), row);
  }

  let completedLessons = 0;
  let totalDuration = 0;
  let effectiveWatched = 0;
  let sumFallbackPercent = 0;

  for (const lesson of lessonList) {
    const p = byLesson.get(String(lesson._id)) || lesson.progress || null;
    const dur = Math.max(0, Number(lesson.duration) || Number(p?.duration) || 0);
    const isCompleted = Boolean(p?.completed);
    if (isCompleted) completedLessons += 1;

    totalDuration += dur;

    let watchedForLesson = 0;
    if (isCompleted) {
      watchedForLesson = dur;
    } else if (p) {
      const explicitWatched = Math.max(0, Number(p.watchedSeconds) || 0);
      if (explicitWatched > 0) {
        watchedForLesson = dur > 0 ? Math.min(dur, explicitWatched) : explicitWatched;
      } else if (Number(p.percent) > 0 && dur > 0) {
        watchedForLesson = Math.min(dur, (Number(p.percent) / 100) * dur);
      }
    }
    effectiveWatched += watchedForLesson;
    sumFallbackPercent += isCompleted ? 100 : Math.max(0, Math.min(100, Number(p?.percent) || 0));
  }

  let progress = 0;
  if (totalDuration > 0) {
    if (completedLessons >= lessonList.length) {
      progress = 100;
    } else if (effectiveWatched > 0) {
      const raw = (effectiveWatched / totalDuration) * 100;
      progress = Math.min(99, Math.max(1, Math.round(raw)));
    }
  } else {
    if (completedLessons >= lessonList.length) {
      progress = 100;
    } else if (sumFallbackPercent > 0) {
      progress = Math.min(99, Math.max(1, Math.round(sumFallbackPercent / lessonList.length)));
    }
  }

  return {
    lessonCount: lessonList.length,
    completedLessons,
    watchedSeconds: round2(effectiveWatched),
    totalDuration: round2(totalDuration),
    progress,
  };
}

/* ------------------------------------------------------------ unlocking */

/**
 * Sequential lesson locking is disabled across the LMS: all lessons in any
 * authorized course are immediately accessible in any order.
 */
function lockedFlags(completedFlags) {
  return completedFlags.map(() => false);
}

/** Sequential unlocking is disabled. */
async function enforcesSequence() {
  return false;
}

/** Course order — `order`, then creation, so ties are stable everywhere. */
const COURSE_ORDER = { order: 1, _id: 1 };

/** Always returns false — lessons in authorized courses are never sequentially locked. */
async function isLessonLocked() {
  return false;
}

module.exports = {
  applyWatchReport,
  computeCourseProgress,
  lockedFlags,
  enforcesSequence,
  isLessonLocked,
  COURSE_ORDER,
  // exported for tests
  mergeRanges,
  normaliseRanges,
  subtractRanges,
};
