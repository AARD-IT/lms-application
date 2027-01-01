const mongoose = require('mongoose');
const Coupon = require('../models/Coupon');
const CouponRedemption = require('../models/CouponRedemption');
const Course = require('../models/Course');
const Enrollment = require('../models/Enrollment');
const ExternalPaymentVerification = require('../models/ExternalPaymentVerification');
const Notification = require('../models/Notification');
const Package = require('../models/Package');
const User = require('../models/User');
const { resolveCouponTierByInput, PORTAL_BENEFIT_LABELS } = require('../constants');
const { resolveCoursesForCouponTier } = require('./packageService');
const entitlementService = require('./entitlementService');
const mailService = require('./mailService');
const {
  verifyExternalProgramEnrollment,
  syncStudentSignupToSheets,
  syncLearnerProfileToSheets,
} = require('./learnerSheetsSyncService');

const NEWYEAR_COUPON_CODE = 'NEWYEAR50';
const NEWYEAR_DURATION_HOURS = 72;
const NEWYEAR_MAX_USES = 50;
const DEFAULT_RESERVATION_TTL_MS = Number(process.env.COUPON_RESERVATION_TTL_MS) || 15 * 60 * 1000;

function normalizeCouponCode(rawCode) {
  return String(rawCode || '').replace(/\s+/g, '').toUpperCase();
}

