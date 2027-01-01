const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const Assignment = require('../models/Assignment');
const Certificate = require('../models/Certificate');
const Course = require('../models/Course');
const CourseAccess = require('../models/CourseAccess');
const DeviceActivation = require('../models/DeviceActivation');
const Enrollment = require('../models/Enrollment');
const Lesson = require('../models/Lesson');
const Notification = require('../models/Notification');
const Progress = require('../models/Progress');
const Resource = require('../models/Resource');
const ResourceAccess = require('../models/ResourceAccess');
const Submission = require('../models/Submission');
const TicketNotification = require('../models/TicketNotification');
const User = require('../models/User');
const UserEntitlement = require('../models/UserEntitlement');
const activity = require('../services/activityService');
const mailService = require('../services/mailService');
const settingsService = require('../services/settingsService');
const lessonProgress = require('../services/lessonProgressService');
const { grantCourseAccess, revokeCourseAccess, isGrantLive, setFullAccess, classifyLearnersEnrolment } = require('../services/enrolmentService');
const { notifyUser } = require('../services/notificationService');
const {
  validateWorkStatusDetails,
  normaliseWorkStatus,
  deriveOnboardingDefaultsFromWorkStatus,
} = require('../utils/authValidation');
const { sendResetLink } = require('./authController');
const {
  syncLearnerProfileToSheets,
  migrateHistoricalLearners,
  backfillHistoricalSignups,
  reconcileAllSheetsAndLms,
  getSheetsSyncFailures,
  syncStudentSignupToSheets,
  testWorkbookConnection,
  getTargetSpreadsheetId,
  getServiceAccountEmail,
} = require('../services/learnerSheetsSyncService');

/**
 * Admin → Learners: the directory of registered learners, one learner's full
 * record (courses and progress, payments, submissions, certificates), and
 * the actions on it (enrol, suspend, password reset).
 */

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const LEARNER_FILTER = { role: { $ne: 'admin' }, status: { $ne: 'deleted' } };
const PROGRESS_STATES = ['not_enrolled', 'not_started', 'in_progress', 'completed'];

async function syncLearnerOnboardingSafely(learner, req) {
  if (!learner) return null;
  try {
    const sheetsClient = req?.app?.get?.('onboardingSheetsClient') || undefined;
    return await syncLearnerProfileToSheets(learner, sheetsClient ? { sheetsClient } : {});
  } catch (err) {
    console.error('[sheets-sync] learner mutation sync error:', err?.message || err);
    return { success: false, error: err?.message || String(err) };
  }
}

/**
 * GET /api/admin/learners
 *   search   — name, email or phone
 *   courseId — learners who can open this course (grant or Full Access);
 *              progress and task figures are then for this course only
 *   status   — active | suspended
 *   payment  — pending | failed | paid | none
 *   access   — full | courses | materials | none
 *   progress — not_enrolled | not_started | in_progress | completed
 *   tasks    — pending | overdue | all_done | awaiting_review | needs_revision | none_submitted
 */
