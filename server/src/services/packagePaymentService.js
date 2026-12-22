const Enrollment = require('../models/Enrollment');
const PaymentInstallment = require('../models/PaymentInstallment');
const ExternalPaymentVerification = require('../models/ExternalPaymentVerification');
const PaymentReminderConfig = require('../models/PaymentReminderConfig');
const PaymentReminderLog = require('../models/PaymentReminderLog');
const UserEntitlement = require('../models/UserEntitlement');
const DeviceActivation = require('../models/DeviceActivation');
const Course = require('../models/Course');
const CourseAccess = require('../models/CourseAccess');
const Package = require('../models/Package');
const User = require('../models/User');
const entitlementService = require('./entitlementService');
const packageService = require('./packageService');
const { notifyUser } = require('./notificationService');
const { PAYMENT_SOURCES, PAYMENT_SOURCE_LABELS, resolveCouponTierByInput } = require('../constants');

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Classifies a payment record into one of the canonical, non-overlapping sources:
 *  - lms_razorpay      : Paid and verified inside LMS Razorpay checkout/webhook
 *  - external_razorpay : Paid directly to the company externally and verified by admin
 *  - manual_admin      : Bank transfer / UPI / cash manually verified by admin
 *  - free_or_coupon    : Zero-cash free or 100% coupon redemption
 *  - other             : Legacy or unattributed verified payment
 */
function classifyPaymentSource(record, recordKind = 'enrollment') {
  if (!record) return PAYMENT_SOURCES.OTHER;
  if (recordKind === 'external') return PAYMENT_SOURCES.EXTERNAL_RAZORPAY;

  if (record.paymentSource && Object.values(PAYMENT_SOURCES).includes(record.paymentSource)) {
    return record.paymentSource;
  }

  if (record.externalPaymentId) {
    return PAYMENT_SOURCES.EXTERNAL_RAZORPAY;
  }

  const amount = Number(record.amount ?? record.paidAmount ?? 0);
  if (amount <= 0 || record.method === 'free') {
    return PAYMENT_SOURCES.FREE_COUPON;
  }

  const ref = String(record.reference || '').trim();
  const method = String(record.method || '').toLowerCase();
  const gateway = String(record.gateway || '').toLowerCase();

  // Only attribute LMS Razorpay when gateway is razorpay AND a genuine gateway payment ID/order verification exists
  if (
    gateway === 'razorpay' &&
    (/^pay_/i.test(ref) || (Boolean(record.gatewayOrderId) && Boolean(record.confirmedAt) && !record.confirmedBy))
  ) {
    return PAYMENT_SOURCES.LMS_RAZORPAY;
  }

  if (
    gateway === 'manual' ||
    Boolean(record.confirmedBy) ||
    ['manual', 'bank-transfer', 'upi', 'card', 'netbanking'].includes(method) ||
    /bank|upi|neft|imps/i.test(ref)
  ) {
    return PAYMENT_SOURCES.MANUAL_ADMIN;
  }

  return PAYMENT_SOURCES.OTHER;
}

function getSourceLabel(source) {
  return PAYMENT_SOURCE_LABELS[source] || PAYMENT_SOURCE_LABELS[PAYMENT_SOURCES.OTHER];
}

/** Resolves a canonical package tier key (`basic_lms` | `partial_lms` | `full_lms` | `individual` | `none`). */
function determineLearnerPackageTier(effective, student) {
  if (!effective) return 'none';
  if (student?.fullAccess || effective.hasFullCourseAccess) return 'full_lms';
  const pkgLabel = String(effective.effectiveAccessPackage || '').toLowerCase();
  if (pkgLabel.includes('full')) return 'full_lms';
  if (pkgLabel.includes('partial') || pkgLabel.includes('advanced') || pkgLabel.includes('tier 2')) return 'partial_lms';
  if (pkgLabel.includes('basic') || pkgLabel.includes('core') || pkgLabel.includes('tier 1')) return 'basic_lms';
  if (effective.allowedCourseIdSet?.size > 0) return 'individual';
  return 'none';
}

function tierDisplayLabel(tier) {
  if (tier === 'full_lms') return 'Full LMS';
  if (tier === 'partial_lms') return 'Partial LMS';
  if (tier === 'basic_lms') return 'Basic LMS';
  if (tier === 'individual') return 'Course Access';
  return 'Not Enrolled';
}

/**
 * Computes non-overlapping, source-separated revenue analytics across:
 *   1. LMS Razorpay verified payments
 *   2. External Company Razorpay verified payments
 *   3. Manually Admin verified payments
 *   4. Other verified payments
 * Also tracks Pending, Outstanding Balances, Failed, and Refunded amounts cleanly.
 */
