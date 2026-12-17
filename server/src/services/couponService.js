const Coupon = require('../models/Coupon');
const CouponRedemption = require('../models/CouponRedemption');
const Course = require('../models/Course');
const Enrollment = require('../models/Enrollment');
const ExternalPaymentVerification = require('../models/ExternalPaymentVerification');
const Notification = require('../models/Notification');
const User = require('../models/User');
const { resolveCouponTierByInput } = require('../constants');
const { resolveCoursesForCouponTier } = require('./packageService');
const entitlementService = require('./entitlementService');
const {
  verifyExternalProgramEnrollment,
  syncStudentSignupToSheets,
  syncLearnerProfileToSheets,
} = require('./learnerSheetsSyncService');

function isCouponPriceUnconfigured(coupon) {
  if (!coupon) return false;
  if (coupon.pricingMode === 'fixed_price' && (coupon.fixedFinalPrice === null || coupon.fixedFinalPrice === undefined)) {
    return true;
  }
  if (
    coupon.pricingMode === 'access_grant' &&
    coupon.couponTier === 'full_lms' &&
    (coupon.externalPaymentAmount === null || coupon.externalPaymentAmount === undefined)
  ) {
    return true;
  }
  return false;
}

function badRequest(message, code = 'INVALID_COUPON') {
  const err = new Error(message);
  err.status = 400;
  err.code = code;
  return err;
}

/**
 * Resolves a candidate's external enrollment category (Category A, Category B, or Not Enrolled)
 * cleanly by trimming & lowercasing email against read-only External Vendors Checklist
 * (`Class A` and `Class B`), with safe fallback to cached User state if Sheets is offline.
 */
async function resolveCandidateEnrollmentCategory(user, { vendorSheetsClient = null, vendorSnapshot = null } = {}) {
  if (!user?.email) {
    return {
      enrollmentCategory: 'Not Enrolled',
      programEnrolled: 'Not Enrolled',
      matchedClass: '',
      fullLmsCouponApproved: false,
      checked: false,
    };
  }

  let matchedClass = user.programEnrolledClass || '';
  let programEnrolled = user.programEnrolled || 'Not Enrolled';
  let checked = false;

  try {
    const extCheck = await verifyExternalProgramEnrollment({
      email: user.email,
      sheetsClient: vendorSheetsClient || undefined,
      snapshot: vendorSnapshot || null,
    });
    if (extCheck?.checked) {
      checked = true;
      matchedClass = extCheck.matchedClass || '';
      programEnrolled = extCheck.programEnrolled || 'Not Enrolled';
      if (user._id) {
        let effectiveProgramEnrolled = programEnrolled;
        if (effectiveProgramEnrolled !== 'Enrolled') {
          const hasActiveCouponEnt = await UserEntitlement.exists({
            studentId: user._id,
            source: 'coupon',
            status: 'active',
          }).catch(() => null);
          if (hasActiveCouponEnt) effectiveProgramEnrolled = 'Enrolled';
        }
        programEnrolled = effectiveProgramEnrolled;
        User.findByIdAndUpdate(user._id, {
          programEnrolled: effectiveProgramEnrolled,
          programEnrolledClass: matchedClass,
          programEnrolledCheckedAt: new Date(),
        }).catch(() => {});
      }
    }
  } catch (err) {
    console.warn('[coupon-eligibility] External roster check fallback to cached state:', err?.message || err);
  }

  const enrollmentCategory =
    matchedClass === 'Class A'
      ? 'Category A'
      : matchedClass === 'Class B'
      ? 'Category B'
      : 'Not Enrolled';

  return {
    enrollmentCategory,
    programEnrolled,
    matchedClass,
    fullLmsCouponApproved: Boolean(user.fullLmsCouponApproved),
    checked,
  };
}

function buildLocalCandidateState(user) {
  const matchedClass = String(user?.programEnrolledClass || '').trim();
  const enrollmentCategory =
    matchedClass === 'Class A'
      ? 'Category A'
      : matchedClass === 'Class B'
      ? 'Category B'
      : user?.fullLmsCouponApproved
      ? 'Admin Approved'
      : 'Not Enrolled';
  return {
    enrollmentCategory,
    programEnrolled: user?.programEnrolled || 'Not Enrolled',
    matchedClass,
    fullLmsCouponApproved: Boolean(user?.fullLmsCouponApproved),
    checked: false,
  };
}

function detectCategoryConflict({ enrollmentCategory = '', couponPackage = '', eligibleCategory = '', fullLmsApproved = false }) {
  if (!couponPackage) return false;
  if (couponPackage === 'partial_lms' && enrollmentCategory && enrollmentCategory !== 'Not Enrolled' && enrollmentCategory !== 'Category A') {
    return true;
  }
  if (couponPackage === 'basic_lms' && enrollmentCategory && enrollmentCategory !== 'Not Enrolled' && enrollmentCategory !== 'Category B') {
    return true;
  }
  if (couponPackage === 'full_lms' && eligibleCategory === 'admin_approved' && !fullLmsApproved) return true;
  return false;
}

/**
 * Evaluates whether `user` satisfies the coupon's admin assignment & approval rules
 * strictly from backend database authorization records (zero Google Sheets lookups).
 */
