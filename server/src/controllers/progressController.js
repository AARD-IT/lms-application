const Lesson = require('../models/Lesson');
const Progress = require('../models/Progress');
const Course = require('../models/Course');
const { notifyUser } = require('../services/notificationService');
const certificateService = require('../services/certificateService');
const settingsService = require('../services/settingsService');
const lessonProgress = require('../services/lessonProgressService');
const activity = require('../services/activityService');

const MILESTONES = [50, 100];

/**
 * Per-(studentId, lessonId) in-process promise queue and latest client timestamp map
 * so overlapping progress requests (`timeupdate`, `pause`, `pagehide`) never race
 * on read-modify-write or let an older delayed request overwrite a newer position.
 */
const saveLocks = new Map();
const latestClientTs = new Map();

async function withLessonSaveLock(key, fn) {
  const prev = saveLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  saveLocks.set(key, prev.then(() => current, () => current));
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (saveLocks.get(key) === current) saveLocks.delete(key);
  }
}

/**
 * After a lesson is newly marked complete, checks whether the student's
 * overall course completion just crossed a milestone (50%/100%) and, if so,
 * notifies them. Completing one lesson can only move the percentage up, so
 * comparing the pre- and post-completion counts is enough to detect a cross.
 */
async function checkCourseMilestone(studentId, courseId) {
  const [lessonCount, completedCount, course] = await Promise.all([
    Lesson.countDocuments({ courseId }),
    Progress.countDocuments({ studentId, courseId, completed: true }),
    Course.findById(courseId).select('title'),
  ]);
  if (!lessonCount || !course) return;

  const newPercent = Math.round((completedCount / lessonCount) * 100);
  const prevPercent = Math.round(((completedCount - 1) / lessonCount) * 100);

  const crossed = MILESTONES.find((m) => prevPercent < m && newPercent >= m);
  if (!crossed) return;

  await notifyUser(studentId, {
    type: 'progress_milestone',
    title: crossed >= 100 ? 'Course completed!' : `${crossed}% complete`,
    message:
      crossed >= 100
        ? `You finished "${course.title}" — congratulations!`
        : `You're ${crossed}% of the way through "${course.title}"`,
    courseId,
  });
}

/** The progress fields every response shares. */
function progressPayload(lessonId, progress) {
  return {
    lessonId,
    position: progress?.position || 0,
    duration: progress?.duration || 0,
    percent: progress?.percent || 0,
    watchedSeconds: progress?.watchedSeconds || 0,
    watchedRanges: Array.isArray(progress?.watchedRanges) ? progress.watchedRanges : [],
    completed: Boolean(progress?.completed),
    updatedAt: progress?.updatedAt || null,
  };
}

/**
 * POST /api/progress  body: { lessonId, position, duration, watched }
 *
 * `watched` is the list of [start, end] spans the player actually played.
 * The lesson's percent is how much of the video those spans cover (see
 * lessonProgressService), so seeking past parts of a video does not count
 * them as watched.
 */
async function saveProgress(req, res, next) {
  try {
    const { lessonId } = req.body || {};
    if (!lessonId) return res.status(400).json({ error: 'lessonId is required' });

    const lesson = await Lesson.findById(lessonId);
    if (!lesson) return res.status(404).json({ error: 'Lesson not found' });

    const lockKey = `${req.student.id}:${String(lessonId)}`;
    const { progress, completed, wasCompleted, error: saveErr } = await withLessonSaveLock(
      lockKey,
      async () => {
        const existing = await Progress.findOne({ studentId: req.student.id, lessonId });
        const report = lessonProgress.applyWatchReport(existing, req.body, lesson);
        if (report.error) return { error: report.error };

        // Prevent an older delayed asynchronous request from overwriting a newer position.
        const reqClientTs = Number(req.body?.clientTs);
        const prevClientTs = latestClientTs.get(lockKey) || 0;
        const isStalePosition =
          Number.isFinite(reqClientTs) && reqClientTs > 0 && reqClientTs < prevClientTs;
        if (Number.isFinite(reqClientTs) && reqClientTs > prevClientTs) {
          if (latestClientTs.size >= 5000) {
            latestClientTs.delete(latestClientTs.keys().next().value);
          }
          latestClientTs.set(lockKey, reqClientTs);
        }

        // "Watched enough" threshold — Settings → Learning rules.
        const { learning } = await settingsService.get();
        const priorCompleted = existing?.completed ?? false;
        const finalPercent = Math.max(Number(existing?.percent) || 0, report.percent);
        const finalWatchedSeconds = Math.max(Number(existing?.watchedSeconds) || 0, report.watchedSeconds);
        const finalPosition = isStalePosition && existing ? existing.position : report.position;
        const nextCompleted = priorCompleted || finalPercent >= learning.lessonCompletePercent;

        const finalDuration = Math.max(Number(existing?.duration) || 0, report.duration);

        const saved = await Progress.findOneAndUpdate(
          { studentId: req.student.id, lessonId },
          {
            studentId: req.student.id,
            lessonId,
            courseId: lesson.courseId,
            position: finalPosition,
            duration: finalDuration,
            percent: finalPercent,
            watchedSeconds: finalWatchedSeconds,
            watchedRanges: report.watchedRanges,
            completed: nextCompleted,
          },
          { new: true, upsert: true }
        );
        return { progress: saved, completed: nextCompleted, wasCompleted: priorCompleted };
      }
    );

    if (saveErr) return res.status(400).json({ error: saveErr });

    if (completed && !wasCompleted) {
      await checkCourseMilestone(req.student.id, lesson.courseId);

      // Finishing the last lesson generates the course certificate. A no-op
      // when the course still has lessons left, or when the certificate was
      // already issued. Never fails the progress save: a certificate that
      // did not get created here is picked up by GET /api/certificates.
      await certificateService
        .issueForCourse(req.student.id, lesson.courseId)
        .catch((err) => console.error('[progress] certificate issue failed:', err.message));

      await activity.log(
        { user: req.user || req.student, ip: req.ip },
        {
          category: 'course',
          action: 'lesson.completed',
          actorType: 'learner',
          activityGroup: 'learner',
          summary: `Completed lesson "${lesson.title}"`,
          entityType: 'lesson',
          entityId: lesson._id,
          meta: { courseId: String(lesson.courseId) },
        }
      );
    }

    const [courseLessons, courseProgressRows] = await Promise.all([
      Lesson.find({ courseId: lesson.courseId }).select('_id duration').lean(),
      Progress.find({ studentId: req.student.id, courseId: lesson.courseId })
        .select('lessonId duration watchedSeconds percent completed')
        .lean(),
    ]);
    const courseProgress = lessonProgress.computeCourseProgress(courseLessons, courseProgressRows);

    res.json({
      ...progressPayload(progress.lessonId, progress),
      courseProgress: courseProgress.progress,
      completedLessons: courseProgress.completedLessons,
      lessonCount: courseProgress.lessonCount,
      justCompleted: completed && !wasCompleted,
    });
  } catch (err) {
    next(err);
  }
}

/** GET /api/progress/:lessonId */
async function getProgress(req, res, next) {
  try {
    const progress = await Progress.findOne({
      studentId: req.student.id,
      lessonId: req.params.lessonId,
    });

    res.json(progressPayload(progress?.lessonId || req.params.lessonId, progress));
  } catch (err) {
    next(err);
  }
}

module.exports = { saveProgress, getProgress };