async function computeSourceSeparatedRevenue({ monthStart } = {}) {
  const effectiveMonthStart =
    monthStart ||
    (() => {
      const d = new Date();
      d.setDate(1);
      d.setHours(0, 0, 0, 0);
      return d;
    })();

  const [enrollments, installments, externalPayments] = await Promise.all([
    Enrollment.find({
      $or: [{ amount: { $gt: 0 } }, { paidAmount: { $gt: 0 } }, { status: 'pending' }, { status: 'refunded' }],
    })
      .select(
        'studentId status amount paidAmount refundAmount refundedAt dueDate hasInstallments gateway method reference paymentSource gatewayOrderId confirmedBy confirmedAt externalPaymentId createdAt updatedAt'
      )
      .lean(),
    PaymentInstallment.find()
      .select('enrollmentId studentId status amount paidAmount dueDate gateway paymentSource reference confirmedBy confirmedAt updatedAt')
      .lean(),
    ExternalPaymentVerification.find()
      .select('studentId status amountReceived outstandingAmount paymentDate verifiedAt isUpgradePayment couponTier')
      .lean(),
  ]);

  const installmentsByEnrollment = new Map();
  for (const inst of installments) {
    const eid = String(inst.enrollmentId);
    if (!installmentsByEnrollment.has(eid)) installmentsByEnrollment.set(eid, []);
    installmentsByEnrollment.get(eid).push(inst);
  }

  const buckets = {
    lmsRazorpay: { amount: 0, count: 0 },
    externalRazorpay: { amount: 0, count: 0, pendingVerificationCount: 0, pendingVerificationAmount: 0 },
    manualAdmin: { amount: 0, count: 0 },
    otherVerified: { amount: 0, count: 0 },
  };
  const monthBuckets = { lmsRazorpay: 0, externalRazorpay: 0, manualAdmin: 0, otherVerified: 0 };

  let pendingCount = 0;
  let pendingAmount = 0;
  let outstandingCount = 0;
  let outstandingAmount = 0;
  let failedCount = 0;
  let failedAmount = 0;
  let refundedCount = 0;
  let refundedAmount = 0;

  const creditBucket = (source, amt, paidDate) => {
    if (amt <= 0 || source === PAYMENT_SOURCES.FREE_COUPON) return;
    const isMonth = paidDate && new Date(paidDate) >= effectiveMonthStart;
    if (source === PAYMENT_SOURCES.LMS_RAZORPAY) {
      buckets.lmsRazorpay.amount += amt;
      buckets.lmsRazorpay.count += 1;
      if (isMonth) monthBuckets.lmsRazorpay += amt;
    } else if (source === PAYMENT_SOURCES.EXTERNAL_RAZORPAY) {
      buckets.externalRazorpay.amount += amt;
      buckets.externalRazorpay.count += 1;
      if (isMonth) monthBuckets.externalRazorpay += amt;
    } else if (source === PAYMENT_SOURCES.MANUAL_ADMIN) {
      buckets.manualAdmin.amount += amt;
      buckets.manualAdmin.count += 1;
      if (isMonth) monthBuckets.manualAdmin += amt;
    } else {
      buckets.otherVerified.amount += amt;
      buckets.otherVerified.count += 1;
      if (isMonth) monthBuckets.otherVerified += amt;
    }
  };

  // 1. Verified and pending External Company Razorpay payments
  for (const ext of externalPayments) {
    const amt = Math.max(0, Number(ext.amountReceived || 0));
    if (ext.status === 'verified') {
      creditBucket(PAYMENT_SOURCES.EXTERNAL_RAZORPAY, amt, ext.verifiedAt || ext.paymentDate);
      if (Number(ext.outstandingAmount || 0) > 0) {
        outstandingCount += 1;
        outstandingAmount += Number(ext.outstandingAmount);
      }
    } else if (ext.status === 'pending_verification') {
      buckets.externalRazorpay.pendingVerificationCount += 1;
      buckets.externalRazorpay.pendingVerificationAmount += amt;
      pendingCount += 1;
      pendingAmount += amt;
      outstandingCount += 1;
      outstandingAmount += Number(ext.outstandingAmount || amt);
    }
  }

  // 2. In-app Enrollments and child Installments (avoiding double counting linked ExternalPaymentVerification)
  for (const enr of enrollments) {
    if (enr.externalPaymentId) continue; // Already accounted from ExternalPaymentVerification
    const childInsts = installmentsByEnrollment.get(String(enr._id)) || [];

    if (enr.status === 'refunded') {
      const refAmt = Math.max(0, Number(enr.refundAmount || enr.paidAmount || enr.amount || 0));
      refundedCount += 1;
      refundedAmount += refAmt;
      continue;
    }

    if (enr.status === 'failed') {
      failedCount += 1;
      failedAmount += Math.max(0, Number(enr.amount || 0));
      continue;
    }

    if (enr.status === 'cancelled') continue;

    if (childInsts.length > 0) {
      // Count verified paid installments separately to prevent double counting parent + child
      for (const inst of childInsts) {
        if (inst.status === 'cancelled') continue;
        const instPaid = inst.status === 'completed' ? Number(inst.amount || 0) : Number(inst.paidAmount || 0);
        if (instPaid > 0) {
          const src = classifyPaymentSource(inst, 'installment');
          creditBucket(src, instPaid, inst.confirmedAt || inst.updatedAt);
        }
        const instRem = inst.status === 'completed' ? 0 : Math.max(0, Number(inst.amount || 0) - Number(inst.paidAmount || 0));
        if (instRem > 0 && ['pending', 'partial', 'failed'].includes(inst.status)) {
          pendingCount += 1;
          pendingAmount += instRem;
          outstandingCount += 1;
          outstandingAmount += instRem;
        }
      }
      continue;
    }

    if (enr.status === 'completed') {
      const paid = Math.max(0, Number(enr.amount || 0));
      if (paid > 0) {
        const src = classifyPaymentSource(enr, 'enrollment');
        creditBucket(src, paid, enr.confirmedAt || enr.createdAt);
      }
    } else if (enr.status === 'pending') {
      const paid = Math.max(0, Number(enr.paidAmount || 0));
      if (paid > 0) {
        creditBucket(classifyPaymentSource(enr, 'enrollment'), paid, enr.updatedAt);
      }
      const rem = Math.max(0, Number(enr.amount || 0) - paid);
      if (rem > 0) {
        pendingCount += 1;
        pendingAmount += rem;
        outstandingCount += 1;
        outstandingAmount += rem;
      }
    }
  }

  const totalVerifiedCollections =
    buckets.lmsRazorpay.amount +
    buckets.externalRazorpay.amount +
    buckets.manualAdmin.amount +
    buckets.otherVerified.amount;

  const monthVerifiedCollections =
    monthBuckets.lmsRazorpay +
    monthBuckets.externalRazorpay +
    monthBuckets.manualAdmin +
    monthBuckets.otherVerified;

  const totalVerifiedCount =
    buckets.lmsRazorpay.count +
    buckets.externalRazorpay.count +
    buckets.manualAdmin.count +
    buckets.otherVerified.count;

  return {
    totalVerifiedCollections,
    totalVerifiedCount,
    monthVerifiedCollections,
    lmsRazorpayRevenue: buckets.lmsRazorpay.amount,
    lmsRazorpayCount: buckets.lmsRazorpay.count,
    externalRazorpayRevenue: buckets.externalRazorpay.amount,
    externalRazorpayCount: buckets.externalRazorpay.count,
    externalPendingVerificationCount: buckets.externalRazorpay.pendingVerificationCount,
    externalPendingVerificationAmount: buckets.externalRazorpay.pendingVerificationAmount,
    manualVerifiedRevenue: buckets.manualAdmin.amount,
    manualVerifiedCount: buckets.manualAdmin.count,
    otherVerifiedRevenue: buckets.otherVerified.amount,
    otherVerifiedCount: buckets.otherVerified.count,
    monthBySource: monthBuckets,
    pendingPayments: { count: pendingCount, amount: pendingAmount },
    outstandingBalances: { count: outstandingCount, amount: outstandingAmount },
    failedPayments: { count: failedCount, amount: failedAmount },
    refundedPayments: { count: refundedCount, amount: refundedAmount },
  };
}