function evaluateCouponCategoryEligibility({
  coupon,
  user,
  candidateState,
}) {
  const effectiveEligibleCategory =
    coupon.eligibleCategory && coupon.eligibleCategory !== 'all'
      ? coupon.eligibleCategory
      : coupon.couponTier === 'full_lms'
      ? 'admin_approved'
      : 'all';

  const restrictedEmails = (coupon.eligibleEmails || []).map((e) => String(e).toLowerCase().trim()).filter(Boolean);
  const restrictedUserIds = (coupon.eligibleUserIds || []).map((id) => String(id));
  const assignedEmail = String(coupon.assignedToEmail || '').toLowerCase().trim();
  const assignedUserId = coupon.assignedToUserId ? String(coupon.assignedToUserId) : '';
  const userEmail = String(user?.email || '').toLowerCase().trim();
  const userIdStr = String(user?._id || user?.id || '');

  if (assignedUserId || assignedEmail) {
    if (!user) {
      throw badRequest('Please sign in to activate this candidate-assigned coupon.', 'COUPON_AUTH_REQUIRED');
    }
    const matchesUserId = assignedUserId && userIdStr && assignedUserId === userIdStr;
    const matchesEmail = assignedEmail && userEmail && assignedEmail === userEmail;
    if ((assignedUserId && !matchesUserId) || (assignedEmail && !matchesEmail)) {
      throw badRequest('This coupon code is assigned to another candidate account.', 'COUPON_WRONG_CANDIDATE');
    }
  }

  const isWhitelisted =
    (userEmail && restrictedEmails.includes(userEmail)) ||
    (userIdStr && restrictedUserIds.includes(userIdStr));

  if (restrictedEmails.length > 0 || restrictedUserIds.length > 0) {
    if (!user) {
      throw badRequest('Please sign in to verify your eligibility for this coupon.', 'COUPON_AUTH_REQUIRED');
    }
    if (!isWhitelisted) {
      throw badRequest('This coupon is restricted and not eligible for your account.', 'COUPON_USER_INELIGIBLE');
    }
  }

  if (effectiveEligibleCategory === 'admin_approved') {
    if (!user?.email) {
      throw badRequest('Please sign in to verify admin approval for Full LMS coupons.', 'COUPON_AUTH_REQUIRED');
    }
    if (!candidateState?.fullLmsCouponApproved && !user?.fullLmsCouponApproved) {
      throw badRequest(
        'Full LMS coupon eligibility requires explicit admin approval for your account.',
        'COUPON_ADMIN_APPROVAL_REQUIRED'
      );
    }
  }

  return effectiveEligibleCategory;
}

/**
 * Records a coupon validation rejection, pending checkout, failed payment, or confirmed
 * redemption into `CouponRedemption` for complete audit reporting.
 * Never marks preview or failed attempts as `'redeemed'`.
 */
async function recordCouponAttempt({
  student,
  coupon = null,
  code = '',
  candidateState = null,
  status,
  discountApplied = 0,
  originalAmount = 0,
  finalAmount = 0,
  paymentReference = '',
  resultingAccessPackage = '',
  enrollmentId = null,
  entitlementId = null,
  reason = '',
}) {
  if (!student?._id) return null;
  const cleanCode = String(code || coupon?.code || '').trim().toUpperCase();
  if (!cleanCode) return null;

  const tierDef = coupon?.couponTier ? resolveCouponTierByInput(coupon.couponTier) : null;
  const couponPackage = tierDef?.key || coupon?.couponTier || '';
  const couponPackageLabel = tierDef?.label || coupon?.programName || '';
  const enrollmentCategory = candidateState?.fullLmsCouponApproved && couponPackage === 'full_lms'
    ? 'Admin Approved'
    : candidateState?.enrollmentCategory ||
      (student.programEnrolledClass === 'Class A'
        ? 'Category A'
        : student.programEnrolledClass === 'Class B'
        ? 'Category B'
        : 'Not Enrolled');

  const isCategoryConflict = detectCategoryConflict({
    enrollmentCategory,
    couponPackage,
    eligibleCategory: coupon?.eligibleCategory || '',
    fullLmsApproved: Boolean(candidateState?.fullLmsCouponApproved || student.fullLmsCouponApproved),
  });

  const payload = {
    studentId: student._id,
    studentEmail: String(student.email || '').trim().toLowerCase(),
    couponId: coupon?._id || null,
    couponCode: cleanCode,
    couponPackage,
    couponPackageLabel,
    enrollmentCategory,
    eligibleCategory: coupon?.eligibleCategory || '',
    status,
    isCategoryConflict,
    originalAmount: Number(originalAmount) || 0,
    discountApplied: Number(discountApplied) || 0,
    finalAmount: Number(finalAmount) || 0,
    paymentReference: String(paymentReference || ''),
    resultingAccessPackage: String(resultingAccessPackage || ''),
    enrollmentId: enrollmentId || null,
    entitlementId: entitlementId || null,
    reason: String(reason || '').slice(0, 300),
    redeemedAt: status === 'redeemed' ? new Date() : null,
  };

  if (enrollmentId) {
    return CouponRedemption.findOneAndUpdate(
      { studentId: student._id, enrollmentId },
      { $set: payload },
      { upsert: true, new: true }
    );
  }

  return CouponRedemption.create(payload);
}

function computeCouponStatus(coupon, now = new Date()) {
  if (!coupon) return 'inactive';
  if (isCouponPriceUnconfigured(coupon)) {
    return 'draft';
  }
  if (!coupon.active) return 'inactive';
  if (coupon.expiresAt && new Date(coupon.expiresAt) <= now) return 'expired';
  if (coupon.startsAt && new Date(coupon.startsAt) > now) return 'upcoming';
  if (coupon.maxUses != null && Number(coupon.usedCount || 0) >= Number(coupon.maxUses)) {
    return 'exhausted';
  }
  return 'active';
}

