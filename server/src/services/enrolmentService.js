const Course = require('../models/Course');
const CourseAccess = require('../models/CourseAccess');
const Coupon = require('../models/Coupon');
const CouponRedemption = require('../models/CouponRedemption');
const DeviceActivation = require('../models/DeviceActivation');
const Enrollment = require('../models/Enrollment');
const User = require('../models/User');
const UserEntitlement = require('../models/UserEntitlement');
const settingsService = require('./settingsService');
const razorpay = require('./razorpayService');
const packageService = require('./packageService');
const couponService = require('./couponService');
const entitlementService = require('./entitlementService');
const { notifyUser, notifyAdmins, activeLearnerIds } = require('./notificationService');
const { syncLearnerProfileToSheets, syncStudentSignupToSheets } = require('./learnerSheetsSyncService');
const { reconcileVerifiedEnrollmentPayment } = require('./paymentReminderService');
const { ACTIVATION_STATUS, PAYMENT_STATUS, COUPON_PACKAGE_TIERS, resolveCategoryByInput, resolveCouponTierByInput } = require('../constants');

/**
 * The one place course access is granted, and the payment state machine
 * that leads to it. Admin actions, the free-course checkout, the Razorpay
 * callback and its webhook all come through here, so a learner is enrolled
 * (and everyone is told) the same way whichever path got them there.
 *
 * The three kinds of access a learner can have:
 *   Full Access     User.fullAccess — every course and material, including future ones
 *   Course access   a live CourseAccess row — granted by an admin (Limited
 *                   Access), or created automatically by a paid / free enrolment
 *   Material access ResourceAccess rows — individual study materials only
 */

const rupees = (amount) => `₹${Number(amount || 0).toLocaleString('en-IN')}`;

/** True when the grant exists, is switched on, is not suspended, and has not run out. */
function isGrantLive(grant) {
  return Boolean(grant?.active) && !grant?.suspended && (!grant.expiresAt || new Date(grant.expiresAt) > new Date());
}

/**
 * Resolves live package course IDs for a verified DeviceActivation record using the
 * centralized Package / Category configuration in addition to stored authorizedCourses.
 */
async function resolvePackageCourseIdsForActivation(activation) {
  const ids = new Set((activation?.authorizedCourses || []).map((id) => String(id)));
  if (activation?.programBenefitsSnapshot?.couponCode && !activation?.pinCategory) {
    return Array.from(ids);
  }
  const categoryInput = activation?.packageCategory || activation?.packageIdentifier;
  if (categoryInput) {
    const resolved = await packageService.resolveCoursesForCategory(categoryInput);
    for (const c of resolved) {
      if (c?._id) ids.add(String(c._id));
    }
  } else if (activation?.packageId) {
    const pkg = await packageService.getPackageByIdOrIdentifier(String(activation.packageId));
    if (pkg) {
      const resolved = await packageService.resolveCoursesForPackage(pkg);
      for (const c of resolved) {
        if (c?._id) ids.add(String(c._id));
      }
    }
  }
  return Array.from(ids);
}

/**
 * Whether `user` may open a course's lessons, videos and materials.
 * Returns { allowed, via: 'staff' | 'full' | 'grant' | 'enrollment' | 'activation', reason?: 'none' | 'expired' | 'suspended', suspensionReason?: string }.
 * Valid access sources include:
 * - Staff role
 * - Full Access (User.fullAccess)
 * - Live CourseAccess grant (manual admin grant, complimentary access, bulk)
 * - Completed Enrollment (verified individual Razorpay payment)
 * - Valid PIN / DeviceActivation package including this course
 */
async function courseAccessFor(user, courseId) {
  if (!user || !courseId) return { allowed: false, reason: 'none' };
  if (user.role === 'admin') return { allowed: true, via: 'staff' };

  const key = String(courseId);
  const effective = await entitlementService.resolveEffectiveStudentAccess(user);

  // Explicit course suspension blocks even full access
  if (effective.suspendedCourseIdSet.has(key)) {
    const grant = await CourseAccess.findOne({ studentId: user._id, courseId }).lean();
    return {
      allowed: false,
      reason: 'suspended',
      suspensionReason: grant?.suspensionReason || 'Your access to this course has been suspended.',
      suspendedAt: grant?.suspendedAt || null,
      grant,
    };
  }

  if (effective.allowedCourseIdSet.has(key)) {
    const src = effective.courseSourceMap.get(key) || 'grant';
    const via =
      src === 'pin'
        ? 'activation'
        : src === 'coupon'
        ? 'coupon'
        : src === 'full'
        ? 'full'
        : src === 'enrollment'
        ? 'enrollment'
        : 'grant';
    return { allowed: true, via, source: src };
  }

  // Distinguish revoked PIN activation vs expired grant when no live entitlement remains
  if (effective.pinState?.isRevoked) {
    return {
      allowed: false,
      reason: 'suspended',
      suspensionReason:
        effective.pinState.activation?.revocationReason || 'Your course activation has been revoked.',
    };
  }

  const grant = await CourseAccess.findOne({ studentId: user._id, courseId }).lean();
  if ((grant && !isGrantLive(grant) && grant.expiresAt && new Date(grant.expiresAt) <= new Date()) || effective.effectiveAccessStatus === 'Expired') {
    return { allowed: false, reason: 'expired', grant };
  }

  return { allowed: false, reason: 'none' };
}

/**
 * Every active learner who can currently open a course: live grants plus
 * Full Access accounts (excluding any explicitly suspended for this course).
 * The audience for "new lesson", "new task" and course-specific events.
 */
async function learnerIdsWithAccess(courseId) {
  const grants = await CourseAccess.find({ courseId, active: true }).select('studentId active suspended expiresAt');
  const live = grants.filter(isGrantLive).map((g) => g.studentId);
  const suspendedLearnerIds = grants.filter((g) => g.suspended).map((g) => g.studentId);
  return activeLearnerIds({
    $or: [
      { _id: { $in: live } },
      { fullAccess: true, _id: { $nin: suspendedLearnerIds } },
    ],
  });
}

/**
 * Ids of the courses a learner can open through their own grants, verified payments,
 * manual authorizations, or activated PIN/packages.
 */
async function grantedCourseIds(studentId) {
  const effective = await entitlementService.resolveEffectiveStudentAccess(studentId);
  return Array.from(effective.allowedCourseIdSet);
}

/**
 * Turns Full Access on or off for a learner. Returns true when it changed.
 * Course grants are untouched either way.
 */
async function setFullAccess(student, enabled, { by } = {}) {
  if (Boolean(student.fullAccess) === Boolean(enabled)) return false;

  student.fullAccess = Boolean(enabled);
  student.fullAccessGrantedAt = enabled ? new Date() : undefined;
  student.fullAccessGrantedBy = enabled ? by : undefined;
  await student.save();

  await notifyUser(student._id, enabled
    ? {
        type: 'access_granted',
        title: 'Full access granted',
        message: 'You now have access to every course and learning material, including new courses as they are added.',
        link: '/my-courses',
      }
    : {
        type: 'access_revoked',
        title: 'Full access ended',
        message: 'Your all-course access has ended. Courses you were enrolled in or paid for individually are still available.',
        link: '/my-courses',
      });
  if (student.role === 'student') {
    syncStudentSignupToSheets(student).catch((err) => {
      console.error('[sheets-signup] full-access sync error:', err?.message || err);
    });
  }
  return true;
}