/**
 * Builds per-learner package entitlement, payment obligation, outstanding balance,
 * payment source, due date, upgrade eligibility, and reminder status summary.
 */
async function getPackageLearnerPaymentSummaries({
  packageFilter = 'all',
  paymentFilter = 'all',
  sourceFilter = 'all',
  search = '',
} = {}) {
  const [learners, packages, enrollments, installments, externalPayments, entitlements, activations, reminderLogs] =
    await Promise.all([
      User.find({ role: { $ne: 'admin' }, status: { $ne: 'deleted' } })
        .select('name email phone fullAccess status createdAt paymentReminderControl')
        .sort({ createdAt: -1 })
        .lean(),
      Package.find().select('name identifier tier price isFullAccess courses').lean(),
      Enrollment.find()
        .populate('courseId', 'title price')
        .sort({ createdAt: -1 })
        .lean(),
      PaymentInstallment.find().sort({ dueDate: 1 }).lean(),
      ExternalPaymentVerification.find().sort({ paymentDate: -1, createdAt: -1 }).lean(),
      UserEntitlement.find().sort({ grantedAt: -1, createdAt: -1 }).lean(),
      DeviceActivation.find().lean(),
      PaymentReminderLog.find().sort({ createdAt: -1 }).lean(),
    ]);

  const pkgByIdentifier = new Map(packages.map((p) => [p.identifier, p]));
  const fullLmsPkg = pkgByIdentifier.get('full-lms');
  const fullLmsConfiguredPrice = fullLmsPkg ? Number(fullLmsPkg.price || 0) : null;

  const groupBy = (arr, keyFn) => {
    const m = new Map();
    for (const item of arr) {
      const k = keyFn(item);
      if (!k) continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(item);
    }
    return m;
  };

  const enrByStudent = groupBy(enrollments, (e) => String(e.studentId));
  const instByStudent = groupBy(installments, (i) => String(i.studentId));
  const extByStudent = groupBy(externalPayments, (x) => String(x.studentId));
  const entByStudent = groupBy(entitlements, (e) => String(e.studentId));
  const logsByStudent = groupBy(reminderLogs, (l) => String(l.studentId));
  const actByStudent = new Map(activations.map((a) => [String(a.studentId), a]));

  const now = new Date();
  const rows = [];
  const packageCounts = { all: 0, basic_lms: 0, partial_lms: 0, full_lms: 0, individual: 0, none: 0 };

  for (const student of learners) {
    const sid = String(student._id);
    const effective = await entitlementService.resolveEffectiveStudentAccess(student);
    const currentPackageTier = determineLearnerPackageTier(effective, student);
    const currentPackageLabel = tierDisplayLabel(currentPackageTier);

    const sEnrollments = enrByStudent.get(sid) || [];
    const sInstallments = instByStudent.get(sid) || [];
    const sExternals = extByStudent.get(sid) || [];
    const sEntitlements = entByStudent.get(sid) || [];
    const sActivation = actByStudent.get(sid) || null;
    const sLogs = logsByStudent.get(sid) || [];

    // Verified cash payments (separated strictly by source, avoiding duplicate counting)
    let verifiedPaid = 0;
    let obligationAmount = 0;
    let hasConfiguredObligation = false;
    let outstandingAmount = 0;
    let nextDueDate = null;
    let hasOverdue = false;
    let hasPending = false;
    let hasCompleted = false;
    let hasPendingExternal = false;
    const sourcesSet = new Set();

    for (const ext of sExternals) {
      sourcesSet.add(PAYMENT_SOURCES.EXTERNAL_RAZORPAY);
      if (ext.status === 'verified') {
        hasCompleted = true;
        hasConfiguredObligation = true;
        const amt = Math.max(0, Number(ext.amountReceived || 0));
        verifiedPaid += amt;
        const out = Math.max(0, Number(ext.outstandingAmount || 0));
        obligationAmount += amt + out;
        outstandingAmount += out;
        if (out > 0) {
          hasPending = true;
          if (ext.dueDate) {
            if (!nextDueDate || new Date(ext.dueDate) < new Date(nextDueDate)) nextDueDate = ext.dueDate;
            if (new Date(ext.dueDate) < now) hasOverdue = true;
          }
        }
      } else if (ext.status === 'pending_verification') {
        hasPendingExternal = true;
        hasPending = true;
        hasConfiguredObligation = true;
        const amt = Math.max(0, Number(ext.outstandingAmount || ext.amountReceived || 0));
        obligationAmount += amt;
        outstandingAmount += amt;
        if (ext.dueDate && (!nextDueDate || new Date(ext.dueDate) < new Date(nextDueDate))) {
          nextDueDate = ext.dueDate;
        }
      }
    }

    const instByEnr = groupBy(sInstallments, (i) => String(i.enrollmentId));

    for (const enr of sEnrollments) {
      if (enr.externalPaymentId) continue;
      if (enr.status === 'cancelled' || enr.status === 'refunded') continue;

      const src = classifyPaymentSource(enr, 'enrollment');
      const childs = instByEnr.get(String(enr._id)) || [];

      if (childs.length > 0) {
        hasConfiguredObligation = true;
        for (const c of childs) {
          if (c.status === 'cancelled') continue;
          const cSrc = classifyPaymentSource(c, 'installment');
          if (Number(c.paidAmount || 0) > 0 || c.status === 'completed') {
            if (cSrc !== PAYMENT_SOURCES.FREE_COUPON) sourcesSet.add(cSrc);
          }
          const cAmt = Math.max(0, Number(c.amount || 0));
          const cPaid = c.status === 'completed' ? cAmt : Math.max(0, Number(c.paidAmount || 0));
          const cOut = Math.max(0, cAmt - cPaid);
          obligationAmount += cAmt;
          verifiedPaid += cPaid;
          outstandingAmount += cOut;
          if (c.status === 'completed') hasCompleted = true;
          if (cOut > 0) {
            hasPending = true;
            if (c.dueDate) {
              if (!nextDueDate || new Date(c.dueDate) < new Date(nextDueDate)) nextDueDate = c.dueDate;
              if (new Date(c.dueDate) < now) hasOverdue = true;
            }
          }
        }
        continue;
      }

      if (Number(enr.amount || 0) > 0 || enr.status === 'pending') {
        hasConfiguredObligation = true;
        if (src !== PAYMENT_SOURCES.FREE_COUPON) sourcesSet.add(src);
        const amt = Math.max(0, Number(enr.amount || 0));
        const paid = enr.status === 'completed' ? amt : Math.max(0, Number(enr.paidAmount || 0));
        const out = enr.status === 'completed' ? 0 : Math.max(0, amt - paid);
        obligationAmount += amt;
        verifiedPaid += paid;
        outstandingAmount += out;
        if (enr.status === 'completed' && amt > 0) hasCompleted = true;
        if (out > 0 && enr.status === 'pending') {
          hasPending = true;
          if (enr.dueDate) {
            if (!nextDueDate || new Date(enr.dueDate) < new Date(nextDueDate)) nextDueDate = enr.dueDate;
            if (new Date(enr.dueDate) < now) hasOverdue = true;
          }
        }
      }
    }

    // Also include legacy DeviceActivation manual verification amount if no Enrollment/ExtPay row already recorded it
    if (
      verifiedPaid === 0 &&
      sActivation?.paymentStatus === 'verified' &&
      Number(sActivation.paymentAmount || 0) > 0 &&
      sEnrollments.filter((e) => e.status === 'completed' && e.amount > 0).length === 0
    ) {
      hasConfiguredObligation = true;
      hasCompleted = true;
      const legacyAmt = Number(sActivation.paymentAmount || 0);
      verifiedPaid = legacyAmt;
      obligationAmount = legacyAmt;
      sourcesSet.add(
        sActivation.authorizationSource === 'payment' ? PAYMENT_SOURCES.LMS_RAZORPAY : PAYMENT_SOURCES.MANUAL_ADMIN
      );
    }

    const pkgDef =
      currentPackageTier === 'basic_lms'
        ? pkgByIdentifier.get('core-skills')
        : currentPackageTier === 'partial_lms'
        ? pkgByIdentifier.get('advanced-skills')
        : currentPackageTier === 'full_lms'
        ? fullLmsPkg
        : null;

    const configuredPackagePrice = pkgDef ? Number(pkgDef.price || 0) : null;
    const primarySource =
      Array.from(sourcesSet)[0] ||
      (effective.activeSources?.includes('Coupon') || effective.activeSources?.includes('PIN')
        ? PAYMENT_SOURCES.FREE_COUPON
        : '');

    let paymentStatus = 'unscheduled';
    if (hasPendingExternal) paymentStatus = 'pending_verification';
    else if (hasOverdue) paymentStatus = 'overdue';
    else if (outstandingAmount > 0 && verifiedPaid > 0) paymentStatus = 'partial';
    else if (hasPending && outstandingAmount > 0) paymentStatus = 'pending';
    else if (hasCompleted || verifiedPaid > 0) paymentStatus = 'completed';

    const upgradeEligible = currentPackageTier === 'basic_lms' || currentPackageTier === 'partial_lms';
    const upgradeEstimatedGap =
      upgradeEligible && fullLmsConfiguredPrice !== null
        ? Math.max(0, fullLmsConfiguredPrice - verifiedPaid)
        : null;

    const reminderPaused = Boolean(student.paymentReminderControl?.paused);
    let reminderStatus = 'not_configured';
    if (reminderPaused) reminderStatus = 'paused';
    else if (paymentStatus === 'completed') reminderStatus = 'stopped_paid';
    else if (nextDueDate && outstandingAmount > 0) reminderStatus = hasOverdue ? 'overdue' : 'scheduled';

    const latestLog = sLogs[0] || null;
    const hasUpgradeCampaignSent = sLogs.some(
      (l) => l.notificationCategory === 'package_upgrade' && l.deliveryStatus === 'sent' && l.packageTier === currentPackageTier
    );

    packageCounts.all += 1;
    packageCounts[currentPackageTier] = (packageCounts[currentPackageTier] || 0) + 1;

    rows.push({
      studentId: sid,
      name: student.name,
      email: student.email,
      phone: student.phone || '',
      currentPackageTier,
      currentPackageLabel,
      effectiveAccessPackage: effective.effectiveAccessPackage || '',
      activeSources: effective.activeSources || [],
      unlockedCoursesCount: effective.allowedCourseIdSet?.size || 0,
      configuredPackagePrice,
      hasConfiguredObligation,
      obligationAmount: hasConfiguredObligation ? obligationAmount : null,
      verifiedPaidAmount: verifiedPaid,
      outstandingAmount,
      dueDate: nextDueDate,
      paymentSource: primarySource,
      paymentSourceLabel: primarySource ? getSourceLabel(primarySource) : 'Not configured',
      allPaymentSources: Array.from(sourcesSet),
      paymentStatus,
      upgradeEligible,
      upgradeTargetLabel: upgradeEligible ? 'Full LMS Package – Tier 3' : null,
      upgradeFullPrice: fullLmsConfiguredPrice,
      upgradeEstimatedDifference: upgradeEstimatedGap,
      upgradeCampaignAlreadySent: hasUpgradeCampaignSent,
      reminderPaused,
      reminderStatus,
      lastReminderSentAt: latestLog?.sentAt || null,
      installmentsCount: sInstallments.length,
      installments: sInstallments,
      externalPaymentsCount: sExternals.length,
      externalPayments: sExternals,
      entitlementsCount: sEntitlements.length,
    });
  }

  let filtered = rows;
  if (packageFilter && packageFilter !== 'all') {
    if (packageFilter === 'upgrade_eligible') filtered = filtered.filter((r) => r.upgradeEligible);
    else filtered = filtered.filter((r) => r.currentPackageTier === packageFilter);
  }
  if (paymentFilter && paymentFilter !== 'all') {
    if (paymentFilter === 'pending') {
      filtered = filtered.filter((r) => ['pending', 'partial', 'pending_verification'].includes(r.paymentStatus) || r.outstandingAmount > 0);
    } else if (paymentFilter === 'overdue') {
      filtered = filtered.filter((r) => r.paymentStatus === 'overdue');
    } else if (paymentFilter === 'completed') {
      filtered = filtered.filter((r) => r.paymentStatus === 'completed');
    }
  }
  if (sourceFilter && sourceFilter !== 'all') {
    filtered = filtered.filter(
      (r) => r.paymentSource === sourceFilter || r.allPaymentSources.includes(sourceFilter)
    );
  }
  const q = String(search || '').trim().toLowerCase();
  if (q) {
    filtered = filtered.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q) ||
        r.currentPackageLabel.toLowerCase().includes(q)
    );
  }

  return { packageCounts, learners: filtered, totalAllLearners: rows.length };
}

