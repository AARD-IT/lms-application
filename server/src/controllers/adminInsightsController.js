const ActivityLog = require('../models/ActivityLog');
const Certificate = require('../models/Certificate');
const Course = require('../models/Course');
const Enrollment = require('../models/Enrollment');
const Submission = require('../models/Submission');
const User = require('../models/User');
const { computeAdminEnrolmentSummary } = require('../services/enrolmentService');
const { computeSourceSeparatedRevenue } = require('../services/packagePaymentService');

/**
 * Read-only admin views: the overview dashboard, the activity log and the
 * issued-certificates register.
 */

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** GET /api/admin/overview — the numbers on the admin home page. */
async function getOverview(req, res, next) {
  try {
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);

    const learnerFilter = { role: { $ne: 'admin' }, status: { $ne: 'deleted' } };

    const [
      learners,
      newLearners,
      suspended,
      courses,
      publishedCourses,
      paymentTotals,
      monthRevenue,
      awaitingReview,
      certificates,
      recentPayments,
      recentLearners,
      recentActivity,
      enrolmentSummary,
      revenueBreakdown,
    ] = await Promise.all([
      User.countDocuments(learnerFilter),
      User.countDocuments({ ...learnerFilter, createdAt: { $gte: monthStart } }),
      User.countDocuments({ ...learnerFilter, status: 'suspended' }),
      Course.countDocuments(),
      Course.countDocuments({ published: { $ne: false } }),
      Enrollment.aggregate([
        { $match: { amount: { $gt: 0 } } },
        { $group: { _id: '$status', count: { $sum: 1 }, amount: { $sum: '$amount' } } },
      ]),
      Enrollment.aggregate([
        { $match: { status: 'completed', amount: { $gt: 0 }, confirmedAt: { $gte: monthStart } } },
        { $group: { _id: null, amount: { $sum: '$amount' } } },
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
      computeAdminEnrolmentSummary({ monthStart }),
      computeSourceSeparatedRevenue({ monthStart }),
    ]);

    const byStatus = Object.fromEntries(paymentTotals.map((r) => [r._id, r]));

    res.json({
      learners: {
        total: enrolmentSummary.registeredTotal ?? learners,
        newThisMonth: newLearners,
        suspended: enrolmentSummary.suspendedTotal ?? suspended,
        enrolled: enrolmentSummary.enrolledTotal ?? enrolmentSummary.totalLearners ?? 0,
        notEnrolled: enrolmentSummary.notEnrolledTotal ?? 0,
        suspendedEnrolled: enrolmentSummary.suspendedEnrolledLearners ?? 0,
        suspendedNotEnrolled: enrolmentSummary.suspendedNotEnrolledLearners ?? 0,
      },
      enrolments: {
        totalLearners: enrolmentSummary.totalLearners,
        totalCourseEnrolments: enrolmentSummary.totalCourseEnrolments,
        newLearnersThisMonth: enrolmentSummary.newLearnersThisMonth,
        monthCourseEnrolments: enrolmentSummary.monthCourseEnrolments,
        activatedLearners: enrolmentSummary.activatedLearners,
        pendingActivationLearners: enrolmentSummary.pendingActivationLearners,
        suspendedEnrolledLearners: enrolmentSummary.suspendedEnrolledLearners ?? 0,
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
        failedCount: revenueBreakdown.failedPayments.count || byStatus.failed?.count || 0,
        failedAmount: revenueBreakdown.failedPayments.amount,
        refundedCount: revenueBreakdown.refundedPayments.count,
        refundedAmount: revenueBreakdown.refundedPayments.amount,
        monthBySource: revenueBreakdown.monthBySource,
      },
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