/**
 * Grants (or re-activates) a learner's access to a course.
 *
 * Returns { grant, alreadyActive }. An access that is already live is left
 * untouched — re-running a grant must not quietly extend an expiry date.
 *
 * Options:
 *   by             the staff user granting it (absent for checkout / gateway)
 *   source         'payment' | 'free' | 'manual' | 'bulk'
 *   learnerNotice  { title, message, setting? } — what the learner is told; false for nothing
 *   notifyStaff    tell the admin team "learner enrolled" (default true)
 */
async function grantCourseAccess(studentId, course, { by, source = 'manual', learnerNotice, notifyStaff = true } = {}) {
  const existing = await CourseAccess.findOne({ studentId, courseId: course._id });
  const alreadyLive = isGrantLive(existing);

  const { learning } = await settingsService.get();
  const expiresAt =
    learning.accessDurationDays > 0 ? new Date(Date.now() + learning.accessDurationDays * 86400000) : null;

  const grant = await CourseAccess.findOneAndUpdate(
    { studentId, courseId: course._id },
    {
      $set: {
        active: true,
        suspended: false,
        suspensionReason: '',
        suspendedBy: null,
        suspendedAt: null,
        source,
        expiresAt,
        ...(by ? { grantedBy: by } : {}),
      },
      $setOnInsert: { studentId, courseId: course._id },
    },
    { new: true, upsert: true }
  );

  // 1. Ensure Enrollment record exists and is marked completed
  const isRazorpay = source === 'razorpay' || source === 'payment';
  let enrollment = await Enrollment.findOne({ studentId, courseId: course._id });
  if (!enrollment) {
    enrollment = new Enrollment({
      studentId,
      courseId: course._id,
      transactionId: Enrollment.generateTransactionId(),
      amount: source === 'complimentary' || source === 'free' ? 0 : Number(course.price) || 0,
      currency: 'INR',
      method: isRazorpay ? 'razorpay' : source === 'complimentary' || source === 'free' ? 'free' : 'manual',
      gateway: isRazorpay ? 'razorpay' : 'manual',
      status: 'completed',
      confirmedBy: by || undefined,
      confirmedAt: new Date(),
      history: [{ status: 'completed', note: `Access granted via ${source}`, by, at: new Date() }],
    });
    await enrollment.save();
  } else if (enrollment.status !== 'completed') {
    enrollment.status = 'completed';
    enrollment.confirmedBy = by || enrollment.confirmedBy || undefined;
    enrollment.confirmedAt = enrollment.confirmedAt || new Date();
    enrollment.history.push({ status: 'completed', note: `Access confirmed via ${source}`, by, at: new Date() });
    await enrollment.save();
  }

  // 2. Synchronize with DeviceActivation
  const user = await User.findById(studentId);
  if (user) {
    let activation = await DeviceActivation.findOne({ studentId });
    if (!activation) {
      activation = new DeviceActivation({
        studentId: user._id,
        email: user.email,
        status: 'course_authorized',
        paymentStatus: 'verified',
        paymentVerifiedAt: new Date(),
        paymentAmount: enrollment?.amount || 0,
        paymentReference: enrollment?.reference || enrollment?.transactionId || '',
        authorizedCourses: [course._id],
      });
    } else {
      activation.paymentStatus = 'verified';
      activation.paymentVerifiedAt = activation.paymentVerifiedAt || new Date();
      if (!activation.paymentReference && enrollment?.reference) {
        activation.paymentReference = enrollment.reference;
      }
      const courseSet = new Set((activation.authorizedCourses || []).map(String));
      courseSet.add(String(course._id));
      activation.authorizedCourses = Array.from(courseSet);

      if (['payment_pending', 'payment_verified', 'not_activated'].includes(activation.status)) {
        activation.status = 'course_authorized';
      }
    }

    activation.auditLog.push({
      action: isRazorpay ? 'payment_verified' : 'course_authorized',
      performedBy: by || user._id,
      performedAt: new Date(),
      details: {
        courseId: course._id,
        courseTitle: course.title,
        source,
        autoEnrolled: Boolean(!by),
      },
    });

    await activation.save();
  }

  if (learnerNotice !== false && !alreadyLive) {
    const notice = learnerNotice || {
      title: 'Course access granted',
      message: `You now have access to "${course.title}". Start learning any time.`,
    };
    await notifyUser(
      studentId,
      {
        type: 'access_granted',
        title: notice.title,
        message: notice.message,
        courseId: course._id,
        link: `/my-courses/${course._id}`,
      },
      { setting: notice.setting }
    );
  }

  if (notifyStaff && !alreadyLive) {
    const student = await User.findById(studentId).select('name');
    await notifyAdmins(
      {
        type: 'enrollment',
        title: 'Learner enrolled',
        message: `${student?.name || 'A learner'} was enrolled in "${course.title}"${
          source === 'free' ? ' (free course)' : ''
        }.`,
        courseId: course._id,
        link: `/admin/learners/${studentId}`,
      },
      { setting: 'admin.learnerEnrolled', exclude: by }
    );
  }

  if (user && user.role === 'student') {
    syncStudentSignupToSheets(user).catch((err) => {
      console.error('[sheets-signup] Course grant sync error:', err?.message || err);
    });
  }

  return { grant, alreadyActive: alreadyLive };
}

/** Turns access off. Returns the grant, or null if there was none. */
async function revokeCourseAccess(studentId, course) {
  const grant = await CourseAccess.findOneAndUpdate(
    { studentId, courseId: course._id },
    {
      $set: {
        active: false,
        suspended: false,
        suspensionReason: '',
        suspendedBy: null,
        suspendedAt: null,
      },
      $setOnInsert: { studentId, courseId: course._id, source: 'manual' },
    },
    { new: true, upsert: true }
  );
  if (!grant) return null;

  // Cleanly remove only this course from DeviceActivation.authorizedCourses
  const activation = await DeviceActivation.findOne({ studentId });
  if (activation && activation.authorizedCourses?.length) {
    activation.authorizedCourses = activation.authorizedCourses.filter(
      (cId) => String(cId) !== String(course._id)
    );
    if (activation.authorizedCourses.length === 0 && activation.status === 'course_authorized') {
      activation.status = 'payment_verified';
    }
    await activation.save();
  }

  await notifyUser(studentId, {
    type: 'access_revoked',
    title: 'Course access revoked',
    message: `Your access to "${course.title}" was revoked`,
    courseId: course._id,
  });

  User.findById(studentId)
    .then((u) => (u && u.role === 'student' ? syncStudentSignupToSheets(u) : null))
    .catch((err) => console.error('[sheets-signup] revoke sync error:', err?.message || err));

  return grant;
}

async function loadParties(enrollment) {
  const courseId = enrollment.courseId?._id || enrollment.courseId;
  const studentId = enrollment.studentId?._id || enrollment.studentId;
  const [course, student] = await Promise.all([
    courseId ? Course.findById(courseId) : Promise.resolve(null),
    User.findById(studentId),
  ]);
  return { course, student };
}

/**
 * Grants scoped course & program benefit access configured by a database-driven
 * program coupon upon verified payment. Never grants Full Access or extra
 * unconfigured courses unless explicitly enabled on the enrollment's programSnapshot.
 */
