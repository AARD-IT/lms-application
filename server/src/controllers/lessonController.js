const Course = require('../models/Course');
const Lesson = require('../models/Lesson');
const Progress = require('../models/Progress');
const lessonProgress = require('../services/lessonProgressService');
const { courseAccessFor } = require('../services/enrolmentService');
const { normalizeStudyMaterialCount } = require('../utils/studyMaterialCount');

/**
 * Merge each lesson with this student's progress row.
 * Lesson.toJSON() strips videoFileId, so the Drive id never reaches the client.
 */
async function withProgress(lessons, studentId) {
  const progressRows = await Progress.find({
    studentId,
    lessonId: { $in: lessons.map((l) => l._id) },
  }).lean();

  const byLesson = new Map(progressRows.map((p) => [String(p.lessonId), p]));

  return lessons.map((lesson) => {
    const progress = byLesson.get(String(lesson._id));
    return {
      ...lesson.toJSON(),
      studyMaterialCount: normalizeStudyMaterialCount(lesson.studyMaterialCount),
      // The client builds its video src from this id alone.
      streamUrl: `/api/videos/${lesson._id}/stream`,
      progress: progress
        ? {
            position: progress.position,
            duration: progress.duration || lesson.duration || 0,
            percent: progress.percent,
            // Seconds of the video actually played (not just how far the seek bar went).
            watchedSeconds: progress.watchedSeconds || 0,
            watchedRanges: Array.isArray(progress.watchedRanges) ? progress.watchedRanges : [],
            completed: progress.completed,
            // Lets the dashboard order recent activity by real timestamps.
            updatedAt: progress.updatedAt,
          }
        : {
            position: 0,
            duration: lesson.duration || 0,
            percent: 0,
            watchedSeconds: 0,
            watchedRanges: [],
            completed: false,
            updatedAt: null,
          },
    };
  });
}

/**
 * Marks every lesson in an authorized course as unlocked immediately (`locked: false`).
 * Package/course-level authorization is still enforced by `requireCourseAccess`.
 */
function withLocks(lessons) {
  return lessons.map((lesson) => ({ ...lesson, locked: false }));
}

/** GET /api/courses/:courseId/lessons */
async function listLessonsForCourse(req, res, next) {
  try {
    const lessons = await Lesson.find({ courseId: req.params.courseId }).sort(lessonProgress.COURSE_ORDER);
    const decorated = await withProgress(lessons, req.student.id);
    res.json(withLocks(decorated));
  } catch (err) {
    next(err);
  }
}

/** GET /api/lessons/:id */
async function getLesson(req, res, next) {
  try {
    const lesson = await Lesson.findById(req.params.id);
    if (!lesson) return res.status(404).json({ error: 'Lesson not found' });

    const [decorated] = await withProgress([lesson], req.student.id);
    res.json({ ...decorated, locked: false });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/courses/:courseId/curriculum
 * Public / student curriculum outline for course details & syllabus preview.
 * Strips all stream URLs, Drive IDs, and sensitive playback data.
 * All lessons are marked locked: true unless the student currently has verified access.
 */
async function getCurriculumPreview(req, res, next) {
  try {
    const course = await Course.findById(req.params.courseId).select('published');
    if (!course) return res.status(404).json({ error: 'Course not found' });
    if (course.published === false && req.user?.role !== 'admin') {
      return res.status(404).json({ error: 'Course not found' });
    }

    const lessons = await Lesson.find({ courseId: req.params.courseId }).sort(lessonProgress.COURSE_ORDER);

    let hasAccess = false;
    if (req.user) {
      const access = await courseAccessFor(req.user, req.params.courseId);
      hasAccess = Boolean(access.allowed);
    }

    const preview = lessons.map((lesson) => ({
      _id: lesson._id,
      courseId: lesson.courseId,
      title: lesson.title,
      description: lesson.description || '',
      duration: lesson.duration || 0,
      studyMaterialCount: normalizeStudyMaterialCount(lesson.studyMaterialCount),
      order: lesson.order,
      folderId: lesson.folderId || null,
      folderName: lesson.folderName || null,
      locked: !hasAccess,
    }));

    res.json(preview);
  } catch (err) {
    next(err);
  }
}

module.exports = { listLessonsForCourse, getLesson, getCurriculumPreview };