function hasProgramConfiguration(coupon) {
  if (!coupon) return false;
  return Boolean(
    coupon.couponTier ||
      coupon.pricingMode === 'fixed_price' ||
      coupon.pricingMode === 'access_grant' ||
      coupon.isAccessCoupon ||
      coupon.programName ||
      (Array.isArray(coupon.programDomains) && coupon.programDomains.length > 0) ||
      (Array.isArray(coupon.programBenefits) && coupon.programBenefits.length > 0) ||
      (Array.isArray(coupon.grantCourseIds) && coupon.grantCourseIds.length > 0) ||
      coupon.hasInternship ||
      coupon.hasPlacementSupport
  );
}

/**
 * Formats database-configured program details from a Coupon document for API responses.
 */
function buildProgramDetails(coupon, resolvedTierCourses = null) {
  if (!hasProgramConfiguration(coupon)) return null;
  const tierDef = coupon.couponTier ? resolveCouponTierByInput(coupon.couponTier) : null;
  const rawCourses =
    Array.isArray(resolvedTierCourses) && resolvedTierCourses.length > 0
      ? resolvedTierCourses
      : Array.isArray(coupon.grantCourseIds)
      ? coupon.grantCourseIds
      : [];
  const grantCourses = rawCourses
    .filter((c) => c && typeof c === 'object' && c._id && c.published !== false)
    .map((c) => ({
      _id: c._id,
      title: c.title,
      slug: c.slug,
      price: c.price,
    }));

  return {
    couponTier: tierDef?.key || coupon.couponTier || '',
    couponTierLabel: tierDef?.label || '',
    eligibleCategory:
      coupon.eligibleCategory && coupon.eligibleCategory !== 'all'
        ? coupon.eligibleCategory
        : tierDef?.key === 'full_lms'
        ? 'admin_approved'
        : 'all',
    requiresProgramEnrollment: Boolean(coupon.requiresProgramEnrollment),
    programName: coupon.programName || tierDef?.label || '',
    pricingMode: coupon.pricingMode || 'discount',
    isAccessCoupon: coupon.pricingMode === 'access_grant' || Boolean(coupon.isAccessCoupon),
    fixedFinalPrice: coupon.pricingMode === 'access_grant' ? null : (coupon.fixedFinalPrice ?? null),
    programOriginalPrice: coupon.pricingMode === 'access_grant' ? null : (coupon.programOriginalPrice ?? null),
    programDomains: Array.isArray(coupon.programDomains) ? coupon.programDomains : [],
    programBenefits: Array.isArray(coupon.programBenefits) ? coupon.programBenefits : [],
    grantCourses,
    // Three-tier coupons never unlock Job Portal / Project Portal or admin Full Access bypass
    grantsFullAccess: tierDef ? false : Boolean(coupon.grantsFullAccess),
    portalAccess: tierDef ? { ...tierDef.portalAccess } : { jobPortal: false, projectPortal: false },
    hasInternship: Boolean(coupon.hasInternship),
    internshipDurationDays: coupon.internshipDurationDays ?? null,
    hasPlacementSupport: Boolean(coupon.hasPlacementSupport),
    hasCertificates: coupon.hasCertificates !== false,
    hasDoubtSupport: coupon.hasDoubtSupport !== false,
  };
}

/**
 * Captures a durable snapshot saved onto Enrollment at checkout time.
 */
function extractProgramSnapshot(coupon, resolvedTierCourses = null) {
  if (!hasProgramConfiguration(coupon)) return undefined;
  const tierDef = coupon.couponTier ? resolveCouponTierByInput(coupon.couponTier) : null;
  const sourceList =
    Array.isArray(resolvedTierCourses) && resolvedTierCourses.length > 0
      ? resolvedTierCourses
      : Array.isArray(coupon.grantCourseIds)
      ? coupon.grantCourseIds
      : [];
  const grantCourseIds = sourceList
    .map((c) => (c && typeof c === 'object' ? c._id : c))
    .filter(Boolean);

  return {
    couponTier: tierDef?.key || coupon.couponTier || '',
    programName: coupon.programName || tierDef?.label || '',
    programDomains: Array.isArray(coupon.programDomains) ? [...coupon.programDomains] : [],
    programBenefits: Array.isArray(coupon.programBenefits) ? [...coupon.programBenefits] : [],
    grantCourseIds,
    grantsFullAccess: tierDef ? false : Boolean(coupon.grantsFullAccess),
    portalAccess: tierDef ? { ...tierDef.portalAccess } : { jobPortal: false, projectPortal: false },
    hasInternship: Boolean(coupon.hasInternship),
    internshipDurationDays: coupon.internshipDurationDays ?? null,
    hasPlacementSupport: Boolean(coupon.hasPlacementSupport),
    hasCertificates: coupon.hasCertificates !== false,
    hasDoubtSupport: coupon.hasDoubtSupport !== false,
  };
}

/**
 * Validates a coupon code against MongoDB and computes the discounted price.
 * Never trusts prices or discounts supplied by the client.
 */