async function grantCustomProgramAccess(student, enrollment, { by, source = 'razorpay' } = {}) {
  const snapshot = enrollment?.programSnapshot || {};
  const couponDoc = enrollment?.couponCode
    ? await Coupon.findOne({ code: String(enrollment.couponCode).trim().toUpperCase() })
    : null;

  if (couponDoc) {
    const entitlement = await entitlementService.grantCouponEntitlement({
      student,
      coupon: couponDoc,
      enrollment,
      grantedBy: by,
      externalProgramEnrolledAtGrant: student.programEnrolled === 'Enrolled',
    });
    if (entitlement?._id) {
      await CouponRedemption.updateMany(
        { studentId: student._id, enrollmentId: enrollment._id },
        {
          $set: {
            entitlementId: entitlement._id,
            resultingAccessPackage: entitlement.packageName || '',
          },
        }
      ).catch(() => {});
    }
  } else {
    const configuredIds = (snapshot.grantCourseIds || []).map((id) => String(id)).filter(Boolean);
    if (!configuredIds.length) return false;
    const courses = await Course.find({
      _id: { $in: configuredIds },
      published: { $ne: false },
    }).select('_id title');
    for (const c of courses) {
      await grantCourseAccess(student._id, c, {
        by,
        source: source === 'razorpay' ? 'razorpay' : 'payment',
        learnerNotice: false,
        notifyStaff: false,
      });
    }
  }

  try {
    await syncLearnerProfileToSheets(student);
  } catch (syncErr) {
    console.error('[sheets-sync] custom program enrollment sync error:', syncErr?.message || syncErr);
  }

  syncStudentSignupToSheets(student).catch((syncErr) => {
    console.error('[sheets-signup] coupon redemption sync error:', syncErr?.message || syncErr);
  });

  return true;
}

/**
 * Grants package/category access (e.g., Full LMS Category C) upon verified payment.
 */
async function grantPackageAccess(student, pkgOrIdentifier, { by, enrollment, source = 'razorpay' } = {}) {
  const catConfig = resolveCategoryByInput(
    typeof pkgOrIdentifier === 'string' ? pkgOrIdentifier : pkgOrIdentifier?.identifier
  );
  if (!catConfig) return false;

  const pkg =
    typeof pkgOrIdentifier === 'object' && pkgOrIdentifier?._id
      ? pkgOrIdentifier
      : await packageService.getPackageByIdOrIdentifier(catConfig.packageIdentifier);

  const categoryCourses = await packageService.resolveCoursesForCategory(catConfig.category);
  const courseIds = categoryCourses.map((c) => c._id);

  let activation = await DeviceActivation.findOne({ studentId: student._id });
  if (!activation) {
    activation = new DeviceActivation({
      studentId: student._id,
      email: student.email,
    });
  }

  activation.packageId = pkg?._id || enrollment?.packageId || null;
  activation.packageIdentifier = catConfig.packageIdentifier;
  activation.packageName = pkg?.name || catConfig.packageName;
  activation.pinCategory = catConfig.category;
  activation.authorizedCourses = courseIds;
  activation.paymentStatus = 'verified';
  activation.paymentVerifiedAt = new Date();
  if (by) activation.paymentVerifiedBy = by;
  if (enrollment?.amount != null) activation.paymentAmount = enrollment.amount;
  if (enrollment?.reference || enrollment?.transactionId) {
    activation.paymentReference = enrollment.reference || enrollment.transactionId;
  }
  activation.status = 'activated';
  activation.isActivated = true;
  activation.activatedAt = activation.activatedAt || new Date();

  activation.auditLog.push({
    action: 'package_payment_activated',
    performedBy: by || student._id,
    performedAt: new Date(),
    details: {
      pinCategory: catConfig.category,
      packageIdentifier: catConfig.packageIdentifier,
      source,
      transactionId: enrollment?.transactionId,
    },
  });
  await activation.save();

  for (const cId of courseIds) {
    const existingGrant = await CourseAccess.findOne({ studentId: student._id, courseId: cId });
    const grantSource =
      existingGrant?.source && existingGrant.source !== 'package' ? existingGrant.source : 'package';
    await CourseAccess.findOneAndUpdate(
      { studentId: student._id, courseId: cId },
      {
        $set: {
          active: true,
          suspended: false,
          suspensionReason: '',
          source: grantSource,
          packageId: pkg?._id || null,
        },
        $setOnInsert: { studentId: student._id, courseId: cId },
      },
      { upsert: true, new: true }
    );
  }

  if (catConfig.category === 'C' || catConfig.isFullAccess) {
    student.fullAccess = true;
    await student.save();
  }

  try {
    await syncLearnerProfileToSheets(student);
  } catch (syncErr) {
    console.error('[sheets-sync] package enrollment sync error:', syncErr?.message || syncErr);
  }

  syncStudentSignupToSheets(student).catch((syncErr) => {
    console.error('[sheets-signup] package enrollment sync error:', syncErr?.message || syncErr);
  });

  return true;
}

/**
 * Marks a payment successful and, per Settings, enrols the learner.
 *
 * An admin confirming by hand always enrols — that is what the button says.
 * A gateway success enrols when "auto-enrol on successful payment" is on;
 * otherwise the admin team is told to enrol the learner themselves.
 *
 * Returns { enrollment, granted }.
 */
