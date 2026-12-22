const ActivityLog = require('../models/ActivityLog');
const Certificate = require('../models/Certificate');
const Course = require('../models/Course');
const Enrollment = require('../models/Enrollment');
const Lesson = require('../models/Lesson');
const Package = require('../models/Package');
const Progress = require('../models/Progress');
const Submission = require('../models/Submission');
const User = require('../models/User');
const { classifyLearnersEnrolment } = require('../services/enrolmentService');
const lessonProgress = require('../services/lessonProgressService');
const {
  computeSourceSeparatedRevenue,
  computeStrictVerifiedCollectionsSummary,
} = require('../services/packagePaymentService');
const { getKolkataMonthBounds } = require('../utils/istDates');

/**
 * Read-only admin views: the overview dashboard, the activity log and the
 * issued-certificates register.
 */

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function calcComparisonPct(current, previous) {
  const curr = Number(current) || 0;
  const prev = Number(previous) || 0;
  if (prev <= 0) return null;
  return Math.round(((curr - prev) / prev) * 1000) / 10;
}

function formatShortDate(date) {
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function buildTrendWindow(totalDays, bucketDays, learnerSeries, courseEnrolmentPairs, now) {
  const endOfToday = new Date(now);
  endOfToday.setHours(23, 59, 59, 999);

  const windowStart = new Date(endOfToday);
  windowStart.setDate(windowStart.getDate() - (totalDays - 1));
  windowStart.setHours(0, 0, 0, 0);

  const numBuckets = Math.ceil(totalDays / bucketDays);
  const buckets = [];
  for (let i = 0; i < numBuckets; i += 1) {
    const start = new Date(windowStart);
    start.setDate(start.getDate() + i * bucketDays);
    const end = new Date(start);
    end.setDate(end.getDate() + bucketDays);
    if (end > endOfToday) end.setTime(endOfToday.getTime() + 1);

    const endLabelDate = new Date(end.getTime() - 1);
    const label =
      bucketDays === 1
        ? formatShortDate(start)
        : `${formatShortDate(start)}–${endLabelDate.getDate()}`;

    buckets.push({
      label,
      fullLabel:
        bucketDays === 1
          ? formatShortDate(start)
          : `${formatShortDate(start)} – ${formatShortDate(endLabelDate)}`,
      startMs: start.getTime(),
      endMs: end.getTime(),
      registered: 0,
      enrolled: 0,
      activated: 0,
      courseEnrolments: 0,
      cumulativeCourseEnrolments: 0,
    });
  }

  const findBucket = (tsValue) => {
    if (!tsValue) return null;
    const ms = new Date(tsValue).getTime();
    if (!Number.isFinite(ms) || ms < windowStart.getTime() || ms >= buckets[buckets.length - 1].endMs) {
      return null;
    }
    const idx = Math.min(
      buckets.length - 1,
      Math.max(0, Math.floor((ms - windowStart.getTime()) / (bucketDays * 86400000)))
    );
    return buckets[idx];
  };

  for (const l of learnerSeries) {
    const regB = findBucket(l.createdAt);
    if (regB) regB.registered += 1;

    if (l.isProgramEnrolled) {
      const enrB = findBucket(l.enrolledAt);
      if (enrB) enrB.enrolled += 1;
    }

    if (l.isActivatedLearner) {
      const actB = findBucket(l.activatedAt);
      if (actB) actB.activated += 1;
    }
  }

  let baselineCourseEnrolments = 0;
  for (const pair of courseEnrolmentPairs) {
    const ms = pair.enrolledAt ? new Date(pair.enrolledAt).getTime() : NaN;
    if (Number.isFinite(ms) && ms < windowStart.getTime()) {
      baselineCourseEnrolments += 1;
      continue;
    }
    const pB = findBucket(pair.enrolledAt);
    if (pB) pB.courseEnrolments += 1;
  }

  let runningCumulative = baselineCourseEnrolments;
  let windowRegistered = 0;
  let windowEnrolled = 0;
  let windowActivated = 0;
  let windowCourseEnrolments = 0;

  for (const b of buckets) {
    runningCumulative += b.courseEnrolments;
    b.cumulativeCourseEnrolments = runningCumulative;
    windowRegistered += b.registered;
    windowEnrolled += b.enrolled;
    windowActivated += b.activated;
    windowCourseEnrolments += b.courseEnrolments;
  }

  return {
    buckets: buckets.map(({ startMs, endMs, ...rest }) => rest),
    totals: {
      registered: windowRegistered,
      enrolled: windowEnrolled,
      activated: windowActivated,
      courseEnrolments: windowCourseEnrolments,
    },
  };
}

/** GET /api/admin/overview — the numbers on the admin home page. */
async function getOverview(req, res, next) {
  try {
    const now = new Date();
    const istBounds = getKolkataMonthBounds(now);
    const monthStart = new Date(now);
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);

    const prevMonthStart = new Date(monthStart);
    prevMonthStart.setMonth(prevMonthStart.getMonth() - 1);

    const learnerFilter = { role: { $ne: 'admin' }, status: { $ne: 'deleted' } };

    const [
      learners,
      newLearners,
      prevMonthNewLearners,
      suspended,
      courses,
      publishedCourses,
      paymentTotals,
      awaitingReview,
      certificates,
      recentPayments,
      recentLearners,
      recentActivity,
      enrolmentData,
      revenueBreakdown,
      prevMonthRevenueLookup,
      strictCollections,
      allLessons,
      allProgressRows,
      allPackages,
    ] = await Promise.all([
      User.countDocuments(learnerFilter),
      User.countDocuments({ ...learnerFilter, createdAt: { $gte: monthStart } }),
      User.countDocuments({ ...learnerFilter, createdAt: { $gte: prevMonthStart, $lt: monthStart } }),
      User.countDocuments({ ...learnerFilter, status: 'suspended' }),
      Course.countDocuments(),
      Course.countDocuments({ published: { $ne: false } }),
      Enrollment.aggregate([
        { $match: { amount: { $gt: 0 } } },
        { $group: { _id: '$status', count: { $sum: 1 }, amount: { $sum: '$amount' } } },
      ]),
      Submission.countDocuments({ status: { $in: ['submitted', 'under_review'] } }),
      Certificate.countDocuments({ kind: 'course' }),
      Enrollment.find({ amount: { $gt: 0 } })
        .populate('studentId', 'name email')
        .populate('courseId', 'title')
        .sort({ updatedAt: -1 })
        .limit(6),
      User.find(learnerFilter).sort({ createdAt: -1 }).limit(6),
      // The activity log is Super-Admin-only, so its preview is too.
      req.user.staffRole() === 'super_admin' ? ActivityLog.find().sort({ createdAt: -1 }).limit(8) : [],
      classifyLearnersEnrolment({
        monthStart,
        includePerLearner: true,
        includeDashboardSeries: true,
        includeStrictKpiMonthly: true,
        strictThisMonthStart: istBounds.thisMonthStart,
        strictPrevMonthStart: istBounds.prevMonthStart,
      }),
      computeSourceSeparatedRevenue({ monthStart, lmsCheckoutOnly: true }),
      computeSourceSeparatedRevenue({ monthStart: prevMonthStart, lmsCheckoutOnly: true }),
      computeStrictVerifiedCollectionsSummary({
        thisMonthStart: istBounds.thisMonthStart,
        prevMonthStart: istBounds.prevMonthStart,
        lmsCheckoutOnly: true,
      }),
      Lesson.find().select('_id courseId duration').lean(),
      Progress.find().select('studentId lessonId courseId percent completed watchedSeconds duration').lean(),
      Package.find().select('name identifier tier price').sort({ tier: 1, price: 1 }).lean(),
    ]);

    const byStatus = Object.fromEntries(paymentTotals.map((r) => [r._id, r]));
    const { learnerSeries = [], courseEnrolmentPairs = [] } = enrolmentData.dashboardSeries || {};

    // Period-over-period comparisons (current calendar month vs previous calendar month)
    let prevMonthEnrolledLearners = 0;
    let currentMonthActivatedLearners = 0;
    let prevMonthActivatedLearners = 0;
    for (const l of learnerSeries) {
      if (l.isProgramEnrolled && l.enrolledAt) {
        const ts = new Date(l.enrolledAt);
        if (ts >= prevMonthStart && ts < monthStart) prevMonthEnrolledLearners += 1;
      }
      if (l.isActivatedLearner && l.activatedAt) {
        const ts = new Date(l.activatedAt);
        if (ts >= monthStart) currentMonthActivatedLearners += 1;
        else if (ts >= prevMonthStart && ts < monthStart) prevMonthActivatedLearners += 1;
      }
    }

    let prevMonthCourseEnrolments = 0;
    for (const p of courseEnrolmentPairs) {
      if (p.enrolledAt) {
        const ts = new Date(p.enrolledAt);
        if (ts >= prevMonthStart && ts < monthStart) prevMonthCourseEnrolments += 1;
      }
    }

    const prevMonthVerifiedRevenue = Math.max(
      0,
      (prevMonthRevenueLookup.monthVerifiedCollections || 0) - (revenueBreakdown.monthVerifiedCollections || 0)
    );

    const comparisons = {
      registeredPct: calcComparisonPct(newLearners, prevMonthNewLearners),
      enrolledPct: calcComparisonPct(enrolmentData.newLearnersThisMonth, prevMonthEnrolledLearners),
      activatedPct: calcComparisonPct(currentMonthActivatedLearners, prevMonthActivatedLearners),
      courseEnrolmentsPct: calcComparisonPct(enrolmentData.monthCourseEnrolments, prevMonthCourseEnrolments),
      collectionsPct: calcComparisonPct(revenueBreakdown.monthVerifiedCollections, prevMonthVerifiedRevenue),
      prevMonthCollections: prevMonthVerifiedRevenue,
      prevMonthEnrolledLearners,
      prevMonthCourseEnrolments,
      prevMonthRegistered: prevMonthNewLearners,
    };

    // 7 / 30 / 90 day trends
    const trends = {
      '7d': buildTrendWindow(7, 1, learnerSeries, courseEnrolmentPairs, now),
      '30d': buildTrendWindow(30, 3, learnerSeries, courseEnrolmentPairs, now),
      '90d': buildTrendWindow(91, 7, learnerSeries, courseEnrolmentPairs, now),
    };

    // Learner status donut breakdown
    const learnerStatusBreakdown = {
      totalRegistered: enrolmentData.registeredTotal ?? learners,
      activated: enrolmentData.activatedLearners ?? 0,
      pendingActivation: enrolmentData.pendingActivationLearners ?? 0,
      notEnrolled: enrolmentData.notEnrolledTotal ?? 0,
      suspendedEnrolled: enrolmentData.suspendedEnrolledLearners ?? 0,
    };

    // Enrollment by program (Basic LMS, Partial LMS, Full LMS, Other configured packages)
    const canonicalProgramOrder = ['Basic LMS', 'Partial LMS', 'Full LMS'];
    const canonicalCounts = { 'Basic LMS': 0, 'Partial LMS': 0, 'Full LMS': 0 };
    const otherProgramMap = new Map();

    for (const pkg of allPackages) {
      const pName = String(pkg.name || '').trim();
      if (pName && !canonicalProgramOrder.includes(pName) && !otherProgramMap.has(pName)) {
        otherProgramMap.set(pName, 0);
      }
    }

    const totalEnrolledLearners = enrolmentData.totalLearners || 0;
    for (const l of learnerSeries) {
      if (!l.isProgramEnrolled) continue;
      const rawName = String(l.programName || l.programEnrolmentLabel || 'Other Configured Packages').trim();
      if (/^basic\s*lms$/i.test(rawName)) {
        canonicalCounts['Basic LMS'] += 1;
      } else if (/^partial\s*lms$/i.test(rawName)) {
        canonicalCounts['Partial LMS'] += 1;
      } else if (/^full\s*lms(\s*(package|system|access))?$/i.test(rawName)) {
        canonicalCounts['Full LMS'] += 1;
      } else {
        otherProgramMap.set(rawName, (otherProgramMap.get(rawName) || 0) + 1);
      }
    }

    const otherTotalCount = Array.from(otherProgramMap.values()).reduce((sum, n) => sum + n, 0);
    const otherDetails = Array.from(otherProgramMap.entries())
      .filter(([, count]) => count > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({
        name,
        count,
        percent: totalEnrolledLearners > 0 ? Math.round((count / totalEnrolledLearners) * 1000) / 10 : 0,
      }));

    const programBreakdown = [
      ...canonicalProgramOrder.map((name) => ({
        key: name.toLowerCase().replace(/\s+/g, '_'),
        label: name,
        count: canonicalCounts[name],
        percent: totalEnrolledLearners > 0 ? Math.round((canonicalCounts[name] / totalEnrolledLearners) * 1000) / 10 : 0,
      })),
      {
        key: 'other_packages',
        label: 'Other Configured Packages',
        count: otherTotalCount,
        percent: totalEnrolledLearners > 0 ? Math.round((otherTotalCount / totalEnrolledLearners) * 1000) / 10 : 0,
        details: otherDetails,
      },
    ];

    // Course Progress summary using existing Lesson + Progress + lessonProgressService rules
    const lessonsByCourse = new Map();
    for (const lesson of allLessons) {
      const cid = String(lesson.courseId);
      if (!lessonsByCourse.has(cid)) lessonsByCourse.set(cid, []);
      lessonsByCourse.get(cid).push(lesson);
    }
    const progressByStudentLesson = new Map();
    const progressByStudent = new Map();
    for (const p of allProgressRows) {
      const sid = String(p.studentId);
      const lid = String(p.lessonId);
      progressByStudentLesson.set(`${sid}:${lid}`, p);
      if (!progressByStudent.has(sid)) progressByStudent.set(sid, []);
      progressByStudent.get(sid).push(p);
    }
    const coursesByStudent = new Map();
    for (const pair of courseEnrolmentPairs) {
      if (!coursesByStudent.has(pair.studentId)) coursesByStudent.set(pair.studentId, new Set());
      coursesByStudent.get(pair.studentId).add(pair.courseId);
    }

    let totalAssignedLessons = 0;
    let completedLessonsCount = 0;
    let inProgressLessonsCount = 0;
    let notStartedLessonsCount = 0;
    let sumLearnerProgressPct = 0;
    let learnersWithAssignedLessons = 0;

    for (const [sid, courseIdSet] of coursesByStudent.entries()) {
      const assignedLessons = [];
      for (const cid of courseIdSet) {
        const cLessons = lessonsByCourse.get(cid) || [];
        for (const lesson of cLessons) {
          assignedLessons.push(lesson);
          totalAssignedLessons += 1;
          const p = progressByStudentLesson.get(`${sid}:${String(lesson._id)}`);
          if (p?.completed) {
            completedLessonsCount += 1;
          } else if (p && (Number(p.percent) > 0 || Number(p.watchedSeconds) > 0)) {
            inProgressLessonsCount += 1;
          } else {
            notStartedLessonsCount += 1;
          }
        }
      }
      if (assignedLessons.length > 0) {
        const studentProgressRows = progressByStudent.get(sid) || [];
        const cp = lessonProgress.computeCourseProgress(assignedLessons, studentProgressRows);
        sumLearnerProgressPct += cp.progress;
        learnersWithAssignedLessons += 1;
      }
    }

    const courseProgressSummary = {
      averageProgress:
        learnersWithAssignedLessons > 0 ? Math.round((sumLearnerProgressPct / learnersWithAssignedLessons) * 10) / 10 : 0,
      completedLessons: completedLessonsCount,
      inProgressLessons: inProgressLessonsCount,
      notStartedLessons: notStartedLessonsCount,
      totalAssignedLessons,
      trackedLearnersCount: learnersWithAssignedLessons,
    };

    // Recent enrollments table rows (sorted newest enrolment first)
    const recentEnrollments = learnerSeries
      .filter((l) => l.isProgramEnrolled)
      .sort((a, b) => new Date(b.enrolledAt || b.createdAt || 0) - new Date(a.enrolledAt || a.createdAt || 0))
      .slice(0, 8)
      .map((l) => ({
        id: l.id,
        name: l.name,
        email: l.email,
        program: l.programName || l.programEnrolmentLabel || 'Program Enrolled',
        enrolledAt: l.enrolledAt || l.createdAt,
        activationStatus: l.lmsAccessStatus,
      }));

    res.json({
      learners: {
        total: enrolmentData.registeredTotal ?? learners,
        newThisMonth: newLearners,
        suspended: enrolmentData.suspendedTotal ?? suspended,
        enrolled: enrolmentData.enrolledTotal ?? enrolmentData.totalLearners ?? 0,
        notEnrolled: enrolmentData.notEnrolledTotal ?? 0,
        suspendedEnrolled: enrolmentData.suspendedEnrolledLearners ?? 0,
        suspendedNotEnrolled: enrolmentData.suspendedNotEnrolledLearners ?? 0,
      },
      enrolments: {
        totalLearners: enrolmentData.totalLearners,
        totalCourseEnrolments: enrolmentData.totalCourseEnrolments,
        newLearnersThisMonth: enrolmentData.newLearnersThisMonth,
        monthCourseEnrolments: enrolmentData.monthCourseEnrolments,
        activatedLearners: enrolmentData.activatedLearners,
        pendingActivationLearners: enrolmentData.pendingActivationLearners,
        suspendedEnrolledLearners: enrolmentData.suspendedEnrolledLearners ?? 0,
      },
      courses: { total: courses, published: publishedCourses },
      payments: {
        successfulAmount: revenueBreakdown.totalVerifiedCollections,
        successfulCount: revenueBreakdown.totalVerifiedCount,
        monthAmount: revenueBreakdown.monthVerifiedCollections,
        lmsRazorpayRevenue: revenueBreakdown.lmsRazorpayRevenue,
        lmsRazorpayCount: revenueBreakdown.lmsRazorpayCount,
        externalRazorpayRevenue: revenueBreakdown.externalRazorpayRevenue,
        externalRazorpayCount: revenueBreakdown.externalRazorpayCount,
        externalPendingVerificationCount: revenueBreakdown.externalPendingVerificationCount,
        externalPendingVerificationAmount: revenueBreakdown.externalPendingVerificationAmount,
        manualVerifiedRevenue: revenueBreakdown.manualVerifiedRevenue,
        manualVerifiedCount: revenueBreakdown.manualVerifiedCount,
        otherVerifiedRevenue: revenueBreakdown.otherVerifiedRevenue,
        otherVerifiedCount: revenueBreakdown.otherVerifiedCount,
        pendingCount: revenueBreakdown.pendingPayments.count,
        pendingAmount: revenueBreakdown.pendingPayments.amount,
        outstandingAmount: revenueBreakdown.outstandingBalances.amount,
        failedCount: revenueBreakdown.failedPayments.count ?? 0,
        failedAmount: revenueBreakdown.failedPayments.amount,
        refundedCount: revenueBreakdown.refundedPayments.count,
        refundedAmount: revenueBreakdown.refundedPayments.amount,
        monthBySource: revenueBreakdown.monthBySource,
      },
      comparisons,
      kpiMonthly: {
        timezone: 'Asia/Kolkata',
        thisMonthStart: istBounds.thisMonthStart.toISOString(),
        prevMonthStart: istBounds.prevMonthStart.toISOString(),
        registered: enrolmentData.strictKpiMonthly?.registered || {
          total: enrolmentData.registeredTotal ?? learners,
          thisMonth: 0,
          lastMonth: 0,
          missingDateCount: 0,
        },
        enrolled: enrolmentData.strictKpiMonthly?.enrolled || {
          total: enrolmentData.totalLearners ?? 0,
          thisMonth: 0,
          lastMonth: 0,
          missingDateCount: 0,
        },
        activated: enrolmentData.strictKpiMonthly?.activated || {
          total: enrolmentData.activatedLearners ?? 0,
          thisMonth: 0,
          lastMonth: 0,
          missingDateCount: 0,
        },
        pendingActivation: enrolmentData.strictKpiMonthly?.pendingActivation || {
          total: enrolmentData.pendingActivationLearners ?? 0,
          fromThisMonth: 0,
          older: 0,
          missingDateCount: 0,
        },
        collections: strictCollections,
      },
      trends,
      learnerStatusBreakdown,
      programBreakdown,
      courseProgressSummary,
      recentEnrollments,
      awaitingReview,
      certificates,
      recentPayments,
      recentLearners,
      recentActivity,
    });
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/activity?group=all|admin|learner|security&actorType=&category=&search=&from=&to=&page=&limit= */
async function listActivity(req, res, next) {
  try {
    const { group = 'all', actorType, category, search, from, to } = req.query;
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(10, Number(req.query.limit) || 50));

    const baseFilter = {};
    if (category && ActivityLog.CATEGORIES.includes(category)) baseFilter.category = category;
    if (actorType && ActivityLog.ACTOR_TYPES.includes(actorType)) baseFilter.actorType = actorType;
    if (search && String(search).trim()) {
      const pattern = new RegExp(escapeRegex(String(search).trim()), 'i');
      baseFilter.$or = [
        { summary: pattern },
        { actorName: pattern },
        { actorEmail: pattern },
        { action: pattern },
        { entityType: pattern },
      ];
    }

    const range = {};
    if (from && !Number.isNaN(new Date(from).getTime())) range.$gte = new Date(from);
    if (to && !Number.isNaN(new Date(to).getTime())) {
      const end = new Date(to);
      end.setHours(23, 59, 59, 999);
      range.$lte = end;
    }
    if (Object.keys(range).length) baseFilter.createdAt = range;

    const filter = { ...baseFilter };
    if (group && group !== 'all' && ActivityLog.ACTIVITY_GROUPS.includes(group)) {
      filter.activityGroup = group;
    }

    const [entries, total, groupBreakdown, globalBreakdown] = await Promise.all([
      ActivityLog.find(filter).sort({ createdAt: -1 }).skip((page - 1) * pageSize).limit(pageSize),
      ActivityLog.countDocuments(filter),
      ActivityLog.aggregate([
        { $match: baseFilter },
        { $group: { _id: '$activityGroup', count: { $sum: 1 } } },
      ]),
      ActivityLog.aggregate([{ $group: { _id: '$activityGroup', count: { $sum: 1 } } }]),
    ]);

    const toCountMap = (rows) => {
      const map = { admin: 0, learner: 0, security: 0, all: 0 };
      for (const row of rows) {
        if (row._id && map[row._id] !== undefined) map[row._id] = row.count;
        else map.admin += row.count;
        map.all += row.count;
      }
      return map;
    };

    res.json({
      entries,
      total,
      page,
      pageSize,
      pages: Math.max(1, Math.ceil(total / pageSize)),
      counts: toCountMap(groupBreakdown),
      globalCounts: toCountMap(globalBreakdown),
    });
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/certificates?search=&courseId= — issued course certificates. */
async function listCertificates(req, res, next) {
  try {
    const { search, courseId } = req.query;
    const filter = { kind: 'course' };
    if (courseId) filter.courseId = courseId;
    if (search) {
      const pattern = new RegExp(escapeRegex(String(search).trim()), 'i');
      const users = await User.find({ $or: [{ name: pattern }, { email: pattern }] }).select('_id');
      filter.$or = [
        { recipientName: pattern },
        { serial: pattern },
        { courseTitle: pattern },
        { userId: { $in: users.map((u) => u._id) } },
      ];
    }

    const certificates = await Certificate.find(filter)
      .populate('userId', 'name email')
      .sort({ issuedAt: -1 })
      .limit(1000);
    res.json(certificates);
  } catch (err) {
    next(err);
  }
}

module.exports = { getOverview, listActivity, listCertificates };