async function validateAndCalculateDiscount({
  code,
  baseAmount,
  targetType = 'all',
  packageIdentifier = null,
  courseId = null,
  user = null,
  vendorSheetsClient = null,
  vendorSnapshot = null,
}) {
  const normalizedCode = String(code || '').trim().toUpperCase();
  if (!normalizedCode) {
    throw badRequest('Please enter a coupon code.');
  }

  const coupon = await Coupon.findOne({ code: normalizedCode }).populate(
    'grantCourseIds',
    'title slug price published'
  );
  if (!coupon) {
    const err = badRequest('Invalid coupon code. Please check and try again.');
    err.auditStatus = 'invalid';
    throw err;
  }

  const now = new Date();
  if (isCouponPriceUnconfigured(coupon)) {
    const err = badRequest(
      'Pricing or external payment configuration for this coupon is incomplete. Please contact an administrator.',
      'COUPON_PRICE_UNCONFIGURED'
    );
    err.auditStatus = 'invalid';
    err.coupon = coupon;
    throw err;
  }

  if (!coupon.active) {
    const err = badRequest('This coupon code is currently inactive.', 'COUPON_INACTIVE');
    err.auditStatus = 'invalid';
    err.coupon = coupon;
    throw err;
  }

  if (coupon.startsAt && new Date(coupon.startsAt) > now) {
    const formattedStart = new Date(coupon.startsAt).toLocaleString('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
    const err = badRequest(`This coupon is not active yet. Valid from ${formattedStart}.`, 'COUPON_NOT_STARTED');
    err.auditStatus = 'invalid';
    err.coupon = coupon;
    throw err;
  }

  if (coupon.expiresAt && new Date(coupon.expiresAt) <= now) {
    const err = badRequest('This coupon code has expired.', 'COUPON_EXPIRED');
    err.auditStatus = 'invalid';
    err.coupon = coupon;
    throw err;
  }

  if (coupon.maxUses != null && Number(coupon.usedCount || 0) >= Number(coupon.maxUses)) {
    const err = badRequest('This coupon has reached its maximum usage limit.', 'COUPON_EXHAUSTED');
    err.auditStatus = 'invalid';
    err.coupon = coupon;
    throw err;
  }

  const candidateState = user ? buildLocalCandidateState(user) : null;

  try {
    evaluateCouponCategoryEligibility({ coupon, user, candidateState });
  } catch (eligErr) {
    eligErr.auditStatus = 'not_eligible';
    eligErr.coupon = coupon;
    eligErr.candidateState = candidateState;
    throw eligErr;
  }

  // Per-user usage limit enforcement
  if (coupon.perUserLimit != null && Number(coupon.perUserLimit) > 0 && user?._id) {
    const redemptionCount = (coupon.redemptions || []).filter(
      (r) => String(r.studentId) === String(user._id)
    ).length;
    const completedEnrollmentCount = await Enrollment.countDocuments({
      studentId: user._id,
      couponCode: coupon.code,
      status: 'completed',
    });
    const usedByStudent = Math.max(redemptionCount, completedEnrollmentCount);
    if (usedByStudent >= Number(coupon.perUserLimit)) {
      const err = badRequest(
        'You have already reached the usage limit for this coupon.',
        'COUPON_USER_LIMIT'
      );
      err.auditStatus = 'not_eligible';
      err.coupon = coupon;
      err.candidateState = candidateState;
      throw err;
    }
  }

  const price = Math.max(0, Number(baseAmount) || 0);
  if (coupon.minPurchaseAmount > 0 && price < coupon.minPurchaseAmount) {
    throw badRequest(
      `This coupon requires a minimum purchase of ₹${Number(coupon.minPurchaseAmount).toLocaleString('en-IN')}.`,
      'COUPON_MIN_PURCHASE'
    );
  }

  const normalizedPkg = packageIdentifier ? String(packageIdentifier).trim().toLowerCase() : null;

  if (coupon.applicableTo === 'full_lms') {
    if (targetType !== 'full_lms' && normalizedPkg !== 'full-lms') {
      throw badRequest('This coupon applies only to the Full LMS Package.');
    }
  } else if (coupon.applicableTo === 'package') {
    if (!['package', 'full_lms'].includes(targetType)) {
      throw badRequest('This coupon applies only to programme packages.');
    }
    if (coupon.packageIdentifiers?.length > 0) {
      const allowedPkgs = coupon.packageIdentifiers.map((p) => String(p).toLowerCase());
      if (!normalizedPkg || !allowedPkgs.includes(normalizedPkg)) {
        throw badRequest('This coupon is not valid for the selected programme package.');
      }
    }
  } else if (coupon.applicableTo === 'course') {
    if (targetType !== 'course') {
      throw badRequest('This coupon applies only to individual course enrollment.');
    }
    if (
      coupon.courseIds?.length > 0 &&
      (!courseId || !coupon.courseIds.some((id) => String(id) === String(courseId)))
    ) {
      throw badRequest('This coupon is not applicable to the selected course.');
    }
  }

  if (
    targetType === 'course' &&
    coupon.pricingMode === 'fixed_price' &&
    Array.isArray(coupon.grantCourseIds) &&
    coupon.grantCourseIds.length > 0
  ) {
    throw badRequest('This program coupon must be applied to Programme / Full LMS enrollment.');
  }

  let originalAmount = price;
  let discountAmount = 0;
  let finalAmount = price;

  if (coupon.pricingMode === 'access_grant' || coupon.isAccessCoupon) {
    originalAmount = 0;
    discountAmount = 0;
    finalAmount = 0;
  } else if (coupon.pricingMode === 'fixed_price' && coupon.fixedFinalPrice != null) {
    originalAmount =
      coupon.programOriginalPrice != null && Number(coupon.programOriginalPrice) > 0
        ? Number(coupon.programOriginalPrice)
        : price;
    finalAmount = Math.max(0, Math.round(Number(coupon.fixedFinalPrice)));
    discountAmount = Math.max(0, originalAmount - finalAmount);
  } else if (coupon.discountType === 'percent') {
    discountAmount = Math.round((price * Math.min(100, Math.max(0, coupon.discountValue))) / 100);
    if (coupon.maxDiscountAmount != null && coupon.maxDiscountAmount > 0) {
      discountAmount = Math.min(discountAmount, coupon.maxDiscountAmount);
    }
    discountAmount = Math.min(discountAmount, price);
    finalAmount = Math.max(0, price - discountAmount);
  } else {
    discountAmount = Math.min(price, Math.max(0, Math.round(coupon.discountValue)));
    finalAmount = Math.max(0, price - discountAmount);
  }

  const resolvedTierCourses = coupon.couponTier
    ? await resolveCoursesForCouponTier(coupon.couponTier)
    : null;
  const programDetails = buildProgramDetails(coupon, resolvedTierCourses);

  return {
    valid: true,
    coupon,
    candidateState,
    resolvedTierCourses,
    code: coupon.code,
    description: coupon.description,
    discountType: coupon.discountType,
    discountValue: coupon.discountValue,
    maxDiscountAmount: coupon.maxDiscountAmount,
    pricingMode: coupon.pricingMode || 'discount',
    originalAmount,
    discountAmount,
    finalAmount,
    programDetails,
  };
}

/**
 * Atomically records coupon redemption when a payment / enrollment completes.
 * Idempotent per enrollmentId so duplicate webhooks or verification callbacks never double-count.
 */
async function redeemCouponForEnrollment({ couponCode, enrollment, user = null }) {
  const normalizedCode = String(couponCode || enrollment?.couponCode || '').trim().toUpperCase();
  if (!normalizedCode || !enrollment?._id || enrollment.couponRedeemed) {
    return null;
  }

  const coupon = await Coupon.findOne({ code: normalizedCode });
  if (!coupon) return null;
  if (
    coupon.pricingMode === 'fixed_price' &&
    (coupon.fixedFinalPrice === null || coupon.fixedFinalPrice === undefined)
  ) {
    return null;
  }

  const studentId = user?._id || enrollment.studentId?._id || enrollment.studentId;
  const studentName = user?.name || enrollment.studentId?.name || '';
  const studentEmail = user?.email || enrollment.studentId?.email || '';

  const filter = {
    _id: coupon._id,
    'redemptions.enrollmentId': { $ne: enrollment._id },
  };

  if (coupon.maxUses != null) {
    filter.usedCount = { $lt: coupon.maxUses };
  }

  if (coupon.perUserLimit != null && Number(coupon.perUserLimit) > 0 && studentId) {
    filter.$expr = {
      $lt: [
        {
          $size: {
            $filter: {
              input: { $ifNull: ['$redemptions', []] },
              as: 'r',
              cond: { $eq: ['$$r.studentId', studentId] },
            },
          },
        },
        Number(coupon.perUserLimit),
      ],
    };
  }

  const redemptionEntry = {
    enrollmentId: enrollment._id,
    studentId,
    studentName,
    studentEmail,
    transactionId: enrollment.transactionId || '',
    packageIdentifier: enrollment.packageIdentifier || '',
    courseId: enrollment.courseId?._id || enrollment.courseId || null,
    originalAmount: Number(enrollment.originalAmount || enrollment.amount || 0),
    discountAmount: Number(enrollment.discountAmount || 0),
    finalAmount: Number(enrollment.amount || 0),
    redeemedAt: new Date(),
  };

  const updated = await Coupon.findOneAndUpdate(
    filter,
    {
      $inc: { usedCount: 1 },
      $push: { redemptions: redemptionEntry },
    },
    { new: true }
  );

  if (updated) {
    enrollment.couponId = updated._id;
    enrollment.couponRedeemed = true;
    await enrollment.save();

    const candidateState = user
      ? await resolveCandidateEnrollmentCategory(user)
      : null;
    const tierDef = updated.couponTier ? resolveCouponTierByInput(updated.couponTier) : null;
    await recordCouponAttempt({
      student: user || { _id: studentId, email: studentEmail },
      coupon: updated,
      code: updated.code,
      candidateState,
      status: 'redeemed',
      originalAmount: redemptionEntry.originalAmount,
      discountApplied: redemptionEntry.discountAmount,
      finalAmount: redemptionEntry.finalAmount,
      paymentReference: enrollment.reference || enrollment.transactionId || '',
      resultingAccessPackage:
        tierDef?.label || enrollment.programSnapshot?.programName || enrollment.packageName || '',
      enrollmentId: enrollment._id,
      reason: 'Successfully redeemed upon enrollment completion',
    });
  }

  return updated;
}

/**
 * Lists strictly the coupons eligible for an authenticated candidate without
 * exposing other candidates' coupon restrictions or redemptions.
 */
async function listEligibleCouponsForStudent(user, options = {}) {
  const candidateState = buildLocalCandidateState(user);
  const now = new Date();
  const [activeCoupons, verifiedExternalPayments] = await Promise.all([
    Coupon.find({ active: true })
      .populate('grantCourseIds', 'title slug price published')
      .sort({ createdAt: -1 })
      .lean(),
    user?._id
      ? ExternalPaymentVerification.find({ studentId: user._id, status: 'verified' })
          .select('assignedCouponId assignedCouponCode couponTier')
          .lean()
      : Promise.resolve([]),
  ]);

  const userEmail = String(user?.email || '').trim().toLowerCase();
  const userIdStr = String(user?._id || user?.id || '');
  const verifiedCouponIdSet = new Set(
    verifiedExternalPayments.filter((p) => p.assignedCouponId).map((p) => String(p.assignedCouponId))
  );
  const verifiedCodeSet = new Set(
    verifiedExternalPayments.filter((p) => p.assignedCouponCode).map((p) => String(p.assignedCouponCode).toUpperCase())
  );

  const eligibleCoupons = [];
  for (const coupon of activeCoupons) {
    if (isCouponPriceUnconfigured(coupon)) continue;
    if (coupon.startsAt && new Date(coupon.startsAt) > now) continue;
    if (coupon.expiresAt && new Date(coupon.expiresAt) <= now) continue;
    if (coupon.maxUses != null && Number(coupon.usedCount || 0) >= Number(coupon.maxUses)) continue;

    // Never expose unassigned/broadcast codes (e.g. SRMPLAC50, SRMINT50, SRMLRN50) to candidates;
    // return ONLY coupons explicitly assigned to this logged-in candidate.
    const assignedUserMatch =
      coupon.assignedToUserId && userIdStr && String(coupon.assignedToUserId) === userIdStr;
    const assignedEmailMatch =
      coupon.assignedToEmail && userEmail && String(coupon.assignedToEmail).trim().toLowerCase() === userEmail;
    const whitelistedEmailMatch =
      Array.isArray(coupon.eligibleEmails) &&
      userEmail &&
      coupon.eligibleEmails.map((e) => String(e).trim().toLowerCase()).includes(userEmail);
    const whitelistedUserMatch =
      Array.isArray(coupon.eligibleUserIds) &&
      userIdStr &&
      coupon.eligibleUserIds.map((id) => String(id)).includes(userIdStr);
    const linkedPaymentMatch =
      verifiedCouponIdSet.has(String(coupon._id)) ||
      verifiedCodeSet.has(String(coupon.code || '').toUpperCase());

    if (
      !assignedUserMatch &&
      !assignedEmailMatch &&
      !whitelistedEmailMatch &&
      !whitelistedUserMatch &&
      !linkedPaymentMatch
    ) {
      continue;
    }

    if (coupon.perUserLimit != null && Number(coupon.perUserLimit) > 0 && user?._id) {
      const used = (coupon.redemptions || []).filter(
        (r) => String(r.studentId) === String(user._id)
      ).length;
      if (used >= Number(coupon.perUserLimit)) continue;
    }

    try {
      evaluateCouponCategoryEligibility({ coupon, user, candidateState });
    } catch {
      continue;
    }

    const resolvedTierCourses = coupon.couponTier
      ? await resolveCoursesForCouponTier(coupon.couponTier)
      : null;

    const isAccessCode = coupon.pricingMode === 'access_grant' || Boolean(coupon.isAccessCoupon);
    eligibleCoupons.push({
      _id: coupon._id,
      code: coupon.code,
      description: coupon.description,
      couponTier: coupon.couponTier || '',
      eligibleCategory: coupon.eligibleCategory || 'all',
      pricingMode: coupon.pricingMode || 'discount',
      isAccessCoupon: isAccessCode,
      isAssignedToCandidate: true,
      hasVerifiedExternalAssignment: linkedPaymentMatch,
      discountType: 'percent',
      discountValue: 0,
      fixedFinalPrice: null,
      programOriginalPrice: null,
      applicableTo: coupon.applicableTo,
      expiresAt: coupon.expiresAt || null,
      programDetails: buildProgramDetails(coupon, resolvedTierCourses),
    });
  }

  const ownRedemptions = await CouponRedemption.find({
    studentId: user._id,
    status: 'redeemed',
  })
    .sort({ redeemedAt: -1, createdAt: -1 })
    .lean();

  const displayEnrollmentCategory =
    candidateState.fullLmsCouponApproved || verifiedExternalPayments.length > 0
      ? 'Admin Approved'
      : candidateState.enrollmentCategory;

  return {
    candidateState: {
      ...candidateState,
      displayEnrollmentCategory,
      hasVerifiedExternalPayment: verifiedExternalPayments.length > 0,
    },
    eligibleCoupons,
    ownRedemptions,
  };
}

/**
 * Direct Razorpay-verified coupon course activation (no in-LMS payment checkout,
 * no discount calculation, no payment amounts exposed to candidate).
 */
async function redeemAccessCouponForStudent({
  code,
  user,
  paymentReference = '',
  vendorSheetsClient = null,
  vendorSnapshot = null,
  signupSheetsClient = null,
} = {}) {
  if (!user?._id) {
    throw badRequest('Please sign in to activate courses with a coupon code.', 'COUPON_AUTH_REQUIRED');
  }

  const normalizedCode = String(code || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!normalizedCode) {
    throw badRequest('Please enter your coupon code.', 'INVALID_COUPON');
  }

  const coupon = await Coupon.findOne({ code: normalizedCode }).populate(
    'grantCourseIds',
    'title slug price published'
  );
  if (!coupon) {
    await recordCouponAttempt({
      student: user,
      code: normalizedCode,
      status: 'invalid',
      reason: 'Coupon code not found during course activation',
    }).catch(() => {});
    throw badRequest('Invalid coupon code. Please check the code provided by your admissions team.', 'INVALID_COUPON');
  }

  const now = new Date();
  if (isCouponPriceUnconfigured(coupon)) {
    await recordCouponAttempt({
      student: user,
      coupon,
      code: normalizedCode,
      status: 'invalid',
      reason: 'Full LMS access coupon configuration/activation incomplete',
    }).catch(() => {});
    throw badRequest(
      'This Full LMS coupon has not been configured and activated by the admin yet.',
      'COUPON_PRICE_UNCONFIGURED'
    );
  }

  if (!coupon.active) {
    await recordCouponAttempt({
      student: user,
      coupon,
      code: normalizedCode,
      status: 'invalid',
      reason: 'Attempted to activate with an inactive coupon',
    }).catch(() => {});
    throw badRequest('This coupon code is currently inactive.', 'COUPON_INACTIVE');
  }

  if (coupon.startsAt && new Date(coupon.startsAt) > now) {
    await recordCouponAttempt({
      student: user,
      coupon,
      code: normalizedCode,
      status: 'invalid',
      reason: 'Coupon not yet started',
    }).catch(() => {});
    throw badRequest('This coupon code is not active yet.', 'COUPON_NOT_STARTED');
  }

  if (coupon.expiresAt && new Date(coupon.expiresAt) <= now) {
    await recordCouponAttempt({
      student: user,
      coupon,
      code: normalizedCode,
      status: 'invalid',
      reason: 'Coupon expired',
    }).catch(() => {});
    throw badRequest('This coupon code has expired. Please contact the admissions team.', 'COUPON_EXPIRED');
  }

  // Check linked external Razorpay payment verification BEFORE usage/eligibility.
  // Prioritize direct coupon-linked payment records over general student+tier pending records.
  let linkedExternalPayment = await ExternalPaymentVerification.findOne({
    $or: [
      ...(coupon.externalPaymentVerificationId ? [{ _id: coupon.externalPaymentVerificationId }] : []),
      { assignedCouponId: coupon._id },
      { assignedCouponCode: coupon.code },
    ],
  }).sort({ createdAt: -1 });

  if (!linkedExternalPayment && coupon.couponTier) {
    const anyTierPayment = await ExternalPaymentVerification.find({
      studentId: user._id,
      couponTier: coupon.couponTier,
    })
      .sort({ createdAt: -1 })
      .lean();
    if (anyTierPayment.length > 0 && !anyTierPayment.some((p) => p.status === 'verified')) {
      linkedExternalPayment = anyTierPayment[0];
    }
  }

  if (linkedExternalPayment && linkedExternalPayment.status !== 'verified') {
    await recordCouponAttempt({
      student: user,
      coupon,
      code: normalizedCode,
      status: 'not_eligible',
      reason: 'External payment verification pending or rejected',
    }).catch(() => {});
    throw badRequest(
      'Your payment verification is pending. Please contact the admissions team.',
      'PAYMENT_VERIFICATION_PENDING'
    );
  }

  if (coupon.maxUses != null && Number(coupon.usedCount || 0) >= Number(coupon.maxUses)) {
    await recordCouponAttempt({
      student: user,
      coupon,
      code: normalizedCode,
      status: 'invalid',
      reason: 'Coupon already redeemed / maximum usage limit reached',
    }).catch(() => {});
    throw badRequest('This coupon has already been redeemed.', 'COUPON_EXHAUSTED');
  }

  const candidateState = buildLocalCandidateState(user);

  try {
    evaluateCouponCategoryEligibility({
      coupon,
      user,
      candidateState,
    });
  } catch (eligErr) {
    await recordCouponAttempt({
      student: user,
      coupon,
      code: normalizedCode,
      candidateState,
      status: 'not_eligible',
      reason: eligErr.message,
    }).catch(() => {});
    throw eligErr;
  }

  const effectivePerUserLimit =
    coupon.perUserLimit != null && Number(coupon.perUserLimit) > 0 ? Number(coupon.perUserLimit) : 1;
  const embeddedUserCount = (coupon.redemptions || []).filter(
    (r) => String(r.studentId) === String(user._id)
  ).length;
  const auditUserCount = await CouponRedemption.countDocuments({
    studentId: user._id,
    couponId: coupon._id,
    status: 'redeemed',
  });
  if (Math.max(embeddedUserCount, auditUserCount) >= effectivePerUserLimit) {
    await recordCouponAttempt({
      student: user,
      coupon,
      code: normalizedCode,
      candidateState,
      status: 'not_eligible',
      reason: 'Duplicate coupon redemption attempted by candidate',
    }).catch(() => {});
    throw badRequest('This coupon has already been redeemed.', 'COUPON_ALREADY_REDEEMED');
  }

  const { tierDef, courseIds } = await entitlementService.resolveCouponPackageTier(coupon);
  if (!courseIds.length) {
    throw badRequest(
      'Invalid coupon code. Please check the code provided by your admissions team.',
      'COUPON_NO_COURSES'
    );
  }

  const effectivePaymentRef = String(
    linkedExternalPayment?.razorpayPaymentId || paymentReference || ''
  ).trim();
  const activationTxnId = `COUPON-${coupon.code}-${Date.now()}`;

  const atomicFilter = {
    _id: coupon._id,
    active: true,
    ...(coupon.maxUses != null ? { usedCount: { $lt: coupon.maxUses } } : {}),
    $expr: {
      $lt: [
        {
          $size: {
            $filter: {
              input: { $ifNull: ['$redemptions', []] },
              as: 'r',
              cond: { $eq: ['$$r.studentId', user._id] },
            },
          },
        },
        effectivePerUserLimit,
      ],
    },
  };

  const redemptionEntry = {
    enrollmentId: new CouponRedemption()._id,
    studentId: user._id,
    studentName: user.name || '',
    studentEmail: String(user.email || '').trim().toLowerCase(),
    transactionId: activationTxnId,
    packageIdentifier: tierDef?.packageIdentifier || '',
    courseId: null,
    originalAmount: 0,
    discountAmount: 0,
    finalAmount: 0,
    redeemedAt: new Date(),
  };

  const updatedCoupon = await Coupon.findOneAndUpdate(
    atomicFilter,
    {
      $inc: { usedCount: 1 },
      $push: { redemptions: redemptionEntry },
    },
    { new: true }
  );

  if (!updatedCoupon) {
    throw badRequest('This coupon has already been redeemed.', 'COUPON_ALREADY_REDEEMED');
  }

  const entitlement = await entitlementService.grantCouponEntitlement({
    student: user,
    coupon: updatedCoupon,
    grantedBy: updatedCoupon.updatedBy || updatedCoupon.createdBy || null,
    externalProgramEnrolledAtGrant: candidateState.programEnrolled === 'Enrolled',
  });

  if (user.programEnrolled !== 'Enrolled') {
    await User.findByIdAndUpdate(user._id, {
      $set: {
        programEnrolled: 'Enrolled',
        programEnrolledCheckedAt: new Date(),
      },
    }).catch(() => {});
    user.programEnrolled = 'Enrolled';
  }

  if (linkedExternalPayment) {
    linkedExternalPayment.couponActivationStatus = 'redeemed';
    linkedExternalPayment.redeemedAt = new Date();
    await linkedExternalPayment.save();
  }

  const resolvedTierCourses = tierDef
    ? await resolveCoursesForCouponTier(tierDef.key)
    : await Course.find({ _id: { $in: courseIds }, published: { $ne: false } })
        .select('title slug')
        .lean();
  const resultingAccessPackage = entitlement.packageName || tierDef?.label || coupon.programName || coupon.code;

  await recordCouponAttempt({
    student: user,
    coupon: updatedCoupon,
    code: updatedCoupon.code,
    candidateState,
    status: 'redeemed',
    originalAmount: 0,
    discountApplied: 0,
    finalAmount: 0,
    paymentReference: effectivePaymentRef,
    resultingAccessPackage,
    entitlementId: entitlement._id,
    reason: 'Course access activated via Razorpay-verified coupon code',
  });

  await Notification.create({
    userId: user._id,
    title: `Courses Activated – ${resultingAccessPackage}`,
    message: `Your access coupon ${updatedCoupon.code} has been redeemed successfully. ${resolvedTierCourses.length} course(s) are now unlocked in My Courses.`,
    type: 'access_granted',
    link: '/my-courses',
  }).catch(() => {});

  try {
    const syncRes = await syncStudentSignupToSheets(user, {
      ...(signupSheetsClient ? { sheetsClient: signupSheetsClient } : {}),
      ...(vendorSheetsClient ? { vendorSheetsClient } : {}),
      ...(vendorSnapshot ? { vendorSnapshot } : {}),
    });
    if (!syncRes?.success) {
      await User.findByIdAndUpdate(user._id, {
        signupAccessSyncPending: true,
        signupAccessSyncError: syncRes?.error || 'Signup sheet sync unavailable',
      }).catch(() => {});
    }
    syncLearnerProfileToSheets(user, {
      ...(signupSheetsClient ? { sheetsClient: signupSheetsClient } : {}),
    }).catch((err) => {
      console.error('[sheets-sync] coupon redeem onboarding sync error:', err?.message || err);
    });
  } catch (syncErr) {
    await User.findByIdAndUpdate(user._id, {
      signupAccessSyncPending: true,
      signupAccessSyncError: syncErr?.message || String(syncErr),
    }).catch(() => {});
  }

  const effective = await entitlementService.resolveEffectiveStudentAccess(user._id);

  return {
    activated: true,
    code: updatedCoupon.code,
    packageTier: entitlement.packageTier || '',
    packageName: resultingAccessPackage,
    programEnrolled: user.programEnrolled || 'Enrolled',
    lmsAccessStatus: effective.effectiveAccessStatus || 'Active',
    enrollmentMethod: effective.effectiveEnrollmentMethod || 'Coupon',
    grantedCourses: resolvedTierCourses.map((c) => ({
      _id: c._id,
      title: c.title,
      slug: c.slug,
    })),
    portalAccess: effective.portalAccess,
    message: 'Coupon activated successfully! Your authorized courses are now available.',
  };
}

async function incrementCouponUsage(codeOrId) {
  if (!codeOrId) return;
  const query = /^[0-9a-fA-F]{24}$/.test(String(codeOrId))
    ? { _id: codeOrId }
    : { code: String(codeOrId).trim().toUpperCase() };
  await Coupon.updateOne(query, { $inc: { usedCount: 1 } });
}

module.exports = {
  computeCouponStatus,
  hasProgramConfiguration,
  buildProgramDetails,
  extractProgramSnapshot,
  resolveCandidateEnrollmentCategory,
  evaluateCouponCategoryEligibility,
  detectCategoryConflict,
  recordCouponAttempt,
  validateAndCalculateDiscount,
  redeemCouponForEnrollment,
  redeemAccessCouponForStudent,
  listEligibleCouponsForStudent,
  incrementCouponUsage,
};