async function waitForSettledEnrollment(enrollmentId) {
  for (let i = 0; i < 12; i += 1) {
    const latest = await Enrollment.findById(enrollmentId);
    if (!latest || !latest.settlementInProgress) return latest;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  return Enrollment.findById(enrollmentId);
}

function buildAlreadySettledResult(enrollment) {
  if (enrollment.adminReviewRequired && enrollment.adminReviewStatus === 'auto_refunded') {
    return {
      enrollment,
      granted: false,
      alreadyProcessed: true,
      reservationLost: true,
      refundInitiated: true,
      refundReference: enrollment.refundReference || '',
      flaggedForAdmin: true,
      adminReviewStatus: 'auto_refunded',
      message: `The ${enrollment.couponCode || 'offer'} reservation expired before payment finished. A full refund of ${rupees(
        enrollment.amount
      )} has already been initiated${
        enrollment.refundReference ? ` (Refund ID: ${enrollment.refundReference})` : ''
      } and typically settles within 5–7 business days. You can complete enrolment anytime at the full price.`,
    };
  }
  if (enrollment.adminReviewRequired && enrollment.adminReviewStatus === 'pending_refund') {
    return {
      enrollment,
      granted: false,
      alreadyProcessed: true,
      reservationLost: true,
      refundInitiated: false,
      refundReference: '',
      flaggedForAdmin: true,
      adminReviewStatus: 'pending_refund',
      message: `The ${enrollment.couponCode || 'offer'} reservation expired before payment finished. Your payment (${
        enrollment.reference || enrollment.transactionId
      }) is flagged for priority admin review and full refund. Our team will update you once the refund is processed, or you can enrol anytime at the full price.`,
    };
  }
  return {
    enrollment,
    granted: enrollment.status === 'completed',
    alreadyProcessed: true,
  };
}

/**
 * Marks a payment successful and, per Settings, enrols the learner.
 * Handles idempotency across verify + webhook and recovers cleanly (auto-refund or admin flag)
 * if a late payment completes after a limited-offer reservation expired.
 */
async function markPaymentSuccessful(
  enrollment,
  { reference = '', by, note = '', paymentSource = '', paymentId = '', now = new Date(), razorpayClient = razorpay } = {}
) {
  const effectiveRef = String(paymentId || reference || '').trim();
  const ts = now instanceof Date ? now : new Date(now);

  // Fast idempotency check before acquiring settlement lock
  if (
    enrollment.status === 'completed' ||
    enrollment.adminReviewStatus === 'auto_refunded' ||
    enrollment.adminReviewStatus === 'pending_refund' ||
    (effectiveRef && Array.isArray(enrollment.settledPaymentIds) && enrollment.settledPaymentIds.includes(effectiveRef))
  ) {
    if (enrollment.status === 'completed') {
      return { enrollment, granted: true, alreadyProcessed: true };
    }
    return buildAlreadySettledResult(enrollment);
  }

  // Atomic settlement lock prevents duplicate verify + webhook calls from racing
  const claimed = await Enrollment.findOneAndUpdate(
    {
      _id: enrollment._id,
      status: { $nin: ['completed', 'refunded'] },
      adminReviewStatus: { $in: ['', null] },
      settlementInProgress: { $ne: true },
      ...(effectiveRef ? { settledPaymentIds: { $ne: effectiveRef } } : {}),
    },
    { $set: { settlementInProgress: true } },
    { new: true }
  );

  if (!claimed) {
    const latest = await waitForSettledEnrollment(enrollment._id);
    if (latest) return buildAlreadySettledResult(latest);
    return { enrollment, granted: false, alreadyProcessed: true };
  }

  const target = claimed;
  const { course, student } = await loadParties(target);

  try {
    // Redeem reserved or available coupon BEFORE granting access / marking completed
    if (target.couponCode && !target.couponRedeemed) {
      const redeemResult = await couponService.redeemCouponForEnrollment({
        couponCode: target.couponCode,
        enrollment: target,
        user: student,
        paymentId: effectiveRef,
        now: ts,
      });

      if (!redeemResult?.redeemed) {
        const { payments } = await settingsService.get();
        let refundRes = null;
        if (effectiveRef && payments && razorpayClient?.isReady?.(payments) && typeof razorpayClient.refundPayment === 'function') {
          try {
            refundRes = await razorpayClient.refundPayment(payments, effectiveRef, {
              amountRupees: target.amount,
              notes: {
                reason: 'Offer reservation expired before payment completed',
                transactionId: target.transactionId,
                couponCode: target.couponCode,
              },
            });
          } catch (refundErr) {
            console.error('[payments] automatic late-payment refund failed:', refundErr?.message || refundErr);
          }
        }

        const refundInitiated = Boolean(refundRes);
        const refundId = refundRes?.id || refundRes?.refundId || '';
        const paidAmt = Number(target.amount || 0);
        const itemTitle = course?.title || target.packageName || 'Full LMS Package';
        const buyerMessage = refundInitiated
          ? `The ${target.couponCode} offer ended after your checkout hold expired, so the discounted seat could not be locked. We automatically initiated a full refund of ${rupees(
              paidAmt
            )}${refundId ? ` (Refund ID: ${refundId})` : ''}, which typically settles within 5–7 business days. You can enrol anytime at the full price.`
          : `The ${target.couponCode} offer ended after your checkout hold expired, so the discounted seat could not be locked. Your payment (${
              effectiveRef || target.transactionId
            }) of ${rupees(paidAmt)} has been flagged for priority admin review and full refund — our team will notify you once processed. You can enrol anytime at the full price.`;

        target.status = refundInitiated ? 'refunded' : 'failed';
        target.paidAmount = paidAmt;
        if (effectiveRef) target.reference = effectiveRef.slice(0, 120);
        if (effectiveRef && !target.settledPaymentIds.includes(effectiveRef)) {
          target.settledPaymentIds.push(effectiveRef);
        }
        target.refundAmount = refundInitiated ? paidAmt : 0;
        target.refundedAt = refundInitiated ? ts : null;
        target.refundReference = refundId;
        target.adminReviewRequired = true;
        target.adminReviewStatus = refundInitiated ? 'auto_refunded' : 'pending_refund';
        target.adminReviewReason = refundInitiated
          ? `Payment captured after ${target.couponCode} reservation expired; automatic refund initiated.`
          : `Payment captured after ${target.couponCode} reservation expired — manual admin refund required.`;
        target.failureReason = target.adminReviewReason;
        target.settlementInProgress = false;
        target.history.push({
          status: target.status,
          note: target.adminReviewReason,
          by,
          at: ts,
        });
        await target.save();

        await couponService.releaseCouponReservation({
          code: target.couponCode,
          enrollmentId: target._id,
          orderId: target.gatewayOrderId,
        }).catch(() => {});

        if (student) {
          await couponService
            .recordCouponAttempt({
              student,
              coupon: redeemResult?.coupon || null,
              code: target.couponCode,
              status: 'failed',
              originalAmount: target.originalAmount || paidAmt,
              discountApplied: target.discountAmount || 0,
              finalAmount: paidAmt,
              paymentReference: effectiveRef || target.transactionId || '',
              enrollmentId: target._id,
              reason: target.adminReviewReason,
            })
            .catch(() => {});

          await notifyUser(student._id, {
            type: 'payment',
            title: refundInitiated ? `Automatic Refund Initiated – ${itemTitle}` : `Payment Flagged for Refund – ${itemTitle}`,
            message: buyerMessage,
            link: target.packageIdentifier ? `/enrol/package/${target.packageIdentifier}` : '/courses',
          }).catch(() => {});

          await notifyAdmins(
            {
              type: 'payment',
              title: refundInitiated
                ? `Auto-refunded late ${target.couponCode} payment`
                : `Action Required: Refund late ${target.couponCode} payment`,
              message: `${student.name} (${student.email}) paid ${rupees(paidAmt)} after their ${target.couponCode} reservation expired. ${
                refundInitiated ? `Auto-refunded (${refundId}).` : 'Automatic refund unavailable — process manual refund in Payments.'
              }`,
              link: '/admin/payments',
            },
            { setting: 'admin.paymentFailed', exclude: by }
          ).catch(() => {});
        }

        return {
          enrollment: target,
          granted: false,
          alreadyProcessed: false,
          reservationLost: true,
          refundInitiated,
          refundReference: refundId,
          flaggedForAdmin: true,
          adminReviewStatus: target.adminReviewStatus,
          message: buyerMessage,
        };
      }
    }

    target.status = 'completed';
    target.paidAmount = Math.max(Number(target.paidAmount || 0), Number(target.amount || 0));
    if (!target.paymentSource) {
      if (Number(target.amount || 0) <= 0 || target.method === 'free') {
        target.paymentSource = 'free_or_coupon';
      } else if (paymentSource) {
        target.paymentSource = paymentSource;
      } else if (by) {
        target.paymentSource = 'manual_admin';
      } else if (target.gateway === 'razorpay') {
        target.paymentSource = 'lms_razorpay';
      } else {
        target.paymentSource = 'manual_admin';
      }
    }
    if (effectiveRef) {
      target.reference = effectiveRef.slice(0, 120);
      if (!target.settledPaymentIds.includes(effectiveRef)) {
        target.settledPaymentIds.push(effectiveRef);
      }
    }
    target.failureReason = '';
    target.confirmedBy = by || undefined;
    target.confirmedAt = ts;
    target.settlementInProgress = false;
    target.history.push({ status: 'completed', note: note || (by ? 'Marked paid by admin' : 'Payment verified'), by });
    await target.save();

    await reconcileVerifiedEnrollmentPayment(target, { reference: effectiveRef, by, note }).catch((err) => {
      console.error('[payment-reminders] reconcile error:', err?.message || err);
    });

    // If this payment was confirmed now, ensure createdAt is synced if it was created significantly earlier
    if (target.createdAt && (ts - new Date(target.createdAt) > 24 * 60 * 60 * 1000)) {
      await target.constructor.collection.updateOne(
        { _id: target._id },
        { $set: { createdAt: ts } }
      );
      target.createdAt = ts;
    }

    if (!student || (!course && !target.packageIdentifier)) {
      return { enrollment: target, granted: false, alreadyProcessed: false };
    }

    const { payments } = await settingsService.get();
    const shouldEnrol = Boolean(by) || payments.autoEnrolOnSuccess;

    if (!course && target.packageIdentifier) {
      let granted = false;
      const hasScopedProgramCoupon = Boolean(
        target.couponCode ||
          target.programSnapshot?.couponTier ||
          target.programSnapshot?.grantCourseIds?.length
      );
      if (shouldEnrol) {
        granted = hasScopedProgramCoupon
          ? await grantCustomProgramAccess(student, target, {
              by,
              source: target.gateway === 'razorpay' ? 'razorpay' : 'payment',
            })
          : await grantPackageAccess(student, target.packageIdentifier, {
              by,
              enrollment: target,
              source: target.gateway === 'razorpay' ? 'razorpay' : 'payment',
            });
        if (granted) {
          const isFull =
            Boolean(target.programSnapshot?.grantsFullAccess) ||
            (!hasScopedProgramCoupon && target.packageIdentifier === 'full-lms');
          const displayName =
            target.programSnapshot?.programName || target.packageName || 'Full LMS Package';
          const portals = [];
          if (target.programSnapshot?.portalAccess?.jobPortal || (!hasScopedProgramCoupon && isFull)) {
            portals.push('AI Job Portal Access');
          }
          if (target.programSnapshot?.portalAccess?.projectPortal || (!hasScopedProgramCoupon && isFull)) {
            portals.push('Project Portal Access');
          }
          const portalNote = portals.length ? ` Included: ${portals.join(' and ')}.` : '';
          await notifyUser(
            student._id,
            {
              type: 'access_granted',
              title: isFull ? 'Full LMS Access Unlocked' : `${displayName} Unlocked`,
              message: `Your payment of ${rupees(target.amount)} is confirmed and "${displayName}" is now unlocked!${portalNote}`,
              link: '/my-courses',
            },
            { setting: 'learner.paymentConfirmed' }
          );
        }
      }

      await notifyAdmins(
        {
          type: 'payment',
          title: 'Package payment received',
          message: `${rupees(target.amount)} from ${student.name} for "${target.packageName || target.packageIdentifier}"${
            shouldEnrol ? ' — access unlocked.' : ' — confirm activation from Learners.'
          }`,
          link: '/admin/payments',
        },
        { setting: 'admin.paymentReceived', exclude: by }
      );

      return { enrollment: target, granted, alreadyProcessed: false };
    }

    let granted = false;
    if (shouldEnrol) {
      const result = await grantCourseAccess(student._id, course, {
        by,
        source: target.gateway === 'razorpay' ? 'razorpay' : 'payment',
        learnerNotice: {
          title: 'Payment successful',
          message: `Your payment of ${rupees(target.amount)} is confirmed and "${course.title}" is now unlocked.`,
          setting: 'learner.paymentConfirmed',
        },
        // The "payment received" notice below already says the learner was enrolled.
        notifyStaff: false,
      });
      granted = !result.alreadyActive;
    }

    await notifyAdmins(
      {
        type: 'payment',
        title: 'Payment received',
        message: `${rupees(target.amount)} from ${student.name} for "${course.title}"${
          shouldEnrol ? ' — learner enrolled.' : ' — enrol the learner from the Payments page.'
        }`,
        courseId: course._id,
        link: '/admin/payments',
      },
      { setting: 'admin.paymentReceived', exclude: by }
    );

    return { enrollment: target, granted, alreadyProcessed: false };
  } catch (err) {
    await Enrollment.updateOne({ _id: target._id }, { $set: { settlementInProgress: false } }).catch(() => {});
    throw err;
  }
}

/** Marks a payment failed and tells the learner how to try again. */
async function markPaymentFailed(enrollment, { reason = '', by } = {}) {
  const { course, student } = await loadParties(enrollment);

  enrollment.status = 'failed';
  enrollment.failureReason = String(reason || '').slice(0, 300);
  enrollment.history.push({ status: 'failed', note: enrollment.failureReason, by });
  await enrollment.save();

  if (enrollment.couponCode) {
    await couponService
      .releaseCouponReservation({
        code: enrollment.couponCode,
        enrollmentId: enrollment._id,
        orderId: enrollment.gatewayOrderId,
      })
      .catch(() => {});
  }

  if (enrollment.couponCode && student) {
    const couponDoc = await Coupon.findOne({ code: String(enrollment.couponCode).trim().toUpperCase() }).lean();
    await couponService
      .recordCouponAttempt({
        student,
        coupon: couponDoc,
        code: enrollment.couponCode,
        status: 'failed',
        originalAmount: enrollment.originalAmount || enrollment.amount || 0,
        discountApplied: enrollment.discountAmount || 0,
        finalAmount: enrollment.amount || 0,
        paymentReference: enrollment.reference || enrollment.transactionId || '',
        enrollmentId: enrollment._id,
        reason: enrollment.failureReason || 'Payment failed',
      })
      .catch(() => {});
    syncStudentSignupToSheets(student).catch(() => {});
  }

  if (!student || (!course && !enrollment.packageIdentifier)) return enrollment;
  const itemTitle = course?.title || enrollment.packageName || 'Full LMS Package';
  const retryLink = course ? `/courses/${course._id}/enrol` : '/enrol/full-lms';

  await notifyUser(student._id, {
    type: 'payment',
    title: 'Payment failed',
    message: `Your payment for "${itemTitle}" did not go through${
      enrollment.failureReason ? ` (${enrollment.failureReason})` : ''
    }. You can try again from checkout.`,
    ...(course ? { courseId: course._id } : {}),
    link: retryLink,
  });

  await notifyAdmins(
    {
      type: 'payment',
      title: 'Payment failed',
      message: `${student.name}'s payment of ${rupees(enrollment.amount)} for "${itemTitle}" failed${
        enrollment.failureReason ? `: ${enrollment.failureReason}` : '.'
      }`,
      ...(course ? { courseId: course._id } : {}),
      link: '/admin/payments',
    },
    { setting: 'admin.paymentFailed', exclude: by }
  );

  return enrollment;
}

/**
 * Single source of truth classifying all registered non-deleted learners and deduplicating
 * course/program enrolments across all valid LMS business sources:
 *  - Active UserEntitlement records (redeemed coupons, verified packages, manual grants)
 *  - Verified DeviceActivation records (activated, pin_generated, course_authorized, or verified payment)
 *  - Completed Enrollment records (verified LMS / external payments, excluding pending/failed/cancelled/refunded)
 *  - Live non-suspended CourseAccess grants
 *  - User.fullAccess
 *
 * Unredeemed coupon attempts and deleted users (`status: 'deleted'`) are never counted.
 */
async function classifyLearnersEnrolment({
  learners = null,
  monthStart = null,
  includePerLearner = true,
  includeDashboardSeries = false,
  includeStrictKpiMonthly = false,
  strictThisMonthStart = null,
  strictPrevMonthStart = null,
} = {}) {
  const now = new Date();
  const resolvedMonthStart =
    monthStart ||
    (() => {
      const d = new Date(now);
      d.setDate(1);
      d.setHours(0, 0, 0, 0);
      return d;
    })();
  const kpiThisMonthStart = strictThisMonthStart ? new Date(strictThisMonthStart) : resolvedMonthStart;
  const kpiPrevMonthStart = strictPrevMonthStart
    ? new Date(strictPrevMonthStart)
    : (() => {
        const d = new Date(kpiThisMonthStart);
        d.setMonth(d.getMonth() - 1);
        return d;
      })();

  const learnerFilter = { role: { $ne: 'admin' }, status: { $ne: 'deleted' } };
  const [resolvedLearners, courses, grants, enrollments, activations, entitlements] = await Promise.all([
    Array.isArray(learners)
      ? Promise.resolve(learners)
      : User.find(learnerFilter)
          .select('_id name email status fullAccess fullAccessGrantedAt createdAt programEnrolled programEnrolledClass')
          .lean(),
    Course.find().select('_id title published').lean(),
    CourseAccess.find().select('studentId courseId active suspended source expiresAt createdAt').lean(),
    Enrollment.find({ status: 'completed' })
      .select('studentId courseId packageIdentifier packageName programSnapshot paymentSource confirmedAt createdAt')
      .lean(),
    DeviceActivation.find({ status: { $ne: 'revoked' } })
      .select(
        'studentId authorizedCourses packageId packageIdentifier packageName pinCategory sheetsVerifiedCategory status paymentStatus isActivated activatedAt paymentVerifiedAt createdAt programBenefitsSnapshot'
      )
      .lean(),
    UserEntitlement.find({ status: 'active' })
      .select('studentId source packageTier packageName packageIdentifier couponCode courseIds expiresAt grantedAt createdAt')
      .lean(),
  ]);

  const validLearnerMap = new Map(resolvedLearners.map((u) => [String(u._id), u]));
  const courseTitleById = new Map(courses.map((c) => [String(c._id), c.title]));
  const publishedCourseIds = courses.filter((c) => c.published !== false).map((c) => String(c._id));
  const activationByStudent = new Map(activations.map((a) => [String(a.studentId), a]));

  const suspendedPairs = new Set();
  for (const g of grants) {
    if (g.suspended && g.studentId && g.courseId) {
      suspendedPairs.add(`${String(g.studentId)}:${String(g.courseId)}`);
    }
  }

  const pairTimestamps = new Map();
  const enrolledByCourseMap = new Map();
  const learnerEarliestAt = new Map();
  const learnerActivatedAt = new Map();
  const strictEnrolledAt = new Map();
  const strictActivatedAt = new Map();
  const learnerMetaMap = new Map();

  const recordStrictDate = (map, sid, rawTs) => {
    if (!includeStrictKpiMonthly || !sid || !rawTs) return;
    const d = rawTs instanceof Date ? rawTs : new Date(rawTs);
    if (Number.isNaN(d.getTime())) return;
    const prev = map.get(sid);
    if (!prev || d < prev) map.set(sid, d);
  };

  const ensureMeta = (sid) => {
    if (!learnerMetaMap.has(sid)) {
      learnerMetaMap.set(sid, {
        isProgramEnrolled: false,
        hasLiveAccess: false,
        programNames: [],
        programNameSet: new Set(),
        sources: [],
        sourceSet: new Set(),
        enrolledAt: null,
        activatedAt: null,
        courseCount: 0,
      });
    }
    return learnerMetaMap.get(sid);
  };

  const addProgramInfo = (sid, { programName, source, timestamp, grantsLiveAccess = false } = {}) => {
    if (!sid || !validLearnerMap.has(sid)) return;
    const meta = ensureMeta(sid);
    meta.isProgramEnrolled = true;
    const ts = timestamp ? new Date(timestamp) : null;
    const validTs = ts && !Number.isNaN(ts.getTime()) ? ts : null;

    if (grantsLiveAccess) {
      meta.hasLiveAccess = true;
      if (validTs) {
        if (!meta.activatedAt || validTs < meta.activatedAt) {
          meta.activatedAt = validTs;
        }
        const prevActTs = learnerActivatedAt.get(sid);
        if (!prevActTs || validTs < prevActTs) {
          learnerActivatedAt.set(sid, validTs);
        }
      }
    }

    const cleanName = String(programName || '').trim();
    if (cleanName && !meta.programNameSet.has(cleanName)) {
      meta.programNameSet.add(cleanName);
      meta.programNames.push(cleanName);
    }

    const cleanSource = String(source || '').trim();
    if (cleanSource && !meta.sourceSet.has(cleanSource)) {
      meta.sourceSet.add(cleanSource);
      meta.sources.push(cleanSource);
    }

    if (validTs) {
      if (!meta.enrolledAt || validTs < meta.enrolledAt) {
        meta.enrolledAt = validTs;
      }
      const prevLearnerTs = learnerEarliestAt.get(sid);
      if (!prevLearnerTs || validTs < prevLearnerTs) {
        learnerEarliestAt.set(sid, validTs);
      }
    } else if (!learnerEarliestAt.has(sid)) {
      learnerEarliestAt.set(sid, null);
    }
  };

  const recordCoursePair = (studentId, courseId, timestamp) => {
    const sid = studentId ? String(studentId) : '';
    const cid = courseId ? String(courseId) : '';
    if (!sid || !cid || !validLearnerMap.has(sid)) return;
    const pairKey = `${sid}:${cid}`;
    if (suspendedPairs.has(pairKey)) return;

    const ts = timestamp ? new Date(timestamp) : null;
    const existingTs = pairTimestamps.get(pairKey);
    if (!existingTs || (ts && ts < existingTs)) {
      pairTimestamps.set(pairKey, ts);
    }

    if (!enrolledByCourseMap.has(cid)) enrolledByCourseMap.set(cid, new Set());
    enrolledByCourseMap.get(cid).add(sid);

    const prevLearnerTs = learnerEarliestAt.get(sid);
    if (!prevLearnerTs || (ts && ts < prevLearnerTs)) {
      learnerEarliestAt.set(sid, ts);
    }
  };

  // Track which learners hold a live UserEntitlement so coupon CourseAccess matches entitlement rules
  const liveCouponStudents = new Set();
  for (const ent of entitlements) {
    if (ent.expiresAt && new Date(ent.expiresAt) <= now) continue;
    const sid = String(ent.studentId);
    if (!validLearnerMap.has(sid)) continue;
    if (ent.source === 'coupon') liveCouponStudents.add(sid);

    const tierDef = ent.packageTier ? resolveCouponTierByInput(ent.packageTier) : null;
    const pkgLabel = tierDef?.label || ent.packageName || ent.couponCode || 'Program Package';
    const srcLabel =
      ent.source === 'coupon'
        ? 'Coupon'
        : ent.source === 'pin'
        ? 'PIN'
        : ent.source === 'manual'
        ? 'Manual'
        : 'Payment';
    const ts = ent.grantedAt || ent.createdAt;
    addProgramInfo(sid, { programName: pkgLabel, source: srcLabel, timestamp: ts, grantsLiveAccess: true });
    recordStrictDate(strictEnrolledAt, sid, ent.grantedAt);
    recordStrictDate(strictActivatedAt, sid, ent.grantedAt);

    for (const cid of ent.courseIds || []) {
      recordCoursePair(sid, cid, ts);
    }
  }

  for (const act of activations) {
    const sid = String(act.studentId);
    if (!validLearnerMap.has(sid)) continue;
    const pinIsActive = Boolean(act.isActivated || act.status === ACTIVATION_STATUS.ACTIVATED);
    const hasConfirmedAuth =
      pinIsActive ||
      act.paymentStatus === PAYMENT_STATUS.VERIFIED ||
      [ACTIVATION_STATUS.COURSE_AUTHORIZED, ACTIVATION_STATUS.PIN_GENERATED].includes(act.status);

    if (!hasConfirmedAuth) continue;

    const catInfo = resolveCategoryByInput(act.pinCategory || act.packageIdentifier || act.packageName);
    const pkgLabel =
      act.packageName ||
      act.programBenefitsSnapshot?.programName ||
      catInfo?.packageName ||
      catInfo?.name ||
      (act.packageIdentifier ? act.packageIdentifier : 'Program Package');
    const ts = act.paymentVerifiedAt || act.activatedAt || act.createdAt;

    addProgramInfo(sid, {
      programName: pkgLabel,
      source: pinIsActive ? 'PIN' : 'Authorized',
      timestamp: ts,
      grantsLiveAccess: pinIsActive,
    });
    recordStrictDate(strictEnrolledAt, sid, act.paymentVerifiedAt || act.activatedAt);
    if (pinIsActive) {
      recordStrictDate(strictActivatedAt, sid, act.activatedAt);
    }

    if (Array.isArray(act.authorizedCourses)) {
      for (const cid of act.authorizedCourses) {
        recordCoursePair(sid, cid, ts);
      }
    }
  }

  for (const e of enrollments) {
    const sid = String(e.studentId);
    if (!validLearnerMap.has(sid)) continue;
    const ts = e.confirmedAt || e.createdAt;
    const cTitle = e.courseId ? courseTitleById.get(String(e.courseId)) : '';
    const pkgLabel =
      e.packageName || e.programSnapshot?.programName || cTitle || e.packageIdentifier || 'Course Enrolment';
    addProgramInfo(sid, { programName: pkgLabel, source: 'Payment', timestamp: ts, grantsLiveAccess: true });
    recordStrictDate(strictEnrolledAt, sid, e.confirmedAt);
    recordStrictDate(strictActivatedAt, sid, e.confirmedAt);

    if (e.courseId) {
      recordCoursePair(sid, e.courseId, ts);
    }
    if (Array.isArray(e.programSnapshot?.grantCourseIds)) {
      for (const cid of e.programSnapshot.grantCourseIds) {
        recordCoursePair(sid, cid, ts);
      }
    }
  }

  for (const g of grants) {
    if (!isGrantLive(g)) continue;
    const sid = String(g.studentId);
    if (!validLearnerMap.has(sid)) continue;

    if (g.source === 'package') {
      const act = activationByStudent.get(sid);
      const pinActive = Boolean(act && (act.isActivated || act.status === ACTIVATION_STATUS.ACTIVATED));
      recordCoursePair(sid, g.courseId, g.createdAt);
      if (pinActive) {
        addProgramInfo(sid, {
          programName: courseTitleById.get(String(g.courseId)) || 'Program Course',
          source: 'PIN',
          timestamp: g.createdAt,
          grantsLiveAccess: true,
        });
      }
      continue;
    }

    if (g.source === 'coupon' && !liveCouponStudents.has(sid)) {
      continue;
    }

    const cTitle = courseTitleById.get(String(g.courseId)) || 'Course Access';
    const srcLabel =
      g.source === 'razorpay' || g.source === 'payment'
        ? 'Payment'
        : g.source === 'free'
        ? 'Free'
        : g.source === 'coupon'
        ? 'Coupon'
        : 'Manual';
    addProgramInfo(sid, {
      programName: cTitle,
      source: srcLabel,
      timestamp: g.createdAt,
      grantsLiveAccess: true,
    });
    // CourseAccess has createdAt as its direct grant creation date for non-payment/coupon direct grants
    if (!['payment', 'razorpay', 'coupon', 'package'].includes(String(g.source || '').toLowerCase())) {
      recordStrictDate(strictEnrolledAt, sid, g.createdAt);
      recordStrictDate(strictActivatedAt, sid, g.createdAt);
    }
    recordCoursePair(sid, g.courseId, g.createdAt);
  }

  for (const u of resolvedLearners) {
    if (!u.fullAccess) continue;
    const sid = String(u._id);
    addProgramInfo(sid, {
      programName: 'Full LMS Access',
      source: 'Manual',
      timestamp: u.fullAccessGrantedAt || u.createdAt,
      grantsLiveAccess: true,
    });
    recordStrictDate(strictEnrolledAt, sid, u.fullAccessGrantedAt);
    recordStrictDate(strictActivatedAt, sid, u.fullAccessGrantedAt);
    for (const cid of publishedCourseIds) {
      recordCoursePair(sid, cid, u.fullAccessGrantedAt || u.createdAt);
    }
  }

  let registeredTotal = 0;
  let enrolledTotal = 0;
  let notEnrolledTotal = 0;
  let activatedLearners = 0;
  let pendingActivationLearners = 0;
  let suspendedTotal = 0;
  let suspendedEnrolledLearners = 0;
  let suspendedNotEnrolledLearners = 0;
  let newLearnersThisMonth = 0;

  const byLearnerId = includePerLearner ? new Map() : null;

  for (const u of resolvedLearners) {
    const sid = String(u._id);
    registeredTotal += 1;
    const isSuspended = u.status === 'suspended';
    if (isSuspended) suspendedTotal += 1;

    const meta = learnerMetaMap.get(sid);
    const isProgramEnrolled = Boolean(meta?.isProgramEnrolled);
    const hasLiveAccess = Boolean(meta?.hasLiveAccess);

    if (isProgramEnrolled) {
      enrolledTotal += 1;
      const firstAt = learnerEarliestAt.get(sid);
      if (firstAt && firstAt >= resolvedMonthStart) {
        newLearnersThisMonth += 1;
      }
      if (isSuspended) {
        suspendedEnrolledLearners += 1;
      } else if (hasLiveAccess) {
        activatedLearners += 1;
      } else {
        pendingActivationLearners += 1;
      }
    } else {
      notEnrolledTotal += 1;
      if (isSuspended) suspendedNotEnrolledLearners += 1;
    }

    if (byLearnerId) {
      const act = activationByStudent.get(sid);
      const actCatInfo = act
        ? resolveCategoryByInput(
            act.pinCategory ||
              act.sheetsVerifiedCategory ||
              act.packageIdentifier ||
              act.packageName
          )
        : null;
      const classText = String(u.programEnrolledClass || '').trim();
      const classCatMatch = classText.match(/\b([ABC])\b/i);
      const rawPinCat =
        String(act?.pinCategory || act?.sheetsVerifiedCategory || actCatInfo?.category || classCatMatch?.[1] || '')
          .trim()
          .toUpperCase();
      const pinCategory = ['A', 'B', 'C'].includes(rawPinCat) ? rawPinCat : '';
      const categoryLabel = pinCategory ? `Category ${pinCategory}` : '';
      const programEnrolmentLabel = !isProgramEnrolled
        ? 'Not Enrolled'
        : categoryLabel
        ? `${categoryLabel} – Enrolled`
        : 'Program Enrolled';

      const hasPinActivated = Boolean(act && (act.isActivated || act.status === ACTIVATION_STATUS.ACTIVATED));
      const hasPinPending = Boolean(
        act &&
          !hasPinActivated &&
          (act.paymentStatus === PAYMENT_STATUS.VERIFIED ||
            [ACTIVATION_STATUS.COURSE_AUTHORIZED, ACTIVATION_STATUS.PIN_GENERATED].includes(act.status))
      );

      const presentation = entitlementService.resolveActivationPresentation({
        isSuspended,
        isProgramEnrolled,
        hasLiveAccess,
        activeSources: meta?.sources || [],
        hasPinActivated,
        hasPinPending,
      });

      const enrolmentCategory = isProgramEnrolled
        ? isSuspended
          ? 'suspended_enrolled'
          : hasLiveAccess
          ? 'activated'
          : 'pending_activation'
        : 'not_enrolled';

      const categoryAccessLabel = programEnrolmentLabel;

      byLearnerId.set(sid, {
        isProgramEnrolled,
        hasLiveAccess: !isSuspended && hasLiveAccess,
        isActivatedLearner: isProgramEnrolled && !isSuspended && hasLiveAccess,
        isPendingActivation: isProgramEnrolled && !isSuspended && !hasLiveAccess,
        isNotEnrolled: !isProgramEnrolled,
        isSuspended,
        enrolmentCategory,
        lmsAccessStatus: presentation.lmsAccessStatus,
        pinCategory,
        categoryLabel,
        categoryAccessLabel,
        programEnrolmentLabel,
        activationMethod: presentation.activationMethod,
        activationMethodLabel: presentation.activationMethodLabel,
        pinActivationStatus: presentation.pinActivationStatus,
        lmsAccessLabel: presentation.lmsAccessLabel,
        programName: meta?.programNames?.[0] || '',
        programNames: meta?.programNames || [],
        enrolledAt: meta?.enrolledAt || null,
        activatedAt: meta?.activatedAt || learnerActivatedAt.get(sid) || null,
        sources: meta?.sources || [],
      });
    }
  }

  let monthCourseEnrolments = 0;
  for (const ts of pairTimestamps.values()) {
    if (ts && ts >= resolvedMonthStart) {
      monthCourseEnrolments += 1;
    }
  }

  let dashboardSeries = null;
  if (includeDashboardSeries) {
    const learnerSeries = resolvedLearners.map((u) => {
      const sid = String(u._id);
      const isSuspended = u.status === 'suspended';
      const meta = learnerMetaMap.get(sid);
      const isProgramEnrolled = Boolean(meta?.isProgramEnrolled);
      const hasLiveAccess = Boolean(meta?.hasLiveAccess);
      const perLearner = byLearnerId?.get(sid);
      return {
        id: sid,
        name: u.name || 'Learner',
        email: u.email || '',
        createdAt: u.createdAt || null,
        isProgramEnrolled,
        isActivatedLearner: isProgramEnrolled && !isSuspended && hasLiveAccess,
        isPendingActivation: isProgramEnrolled && !isSuspended && !hasLiveAccess,
        isSuspended,
        enrolledAt: meta?.enrolledAt || learnerEarliestAt.get(sid) || u.createdAt || null,
        activatedAt:
          isProgramEnrolled && !isSuspended && hasLiveAccess
            ? meta?.activatedAt || learnerActivatedAt.get(sid) || meta?.enrolledAt || u.createdAt || null
            : null,
        programName: perLearner?.programName || meta?.programNames?.[0] || '',
        programNames: perLearner?.programNames || meta?.programNames || [],
        programEnrolmentLabel: perLearner?.programEnrolmentLabel || (isProgramEnrolled ? 'Program Enrolled' : 'Not Enrolled'),
        lmsAccessStatus:
          perLearner?.lmsAccessStatus ||
          (isSuspended
            ? 'Suspended'
            : isProgramEnrolled
            ? hasLiveAccess
              ? 'Active'
              : 'Pending Activation'
            : 'Not Enrolled'),
      };
    });

    const courseEnrolmentPairs = [];
    for (const [pairKey, ts] of pairTimestamps.entries()) {
      const [studentId, courseId] = pairKey.split(':');
      courseEnrolmentPairs.push({ studentId, courseId, enrolledAt: ts || null });
    }

    dashboardSeries = { learnerSeries, courseEnrolmentPairs };
  }

  let strictKpiMonthly = null;
  if (includeStrictKpiMonthly) {
    const regCounts = { total: registeredTotal, thisMonth: 0, lastMonth: 0, missingDateCount: 0 };
    const enrCounts = { total: enrolledTotal, thisMonth: 0, lastMonth: 0, missingDateCount: 0 };
    const actCounts = { total: activatedLearners, thisMonth: 0, lastMonth: 0, missingDateCount: 0 };
    const pendCounts = { total: pendingActivationLearners, fromThisMonth: 0, older: 0, missingDateCount: 0 };

    for (const u of resolvedLearners) {
      const sid = String(u._id);
      if (!u.createdAt) {
        regCounts.missingDateCount += 1;
      } else {
        const regTs = new Date(u.createdAt);
        if (regTs >= kpiThisMonthStart) regCounts.thisMonth += 1;
        else if (regTs >= kpiPrevMonthStart) regCounts.lastMonth += 1;
      }

      const meta = learnerMetaMap.get(sid);
      const isProgramEnrolled = Boolean(meta?.isProgramEnrolled);
      if (!isProgramEnrolled) continue;

      const sEnrAt = strictEnrolledAt.get(sid) || null;
      if (!sEnrAt) {
        enrCounts.missingDateCount += 1;
      } else if (sEnrAt >= kpiThisMonthStart) {
        enrCounts.thisMonth += 1;
      } else if (sEnrAt >= kpiPrevMonthStart) {
        enrCounts.lastMonth += 1;
      }

      const isSuspended = u.status === 'suspended';
      if (isSuspended) continue;

      if (meta?.hasLiveAccess) {
        const sActAt = strictActivatedAt.get(sid) || null;
        if (!sActAt) {
          actCounts.missingDateCount += 1;
        } else if (sActAt >= kpiThisMonthStart) {
          actCounts.thisMonth += 1;
        } else if (sActAt >= kpiPrevMonthStart) {
          actCounts.lastMonth += 1;
        }
      } else {
        if (!sEnrAt) {
          pendCounts.missingDateCount += 1;
        } else if (sEnrAt >= kpiThisMonthStart) {
          pendCounts.fromThisMonth += 1;
        } else {
          pendCounts.older += 1;
        }
      }
    }

    strictKpiMonthly = {
      registered: regCounts,
      enrolled: enrCounts,
      activated: actCounts,
      pendingActivation: pendCounts,
    };
  }

  return {
    registeredTotal,
    enrolledTotal,
    notEnrolledTotal,
    suspendedTotal,
    suspendedEnrolledLearners,
    suspendedNotEnrolledLearners,
    totalLearners: enrolledTotal,
    totalCourseEnrolments: pairTimestamps.size,
    newLearnersThisMonth,
    monthCourseEnrolments,
    activatedLearners,
    pendingActivationLearners,
    strictKpiMonthly,
    enrolledByCourse: new Map(
      Array.from(enrolledByCourseMap.entries()).map(([cid, set]) => [cid, set.size])
    ),
    byLearnerId,
    dashboardSeries,
  };
}

/**
 * Computes deduplicated overall & monthly enrolment statistics across all valid
 * LMS enrolment sources regardless of device/PIN activation status.
 */
async function computeAdminEnrolmentSummary({ monthStart } = {}) {
  const result = await classifyLearnersEnrolment({ monthStart, includePerLearner: false });
  return {
    registeredTotal: result.registeredTotal,
    enrolledTotal: result.enrolledTotal,
    notEnrolledTotal: result.notEnrolledTotal,
    suspendedTotal: result.suspendedTotal,
    suspendedEnrolledLearners: result.suspendedEnrolledLearners,
    suspendedNotEnrolledLearners: result.suspendedNotEnrolledLearners,
    totalLearners: result.totalLearners,
    totalCourseEnrolments: result.totalCourseEnrolments,
    newLearnersThisMonth: result.newLearnersThisMonth,
    monthCourseEnrolments: result.monthCourseEnrolments,
    activatedLearners: result.activatedLearners,
    pendingActivationLearners: result.pendingActivationLearners,
    enrolledByCourse: result.enrolledByCourse,
  };
}

module.exports = {
  isGrantLive,
  courseAccessFor,
  learnerIdsWithAccess,
  grantedCourseIds,
  setFullAccess,
  grantCourseAccess,
  revokeCourseAccess,
  markPaymentSuccessful,
  markPaymentFailed,
  classifyLearnersEnrolment,
  computeAdminEnrolmentSummary,
  rupees,
};