/**
 * Sends package-specific Full LMS upgrade notifications exclusively to eligible
 * Basic LMS or Partial LMS learners. Strictly blocks Full LMS learners and avoids duplicates.
 */
async function sendPackageUpgradeCampaign({
  targetPackageTier,
  studentIds = [],
  title = '',
  message = '',
  adminId = null,
  forceResend = false,
} = {}) {
  if (!['basic_lms', 'partial_lms'].includes(targetPackageTier)) {
    const err = new Error(
      targetPackageTier === 'full_lms'
        ? 'Full LMS learners already have full access and cannot receive package upgrade notifications.'
        : 'Select either Basic LMS or Partial LMS for an upgrade campaign.'
    );
    err.status = 400;
    throw err;
  }

  const config = await PaymentReminderConfig.findOne({ key: 'default' }).lean();
  const defaults = config?.upgradeTemplates?.[targetPackageTier] || {};
  const finalTitle =
    String(title || '').trim() ||
    defaults.title ||
    (targetPackageTier === 'basic_lms' ? 'Complete Your Learning Package Upgrade' : 'Upgrade to Full LMS');
  const finalMessage =
    String(message || '').trim() ||
    defaults.message ||
    (targetPackageTier === 'basic_lms'
      ? 'You are currently enrolled in the Basic LMS package. Complete your eligible outstanding payment or contact our admissions team to explore upgrading your access to the Full LMS package, including Statistics, Workshop, Data Science and Generative AI.'
      : 'You currently have access to the Partial LMS package. Complete your eligible remaining payment or contact our admissions team to upgrade to Full LMS and unlock Data Science and Generative AI learning resources along with your existing courses.');

  const { learners } = await getPackageLearnerPaymentSummaries({ packageFilter: targetPackageTier });
  const wantedIds = studentIds.length ? new Set(studentIds.map(String)) : null;

  const sent = [];
  const skippedDuplicate = [];
  const skippedIneligible = [];

  for (const row of learners) {
    if (wantedIds && !wantedIds.has(row.studentId)) continue;
    if (!row.upgradeEligible || row.currentPackageTier !== targetPackageTier) {
      skippedIneligible.push(row.studentId);
      continue;
    }

    const targetKey = `upgrade:${row.studentId}:${targetPackageTier}`;
    const stageKey = forceResend
      ? `upgrade_campaign_${targetPackageTier}_${Date.now()}`
      : `upgrade_campaign_${targetPackageTier}`;

    let logDoc;
    try {
      logDoc = await PaymentReminderLog.create({
        targetType: 'upgrade',
        targetKey,
        notificationCategory: 'package_upgrade',
        packageTier: targetPackageTier,
        paymentSource: row.paymentSource || '',
        studentId: row.studentId,
        courseOrPackageName: 'Full LMS Package – Tier 3',
        stageKey,
        stageLabel: `${tierDisplayLabel(targetPackageTier)} -> Full LMS Upgrade`,
        isManual: true,
        triggerSource: 'manual',
        amount: row.upgradeFullPrice || 0,
        outstandingAmount: row.outstandingAmount || 0,
        title: finalTitle,
        message: finalMessage,
        scheduledFor: new Date(),
        deliveryStatus: 'processing',
        triggeredBy: adminId || null,
      });
    } catch (err) {
      if (err && err.code === 11000) {
        skippedDuplicate.push(row.studentId);
        continue;
      }
      throw err;
    }

    try {
      const notification = await notifyUser(
        row.studentId,
        {
          type: 'package_upgrade',
          title: finalTitle,
          message: finalMessage,
          link: '/enrol/full-lms',
          meta: {
            isAutomated: false,
            packageTier: targetPackageTier,
            upgradeTargetPackage: 'full_lms',
            paymentSource: row.paymentSource || '',
            paymentAmount: row.upgradeFullPrice || null,
            outstandingAmount: row.outstandingAmount || 0,
            courseOrPackageName: 'Full LMS Package – Tier 3',
            reminderLogId: logDoc._id,
          },
        },
        { skipEmailCopy: true }
      );

      await PaymentReminderLog.updateOne(
        { _id: logDoc._id },
        { $set: { notificationId: notification?._id || null, deliveryStatus: 'sent', sentAt: new Date() } }
      );
      sent.push({ studentId: row.studentId, name: row.name, notificationId: String(notification?._id || '') });
    } catch (err) {
      await PaymentReminderLog.updateOne(
        { _id: logDoc._id },
        { $set: { deliveryStatus: 'failed', failureReason: err.message || 'Delivery failed' } }
      );
    }
  }

  // Also explicitly flag any requested studentIds who are already Full LMS so callers get clear feedback
  if (wantedIds) {
    for (const id of wantedIds) {
      if (!learners.some((r) => r.studentId === id)) {
        skippedIneligible.push(id);
      }
    }
  }

  return {
    targetPackageTier,
    sentCount: sent.length,
    sent,
    skippedDuplicateCount: skippedDuplicate.length,
    skippedIneligibleCount: skippedIneligible.length,
  };
}