async function listLearners(req, res, next) {
  try {
    const { search, courseId, status, payment, access, progress, tasks, enrolment, workStatus } = req.query;
    const filter = { ...LEARNER_FILTER };
    const and = [];

    if (status === 'active') filter.status = { $ne: 'suspended' };
    else if (status === 'suspended') filter.status = 'suspended';

    const cleanWorkStatus = workStatus ? normaliseWorkStatus(workStatus) : '';
    if (cleanWorkStatus) filter.workStatus = cleanWorkStatus;

    if (search) {
      const pattern = new RegExp(escapeRegex(String(search).trim()), 'i');
      and.push({
        $or: [
          { name: pattern },
          { email: pattern },
          { phone: pattern },
          { workStatus: pattern },
          { collegeName: pattern },
          { department: pattern },
          { organizationName: pattern },
          { designation: pattern },
        ],
      });
    }

    const scopedCourse = courseId && mongoose.isValidObjectId(courseId) ? String(courseId) : null;
    if (courseId && !scopedCourse) return res.json([]);
    if (scopedCourse) {
      const [grants, courseActs, courseEnts, courseCompletedEnrs] = await Promise.all([
        CourseAccess.find({ courseId: scopedCourse }).select('studentId expiresAt active suspended').lean(),
        DeviceActivation.find({ status: { $ne: 'revoked' }, authorizedCourses: scopedCourse }).select('studentId').lean(),
        UserEntitlement.find({ status: 'active', courseIds: scopedCourse }).select('studentId expiresAt').lean(),
        Enrollment.find({ status: 'completed', courseId: scopedCourse }).select('studentId').lean(),
      ]);
      const nowFilter = new Date();
      const suspended = grants.filter((g) => g.suspended).map((g) => g.studentId);
      const suspendedSet = new Set(suspended.map(String));
      const enrolledIds = new Set([
        ...grants.filter(isGrantLive).map((g) => String(g.studentId)),
        ...courseActs.map((a) => String(a.studentId)),
        ...courseEnts.filter((e) => !e.expiresAt || new Date(e.expiresAt) > nowFilter).map((e) => String(e.studentId)),
        ...courseCompletedEnrs.map((e) => String(e.studentId)),
      ].filter((sid) => !suspendedSet.has(sid)));
      and.push({
        $or: [
          { _id: { $in: Array.from(enrolledIds) } },
          { fullAccess: true, _id: { $nin: suspended } },
        ],
      });
    }
    if (access === 'full') filter.fullAccess = true;
    if (and.length) filter.$and = and;

    const learners = await User.find(filter).sort({ createdAt: -1 }).limit(5000);
    const ids = learners.map((l) => l._id);

    const [classification, grants, enrollments, completedCourseEnrollments, entitlements, submissions, progressRows, allLessonsList, assignments, materialCounts, activations] = await Promise.all([
      classifyLearnersEnrolment({ learners, includePerLearner: true }),
      CourseAccess.find({ studentId: { $in: ids } }).select('studentId courseId expiresAt active suspended').lean(),
      Enrollment.find({ studentId: { $in: ids }, amount: { $gt: 0 } }).select('studentId status amount'),
      Enrollment.find({ studentId: { $in: ids }, status: 'completed', courseId: { $ne: null } }).select('studentId courseId').lean(),
      UserEntitlement.find({ studentId: { $in: ids }, status: 'active' }).select('studentId courseIds expiresAt').lean(),
      Submission.find({ studentId: { $in: ids } }).select('studentId assignmentId courseId status'),
      Progress.find({ studentId: { $in: ids.map(String) } })
        .select('studentId courseId lessonId duration watchedSeconds percent completed updatedAt')
        .lean(),
      Lesson.find().select('_id courseId duration').lean(),
      Assignment.find({ published: true }).select('courseId dueDate'),
      ResourceAccess.aggregate([
        { $match: { studentId: { $in: ids } } },
        { $group: { _id: '$studentId', count: { $sum: 1 } } },
      ]),
      DeviceActivation.find({ studentId: { $in: ids } }).select(
        'studentId status paymentStatus packageName packageIdentifier pinCategory isActivated authorizedCourses authorizationSource sheetsVerificationStatus sheetsVerifiedAt sheetsVerifiedCategory sheetsVerifiedTab sheetsVerificationError lastPinNotifiedCategory pinNotificationSentAt'
      ),
    ]);

    const lessonsByCourseMap = new Map();
    for (const lesson of allLessonsList) {
      const cKey = String(lesson.courseId);
      const arr = lessonsByCourseMap.get(cKey) || [];
      arr.push(lesson);
      lessonsByCourseMap.set(cKey, arr);
    }
    const materialsBy = new Map(materialCounts.map((r) => [String(r._id), r.count]));
    const activationBy = new Map(activations.map((a) => [String(a.studentId), a]));

    const suspendedPairs = new Set();
    for (const grant of grants) {
      if (grant.suspended) {
        suspendedPairs.add(`${String(grant.studentId)}:${String(grant.courseId)}`);
      }
    }

    const coursesBy = new Map();
    const addLearnerCourse = (sid, cid) => {
      if (!sid || !cid) return;
      if (suspendedPairs.has(`${sid}:${cid}`)) return;
      if (!coursesBy.has(sid)) coursesBy.set(sid, new Set());
      coursesBy.get(sid).add(cid);
    };

    const nowTime = new Date();
    for (const grant of grants) {
      if (isGrantLive(grant)) addLearnerCourse(String(grant.studentId), String(grant.courseId));
    }
    for (const act of activations) {
      if (act.status !== 'revoked' && Array.isArray(act.authorizedCourses)) {
        for (const cid of act.authorizedCourses) addLearnerCourse(String(act.studentId), String(cid));
      }
    }
    for (const ent of entitlements) {
      if (ent.expiresAt && new Date(ent.expiresAt) <= nowTime) continue;
      for (const cid of ent.courseIds || []) addLearnerCourse(String(ent.studentId), String(cid));
    }
    for (const enr of completedCourseEnrollments) {
      addLearnerCourse(String(enr.studentId), String(enr.courseId));
    }

    // studentId → courseId → { rows, at }
    const progressBy = new Map();
    for (const row of progressRows) {
      const key = String(row.studentId);
      if (!progressBy.has(key)) progressBy.set(key, new Map());
      const byCourse = progressBy.get(key);
      const cKey = String(row.courseId);
      const entry = byCourse.get(cKey) || { rows: [], at: null };
      entry.rows.push(row);
      if (!entry.at || row.updatedAt > entry.at) entry.at = row.updatedAt;
      byCourse.set(cKey, entry);
    }

    const payments = new Map();
    for (const e of enrollments) {
      const key = String(e.studentId);
      const row = payments.get(key) || { pending: 0, failed: 0, paidTotal: 0, paidCount: 0 };
      if (e.status === 'pending') row.pending += 1;
      if (e.status === 'failed') row.failed += 1;
      if (e.status === 'completed') {
        row.paidTotal += e.amount;
        row.paidCount += 1;
      }
      payments.set(key, row);
    }

    const submissionsBy = new Map();
    for (const s of submissions) {
      const key = String(s.studentId);
      if (!submissionsBy.has(key)) submissionsBy.set(key, []);
      submissionsBy.get(key).push(s);
    }

    const now = Date.now();

    let rows = learners.map((learner) => {
      const key = String(learner._id);
      const pay = payments.get(key) || { pending: 0, failed: 0, paidTotal: 0, paidCount: 0 };
      const granted = coursesBy.get(key) || new Set();
      const suspendedForStudent = new Set(
        grants.filter((g) => String(g.studentId) === key && g.suspended).map((g) => String(g.courseId))
      );
      const progressRowsFor = progressBy.get(key) || new Map();

      // The courses progress is measured over: the filtered course, or every
      // course the learner holds (for Full Access, the ones they have started, excluding suspended).
      let scope;
      if (scopedCourse) scope = [scopedCourse];
      else if (learner.fullAccess) scope = [...new Set([...granted, ...progressRowsFor.keys()])].filter((c) => !suspendedForStudent.has(c));
      else scope = [...granted];

      const scopedLessons = [];
      const scopedProgressRows = [];
      let coursesCompleted = 0;
      let lastActiveAt = null;
      for (const course of scope) {
        const courseLessons = lessonsByCourseMap.get(course) || [];
        const entry = progressRowsFor.get(course);
        const courseProgress = lessonProgress.computeCourseProgress(courseLessons, entry?.rows || []);
        scopedLessons.push(...courseLessons);
        if (entry?.rows?.length) scopedProgressRows.push(...entry.rows);
        if (courseLessons.length > 0 && courseProgress.completedLessons >= courseLessons.length) {
          coursesCompleted += 1;
        }
      }
      for (const entry of progressRowsFor.values()) {
        if (!lastActiveAt || entry.at > lastActiveAt) lastActiveAt = entry.at;
      }
      const overallCourseProg = lessonProgress.computeCourseProgress(scopedLessons, scopedProgressRows);
      const totalLessons = overallCourseProg.lessonCount;
      const completedLessons = overallCourseProg.completedLessons;
      const progressPercent = overallCourseProg.progress;
      // Full Access means every course is open, so "not started" rather than "no course yet".
      const progressState = !scope.length && !(learner.fullAccess && !scopedCourse)
        ? 'not_enrolled'
        : progressPercent <= 0
          ? 'not_started'
          : progressPercent >= 100
            ? 'completed'
            : 'in_progress';

      // Tasks set for this learner: course tasks for courses they hold (all,
      // with Full Access) plus general ones — or just the filtered course's.
      const applicable = assignments.filter((a) => {
        const course = a.courseId ? String(a.courseId) : null;
        if (scopedCourse) return course === scopedCourse;
        if (course && suspendedForStudent.has(course)) return false;
        return !course || learner.fullAccess || granted.has(course);
      });
      const mine = submissionsBy.get(key) || [];
      const handedIn = new Set(mine.filter((s) => s.assignmentId).map((s) => String(s.assignmentId)));
      const pendingTasks = applicable.filter((a) => !handedIn.has(String(a._id)));
      const scopedSubmissions = scopedCourse ? mine.filter((s) => String(s.courseId) === scopedCourse) : mine;

      const act = activationBy.get(key);
      const cls = classification.byLearnerId.get(key) || {
        isProgramEnrolled: false,
        hasLiveAccess: false,
        isActivatedLearner: false,
        isPendingActivation: false,
        isNotEnrolled: true,
        isSuspended: learner.status === 'suspended',
        enrolmentCategory: 'not_enrolled',
        lmsAccessStatus: learner.status === 'suspended' ? 'Suspended' : 'Not Enrolled',
        pinCategory: '',
        categoryLabel: '',
        categoryAccessLabel: learner.status === 'suspended' ? 'Suspended' : 'Not Enrolled',
        programEnrolmentLabel: 'Not Enrolled',
        pinActivationStatus: '',
        lmsAccessLabel: learner.status === 'suspended' ? 'LMS Access: Suspended' : 'Not Enrolled',
        programName: '',
        programNames: [],
        enrolledAt: null,
        sources: [],
      };

      return {
        ...learner.toJSON(),
        isProgramEnrolled: cls.isProgramEnrolled,
        programEnrolment: cls,
        activation: act
          ? {
              status: act.status,
              paymentStatus: act.paymentStatus,
              packageName: act.packageName,
              packageIdentifier: act.packageIdentifier,
              pinCategory: act.pinCategory || '',
              isActivated: act.isActivated,
              authorizationSource: act.authorizationSource || '',
              sheetsVerificationStatus: act.sheetsVerificationStatus || 'pending',
              sheetsVerifiedAt: act.sheetsVerifiedAt || null,
              sheetsVerifiedCategory: act.sheetsVerifiedCategory || '',
              sheetsVerifiedTab: act.sheetsVerifiedTab || '',
              sheetsVerificationError: act.sheetsVerificationError || '',
              lastPinNotifiedCategory: act.lastPinNotifiedCategory || '',
              pinNotificationSentAt: act.pinNotificationSentAt || null,
            }
          : null,
        courseCount: granted.size,
        materialCount: materialsBy.get(key) || 0,
        pendingPayments: pay.pending,
        failedPayments: pay.failed,
        paidTotal: pay.paidTotal,
        paidCount: pay.paidCount,
        submissionCount: mine.length,
        lastActiveAt: lastActiveAt || learner.lastLoginAt || null,

        progressPercent,
        progressState,
        completedLessons,
        totalLessons,
        coursesCompleted,

        tasksAssigned: applicable.length,
        tasksSubmitted: applicable.length - pendingTasks.length,
        tasksPending: pendingTasks.length,
        tasksOverdue: pendingTasks.filter((a) => a.dueDate && new Date(a.dueDate).getTime() < now).length,
        awaitingReview: scopedSubmissions.filter((s) => s.status === 'submitted' || s.status === 'under_review').length,
        needsRevision: scopedSubmissions.filter((s) => s.status === 'needs_revision').length,
        acceptedTasks: scopedSubmissions.filter((s) => s.status === 'accepted').length,
      };
    });

    if (payment === 'pending') rows = rows.filter((r) => r.pendingPayments > 0);
    else if (payment === 'failed') rows = rows.filter((r) => r.failedPayments > 0);
    else if (payment === 'paid') rows = rows.filter((r) => r.paidCount > 0);
    else if (payment === 'none') rows = rows.filter((r) => r.paidCount + r.pendingPayments + r.failedPayments === 0);

    if (access === 'courses') rows = rows.filter((r) => !r.fullAccess && r.courseCount > 0);
    else if (access === 'materials') rows = rows.filter((r) => !r.fullAccess && r.materialCount > 0);
    else if (access === 'none') rows = rows.filter((r) => !r.fullAccess && r.courseCount === 0 && r.materialCount === 0);

    if (PROGRESS_STATES.includes(progress)) rows = rows.filter((r) => r.progressState === progress);

    if (tasks === 'pending') rows = rows.filter((r) => r.tasksPending > 0);
    else if (tasks === 'overdue') rows = rows.filter((r) => r.tasksOverdue > 0);
    else if (tasks === 'all_done') rows = rows.filter((r) => r.tasksAssigned > 0 && r.tasksPending === 0);
    else if (tasks === 'awaiting_review') rows = rows.filter((r) => r.awaitingReview > 0);
    else if (tasks === 'needs_revision') rows = rows.filter((r) => r.needsRevision > 0);
    else if (tasks === 'none_submitted') rows = rows.filter((r) => r.submissionCount === 0);

    if (enrolment === 'enrolled') rows = rows.filter((r) => r.programEnrolment?.isProgramEnrolled);
    else if (enrolment === 'activated') rows = rows.filter((r) => r.programEnrolment?.isActivatedLearner);
    else if (enrolment === 'pending_activation') rows = rows.filter((r) => r.programEnrolment?.isPendingActivation);
    else if (enrolment === 'not_enrolled') rows = rows.filter((r) => r.programEnrolment?.isNotEnrolled);

    res.json(rows);
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/learners/:id — everything about one learner. */
async function getLearner(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Learner not found' });
    const learner = await User.findOne({ _id: req.params.id, ...LEARNER_FILTER });
    if (!learner) return res.status(404).json({ error: 'Learner not found' });

    const id = learner._id;
    const [grants, enrollments, submissions, certificates, progressRows, materialGrants, allCourses, activation] = await Promise.all([
      CourseAccess.find({ studentId: id }).populate('courseId', 'title slug thumbnail price published'),
      Enrollment.find({ studentId: id }).populate('courseId', 'title price').sort({ createdAt: -1 }),
      Submission.find({ studentId: id })
        .populate('courseId', 'title')
        .populate('assignmentId', 'title maxScore dueDate')
        .sort({ createdAt: -1 }),
      Certificate.find({ userId: id, kind: 'course' }).sort({ issuedAt: -1 }),
      Progress.find({ studentId: String(id) }).select('courseId lessonId duration watchedSeconds percent completed updatedAt').lean(),
      ResourceAccess.find({ studentId: id })
        .populate('resourceId', 'title type url')
        .populate('courseId', 'title')
        .sort({ createdAt: -1 }),
      // Full Access covers every published course, granted or not.
      learner.fullAccess ? Course.find({ published: { $ne: false } }).select('title slug thumbnail price published') : [],
      DeviceActivation.findOne({ studentId: id }).populate('packageId', 'name identifier slug tier description price'),
    ]);

    const grantedIds = new Set(grants.filter((g) => g.courseId).map((g) => String(g.courseId._id)));
    const fullAccessCourses = allCourses.filter((c) => !grantedIds.has(String(c._id)));

    const courseIds = [...grants.map((g) => g.courseId?._id).filter(Boolean), ...fullAccessCourses.map((c) => c._id)];
    const allLessons = await Lesson.find({ courseId: { $in: courseIds } }).select('_id courseId duration').lean();
    const lessonsByCourse = new Map();
    for (const l of allLessons) {
      const k = String(l.courseId);
      const arr = lessonsByCourse.get(k) || [];
      arr.push(l);
      lessonsByCourse.set(k, arr);
    }

    const progressBy = new Map();
    for (const row of progressRows) {
      const key = String(row.courseId);
      const entry = progressBy.get(key) || { rows: [], lastActivity: null };
      entry.rows.push(row);
      if (!entry.lastActivity || row.updatedAt > entry.lastActivity) entry.lastActivity = row.updatedAt;
      progressBy.set(key, entry);
    }

    const certificateBy = new Map(certificates.map((c) => [String(c.courseId), c]));

    const describe = (course, extra) => {
      const key = String(course._id);
      const courseLessons = lessonsByCourse.get(key) || [];
      const entry = progressBy.get(key) || { rows: [], lastActivity: null };
      const computed = lessonProgress.computeCourseProgress(courseLessons, entry.rows);
      return {
        courseId: course._id,
        title: course.title,
        thumbnail: course.thumbnail,
        lessonCount: computed.lessonCount,
        completedLessons: computed.completedLessons,
        watchedSeconds: computed.watchedSeconds,
        totalDuration: computed.totalDuration,
        progress: computed.progress,
        lastActivity: entry.lastActivity,
        certificateSerial: certificateBy.get(key)?.serial || null,
        ...extra,
      };
    };

    const courses = [
      ...grants
        .filter((g) => g.courseId)
        .map((grant) =>
          describe(grant.courseId, {
            // An explicitly removed (inactive) or suspended grant is not live.
            live: Boolean(grant.active) && !grant.suspended && (isGrantLive(grant) || (learner.fullAccess && grant.courseId.published !== false)),
            active: grant.active,
            suspended: Boolean(grant.suspended),
            suspensionReason: grant.suspensionReason || '',
            suspendedAt: grant.suspendedAt || null,
            suspendedBy: grant.suspendedBy || null,
            expiresAt: grant.expiresAt || null,
            source: grant.source || 'manual',
            grantedAt: grant.createdAt,
          })
        ),
      ...fullAccessCourses.map((course) =>
        describe(course, {
          live: true,
          active: true,
          suspended: false,
          suspensionReason: '',
          suspendedAt: null,
          suspendedBy: null,
          expiresAt: null,
          source: 'full',
          grantedAt: learner.fullAccessGrantedAt,
        })
      ),
    ].sort((a, b) => Number(b.live) - Number(a.live) || new Date(b.grantedAt || 0) - new Date(a.grantedAt || 0));

    res.json({
      learner,
      activation,
      courses,
      enrollments,
      submissions,
      certificates,
      materials: materialGrants
        .filter((m) => m.resourceId)
        .map((m) => ({
          resourceId: m.resourceId._id,
          title: m.resourceId.title,
          type: m.resourceId.type,
          url: m.resourceId.url,
          courseId: m.courseId?._id || m.courseId,
          courseTitle: m.courseId?.title || 'Deleted course',
          grantedAt: m.createdAt,
        })),
    });
  } catch (err) {
    next(err);
  }
}

/** PATCH /api/admin/learners/:id/full-access  body: { enabled } */
async function setLearnerFullAccess(req, res, next) {
  try {
    const learner = await User.findOne({ _id: req.params.id, ...LEARNER_FILTER });
    if (!learner) return res.status(404).json({ error: 'Learner not found' });

    const enabled = Boolean(req.body?.enabled);
    const changed = await setFullAccess(learner, enabled, { by: req.user._id });

    if (changed) {
      await activity.log(req, {
        category: 'enrolment',
        action: enabled ? 'access.full_granted' : 'access.full_revoked',
        summary: enabled
          ? `Gave ${learner.name} Full Access to every course and material`
          : `Ended ${learner.name}'s Full Access (individual courses kept)`,
        entityType: 'user',
        entityId: learner._id,
      });
      await syncLearnerOnboardingSafely(learner, req);
      syncStudentSignupToSheets(learner).catch((err) => {
        console.error('[sheets-signup] Full access update sync error:', err.message);
      });
    }

    res.json({ success: true, fullAccess: learner.fullAccess });
  } catch (err) {
    next(err);
  }
}

/**
 * PUT /api/admin/learners/:id/materials  body: { resourceIds: [] }
 *
 * Limited Access to learning materials: replaces the set of individual
 * study materials shared with this learner. Materials of courses they can
 * already open need no entry and are ignored by the learner pages anyway.
 */
async function setLearnerMaterials(req, res, next) {
  try {
    const learner = await User.findOne({ _id: req.params.id, ...LEARNER_FILTER });
    if (!learner) return res.status(404).json({ error: 'Learner not found' });

    const requested = Array.isArray(req.body?.resourceIds) ? req.body.resourceIds : null;
    if (!requested) return res.status(400).json({ error: 'resourceIds must be a list' });
    if (requested.length > 500) return res.status(400).json({ error: 'Too many materials in one go' });

    const validIds = [...new Set(requested.map(String))].filter((rid) => mongoose.isValidObjectId(rid));
    const resources = await Resource.find({ _id: { $in: validIds } }).populate('courseId', 'title');
    const wanted = new Map(resources.map((r) => [String(r._id), r]));

    const existing = await ResourceAccess.find({ studentId: learner._id }).select('resourceId');
    const had = new Set(existing.map((e) => String(e.resourceId)));

    const toRemove = [...had].filter((rid) => !wanted.has(rid));
    const toAdd = [...wanted.values()].filter((r) => !had.has(String(r._id)));

    if (toRemove.length) await ResourceAccess.deleteMany({ studentId: learner._id, resourceId: { $in: toRemove } });
    if (toAdd.length) {
      await ResourceAccess.insertMany(
        toAdd.map((r) => ({ studentId: learner._id, resourceId: r._id, courseId: r.courseId?._id || r.courseId, grantedBy: req.user._id })),
        { ordered: false }
      ).catch((err) => {
        // A concurrent save may already have added one; the unique index makes that a no-op.
        if (err.code !== 11000 && !err.writeErrors) throw err;
      });

      await notifyUser(learner._id, {
        type: 'access_granted',
        title: 'Study material shared with you',
        message:
          toAdd.length === 1
            ? `"${toAdd[0].title}" (${toAdd[0].courseId?.title || 'course material'}) is now available in Resources.`
            : `${toAdd.length} study materials are now available in Resources.`,
        link: '/resources',
      });
    }

    if (toAdd.length || toRemove.length) {
      await activity.log(req, {
        category: 'enrolment',
        action: 'access.materials_updated',
        summary: `Updated ${learner.name}'s shared materials: ${toAdd.length} added, ${toRemove.length} removed`,
        entityType: 'user',
        entityId: learner._id,
      });
    }

    res.json({ success: true, added: toAdd.length, removed: toRemove.length, total: wanted.size });
  } catch (err) {
    next(err);
  }
}

/** PATCH /api/admin/learners/:id/status  body: { status: 'active' | 'suspended', reason? } */
async function setLearnerStatus(req, res, next) {
  try {
    const { status, reason } = req.body || {};
    if (!['active', 'suspended'].includes(status)) {
      return res.status(400).json({ error: 'status must be active or suspended' });
    }

    const learner = await User.findOne({ _id: req.params.id, ...LEARNER_FILTER });
    if (!learner) return res.status(404).json({ error: 'Learner not found' });
    if (learner.status === status) return res.json(learner);

    learner.status = status;
    learner.suspendedAt = status === 'suspended' ? new Date() : undefined;
    learner.suspendedReason = status === 'suspended' ? String(reason || '').trim().slice(0, 300) : '';
    await learner.save();

    await activity.log(req, {
      category: 'learner',
      action: status === 'suspended' ? 'learner.suspended' : 'learner.activated',
      summary:
        status === 'suspended'
          ? `Suspended ${learner.name} (${learner.email})${learner.suspendedReason ? `: ${learner.suspendedReason}` : ''}`
          : `Re-activated ${learner.name} (${learner.email})`,
      entityType: 'user',
      entityId: learner._id,
    });

    await syncLearnerOnboardingSafely(learner, req);
    syncStudentSignupToSheets(learner).catch((err) => {
      console.error('[sheets-signup] status sync error:', err?.message || err);
    });

    res.json(learner);
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/learners/:id/enrol  body: { courseId } — manual enrolment. */
async function enrolLearner(req, res, next) {
  try {
    const { courseId } = req.body || {};
    if (!courseId) return res.status(400).json({ error: 'Choose a course' });

    const [learner, course] = await Promise.all([
      User.findOne({ _id: req.params.id, ...LEARNER_FILTER }),
      Course.findById(courseId),
    ]);
    if (!learner) return res.status(404).json({ error: 'Learner not found' });
    if (!course) return res.status(404).json({ error: 'Course not found' });

    const { alreadyActive } = await grantCourseAccess(learner._id, course, { by: req.user._id, source: 'manual' });
    if (alreadyActive) return res.status(409).json({ error: `${learner.name} already has access to this course` });

    await activity.log(req, {
      category: 'enrolment',
      action: 'enrolment.manual',
      summary: `Manually enrolled ${learner.name} in "${course.title}"`,
      entityType: 'user',
      entityId: learner._id,
      meta: { courseId: String(course._id) },
    });

    syncLearnerOnboardingSafely(learner, req).catch(() => {});

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

/** DELETE /api/admin/learners/:id/enrol/:courseId — removes access. */
async function unenrolLearner(req, res, next) {
  try {
    const learnerId = req.params.id;
    const courseId = req.params.courseId;

    if (!learnerId || !mongoose.isValidObjectId(learnerId)) {
      return res.status(400).json({ error: 'Valid learner ID is required' });
    }
    if (!courseId || !mongoose.isValidObjectId(courseId)) {
      return res.status(400).json({ error: 'Valid course ID is required' });
    }

    const [learner, course] = await Promise.all([
      User.findOne({ _id: learnerId, ...LEARNER_FILTER }),
      Course.findById(courseId),
    ]);
    if (!learner) return res.status(404).json({ error: 'Learner not found' });
    if (!course) return res.status(404).json({ error: 'Course not found' });

    const grant = await revokeCourseAccess(learner._id, course);
    if (!grant) return res.status(404).json({ error: 'This learner was not enrolled in that course' });

    await activity.log(req, {
      category: 'enrolment',
      action: 'enrolment.revoked',
      summary: `Removed ${learner.name}'s access to "${course.title}"`,
      entityType: 'user',
      entityId: learner._id,
      meta: { courseId: String(course._id) },
    });

    syncLearnerOnboardingSafely(learner, req).catch(() => {});

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/admin/learners/:id/courses/:courseId/suspend
 * Body: { reason: string }
 *
 * Suspends access to a specific course for a learner.
 * Course-specific: Does NOT update User.status or suspend learner's entire LMS account.
 */
async function suspendCourseAccess(req, res, next) {
  try {
    const learnerId = req.params.id || req.body?.learnerId || req.body?.studentId;
    const courseId = req.params.courseId || req.body?.courseId;
    const { reason } = req.body || {};

    if (!learnerId || !mongoose.isValidObjectId(learnerId)) {
      return res.status(400).json({ error: 'Valid learner ID is required' });
    }
    if (!courseId || !mongoose.isValidObjectId(courseId)) {
      return res.status(400).json({ error: 'Valid course ID is required' });
    }

    const trimmedReason = typeof reason === 'string' ? reason.trim() : '';
    if (!trimmedReason) {
      return res.status(400).json({ error: 'Suspension reason is required' });
    }

    const [learner, course] = await Promise.all([
      User.findOne({ _id: learnerId, ...LEARNER_FILTER }),
      Course.findById(courseId),
    ]);

    if (!learner) return res.status(404).json({ error: 'Learner not found' });
    if (!course) return res.status(404).json({ error: 'Course not found' });

    let access = await CourseAccess.findOne({ studentId: learner._id, courseId: course._id });

    // If learner has fullAccess, they may not have an explicit CourseAccess record yet.
    // Create one so the course suspension can be enforced and recorded.
    if (!access && learner.fullAccess) {
      access = new CourseAccess({
        studentId: learner._id,
        courseId: course._id,
        active: true,
        source: 'full',
      });
    }

    if (!access) {
      return res.status(404).json({ error: 'Course access record not found for this learner' });
    }

    access.suspended = true;
    access.suspensionReason = trimmedReason.slice(0, 500);
    access.suspendedBy = req.user._id;
    access.suspendedAt = new Date();
    await access.save();

    await activity.log(req, {
      category: 'enrolment',
      action: 'course.suspended',
      summary: `Suspended ${learner.name}'s access to "${course.title}". Reason: ${access.suspensionReason}`,
      entityType: 'user',
      entityId: learner._id,
      meta: {
        courseId: String(course._id),
        courseTitle: course.title,
        reason: access.suspensionReason,
      },
    });

    syncLearnerOnboardingSafely(learner, req).catch(() => {});

    res.json({
      success: true,
      message: `Course access to "${course.title}" suspended for ${learner.name}.`,
      access: {
        courseId: course._id,
        courseTitle: course.title,
        suspended: true,
        suspensionReason: access.suspensionReason,
        suspendedAt: access.suspendedAt,
        suspendedBy: access.suspendedBy,
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/admin/learners/:id/courses/:courseId/reactivate
 *
 * Reactivates access to the selected course for the learner.
 * Clears suspension reason and suspension metadata; preserves payment and progress records.
 */
async function reactivateCourseAccess(req, res, next) {
  try {
    const learnerId = req.params.id || req.body?.learnerId || req.body?.studentId;
    const courseId = req.params.courseId || req.body?.courseId;

    if (!learnerId || !mongoose.isValidObjectId(learnerId)) {
      return res.status(400).json({ error: 'Valid learner ID is required' });
    }
    if (!courseId || !mongoose.isValidObjectId(courseId)) {
      return res.status(400).json({ error: 'Valid course ID is required' });
    }

    const [learner, course] = await Promise.all([
      User.findOne({ _id: learnerId, ...LEARNER_FILTER }),
      Course.findById(courseId),
    ]);

    if (!learner) return res.status(404).json({ error: 'Learner not found' });
    if (!course) return res.status(404).json({ error: 'Course not found' });

    const access = await CourseAccess.findOne({ studentId: learner._id, courseId: course._id });
    if (!access) {
      return res.status(404).json({ error: 'Course access record not found for this learner' });
    }

    access.suspended = false;
    access.suspensionReason = '';
    access.suspendedBy = null;
    access.suspendedAt = null;
    access.active = true;
    await access.save();

    await activity.log(req, {
      category: 'enrolment',
      action: 'course.reactivated',
      summary: `Reactivated ${learner.name}'s access to "${course.title}"`,
      entityType: 'user',
      entityId: learner._id,
      meta: {
        courseId: String(course._id),
        courseTitle: course.title,
      },
    });

    syncLearnerOnboardingSafely(learner, req).catch(() => {});

    res.json({
      success: true,
      message: `Course access to "${course.title}" reactivated for ${learner.name}.`,
      access: {
        courseId: course._id,
        courseTitle: course.title,
        suspended: false,
      },
    });
  } catch (err) {
    next(err);
  }
}

/** A readable one-time password: no 0/O/1/l look-alikes. */
function temporaryPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(12);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

/**
 * POST /api/admin/users/:id/reset-password  body: { mode: 'link' | 'temporary' }
 *
 * For learners and staff alike. 'link' emails the normal reset link (needs
 * SMTP); 'temporary' sets a one-time password and returns it once, for the
 * admin to pass on. Either way every existing session is signed out.
 */
async function resetUserPassword(req, res, next) {
  try {
    const mode = req.body?.mode === 'link' ? 'link' : 'temporary';
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'Account not found' });

    // Legacy password-based activation removal:
    // Students cannot be granted course access or activated via temporary passwords.
    // They must use the Payment Verification & Device Activation PIN workflow.
    if (user.role !== 'admin' && mode === 'temporary') {
      return res.status(400).json({
        error:
          'Temporary password activation for students has been disabled. Please use the Device Activation & PIN workflow to verify payment and authorize courses.',
        code: 'LEGACY_ACTIVATION_DISABLED',
      });
    }

    let password = '';
    if (mode === 'link') {
      if (!(await mailService.isConfigured())) {
        return res.status(400).json({ error: 'Email is not set up yet. Configure SMTP in Settings, or use a temporary password.' });
      }
      const { sent, error } = await sendResetLink(user);
      if (!sent) return res.status(502).json({ error: `The email could not be sent: ${error}` });
    } else {
      password = temporaryPassword();
      user.password = password;
      user.failedLoginAttempts = 0;
      user.lockUntil = undefined;
      await user.save();
    }

    await activity.log(req, {
      category: 'security',
      action: mode === 'link' ? 'auth.reset_link_sent' : 'auth.temporary_password',
      summary:
        mode === 'link'
          ? `Sent a password reset link to ${user.name} (${user.email})`
          : `Set a temporary password for ${user.name} (${user.email})`,
      entityType: 'user',
      entityId: user._id,
    });

    const { branding } = await settingsService.get();
    res.json(
      mode === 'link'
        ? { success: true, message: `A reset link was emailed to ${user.email}.` }
        : {
            success: true,
            temporaryPassword: password,
            message: `Share this one-time password with ${user.name}. They can change it from ${branding.platformName} → Settings.`,
          }
    );
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /api/admin/learners/:id
 * Securely deletes or anonymizes a learner account.
 * - Prevents deleting self (current logged-in admin).
 * - Prevents deleting other admin accounts via this endpoint.
 * - Cleans up active course access, resource access, device activations, notifications.
 * - Preserves financial transaction integrity (Enrollment, Razorpay records) and certificates:
 *   If paid enrollments or certificates exist, user data is anonymized, password wiped,
 *   sessions destroyed, and status set to 'deleted' so audit/financial reports remain accurate.
 *   If no financial or certificate records exist, the user document and progress are cleanly removed.
 */
async function deleteLearner(req, res, next) {
  try {
    const { id } = req.params;
    if (!id || !mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: 'Valid learner ID is required' });
    }

    // 1. Prevent deleting self
    if (String(req.user._id) === String(id)) {
      return res.status(400).json({ error: 'You cannot delete your own admin account.' });
    }

    const learner = await User.findById(id);
    if (!learner || learner.status === 'deleted') {
      return res.status(404).json({ error: 'Learner not found' });
    }

    // 2. Prevent deleting admin accounts through the learner endpoint
    if (learner.role === 'admin') {
      return res.status(403).json({ error: 'Admin accounts cannot be deleted through the learner interface.' });
    }

    const learnerName = learner.name;
    const learnerEmail = learner.email;

    // 3. Clean up active access and device bindings
    await Promise.all([
      CourseAccess.deleteMany({ studentId: id }),
      ResourceAccess.deleteMany({ studentId: id }),
      DeviceActivation.deleteMany({ studentId: id }),
      Notification.deleteMany({ userId: id }),
      TicketNotification.deleteMany({ recipient: id }),
    ]);

    // 4. Check for financial transactions or issued certificates
    const [paidEnrollmentsCount, certificatesCount] = await Promise.all([
      Enrollment.countDocuments({
        studentId: id,
        $or: [{ amount: { $gt: 0 } }, { status: 'completed' }, { gateway: 'razorpay' }],
      }),
      Certificate.countDocuments({ userId: id }),
    ]);

    const hasFinancialOrCertRecords = paidEnrollmentsCount > 0 || certificatesCount > 0;

    if (hasFinancialOrCertRecords) {
      // Retain record for financial & audit compliance, but anonymize all personal data
      const anonymizedEmail = `deleted_${id}_${Date.now()}@deleted.local`;
      const salt = await bcrypt.genSalt(10);
      const scrambledPassword = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), salt);

      learner.name = 'Deleted Learner';
      learner.email = anonymizedEmail;
      learner.phone = '';
      learner.city = '';
      learner.headline = '';
      learner.bio = '';
      learner.password = scrambledPassword;
      learner.status = 'deleted';
      learner.fullAccess = false;
      learner.currentSessionId = null;
      learner.passwordChangedAt = new Date();
      learner.deletedAt = new Date();
      learner.deletedBy = req.user._id;

      await learner.save();

      // Log note in enrollment history to record deletion
      await Enrollment.updateMany(
        { studentId: id },
        {
          $push: {
            history: {
              status: 'cancelled',
              note: `Learner account deleted by admin (${req.user.name || req.user.email})`,
              by: req.user._id,
              at: new Date(),
            },
          },
        }
      );
    } else {
      // Zero financial or certificate records - completely remove user and progress
      await Promise.all([
        Progress.deleteMany({ studentId: String(id) }),
        Submission.deleteMany({ studentId: id }),
        Enrollment.deleteMany({ studentId: id }),
        User.findByIdAndDelete(id),
      ]);
    }

    // 5. Activity log
    await activity.log(req, {
      category: 'learner',
      action: 'learner.deleted',
      summary: `Deleted learner account "${learnerName}" (${learnerEmail})${
        hasFinancialOrCertRecords ? ' [financial audit records preserved]' : ''
      }`,
      entityType: 'user',
      entityId: id,
      meta: {
        learnerName,
        learnerEmail,
        preservedFinancialRecords: hasFinancialOrCertRecords,
      },
    });

    res.json({
      success: true,
      message: `Learner account "${learnerName}" deleted successfully.`,
      preservedFinancialRecords: hasFinancialOrCertRecords,
    });
  } catch (err) {
    next(err);
  }
}

/** PUT /api/admin/learners/:id/profile — Admin updates learner onboarding profile details */
async function updateLearnerProfile(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(404).json({ error: 'Learner not found' });
    }

    const learner = await User.findOne({ _id: id, ...LEARNER_FILTER });
    if (!learner) return res.status(404).json({ error: 'Learner not found' });

    const body = req.body || {};
    const textFields = {
      name: 80,
      phone: 20,
      phone2: 20,
      city: 80,
      country: 80,
      education: 120,
      currentDesignation: 120,
      employmentStatus: 40,
      careerGapDuration: 80,
      careerGapReason: 500,
      currentCompany: 120,
      currentCtc: 60,
      previousCompany: 120,
      previousDesignation: 120,
      paymentReceiptNotes: 500,
      headline: 120,
      bio: 1000,
      learningObjectives: 1000,
    };

    for (const [field, max] of Object.entries(textFields)) {
      if (body[field] !== undefined) {
        const val = String(body[field]).trim().slice(0, max);
        if (field === 'name' && !val) return res.status(400).json({ error: 'Name cannot be empty' });
        learner[field] = val;
      }
    }

    if (body.workStatus !== undefined) {
      const rawWorkStatus = String(body.workStatus || '').trim();
      if (!rawWorkStatus) {
        learner.workStatus = '';
        learner.collegeName = '';
        learner.department = '';
        learner.yearOfStudy = '';
        learner.organizationName = '';
        learner.designation = '';
      } else {
        const workResult = validateWorkStatusDetails(body, { requireStatus: true });
        if (!workResult.valid) {
          const firstError = Object.values(workResult.errors)[0] || 'Please fix the work status details';
          return res.status(400).json({ error: firstError, errors: workResult.errors });
        }
        Object.assign(learner, workResult.sanitized);
        const derived = deriveOnboardingDefaultsFromWorkStatus(workResult.sanitized);
        if (derived.currentCompany !== undefined && body.currentCompany === undefined) {
          learner.currentCompany = derived.currentCompany;
        }
        if (derived.currentDesignation !== undefined && body.currentDesignation === undefined) {
          learner.currentDesignation = derived.currentDesignation;
        }
      }
    } else {
      if (body.collegeName !== undefined) learner.collegeName = String(body.collegeName || '').trim().slice(0, 120);
      if (body.department !== undefined) learner.department = String(body.department || '').trim().slice(0, 80);
      if (body.yearOfStudy !== undefined) learner.yearOfStudy = String(body.yearOfStudy || '').trim().slice(0, 80);
      if (body.organizationName !== undefined) learner.organizationName = String(body.organizationName || '').trim().slice(0, 120);
      if (body.designation !== undefined) learner.designation = String(body.designation || '').trim().slice(0, 80);
    }

    if (body.age !== undefined && body.age !== null && String(body.age).trim() !== '') {
      const ageNum = Number(body.age);
      if (!isNaN(ageNum) && ageNum >= 16 && ageNum <= 100) learner.age = ageNum;
    }
    if (body.hasCareerGap !== undefined) learner.hasCareerGap = Boolean(body.hasCareerGap);
    if (body.joiningDate !== undefined) {
      learner.joiningDate = body.joiningDate ? new Date(body.joiningDate) : null;
    }
    if (body.programJoiningDate !== undefined) {
      if (body.programJoiningDate && String(body.programJoiningDate).trim()) {
        const parsed = new Date(body.programJoiningDate);
        if (isNaN(parsed.getTime())) {
          return res.status(400).json({ error: 'Please enter a valid Program Joining Date' });
        }
        learner.programJoiningDate = parsed;
      } else {
        learner.programJoiningDate = null;
      }
    }

    if (body.resumeUrl !== undefined) {
      learner.resumeUrl = String(body.resumeUrl).trim();
    }
    if (body.paymentReceiptUrl !== undefined) {
      learner.paymentReceiptUrl = String(body.paymentReceiptUrl).trim();
    }
    if (body.profileCompleted !== undefined) {
      learner.profileCompleted = Boolean(body.profileCompleted);
    }

    await learner.save();

    await activity.log(req, {
      category: 'learner',
      action: 'learner.profile_updated',
      summary: `Updated onboarding profile for learner ${learner.name} (${learner.email})`,
      entityType: 'user',
      entityId: learner._id,
    });

    // Synchronize to Google Sheets (both onboarding & signup sheets)
    const syncResult = await syncLearnerProfileToSheets(learner);
    syncStudentSignupToSheets(learner).catch((err) => {
      console.error('[sheets-signup] Profile update sync error:', err.message);
    });

    res.json({
      learner,
      syncResult,
      message: 'Learner onboarding profile updated successfully.',
    });
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/learners/:id/sync-sheets — Admin explicitly triggers or retries Google Sheets sync */
async function syncLearnerToSheets(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(404).json({ error: 'Learner not found' });
    }

    const learner = await User.findOne({ _id: id, ...LEARNER_FILTER });
    if (!learner) return res.status(404).json({ error: 'Learner not found' });

    const result = await syncLearnerProfileToSheets(learner);

    await activity.log(req, {
      category: 'learner',
      action: 'learner.sheets_synced',
      summary: result.success
        ? `Synchronized learner ${learner.email} to Google Sheets (${result.action} row ${result.rowIndex || ''} in "${result.sheet}")`
        : `Google Sheets sync failed for learner ${learner.email}: ${result.error}`,
      entityType: 'user',
      entityId: learner._id,
    });

    res.json({
      success: result.success,
      result,
      learner,
    });
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/learners-sheets/test — Tests workbook connection & lists existing sheets */
async function testSheetsConnection(req, res, next) {
  try {
    const customId = req.query?.spreadsheetId || null;
    const result = await testWorkbookConnection(customId);
    res.json(result);
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/learners-sheets/sync-all — Admin triggers historical/batch sync of onboarding profiles */
async function syncAllLearnersToSheets(req, res, next) {
  try {
    const { onlyCompleted, onlyPending, tabName, spreadsheetId } = req.body || {};
    const result = await migrateHistoricalLearners({
      onlyCompleted: Boolean(onlyCompleted),
      onlyPending: Boolean(onlyPending),
      tabName,
      spreadsheetId,
    });

    await activity.log(req, {
      category: 'learner',
      action: 'learner.sheets_migrated',
      summary: result.success
        ? `Migrated learner onboarding profiles to Google Sheets: ${result.inserted} inserted, ${result.updated} updated, ${result.failed} failed (${result.sheet})`
        : `Google Sheets migration failed: ${result.error}`,
      entityType: 'user',
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/learners-sheets/sync-signups — Admin triggers historical/pending signup sync to `signup` tab */
async function syncAllSignupsToSheets(req, res, next) {
  try {
    const { onlyPending, tabName, spreadsheetId } = req.body || {};
    const result = await backfillHistoricalSignups({
      onlyPending: Boolean(onlyPending),
      tabName,
      spreadsheetId,
    });

    await activity.log(req, {
      category: 'learner',
      action: 'learner.signup_sheets_synced',
      summary: result.success
        ? `Synchronized student signups to Google Sheets (${result.sheet}): ${result.inserted} inserted, ${result.updated} updated, ${result.unchanged || 0} unchanged`
        : `Google Sheets signup synchronization failed: ${result.error}`,
      entityType: 'user',
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/learners-sheets/reconcile — Full reconciliation across Onboarding + Signup + Vendor Checklist */
async function reconcileSheets(req, res, next) {
  try {
    const result = await reconcileAllSheetsAndLms(req.body || {});
    await activity.log(req, {
      category: 'learner',
      action: 'learner.sheets_reconciled',
      summary: result.success
        ? `Reconciled LMS & Google Sheets: Onboarding(${result.onboarding?.updated || 0} updated, ${result.onboarding?.inserted || 0} inserted), Signup(${result.signups?.updated || 0} updated, ${result.signups?.inserted || 0} inserted)`
        : 'Google Sheets full reconciliation completed with warnings',
      entityType: 'user',
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/learners-sheets/failures — Recent structured Sheets sync failure logs */
async function getSheetsFailures(req, res, next) {
  try {
    const failures = await getSheetsSyncFailures({ limit: req.query?.limit || 25 });
    res.json({ failures });
  } catch (err) {
    next(err);
  }
}

/** PATCH /api/admin/learners/:id/full-lms-coupon-approval — Admin approves/revokes Full LMS coupon eligibility */
async function setFullLmsCouponApproval(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(404).json({ error: 'Learner not found' });
    }
    const learner = await User.findOne({ _id: id, ...LEARNER_FILTER });
    if (!learner) return res.status(404).json({ error: 'Learner not found' });

    const approved = req.body?.approved !== undefined ? Boolean(req.body.approved) : !learner.fullLmsCouponApproved;
    learner.fullLmsCouponApproved = approved;
    learner.fullLmsCouponApprovedBy = approved ? req.user._id : null;
    learner.fullLmsCouponApprovedAt = approved ? new Date() : null;
    await learner.save();

    await activity.log(req, {
      category: 'learner',
      action: approved ? 'learner.full_lms_coupon_approved' : 'learner.full_lms_coupon_revoked',
      summary: `${approved ? 'Approved' : 'Revoked'} Full LMS coupon eligibility for ${learner.name} (${learner.email})`,
      entityType: 'user',
      entityId: learner._id,
    });

    syncStudentSignupToSheets(learner).catch(() => {});

    res.json({
      id: learner._id,
      fullLmsCouponApproved: learner.fullLmsCouponApproved,
      fullLmsCouponApprovedAt: learner.fullLmsCouponApprovedAt,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listLearners,
  getLearner,
  setLearnerFullAccess,
  setFullLmsCouponApproval,
  setLearnerMaterials,
  setLearnerStatus,
  deleteLearner,
  enrolLearner,
  unenrolLearner,
  suspendCourseAccess,
  reactivateCourseAccess,
  resetUserPassword,
  temporaryPassword,
  updateLearnerProfile,
  syncLearnerToSheets,
  syncAllLearnersToSheets,
  syncAllSignupsToSheets,
  reconcileSheets,
  getSheetsFailures,
  testSheetsConnection,
};