function formatIstDateTime(dateVal) {
  if (!dateVal) return '';
  const d = new Date(dateVal);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  })} IST`;
}

function asObjectId(val) {
  if (!val) return val;
  if (val instanceof mongoose.Types.ObjectId) return val;
  if (mongoose.isValidObjectId(val)) return new mongoose.Types.ObjectId(String(val));
  return val;
}

function isOfferEndedStyleCoupon(coupon) {
  if (!coupon) return false;
  return (
    String(coupon.code || '').toUpperCase() === NEWYEAR_COUPON_CODE ||
    Number(coupon.activationDurationHours) > 0
  );
}

function getActiveReservations(coupon, now = new Date()) {
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  return (coupon?.reservations || []).filter(
    (r) => r && r.expiresAt && new Date(r.expiresAt).getTime() > nowMs
  );
}

function findActiveUserReservation(coupon, { studentId = null, enrollmentId = null, now = new Date() } = {}) {
  const active = getActiveReservations(coupon, now);
  return (
    active.find((r) => {
      if (enrollmentId && String(r.enrollmentId) === String(enrollmentId)) return true;
      if (studentId && String(r.studentId) === String(studentId)) return true;
      return false;
    }) || null
  );
}

function getClaimedCount(coupon, now = new Date(), { excludeStudentId = null, excludeEnrollmentId = null } = {}) {
  const active = getActiveReservations(coupon, now).filter((r) => {
    if (excludeEnrollmentId && String(r.enrollmentId) === String(excludeEnrollmentId)) return false;
    if (excludeStudentId && String(r.studentId) === String(excludeStudentId)) return false;
    return true;
  });
  return Number(coupon?.usedCount || 0) + active.length;
}

/**
 * Ensures the timed promo coupon NEWYEAR50 exists in MongoDB (initially inactive
 * until an admin activates it, triggering its single 3-day / 72-hour countdown).
 * Performs the 48h -> 72h migration strictly once (`newYear72hMigratedAt`), after which
 * startup, listing, and offer requests never overwrite admin edits.
 */
async function ensureNewYearCoupon({ CouponModel = Coupon } = {}) {
  try {
    const existing = await CouponModel.findOne({ code: NEWYEAR_COUPON_CODE });
    if (existing) {
      if (existing.newYear72hMigratedAt) {
        return existing;
      }

      if (existing.activationDurationHours == null || Number(existing.activationDurationHours) === 48) {
        existing.activationDurationHours = NEWYEAR_DURATION_HOURS;
      }
      if (existing.firstActivatedAt) {
        const targetHours = Number(existing.activationDurationHours || NEWYEAR_DURATION_HOURS);
        existing.expiresAt = new Date(
          new Date(existing.firstActivatedAt).getTime() + targetHours * 60 * 60 * 1000
        );
      }
      if (existing.maxUses == null) {
        existing.maxUses = NEWYEAR_MAX_USES;
      }
      if (existing.perUserLimit == null) {
        existing.perUserLimit = 1;
      }
      if (!existing.applicableTo || existing.applicableTo === 'all') {
        existing.applicableTo = 'full_lms';
        existing.packageIdentifiers = ['full-lms'];
      }
      if (typeof existing.description === 'string' && existing.description.includes('48 hours')) {
        existing.description = existing.description.replace(/48 hours/gi, '3 days');
      }

      existing.newYear72hMigratedAt = new Date();
      await existing.save();
      return existing;
    }

    return await CouponModel.create({
      code: NEWYEAR_COUPON_CODE,
      description:
        'New Year Offer: 50% off the Full LMS System. Valid for 3 days from activation, first 50 subscribers only (one per user).',
      pricingMode: 'discount',
      isAccessCoupon: false,
      discountType: 'percent',
      discountValue: 50,
      applicableTo: 'full_lms',
      packageIdentifiers: ['full-lms'],
      eligibleCategory: 'all',
      activationDurationHours: NEWYEAR_DURATION_HOURS,
      newYear72hMigratedAt: new Date(),
      maxUses: NEWYEAR_MAX_USES,
      perUserLimit: 1,
      active: false,
      firstActivatedAt: null,
      startsAt: null,
      expiresAt: null,
    });
  } catch (err) {
    console.error('[coupon] Failed to ensure NEWYEAR50 coupon:', err?.message || err);
    return null;
  }
}

/**
 * Starts the fixed duration countdown ONLY on the very first activation.
 * Turning the coupon off and on again preserves the original startsAt/expiresAt window.
 */
function applyAdminActivationTiming(coupon, nextActive, { now = new Date() } = {}) {
  if (!coupon || !nextActive) return coupon;
  const ts = now instanceof Date ? now : new Date(now);
  const hours = Number(coupon.activationDurationHours || 0);

  if (!coupon.firstActivatedAt) {
    coupon.firstActivatedAt = ts;
    if (hours > 0) {
      if (!coupon.startsAt) coupon.startsAt = ts;
      if (!coupon.expiresAt) {
        coupon.expiresAt = new Date(ts.getTime() + hours * 60 * 60 * 1000);
      }
    }
  }
  return coupon;
}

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
  const claimed = getClaimedCount(coupon, now);
  if (coupon.maxUses != null && claimed >= Number(coupon.maxUses)) {
    return 'exhausted';
  }
  return 'active';
}

/**
 * Computes authoritative database-backed promo offer status for a coupon (default: NEWYEAR50).
 * Hidden until first admin activation (`showBanner: false`). Counts active reservations + redemptions.
 */
async function getOfferSummary(
  code = NEWYEAR_COUPON_CODE,
  { CouponModel = Coupon, PackageModel = Package, now = new Date() } = {}
) {
  const cleanCode = normalizeCouponCode(code) || NEWYEAR_COUPON_CODE;
  const [coupon, pkg] = await Promise.all([
    CouponModel.findOne({ code: cleanCode }),
    PackageModel.findOne({ identifier: 'full-lms' }),
  ]);

  const originalPrice = Math.max(0, Number(pkg?.price || 0));
  const discountType = coupon?.discountType === 'flat' ? 'flat' : 'percent';
  const rawDiscountValue =
    coupon?.discountValue != null
      ? Math.max(0, Number(coupon.discountValue))
      : 50;
  const maxDiscountAmount =
    coupon?.maxDiscountAmount != null && Number(coupon.maxDiscountAmount) > 0
      ? Number(coupon.maxDiscountAmount)
      : null;

  let previewDiscountAmount = 0;
  let computedDiscountPercent = 0;
  if (discountType === 'flat') {
    previewDiscountAmount = Math.min(originalPrice, Math.max(0, Math.round(rawDiscountValue)));
    computedDiscountPercent =
      originalPrice > 0 ? Math.round((previewDiscountAmount / originalPrice) * 100) : 0;
  } else {
    computedDiscountPercent = Math.min(100, Math.max(0, rawDiscountValue));
    let rawDisc = Math.round((originalPrice * computedDiscountPercent) / 100);
    if (maxDiscountAmount !== null && rawDisc > maxDiscountAmount) {
      rawDisc = Math.round(maxDiscountAmount);
    }
    previewDiscountAmount = Math.min(originalPrice, Math.max(0, rawDisc));
  }

  const maxUses = coupon
    ? coupon.maxUses != null
      ? Number(coupon.maxUses)
      : null
    : NEWYEAR_MAX_USES;
  const usedCount = Number(coupon?.usedCount || 0);
  const activeReservations = getActiveReservations(coupon, now);
  const claimedCount = usedCount + activeReservations.length;
  const spotsLeft = maxUses != null ? Math.max(0, maxUses - claimedCount) : null;

  const anchorDate = coupon?.firstActivatedAt || coupon?.startsAt || null;
  const durationHours =
    coupon?.expiresAt && anchorDate
      ? Math.max(
          1,
          Math.round((new Date(coupon.expiresAt).getTime() - new Date(anchorDate).getTime()) / (60 * 60 * 1000))
        )
      : coupon?.activationDurationHours != null
      ? Number(coupon.activationDurationHours)
      : NEWYEAR_DURATION_HOURS;

  const hasEverStarted = Boolean(
    coupon && (coupon.active || coupon.firstActivatedAt || coupon.startsAt || coupon.expiresAt || usedCount > 0)
  );

  if (!coupon || !hasEverStarted) {
    return {
      code: cleanCode,
      showBanner: false,
      offerPhase: 'unactivated',
      active: false,
      offerEnded: false,
      endReason: 'not_started',
      allSpotsReserved: false,
      reservedMessage: '',
      serverNow: now.toISOString(),
      firstActivatedAt: null,
      startsAt: null,
      startsAtIst: '',
      expiresAt: null,
      expiresAtIst: '',
      durationHours,
      maxUses,
      usedCount,
      activeReservations: activeReservations.length,
      spotsLeft,
      originalPrice,
      discountType,
      discountValue: rawDiscountValue,
      discountPercent: computedDiscountPercent,
      discountAmount: previewDiscountAmount,
      finalPrice: Math.max(0, originalPrice - previewDiscountAmount),
    };
  }

  const isExpired = Boolean(coupon.expiresAt && new Date(coupon.expiresAt) <= now);
  const isUpcoming = Boolean(coupon.startsAt && new Date(coupon.startsAt) > now);
  const isDeactivated = !coupon.active;
  const isSoldOut = Boolean(maxUses != null && maxUses > 0 && usedCount >= maxUses);
  const isTemporarilyReserved = Boolean(
    !isDeactivated &&
      !isExpired &&
      !isUpcoming &&
      !isSoldOut &&
      maxUses != null &&
      maxUses > 0 &&
      claimedCount >= maxUses &&
      activeReservations.length > 0
  );
  const offerEnded = isDeactivated || isExpired || isSoldOut;
  const offerPhase = offerEnded ? 'ended' : isUpcoming ? 'upcoming' : 'active';
  const endReason = isSoldOut
    ? 'sold_out'
    : isExpired || isDeactivated
    ? 'expired'
    : isUpcoming
    ? 'not_started'
    : null;

  const discountAmount = offerEnded ? 0 : previewDiscountAmount;
  const finalPrice = Math.max(0, originalPrice - discountAmount);

  return {
    code: coupon.code,
    showBanner: true,
    offerPhase,
    active: Boolean(coupon.active) && !offerEnded,
    offerEnded,
    endReason,
    allSpotsReserved: isTemporarilyReserved,
    reservedMessage: isTemporarilyReserved
      ? 'All spots are currently reserved. Please try again shortly.'
      : '',
    serverNow: now.toISOString(),
    firstActivatedAt: coupon.firstActivatedAt ? new Date(coupon.firstActivatedAt).toISOString() : null,
    startsAt: coupon.startsAt ? new Date(coupon.startsAt).toISOString() : null,
    startsAtIst: coupon.startsAt ? formatIstDateTime(coupon.startsAt) : '',
    expiresAt: coupon.expiresAt ? new Date(coupon.expiresAt).toISOString() : null,
    expiresAtIst: coupon.expiresAt ? formatIstDateTime(coupon.expiresAt) : '',
    durationHours,
    maxUses,
    usedCount,
    activeReservations: activeReservations.length,
    spotsLeft,
    originalPrice,
    discountType,
    discountValue: rawDiscountValue,
    discountPercent: offerEnded ? 0 : computedDiscountPercent,
    discountAmount,
    finalPrice,
  };
}

function mergePortalBenefitLabels(benefits = [], portalAccess = {}) {
  const list = Array.isArray(benefits) ? benefits.map((b) => String(b || '').trim()).filter(Boolean) : [];
  const lowerSet = new Set(list.map((b) => b.toLowerCase()));
  if (portalAccess?.jobPortal && !lowerSet.has(PORTAL_BENEFIT_LABELS.AI_JOB_PORTAL.toLowerCase())) {
    list.push(PORTAL_BENEFIT_LABELS.AI_JOB_PORTAL);
    lowerSet.add(PORTAL_BENEFIT_LABELS.AI_JOB_PORTAL.toLowerCase());
  }
  if (portalAccess?.projectPortal && !lowerSet.has(PORTAL_BENEFIT_LABELS.PROJECT_PORTAL.toLowerCase())) {
    list.push(PORTAL_BENEFIT_LABELS.PROJECT_PORTAL);
    lowerSet.add(PORTAL_BENEFIT_LABELS.PROJECT_PORTAL.toLowerCase());
  }
  return list;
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
      coupon.hasPlacementSupport ||
      coupon.hasAiJobPortal ||
      coupon.hasProjectPortal ||
      coupon.grantsFullAccess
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

  const portalAccess = entitlementService.resolveCouponPortalAccess(coupon);
  const programBenefits = mergePortalBenefitLabels(coupon.programBenefits, portalAccess);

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
    accessDurationDays: coupon.accessDurationDays ?? null,
    programName: coupon.programName || tierDef?.label || '',
    pricingMode: coupon.pricingMode || 'discount',
    isAccessCoupon: coupon.pricingMode === 'access_grant' || Boolean(coupon.isAccessCoupon),
    fixedFinalPrice: coupon.pricingMode === 'access_grant' ? null : (coupon.fixedFinalPrice ?? null),
    programOriginalPrice: coupon.pricingMode === 'access_grant' ? null : (coupon.programOriginalPrice ?? null),
    programDomains: Array.isArray(coupon.programDomains) ? coupon.programDomains : [],
    programBenefits,
    grantCourses,
    grantsFullAccess: tierDef?.key === 'full_lms' ? true : tierDef ? false : Boolean(coupon.grantsFullAccess),
    portalAccess,
    hasAiJobPortal: portalAccess.jobPortal,
    hasProjectPortal: portalAccess.projectPortal,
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

  const portalAccess = entitlementService.resolveCouponPortalAccess(coupon);
  const programBenefits = mergePortalBenefitLabels(coupon.programBenefits, portalAccess);

  return {
    couponTier: tierDef?.key || coupon.couponTier || '',
    programName: coupon.programName || tierDef?.label || '',
    programDomains: Array.isArray(coupon.programDomains) ? [...coupon.programDomains] : [],
    programBenefits,
    grantCourseIds,
    grantsFullAccess: tierDef?.key === 'full_lms' ? true : tierDef ? false : Boolean(coupon.grantsFullAccess),
    portalAccess,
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
  enrollmentId = null,
  now = new Date(),
  CouponModel = Coupon,
  EnrollmentModel = Enrollment,
  vendorSheetsClient = null,
  vendorSnapshot = null,
}) {
  const normalizedCode = normalizeCouponCode(code);
  if (!normalizedCode) {
    throw badRequest('Please enter a coupon code.');
  }

  let couponQuery = CouponModel.findOne({ code: normalizedCode });
  if (typeof couponQuery?.populate === 'function') {
    couponQuery = couponQuery.populate('grantCourseIds', 'title slug price published');
  }
  let coupon = await couponQuery;
  if (!coupon && normalizedCode === NEWYEAR_COUPON_CODE) {
    await ensureNewYearCoupon({ CouponModel });
    let retryQuery = CouponModel.findOne({ code: normalizedCode });
    if (typeof retryQuery?.populate === 'function') {
      retryQuery = retryQuery.populate('grantCourseIds', 'title slug price published');
    }
    coupon = await retryQuery;
  }
  if (!coupon) {
    const err = badRequest('Invalid coupon code. Please check and try again.');
    err.auditStatus = 'invalid';
    throw err;
  }

  const offerEndedStyle = isOfferEndedStyleCoupon(coupon);
  const existingHold =
    user?._id || enrollmentId
      ? findActiveUserReservation(coupon, {
          studentId: user?._id || null,
          enrollmentId: enrollmentId || null,
          now,
        })
      : null;

  if (isCouponPriceUnconfigured(coupon)) {
    const err = badRequest(
      'Pricing or external payment configuration for this coupon is incomplete. Please contact an administrator.',
      'COUPON_PRICE_UNCONFIGURED'
    );
    err.auditStatus = 'invalid';
    err.coupon = coupon;
    throw err;
  }

  if (!coupon.active && !existingHold) {
    const endedAfterStart = Boolean(
      offerEndedStyle && (coupon.firstActivatedAt || coupon.expiresAt || Number(coupon.usedCount || 0) > 0)
    );
    const msg = endedAfterStart
      ? 'Offer ended — this coupon has expired.'
      : offerEndedStyle
      ? 'Offer has not started yet.'
      : 'This coupon code is currently inactive.';
    const err = badRequest(
      msg,
      endedAfterStart ? 'OFFER_ENDED' : offerEndedStyle ? 'COUPON_NOT_STARTED' : 'COUPON_INACTIVE'
    );
    err.auditStatus = 'invalid';
    err.coupon = coupon;
    err.offerEnded = endedAfterStart;
    err.reasonKind = endedAfterStart ? 'expired' : 'not_started';
    throw err;
  }

  if (coupon.startsAt && new Date(coupon.startsAt) > now && !existingHold) {
    const formattedStart = formatIstDateTime(coupon.startsAt);
    const err = badRequest(
      `Offer has not started yet. Valid from ${formattedStart}.`,
      'COUPON_NOT_STARTED'
    );
    err.auditStatus = 'invalid';
    err.coupon = coupon;
    err.reasonKind = 'not_started';
    throw err;
  }

  if (coupon.expiresAt && new Date(coupon.expiresAt) <= now && !existingHold) {
    const err = badRequest(
      offerEndedStyle ? 'Offer ended — this coupon has expired.' : 'This coupon code has expired.',
      offerEndedStyle ? 'OFFER_ENDED' : 'COUPON_EXPIRED'
    );
    err.auditStatus = 'invalid';
    err.coupon = coupon;
    err.offerEnded = true;
    err.reasonKind = 'expired';
    throw err;
  }

  const claimedWithoutUserHold = getClaimedCount(coupon, now, {
    excludeStudentId: existingHold ? user?._id : null,
    excludeEnrollmentId: existingHold ? enrollmentId : null,
  });

  if (coupon.maxUses != null && claimedWithoutUserHold >= Number(coupon.maxUses) && !existingHold) {
    const permanentlySoldOut = Number(coupon.usedCount || 0) >= Number(coupon.maxUses);
    if (!permanentlySoldOut) {
      const err = badRequest(
        'All spots are currently reserved. Please try again shortly.',
        'COUPON_TEMPORARILY_RESERVED'
      );
      err.auditStatus = 'invalid';
      err.coupon = coupon;
      err.offerEnded = false;
      err.temporarilyReserved = true;
      err.reasonKind = 'temporarily_reserved';
      throw err;
    }
    const err = badRequest(
      offerEndedStyle
        ? `Offer ended — sold out (all ${coupon.maxUses} spots claimed).`
        : 'This coupon is sold out (maximum usage limit reached).',
      offerEndedStyle ? 'OFFER_ENDED' : 'COUPON_EXHAUSTED'
    );
    err.auditStatus = 'invalid';
    err.coupon = coupon;
    err.offerEnded = true;
    err.reasonKind = 'sold_out';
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
    const completedEnrollmentCount = await EnrollmentModel.countDocuments({
      studentId: user._id,
      couponCode: coupon.code,
      status: 'completed',
    });
    const usedByStudent = Math.max(redemptionCount, completedEnrollmentCount);
    if (usedByStudent >= Number(coupon.perUserLimit)) {
      const err = badRequest(
        'You have already used this coupon.',
        'COUPON_USER_LIMIT'
      );
      err.auditStatus = 'not_eligible';
      err.coupon = coupon;
      err.candidateState = candidateState;
      err.reasonKind = 'already_used';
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
 * Atomically reserves one coupon spot before creating a payment order so
 * simultaneous buyers cannot over-subscribe limited offers (e.g. 50 spots).
 * Holds expire automatically after `ttlMs` if payment is abandoned.
 */
async function reserveCouponSpot({
  code,
  enrollmentId,
  studentId,
  orderId = '',
  transactionId = '',
  ttlMs = DEFAULT_RESERVATION_TTL_MS,
  now = new Date(),
  CouponModel = Coupon,
  EnrollmentModel = Enrollment,
}) {
  const enrollmentObjectId = asObjectId(enrollmentId);
  const studentObjectId = asObjectId(studentId);
  const normalizedCode = normalizeCouponCode(code);
  if (!normalizedCode || !enrollmentObjectId || !studentObjectId) {
    throw badRequest('Missing coupon reservation details.');
  }

  const ts = now instanceof Date ? now : new Date(now);
  const coupon = await CouponModel.findOne({ code: normalizedCode });
  if (!coupon) {
    throw badRequest('Invalid coupon code. Please check and try again.');
  }

  const offerEndedStyle = isOfferEndedStyleCoupon(coupon);

  // Clean up any expired holds on this coupon before evaluating/reserving.
  await CouponModel.updateOne(
    { _id: coupon._id },
    { $pull: { reservations: { expiresAt: { $lte: ts } } } }
  );

  // Reject repeat use immediately if user already completed a redemption.
  if (coupon.perUserLimit != null && Number(coupon.perUserLimit) > 0) {
    const redeemedByUser = (coupon.redemptions || []).filter(
      (r) => String(r.studentId) === String(studentId)
    ).length;
    const completedEnrollments = await EnrollmentModel.countDocuments({
      studentId,
      couponCode: coupon.code,
      status: 'completed',
    });
    if (Math.max(redeemedByUser, completedEnrollments) >= Number(coupon.perUserLimit)) {
      throw badRequest('You have already reached the usage limit for this coupon.', 'COUPON_USER_LIMIT');
    }
  }

  // Condition 5: If this student ALREADY holds a valid unexpired reservation,
  // refresh/attach this orderId while honoring the remaining or valid window.
  const existingHold = findActiveUserReservation(coupon, { studentId, enrollmentId, now: ts });
  if (existingHold) {
    const couponStillValid =
      Boolean(coupon.active) &&
      (!coupon.startsAt || new Date(coupon.startsAt) <= ts) &&
      (!coupon.expiresAt || new Date(coupon.expiresAt) > ts);
    const nextHoldExpiry = couponStillValid
      ? new Date(Math.max(new Date(existingHold.expiresAt).getTime(), ts.getTime() + ttlMs))
      : new Date(existingHold.expiresAt);

    const refreshed = await CouponModel.findOneAndUpdate(
      {
        _id: coupon._id,
        'redemptions.studentId': { $ne: studentObjectId },
        reservations: {
          $elemMatch: {
            studentId: studentObjectId,
            expiresAt: { $gt: ts },
          },
        },
      },
      {
        $set: {
          'reservations.$.enrollmentId': enrollmentObjectId,
          'reservations.$.orderId': orderId,
          'reservations.$.transactionId': transactionId,
          'reservations.$.expiresAt': nextHoldExpiry,
        },
      },
      { new: true }
    );
    if (refreshed) {
      return {
        reserved: true,
        reusedHold: true,
        coupon: refreshed,
        expiresAt: nextHoldExpiry,
      };
    }
  }

  const holdUntil = new Date(ts.getTime() + ttlMs);
  const exprClauses = [];

  if (coupon.maxUses != null) {
    exprClauses.push({
      $lt: [
        {
          $add: [
            { $ifNull: ['$usedCount', 0] },
            {
              $size: {
                $filter: {
                  input: { $ifNull: ['$reservations', []] },
                  as: 'r',
                  cond: { $gt: ['$$r.expiresAt', ts] },
                },
              },
            },
          ],
        },
        Number(coupon.maxUses),
      ],
    });
  }

  if (coupon.perUserLimit != null && Number(coupon.perUserLimit) > 0) {
    exprClauses.push({
      $lt: [
        {
          $add: [
            {
              $size: {
                $filter: {
                  input: { $ifNull: ['$redemptions', []] },
                  as: 'red',
                  cond: { $eq: ['$$red.studentId', studentObjectId] },
                },
              },
            },
            {
              $size: {
                $filter: {
                  input: { $ifNull: ['$reservations', []] },
                  as: 'res',
                  cond: {
                    $and: [
                      { $eq: ['$$res.studentId', studentObjectId] },
                      { $gt: ['$$res.expiresAt', ts] },
                    ],
                  },
                },
              },
            },
          ],
        },
        Number(coupon.perUserLimit),
      ],
    });
  }

  const reservationEntry = {
    enrollmentId: enrollmentObjectId,
    studentId: studentObjectId,
    orderId,
    transactionId,
    reservedAt: ts,
    expiresAt: holdUntil,
  };

  const updated = await CouponModel.findOneAndUpdate(
    {
      _id: coupon._id,
      active: true,
      $and: [
        { $or: [{ startsAt: null }, { startsAt: { $lte: ts } }] },
        { $or: [{ expiresAt: null }, { expiresAt: { $gt: ts } }] },
      ],
      ...(exprClauses.length ? { $expr: { $and: exprClauses } } : {}),
    },
    {
      $push: { reservations: reservationEntry },
    },
    { new: true }
  );

  if (!updated) {
    const latest = await CouponModel.findById(coupon._id);
    if (
      latest?.perUserLimit != null &&
      (latest.redemptions || []).some((r) => String(r.studentId) === String(studentId))
    ) {
      throw badRequest('You have already reached the usage limit for this coupon.', 'COUPON_USER_LIMIT');
    }
    const latestStillInWindow =
      Boolean(latest?.active) &&
      (!latest?.startsAt || new Date(latest.startsAt) <= ts) &&
      (!latest?.expiresAt || new Date(latest.expiresAt) > ts);
    if (
      latestStillInWindow &&
      latest?.maxUses != null &&
      Number(latest.usedCount || 0) < Number(latest.maxUses) &&
      getClaimedCount(latest, ts) >= Number(latest.maxUses)
    ) {
      const err = badRequest(
        'All spots are currently reserved. Please try again shortly.',
        'COUPON_TEMPORARILY_RESERVED'
      );
      err.offerEnded = false;
      err.temporarilyReserved = true;
      err.reasonKind = 'temporarily_reserved';
      throw err;
    }
    const err = badRequest(
      offerEndedStyle ? 'Offer ended' : 'This coupon is no longer available.',
      offerEndedStyle ? 'OFFER_ENDED' : 'COUPON_EXHAUSTED'
    );
    err.offerEnded = true;
    throw err;
  }

  return {
    reserved: true,
    reusedHold: false,
    coupon: updated,
    expiresAt: holdUntil,
  };
}

async function attachOrderIdToReservation({
  code,
  enrollmentId,
  orderId,
  CouponModel = Coupon,
}) {
  const normalizedCode = normalizeCouponCode(code);
  if (!normalizedCode || !enrollmentId || !orderId) return null;
  return CouponModel.updateOne(
    { code: normalizedCode, 'reservations.enrollmentId': enrollmentId },
    { $set: { 'reservations.$.orderId': orderId } }
  );
}

/**
 * Releases any held coupon spot for an enrollment/order on payment failure or abandonment.
 */
async function releaseCouponReservation({
  code = '',
  enrollmentId = null,
  orderId = '',
  studentId = null,
  CouponModel = Coupon,
}) {
  const pullOr = [];
  if (enrollmentId) pullOr.push({ enrollmentId });
  if (orderId) pullOr.push({ orderId: String(orderId) });
  if (studentId && !enrollmentId && !orderId) pullOr.push({ studentId });
  if (!pullOr.length) return null;

  const filter = code
    ? { code: normalizeCouponCode(code) }
    : {
        reservations: {
          $elemMatch: pullOr.length === 1 ? pullOr[0] : { $or: pullOr },
        },
      };

  const pullCondition = pullOr.length === 1 ? pullOr[0] : { $or: pullOr };
  return CouponModel.updateMany(filter, { $pull: { reservations: pullCondition } });
}

/**
 * Atomically converts a reserved hold (or available slot) into a completed coupon redemption.
 * Idempotent per enrollmentId and paymentId so verify + webhook both running never double-count.
 * Honours valid reservations even if the coupon expiry timestamp passed mid-checkout (Condition 5).
 */
async function redeemCouponForEnrollment({
  couponCode,
  enrollment,
  user = null,
  paymentId = '',
  now = new Date(),
  CouponModel = Coupon,
  skipAudit = false,
}) {
  const normalizedCode = normalizeCouponCode(couponCode || enrollment?.couponCode);
  if (!normalizedCode || !enrollment?._id) {
    return { redeemed: false, alreadyRedeemed: false, reason: 'MISSING_COUPON', coupon: null };
  }

  const ts = now instanceof Date ? now : new Date(now);
  const coupon = await CouponModel.findOne({ code: normalizedCode });
  if (!coupon) {
    return { redeemed: false, alreadyRedeemed: false, reason: 'COUPON_NOT_FOUND', coupon: null };
  }
  if (
    coupon.pricingMode === 'fixed_price' &&
    (coupon.fixedFinalPrice === null || coupon.fixedFinalPrice === undefined)
  ) {
    return { redeemed: false, alreadyRedeemed: false, reason: 'COUPON_UNCONFIGURED', coupon };
  }

  // Condition 3: Idempotent check — already redeemed for this enrollment or paymentId.
  const existingRedemption = (coupon.redemptions || []).find(
    (r) =>
      String(r.enrollmentId) === String(enrollment._id) ||
      (paymentId && r.paymentId && String(r.paymentId) === String(paymentId))
  );
  if (enrollment.couponRedeemed || existingRedemption) {
    if (!enrollment.couponRedeemed && existingRedemption && typeof enrollment.save === 'function') {
      enrollment.couponId = coupon._id;
      enrollment.couponRedeemed = true;
      await enrollment.save().catch(() => {});
    }
    return { redeemed: true, alreadyRedeemed: true, reason: 'ALREADY_REDEEMED', coupon };
  }

  const studentObjectId = asObjectId(user?._id || enrollment.studentId?._id || enrollment.studentId);
  const enrollmentObjectId = asObjectId(enrollment._id);
  const studentName = user?.name || enrollment.studentId?.name || '';
  const studentEmail = user?.email || enrollment.studentId?.email || '';

  const redemptionEntry = {
    enrollmentId: enrollmentObjectId,
    studentId: studentObjectId,
    studentName,
    studentEmail,
    transactionId: enrollment.transactionId || '',
    paymentId: paymentId ? String(paymentId) : '',
    packageIdentifier: enrollment.packageIdentifier || '',
    courseId: enrollment.courseId?._id || enrollment.courseId || null,
    originalAmount: Number(enrollment.originalAmount || enrollment.amount || 0),
    discountAmount: Number(enrollment.discountAmount || 0),
    finalAmount: Number(enrollment.amount || 0),
    redeemedAt: ts,
  };

  // Atomic check: EITHER enrollment holds an unexpired reservation (Condition 5),
  // OR coupon is active, not expired, and (usedCount + other active reservations) < maxUses.
  const hasValidReservationExpr = {
    $gt: [
      {
        $size: {
          $filter: {
            input: { $ifNull: ['$reservations', []] },
            as: 'res',
            cond: {
              $and: [
                { $eq: ['$$res.enrollmentId', enrollmentObjectId] },
                { $gt: ['$$res.expiresAt', ts] },
              ],
            },
          },
        },
      },
      0,
    ],
  };

  const otherActiveReservationsExpr = {
    $size: {
      $filter: {
        input: { $ifNull: ['$reservations', []] },
        as: 'res',
        cond: {
          $and: [
            { $ne: ['$$res.enrollmentId', enrollmentObjectId] },
            { $gt: ['$$res.expiresAt', ts] },
          ],
        },
      },
    },
  };

  const unreservedSlotAllowedClauses = [
    { $eq: ['$active', true] },
    { $or: [{ $eq: ['$expiresAt', null] }, { $gt: ['$expiresAt', ts] }] },
  ];
  if (coupon.maxUses != null) {
    unreservedSlotAllowedClauses.push({
      $lt: [{ $add: [{ $ifNull: ['$usedCount', 0] }, otherActiveReservationsExpr] }, Number(coupon.maxUses)],
    });
  }

  const exprAndClauses = [
    {
      $or: [
        hasValidReservationExpr,
        { $and: unreservedSlotAllowedClauses },
      ],
    },
  ];

  if (coupon.maxUses != null) {
    // Hard ceiling safety net: total redemptions can never reach/exceed maxUses before increment
    exprAndClauses.push({ $lt: [{ $ifNull: ['$usedCount', 0] }, Number(coupon.maxUses)] });
  }

  if (coupon.perUserLimit != null && Number(coupon.perUserLimit) > 0 && studentObjectId) {
    exprAndClauses.push({
      $lt: [
        {
          $size: {
            $filter: {
              input: { $ifNull: ['$redemptions', []] },
              as: 'r',
              cond: { $eq: ['$$r.studentId', studentObjectId] },
            },
          },
        },
        Number(coupon.perUserLimit),
      ],
    });
  }

  const filter = {
    _id: coupon._id,
    'redemptions.enrollmentId': { $ne: enrollmentObjectId },
    ...(paymentId ? { 'redemptions.paymentId': { $ne: String(paymentId) } } : {}),
    $expr: { $and: exprAndClauses },
  };

  const updated = await CouponModel.findOneAndUpdate(
    filter,
    {
      $inc: { usedCount: 1 },
      $pull: { reservations: { enrollmentId: enrollmentObjectId } },
      $push: { redemptions: redemptionEntry },
    },
    { new: true }
  );

  if (!updated) {
    const latest = await CouponModel.findById(coupon._id);
    const wonByConcurrentCall = (latest?.redemptions || []).find(
      (r) =>
        String(r.enrollmentId) === String(enrollment._id) ||
        (paymentId && r.paymentId && String(r.paymentId) === String(paymentId))
    );
    if (wonByConcurrentCall) {
      enrollment.couponId = latest._id;
      enrollment.couponRedeemed = true;
      if (typeof enrollment.save === 'function') await enrollment.save().catch(() => {});
      return { redeemed: true, alreadyRedeemed: true, reason: 'ALREADY_REDEEMED', coupon: latest };
    }

    await releaseCouponReservation({
      code: normalizedCode,
      enrollmentId: enrollment._id,
      CouponModel,
    }).catch(() => {});

    return {
      redeemed: false,
      alreadyRedeemed: false,
      reason: 'RESERVATION_LOST_OFFER_ENDED',
      coupon: latest || coupon,
    };
  }

  enrollment.couponId = updated._id;
  enrollment.couponRedeemed = true;
  if (typeof enrollment.save === 'function') await enrollment.save();

  if (!skipAudit) {
    const candidateState = user
      ? await resolveCandidateEnrollmentCategory(user).catch(() => null)
      : null;
    const tierDef = updated.couponTier ? resolveCouponTierByInput(updated.couponTier) : null;
    await recordCouponAttempt({
      student: user || { _id: studentObjectId, email: studentEmail },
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
    }).catch(() => {});
  }

  return { redeemed: true, alreadyRedeemed: false, reason: 'REDEEMED', coupon: updated };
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

  const portalAccessList = [];
  if (entitlement.portalAccess?.jobPortal) portalAccessList.push(PORTAL_BENEFIT_LABELS.AI_JOB_PORTAL);
  if (entitlement.portalAccess?.projectPortal) portalAccessList.push(PORTAL_BENEFIT_LABELS.PROJECT_PORTAL);
  const portalSummaryText = portalAccessList.length ? ` Plus ${portalAccessList.join(' and ')}.` : '';
  const validityLabel = entitlement.expiresAt
    ? `Valid until ${formatIstDateTime(entitlement.expiresAt)}`
    : 'Lifetime access';

  await Notification.create({
    userId: user._id,
    title: `Courses Activated – ${resultingAccessPackage}`,
    message: `Your access coupon ${updatedCoupon.code} has been redeemed successfully. ${resolvedTierCourses.length} course(s) are now unlocked in My Courses.${portalSummaryText} (${validityLabel})`,
    type: 'access_granted',
    link: '/my-courses',
  }).catch(() => {});

  // Send confirmation email summarizing unlocked courses, portals, and validity (non-blocking)
  if (user.email) {
    const courseTitles = resolvedTierCourses.map((c) => c.title).filter(Boolean);
    const benefitLines = mergePortalBenefitLabels(updatedCoupon.programBenefits, entitlement.portalAccess);
    const escapeHtml = (v) =>
      String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    const html = `
      <div style="font-family:Inter,Arial,sans-serif;color:#1E293B;max-width:600px;margin:0 auto;padding:24px;border:1px solid #E2E8F0;border-radius:12px;">
        <h2 style="margin:0 0 8px;color:#101827;">Plan Activated: ${escapeHtml(resultingAccessPackage)}</h2>
        <p style="margin:0 0 16px;font-size:14px;">Hi ${escapeHtml(user.name || 'Learner')}, your coupon <strong>${escapeHtml(updatedCoupon.code)}</strong> has been redeemed successfully.</p>
        <p style="margin:0 0 6px;font-size:13px;"><strong>Validity:</strong> ${escapeHtml(validityLabel)}</p>
        ${courseTitles.length ? `<p style="margin:12px 0 6px;font-size:13px;"><strong>Unlocked Courses (${courseTitles.length}):</strong></p><ul style="margin:0 0 12px;padding-left:20px;font-size:13px;">${courseTitles.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ul>` : ''}
        ${portalAccessList.length ? `<p style="margin:12px 0 6px;font-size:13px;"><strong>Unlocked Portals:</strong></p><ul style="margin:0 0 12px;padding-left:20px;font-size:13px;">${portalAccessList.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ul>` : ''}
        ${benefitLines.length ? `<p style="margin:12px 0 6px;font-size:13px;"><strong>Included Benefits:</strong></p><ul style="margin:0;padding-left:20px;font-size:13px;">${benefitLines.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>` : ''}
      </div>`;
    const text = [
      `Hi ${user.name || 'Learner'},`,
      '',
      `Your coupon ${updatedCoupon.code} has been redeemed successfully.`,
      `Plan: ${resultingAccessPackage}`,
      `Validity: ${validityLabel}`,
      courseTitles.length ? `Unlocked Courses: ${courseTitles.join(', ')}` : '',
      portalAccessList.length ? `Unlocked Portals: ${portalAccessList.join(', ')}` : '',
      benefitLines.length ? `Included Benefits: ${benefitLines.join('; ')}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    mailService
      .sendMail({
        to: user.email,
        subject: `Plan Activated: ${resultingAccessPackage} (${updatedCoupon.code})`,
        text,
        html,
      })
      .catch(() => {});
  }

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
    portalAccessMeta: effective.portalAccessMeta,
    expiresAt: entitlement.expiresAt || null,
    message: portalAccessList.length
      ? `Coupon activated successfully! Your courses, ${portalAccessList.join(' and ')} are now unlocked.`
      : 'Coupon activated successfully! Your authorized courses are now available.',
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
  NEWYEAR_COUPON_CODE,
  NEWYEAR_DURATION_HOURS,
  NEWYEAR_MAX_USES,
  DEFAULT_RESERVATION_TTL_MS,
  normalizeCouponCode,
  formatIstDateTime,
  ensureNewYearCoupon,
  applyAdminActivationTiming,
  getActiveReservations,
  getOfferSummary,
  reserveCouponSpot,
  attachOrderIdToReservation,
  releaseCouponReservation,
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