/**
 * Safely upgrades an eligible Basic LMS or Partial LMS learner to Full LMS while
 * keeping all prior Enrollment, CouponRedemption, PIN DeviceActivation, and UserEntitlement
 * records completely intact. Requires verified payment or explicit Super Admin authorization.
 */
async function executePackageUpgrade({
  studentId,
  paymentSource = PAYMENT_SOURCES.MANUAL_ADMIN,
  verifiedAmount = null,
  paymentReference = '',
  externalPaymentId = null,
  enrollmentId = null,
  adminId = null,
  note = '',
  allowAdminManualGrant = false,
} = {}) {
  const student = await User.findById(studentId);
  if (!student || student.status === 'deleted') {
    const err = new Error('Learner account not found');
    err.status = 404;
    throw err;
  }

  const effective = await entitlementService.resolveEffectiveStudentAccess(student);
  const currentTier = determineLearnerPackageTier(effective, student);
  if (currentTier === 'full_lms') {
    const err = new Error('Learner already has Full LMS access');
    err.status = 400;
    throw err;
  }

  // Safety guard: never upgrade without verified payment or explicit Super Admin manual authorization
  let verifiedExternal = null;
  let verifiedEnrollment = null;

  if (externalPaymentId) {
    verifiedExternal = await ExternalPaymentVerification.findById(externalPaymentId);
    if (!verifiedExternal || verifiedExternal.status !== 'verified') {
      const err = new Error('External payment must be verified before activating Full LMS upgrade.');
      err.status = 400;
      throw err;
    }
  } else if (enrollmentId) {
    verifiedEnrollment = await Enrollment.findById(enrollmentId);
    if (!verifiedEnrollment || verifiedEnrollment.status !== 'completed') {
      const err = new Error('LMS payment must be verified as completed before activating Full LMS upgrade.');
      err.status = 400;
      throw err;
    }
  } else if (!allowAdminManualGrant) {
    const err = new Error('A verified payment record or explicit Super Admin authorization is required for upgrade.');
    err.status = 400;
    throw err;
  }

  const fullPkg = await packageService.getPackageByIdOrIdentifier('full-lms');
  const fullCourses = await Course.find({ published: { $ne: false } }).select('_id').lean();
  const fullCourseIds = fullCourses.map((c) => c._id);

  const previousActiveEntitlement = await UserEntitlement.findOne({
    studentId: student._id,
    status: 'active',
  })
    .sort({ grantedAt: -1 })
    .lean();

  const resolvedSource = verifiedExternal
    ? PAYMENT_SOURCES.EXTERNAL_RAZORPAY
    : verifiedEnrollment
    ? classifyPaymentSource(verifiedEnrollment, 'enrollment')
    : paymentSource || PAYMENT_SOURCES.MANUAL_ADMIN;

  const resolvedAmount =
    verifiedExternal?.amountReceived ??
    verifiedEnrollment?.amount ??
    (verifiedAmount !== null && verifiedAmount !== '' ? Number(verifiedAmount) : null);

  const resolvedRef =
    verifiedExternal?.razorpayPaymentId ||
    verifiedEnrollment?.reference ||
    verifiedEnrollment?.transactionId ||
    String(paymentReference || '').trim();

  // Record the upgrade as a SEPARATE independent entitlement (previous entitlements preserved!)
  const upgradeEntitlement = await UserEntitlement.create({
    studentId: student._id,
    source: resolvedSource === PAYMENT_SOURCES.MANUAL_ADMIN && allowAdminManualGrant && !resolvedAmount ? 'manual' : 'payment',
    status: 'active',
    packageTier: 'full_lms',
    packageName: fullPkg?.name || 'Full LMS Package – Tier 3',
    packageIdentifier: 'full-lms',
    enrollmentId: verifiedEnrollment?._id || null,
    courseIds: fullCourseIds,
    portalAccess: { jobPortal: false, projectPortal: false },
    grantedBy: adminId || null,
    grantedAt: new Date(),
    isUpgrade: true,
    upgradedFromPackage: currentTier,
    upgradedFromEntitlementId: previousActiveEntitlement?._id || null,
    paymentSource: resolvedSource,
    verifiedPaymentRef: resolvedRef,
    amountPaid: resolvedAmount,
    metadata: {
      note: note || `Upgraded from ${tierDisplayLabel(currentTier)} to Full LMS`,
      externalPaymentId: verifiedExternal?._id || null,
      preservedPreviousEntitlements: true,
    },
  });

  // Unlock Full LMS cleanly without altering PIN or historical coupons
  student.fullAccess = true;
  student.fullAccessGrantedAt = student.fullAccessGrantedAt || new Date();
  student.fullAccessGrantedBy = adminId || student.fullAccessGrantedBy;
  await student.save();

  for (const cid of fullCourseIds) {
    const existingGrant = await CourseAccess.findOne({ studentId: student._id, courseId: cid });
    if (!existingGrant) {
      await CourseAccess.create({
        studentId: student._id,
        courseId: cid,
        active: true,
        source: resolvedSource === PAYMENT_SOURCES.LMS_RAZORPAY ? 'razorpay' : 'payment',
        grantedBy: adminId || undefined,
      });
    } else if (!existingGrant.active) {
      existingGrant.active = true;
      existingGrant.suspended = false;
      existingGrant.suspensionReason = '';
      await existingGrant.save();
    }
  }

  await notifyUser(student._id, {
    type: 'access_granted',
    title: 'Upgraded to Full LMS',
    message: 'Your upgrade to the Full LMS package is complete! All 7 courses including Data Science and Generative AI are now unlocked.',
    link: '/my-courses',
    meta: {
      packageTier: 'full_lms',
      upgradeTargetPackage: 'full_lms',
      paymentSource: resolvedSource,
    },
  });

  return {
    upgradedFrom: currentTier,
    upgradedTo: 'full_lms',
    entitlement: upgradeEntitlement,
    paymentSource: resolvedSource,
    amountPaid: resolvedAmount,
  };
}

/**
 * Learner-safe package, verified payments, outstanding dues, installment schedule,
 * and conditional Full LMS upgrade offer for the Learner Dashboard.
 */
async function getLearnerDashboardPaymentSummary(studentOrId) {
  const isHydratedUser =
    studentOrId &&
    typeof studentOrId === 'object' &&
    studentOrId._id &&
    (studentOrId.email !== undefined || studentOrId.role !== undefined);
  const user = isHydratedUser
    ? studentOrId
    : await User.findById(studentOrId).lean();
  if (!user) return null;

  const [effective, packages, enrollments, installments, externalPayments, entitlements] = await Promise.all([
    entitlementService.resolveEffectiveStudentAccess(user),
    Package.find().select('name identifier tier price features').lean(),
    Enrollment.find({ studentId: user._id })
      .populate('courseId', 'title slug price')
      .sort({ createdAt: -1 })
      .lean(),
    PaymentInstallment.find({ studentId: user._id }).sort({ dueDate: 1 }).lean(),
    ExternalPaymentVerification.find({ studentId: user._id, status: { $ne: 'rejected' } })
      .select('packageName couponTier amountReceived paymentDate status razorpayPaymentId dueDate outstandingAmount isUpgradePayment')
      .sort({ paymentDate: -1 })
      .lean(),
    UserEntitlement.find({ studentId: user._id, status: 'active' }).sort({ grantedAt: -1 }).lean(),
  ]);

  const currentPackageTier = determineLearnerPackageTier(effective, user);
  const fullPkg = packages.find((p) => p.identifier === 'full-lms');

  const verifiedTransactions = [];
  let totalVerifiedPaid = 0;
  let outstandingBalance = 0;
  let nextDueDate = null;

  for (const ext of externalPayments) {
    if (ext.status === 'verified') {
      const amt = Math.max(0, Number(ext.amountReceived || 0));
      totalVerifiedPaid += amt;
      verifiedTransactions.push({
        id: `ext_${ext._id}`,
        title: ext.packageName || 'Package Payment',
        amount: amt,
        paymentSource: PAYMENT_SOURCES.EXTERNAL_RAZORPAY,
        paymentSourceLabel: getSourceLabel(PAYMENT_SOURCES.EXTERNAL_RAZORPAY),
        status: 'verified',
        date: ext.paymentDate,
        reference: ext.razorpayPaymentId || '',
      });
    }
    const out = Math.max(0, Number(ext.outstandingAmount || 0));
    if (out > 0) {
      outstandingBalance += out;
      if (ext.dueDate && (!nextDueDate || new Date(ext.dueDate) < new Date(nextDueDate))) nextDueDate = ext.dueDate;
    }
  }

  for (const enr of enrollments) {
    if (enr.externalPaymentId || enr.status === 'cancelled' || enr.status === 'refunded') continue;
    const src = classifyPaymentSource(enr, 'enrollment');
    if (enr.status === 'completed' && Number(enr.amount || 0) > 0) {
      totalVerifiedPaid += Number(enr.amount);
      verifiedTransactions.push({
        id: String(enr._id),
        transactionId: enr.transactionId,
        title: enr.courseId?.title || enr.packageName || 'Course Enrolment',
        amount: Number(enr.amount),
        paymentSource: src,
        paymentSourceLabel: getSourceLabel(src),
        status: 'completed',
        date: enr.confirmedAt || enr.createdAt,
        reference: enr.reference || '',
      });
    } else if (enr.status === 'pending' && !enr.hasInstallments && Number(enr.amount || 0) > 0) {
      const rem = Math.max(0, Number(enr.amount || 0) - Number(enr.paidAmount || 0));
      outstandingBalance += rem;
      if (enr.dueDate && (!nextDueDate || new Date(enr.dueDate) < new Date(nextDueDate))) nextDueDate = enr.dueDate;
    }
  }

  for (const inst of installments) {
    if (inst.status === 'cancelled') continue;
    const rem = inst.status === 'completed' ? 0 : Math.max(0, Number(inst.amount || 0) - Number(inst.paidAmount || 0));
    if (rem > 0) {
      outstandingBalance += rem;
      if (inst.dueDate && (!nextDueDate || new Date(inst.dueDate) < new Date(nextDueDate))) nextDueDate = inst.dueDate;
    }
  }

  const upgradeEligible = currentPackageTier === 'basic_lms' || currentPackageTier === 'partial_lms';

  return {
    currentPackageTier,
    currentPackageLabel: tierDisplayLabel(currentPackageTier),
    effectiveAccessPackage: effective.effectiveAccessPackage || tierDisplayLabel(currentPackageTier),
    unlockedCoursesCount: effective.allowedCourseIdSet?.size || 0,
    portalAccess: effective.portalAccess,
    activeSources: effective.activeSources || [],
    totalVerifiedPaid,
    outstandingBalance,
    nextDueDate,
    verifiedTransactions,
    installments: installments.map((i) => ({
      id: String(i._id),
      label: i.label,
      installmentNumber: i.installmentNumber,
      amount: i.amount,
      paidAmount: i.paidAmount,
      outstandingAmount: i.status === 'completed' ? 0 : Math.max(0, Number(i.amount || 0) - Number(i.paidAmount || 0)),
      dueDate: i.dueDate,
      status: i.status,
      paymentSourceLabel: getSourceLabel(classifyPaymentSource(i, 'installment')),
    })),
    entitlementsCount: entitlements.length,
    upgradeOffer: upgradeEligible && fullPkg
      ? {
          eligible: true,
          targetTier: 'full_lms',
          targetPackageName: fullPkg.name,
          fullLmsPrice: fullPkg.price,
          unlockSummary:
            currentPackageTier === 'basic_lms'
              ? 'Includes Statistics, Workshop, Data Science and Generative AI'
              : 'Unlocks Data Science and Generative AI alongside your existing courses',
          ctaPath: '/enrol/full-lms',
        }
      : null,
  };
}

/**
 * Dedicated KPI-card helper computing overall verified collections alongside strict
 * calendar-month totals (without estimating missing confirmation dates via createdAt/updatedAt).
 * Leaves computeSourceSeparatedRevenue completely untouched for existing reports/charts.
 */
async function computeStrictVerifiedCollectionsSummary({ thisMonthStart, prevMonthStart }) {
  const [enrollments, installments, externalPayments] = await Promise.all([
    Enrollment.find({
      $or: [{ amount: { $gt: 0 } }, { paidAmount: { $gt: 0 } }, { status: 'pending' }, { status: 'refunded' }],
    })
      .select('studentId status amount paidAmount gateway method paymentSource confirmedAt externalPaymentId')
      .lean(),
    PaymentInstallment.find()
      .select('enrollmentId status amount paidAmount gateway paymentSource confirmedAt')
      .lean(),
    ExternalPaymentVerification.find({ status: 'verified' })
      .select('amountReceived verifiedAt')
      .lean(),
  ]);

  const installmentsByEnrollment = new Map();
  for (const inst of installments) {
    const eid = String(inst.enrollmentId);
    if (!installmentsByEnrollment.has(eid)) installmentsByEnrollment.set(eid, []);
    installmentsByEnrollment.get(eid).push(inst);
  }

  let totalAmount = 0;
  let thisMonthAmount = 0;
  let lastMonthAmount = 0;
  let missingDateCount = 0;

  const creditStrict = (source, amt, confirmedDate) => {
    if (amt <= 0 || source === PAYMENT_SOURCES.FREE_COUPON) return;
    totalAmount += amt;
    if (!confirmedDate) {
      missingDateCount += 1;
      return;
    }
    const ts = new Date(confirmedDate);
    if (Number.isNaN(ts.getTime())) {
      missingDateCount += 1;
      return;
    }
    if (ts >= thisMonthStart) thisMonthAmount += amt;
    else if (ts >= prevMonthStart) lastMonthAmount += amt;
  };

  for (const ext of externalPayments) {
    const amt = Math.max(0, Number(ext.amountReceived || 0));
    creditStrict(PAYMENT_SOURCES.EXTERNAL_RAZORPAY, amt, ext.verifiedAt);
  }

  for (const enr of enrollments) {
    if (enr.externalPaymentId || enr.status === 'refunded' || enr.status === 'failed' || enr.status === 'cancelled') {
      continue;
    }
    const childInsts = installmentsByEnrollment.get(String(enr._id)) || [];
    if (childInsts.length > 0) {
      for (const inst of childInsts) {
        if (inst.status === 'cancelled') continue;
        const instPaid = inst.status === 'completed' ? Number(inst.amount || 0) : Number(inst.paidAmount || 0);
        if (instPaid > 0) {
          creditStrict(classifyPaymentSource(inst, 'installment'), instPaid, inst.confirmedAt);
        }
      }
      continue;
    }

    if (enr.status === 'completed') {
      const paid = Math.max(0, Number(enr.amount || 0));
      creditStrict(classifyPaymentSource(enr, 'enrollment'), paid, enr.confirmedAt);
    } else if (enr.status === 'pending') {
      const paid = Math.max(0, Number(enr.paidAmount || 0));
      if (paid > 0) {
        // Pending partial enrollments have no dedicated confirmation date (never estimate using updatedAt)
        creditStrict(classifyPaymentSource(enr, 'enrollment'), paid, enr.confirmedAt || null);
      }
    }
  }

  return {
    totalAmount,
    thisMonthAmount,
    lastMonthAmount,
    missingDateCount,
  };
}

module.exports = {
  PAYMENT_SOURCES,
  PAYMENT_SOURCE_LABELS,
  classifyPaymentSource,
  getSourceLabel,
  determineLearnerPackageTier,
  tierDisplayLabel,
  computeSourceSeparatedRevenue,
  computeStrictVerifiedCollectionsSummary,
  getPackageLearnerPaymentSummaries,
  sendPackageUpgradeCampaign,
  executePackageUpgrade,
  getLearnerDashboardPaymentSummary,
};
