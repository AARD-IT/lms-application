const mongoose = require('mongoose');
const Course = require('../models/Course');
const CourseAccess = require('../models/CourseAccess');
const DeviceActivation = require('../models/DeviceActivation');
const Enrollment = require('../models/Enrollment');
const User = require('../models/User');
const UserEntitlement = require('../models/UserEntitlement');
const packageService = require('./packageService');
const {
  ACTIVATION_STATUS,
  PAYMENT_STATUS,
  COUPON_PACKAGE_TIERS,
  resolveCategoryByInput,
  resolveCouponTierByInput,
} = require('../constants');

const TIER_RANK = {
  basic_lms: 1,
  'core-skills': 1,
  partial_lms: 2,
  'advanced-skills': 2,
  full_lms: 3,
  'full-lms': 3,
};

function isLiveGrant(grant, now = new Date()) {
  return Boolean(grant?.active) && !grant?.suspended && (!grant.expiresAt || new Date(grant.expiresAt) > now);
}

function isEntitlementLive(entitlement, now = new Date()) {
  if (!entitlement || entitlement.status !== 'active') return false;
  if (entitlement.expiresAt && new Date(entitlement.expiresAt) <= now) return false;
  return true;
}

/**
 * Resolves AI Job Portal and Project Portal access for a coupon.
 * - Tier 3 (full_lms) or grantsFullAccess === true ALWAYS grants both portals.
 * - Tier 1, Tier 2, and custom coupons grant portals only when the admin ticks the boxes.
 */
function resolveCouponPortalAccess(coupon) {
  if (!coupon) return { jobPortal: false, projectPortal: false };
  const tierDef = coupon.couponTier ? resolveCouponTierByInput(coupon.couponTier) : null;
  if (tierDef?.key === 'full_lms' || Boolean(coupon.grantsFullAccess)) {
    return { jobPortal: true, projectPortal: true };
  }
  return {
    jobPortal: Boolean(coupon.hasAiJobPortal),
    projectPortal: Boolean(coupon.hasProjectPortal),
  };
}

const ACTIVATION_METHOD_LABELS = Object.freeze({
  Coupon: 'Coupon Redeemed',
  PIN: 'PIN Activated',
  Manual: 'Admin Authorized',
  Payment: 'Payment Verified',
  Free: 'Free Enrolment',
});

/**
 * Single canonical resolver for a learner's Activation Method, PIN Status, and
 * LMS Access Status across Admin Learners, Overview, Entitlements, and Google Sheets.
 */
function resolveActivationPresentation({
  isSuspended = false,
  isAdmin = false,
  isProgramEnrolled = false,
  hasLiveAccess = false,
  activeSources = [],
  hasPinActivated = false,
  hasPinPending = false,
  hasExpiredOrRevoked = false,
} = {}) {
  const sourceList = Array.isArray(activeSources) ? activeSources : [];
  const activeMethodOrder = ['Coupon', 'PIN', 'Manual', 'Payment', 'Free'];
  const activeMethodLabels = activeMethodOrder
    .filter((src) => sourceList.includes(src))
    .map((src) => ACTIVATION_METHOD_LABELS[src]);

  if (hasLiveAccess && activeMethodLabels.length === 0) {
    activeMethodLabels.push(isAdmin ? 'Admin Authorized' : 'Active');
  }

  let activationMethod = 'none';
  let activationMethodLabel = '';

  if (hasLiveAccess) {
    if (sourceList.includes('Coupon')) activationMethod = 'coupon';
    else if (sourceList.includes('PIN')) activationMethod = 'pin';
    else if (sourceList.includes('Manual') || isAdmin) activationMethod = 'manual';
    else if (sourceList.includes('Payment')) activationMethod = 'payment';
    else activationMethod = 'active';
    activationMethodLabel = activeMethodLabels.join(' + ');
  } else if (hasPinPending) {
    activationMethod = 'pin_pending';
    activationMethodLabel = 'PIN Pending';
  } else if (hasExpiredOrRevoked) {
    activationMethod = 'expired';
    activationMethodLabel = 'Expired';
  }

  const lmsAccessStatus = isSuspended
    ? 'Suspended'
    : hasLiveAccess
    ? 'Active'
    : isProgramEnrolled || hasPinPending
    ? 'Pending Activation'
    : hasExpiredOrRevoked
    ? 'Expired'
    : 'Not Enrolled';

  const lmsAccessLabel = isSuspended
    ? 'LMS Access: Suspended'
    : hasLiveAccess
    ? 'LMS Access: Active'
    : isProgramEnrolled || hasPinPending
    ? 'LMS Access: Awaiting Activation'
    : hasExpiredOrRevoked
    ? 'LMS Access: Expired'
    : 'Not Enrolled';

  const pinActivationStatus = hasPinActivated
    ? 'Activated'
    : hasLiveAccess
    ? 'Not Required'
    : hasPinPending
    ? 'Awaiting Activation'
    : '';

  return {
    activationMethod,
    activationMethodLabel,
    lmsAccessStatus,
    lmsAccessLabel,
    pinActivationStatus,
  };
}

/**
 * Infers or resolves the three-tier coupon package metadata (`basic_lms`,
 * `partial_lms`, or `full_lms`) from a Coupon document without mutating DB state.
 */
async function resolveCouponPackageTier(coupon) {
  if (!coupon) return { tierDef: null, courseIds: [] };

  let tierDef = coupon.couponTier ? resolveCouponTierByInput(coupon.couponTier) : null;

  if (!tierDef) {
    if (coupon.applicableTo === 'full_lms' || coupon.grantsFullAccess) {
      tierDef = COUPON_PACKAGE_TIERS.full_lms;
    } else if (coupon.programName) {
      const lower = String(coupon.programName).toLowerCase();
      if (lower.includes('basic')) tierDef = COUPON_PACKAGE_TIERS.basic_lms;
      else if (lower.includes('partial')) tierDef = COUPON_PACKAGE_TIERS.partial_lms;
      else if (lower.includes('full lms') || lower.includes('ds + genai') || lower.includes('plac')) {
        tierDef = COUPON_PACKAGE_TIERS.full_lms;
      } else if (lower.includes('da + de') || lower.includes('data analytics') || lower.includes('srm')) {
        tierDef = COUPON_PACKAGE_TIERS.partial_lms;
      }
    }
  }

  // Fallback inspection from configured grantCourseIds or courseIds if tier wasn't tagged explicitly
  const fallbackCourseRefs =
    Array.isArray(coupon.grantCourseIds) && coupon.grantCourseIds.length > 0
      ? coupon.grantCourseIds
      : Array.isArray(coupon.courseIds) && coupon.courseIds.length > 0
      ? coupon.courseIds
      : [];
  if (!tierDef && fallbackCourseRefs.length > 0) {
    const rawIds = fallbackCourseRefs.map((c) => (c && typeof c === 'object' ? c._id : c)).filter(Boolean);
    const courses = await Course.find({ _id: { $in: rawIds }, published: { $ne: false } }).select('title slug').lean();
    const hasAdvanced = courses.some((c) => /data science|generative ai/i.test(`${c.title} ${c.slug}`));
    const hasIntermediate = courses.some((c) => /statistics|workshop/i.test(`${c.title} ${c.slug}`));
    if (hasAdvanced) tierDef = COUPON_PACKAGE_TIERS.full_lms;
    else if (hasIntermediate) tierDef = COUPON_PACKAGE_TIERS.partial_lms;
    else if (courses.length > 0) tierDef = COUPON_PACKAGE_TIERS.basic_lms;
  }

  let courseIds = [];
  if (tierDef) {
    const resolved = await packageService.resolveCoursesForCouponTier(tierDef.key);
    courseIds = resolved.map((c) => c._id);
  } else if (fallbackCourseRefs.length > 0) {
    courseIds = fallbackCourseRefs.map((c) => (c && typeof c === 'object' ? c._id : c)).filter(Boolean);
  }

  return { tierDef, courseIds };
}

/**
 * Resolves live PIN package course IDs strictly from DeviceActivation without modifying it.
 */
async function resolvePinCourseIds(activation) {
  if (!activation) return [];
  const ids = new Set((activation.authorizedCourses || []).map((id) => String(id)));

  // Legacy custom-program entries stored in DeviceActivation prior to UserEntitlement
  if (activation.programBenefitsSnapshot?.couponCode && !activation.pinCategory) {
    return Array.from(ids);
  }

  const categoryInput = activation.pinCategory || activation.packageIdentifier;
  if (categoryInput) {
    const resolved = await packageService.resolveCoursesForCategory(categoryInput);
    for (const c of resolved) {
      if (c?._id) ids.add(String(c._id));
    }
  } else if (activation.packageId) {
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
 * Evaluates a learner's combined effective permissions across all independent systems:
 * - Existing PIN activations (DeviceActivation)
 * - Independent Coupon / Manual / Payment entitlements (UserEntitlement)
 * - Direct CourseAccess grants
 * - Completed individual course Enrollments
 * - Admin / Tier-3 Full Access (`User.fullAccess`)
 *
 * Revoking or expiring one entitlement never removes access independently granted by another.
 */
async function resolveEffectiveStudentAccess(studentOrId) {
  const isHydratedUser =
    studentOrId &&
    typeof studentOrId === 'object' &&
    !mongoose.isValidObjectId(studentOrId) &&
    Boolean(studentOrId._id) &&
    (studentOrId.email !== undefined || studentOrId.role !== undefined);
  const user = isHydratedUser
    ? studentOrId
    : await User.findById(studentOrId).lean();

  if (!user) {
    return {
      user: null,
      allowedCourseIdSet: new Set(),
      suspendedCourseIdSet: new Set(),
      courseSourceMap: new Map(),
      portalAccess: { jobPortal: false, projectPortal: false },
      activeSources: [],
      pinState: null,
      couponEntitlements: [],
      activeCouponEntitlement: null,
      latestCouponEntitlement: null,
      effectiveAccessPackage: '',
      effectiveEnrollmentMethod: '',
      effectiveAccessStatus: '',
      hasFullCourseAccess: false,
    };
  }

  const now = new Date();
  const studentId = user._id;
  const isAdmin = user.role === 'admin';

  const [activation, entitlements, courseGrants, completedEnrollments, pendingPackageEnrollments] = await Promise.all([
    DeviceActivation.findOne({ $or: [{ studentId }, { email: user.email }] }).lean(),
    UserEntitlement.find({ studentId }).sort({ grantedAt: -1, createdAt: -1 }).lean(),
    CourseAccess.find({ studentId }).lean(),
    Enrollment.find({ studentId, status: 'completed', courseId: { $ne: null } }).select('courseId').lean(),
    Enrollment.find({ studentId, status: 'pending', packageIdentifier: { $gt: '' } }).select('packageName packageIdentifier').lean(),
  ]);

  const allowedCourseIdSet = new Set();
  const suspendedCourseIdSet = new Set();
  const courseSourceMap = new Map();
  const activeSourceTags = new Set();
  const activePackageCandidates = [];

  for (const grant of courseGrants) {
    if (grant.suspended) {
      suspendedCourseIdSet.add(String(grant.courseId));
    }
  }

  // 1. Existing PIN activation (preserved verbatim)
  let pinIsActive = false;
  let pinIsPending = false;
  let pinIsExpiredOrRevoked = false;
  let pinCourseIds = [];

  if (activation) {
    if (activation.status === ACTIVATION_STATUS.REVOKED) {
      pinIsExpiredOrRevoked = true;
    } else if (
      activation.isActivated &&
      activation.status === ACTIVATION_STATUS.ACTIVATED &&
      activation.paymentStatus === PAYMENT_STATUS.VERIFIED
    ) {
      pinIsActive = true;
      pinCourseIds = await resolvePinCourseIds(activation);
      for (const cId of pinCourseIds) {
        if (!suspendedCourseIdSet.has(cId)) {
          allowedCourseIdSet.add(cId);
          courseSourceMap.set(cId, 'pin');
        }
      }
      // Distinguish legacy PIN rows vs pre-change payment rows stamped on DeviceActivation
      const pinMethod =
        activation.authorizationSource === 'payment' && !activation.pinCategory ? 'Payment' : 'PIN';
      activeSourceTags.add(pinMethod);
      const pinRank = TIER_RANK[activation.packageIdentifier] || (activation.pinCategory === 'C' ? 3 : activation.pinCategory === 'A' ? 2 : activation.pinCategory === 'B' ? 1 : 0);
      activePackageCandidates.push({
        rank: pinRank,
        label: activation.packageName || activation.packageIdentifier || 'PIN Package',
      });
    } else if (
      activation.paymentStatus === PAYMENT_STATUS.VERIFIED &&
      !activation.isActivated &&
      (activation.pinCategory || activation.packageIdentifier || activation.authorizedCourses?.length)
    ) {
      pinIsPending = true;
    }
  }

  // 2. Independent UserEntitlements (Coupon, Manual, Payment)
  const liveEntitlements = [];
  let hasPendingEntitlement = false;
  let hasExpiredEntitlement = false;
  const adminOrFull = isAdmin || Boolean(user.fullAccess);
  let jobPortalAllowed = adminOrFull;
  let projectPortalAllowed = adminOrFull;

  const makePortalMeta = (isPermanent) => ({
    allowed: Boolean(isPermanent),
    lifetime: Boolean(isPermanent),
    expiresAt: null,
    source: isPermanent ? (isAdmin ? 'staff' : 'full') : '',
    expired: false,
    expiredAt: null,
  });
  const portalAccessMeta = {
    jobPortal: makePortalMeta(adminOrFull),
    projectPortal: makePortalMeta(adminOrFull),
  };

  const applyPortalGrant = (portalKey, ent) => {
    const meta = portalAccessMeta[portalKey];
    const entExpiresAt = ent.expiresAt ? new Date(ent.expiresAt) : null;
    if (!meta.allowed) {
      meta.allowed = true;
      meta.lifetime = !entExpiresAt;
      meta.expiresAt = entExpiresAt ? entExpiresAt.toISOString() : null;
      meta.source = ent.source || 'coupon';
      meta.expired = false;
      meta.expiredAt = null;
      return;
    }
    // Keep the most permissive expiry (lifetime wins over dated; later date wins over earlier)
    if (meta.lifetime) return;
    if (!entExpiresAt) {
      meta.lifetime = true;
      meta.expiresAt = null;
      meta.source = ent.source || meta.source;
    } else if (!meta.expiresAt || entExpiresAt > new Date(meta.expiresAt)) {
      meta.expiresAt = entExpiresAt.toISOString();
      meta.source = ent.source || meta.source;
    }
  };

  const recordExpiredPortal = (portalKey, ent) => {
    const meta = portalAccessMeta[portalKey];
    if (meta.allowed) return;
    meta.expired = true;
    const expDate = ent.expiresAt ? new Date(ent.expiresAt) : null;
    if (expDate && (!meta.expiredAt || expDate > new Date(meta.expiredAt))) {
      meta.expiredAt = expDate.toISOString();
    }
  };

  for (const ent of entitlements) {
    if (ent.status === 'pending') {
      hasPendingEntitlement = true;
      continue;
    }
    if (ent.status === 'expired' || ent.status === 'revoked' || (ent.status === 'active' && ent.expiresAt && new Date(ent.expiresAt) <= now)) {
      hasExpiredEntitlement = true;
      if (ent.portalAccess?.jobPortal) recordExpiredPortal('jobPortal', ent);
      if (ent.portalAccess?.projectPortal) recordExpiredPortal('projectPortal', ent);
      continue;
    }
    if (isEntitlementLive(ent, now)) {
      liveEntitlements.push(ent);
      const sourceLabel =
        ent.source === 'coupon'
          ? 'Coupon'
          : ent.source === 'pin'
          ? 'PIN'
          : ent.source === 'manual'
          ? 'Manual'
          : 'Payment';
      activeSourceTags.add(sourceLabel);

      for (const cIdObj of ent.courseIds || []) {
        const cId = String(cIdObj);
        if (!suspendedCourseIdSet.has(cId)) {
          allowedCourseIdSet.add(cId);
          if (!courseSourceMap.has(cId)) {
            courseSourceMap.set(cId, ent.source);
          }
        }
      }

      if (ent.portalAccess?.jobPortal) {
        jobPortalAllowed = true;
        applyPortalGrant('jobPortal', ent);
      }
      if (ent.portalAccess?.projectPortal) {
        projectPortalAllowed = true;
        applyPortalGrant('projectPortal', ent);
      }

      const tierDef = ent.packageTier ? resolveCouponTierByInput(ent.packageTier) : null;
      activePackageCandidates.push({
        rank: tierDef?.tier || TIER_RANK[ent.packageTier] || TIER_RANK[ent.packageIdentifier] || 0,
        label: tierDef?.label || ent.packageName || 'Custom Package',
      });
    }
  }

  // 3. Direct non-package CourseAccess grants (Manual / Razorpay / Bulk / Free / Coupon)
  let hasExpiredGrant = false;
  for (const grant of courseGrants) {
    if (grant.suspended) continue;
    if (!isLiveGrant(grant, now)) {
      if (grant.expiresAt && new Date(grant.expiresAt) <= now) {
        hasExpiredGrant = true;
      }
      continue;
    }
    // Preserve strict separation: package-sourced rows require active PIN; coupon-sourced rows require live coupon UserEntitlement
    if (grant.source === 'package') {
      if (pinIsActive) {
        const cId = String(grant.courseId);
        allowedCourseIdSet.add(cId);
        if (!courseSourceMap.has(cId)) courseSourceMap.set(cId, 'pin');
      }
      continue;
    }
    if (grant.source === 'coupon') {
      continue;
    }
    const cId = String(grant.courseId);
    allowedCourseIdSet.add(cId);
    if (!courseSourceMap.has(cId)) courseSourceMap.set(cId, grant.source || 'manual');
    if (grant.source === 'manual' || grant.source === 'bulk') activeSourceTags.add('Manual');
    else if (grant.source === 'razorpay' || grant.source === 'payment') activeSourceTags.add('Payment');
    else if (grant.source === 'free') activeSourceTags.add('Free');
  }

  // 4. Individual completed enrollments
  for (const enr of completedEnrollments) {
    if (!enr.courseId) continue;
    const cId = String(enr.courseId);
    if (!suspendedCourseIdSet.has(cId)) {
      allowedCourseIdSet.add(cId);
      if (!courseSourceMap.has(cId)) courseSourceMap.set(cId, 'enrollment');
      activeSourceTags.add('Payment');
    }
  }

  // 5. Full Access flag (Admin grant or Tier 3 Full LMS PIN 4957)
  if (isAdmin || user.fullAccess) {
    const published = await Course.find({ published: { $ne: false } }).select('_id').lean();
    for (const c of published) {
      const cId = String(c._id);
      if (!suspendedCourseIdSet.has(cId)) {
        allowedCourseIdSet.add(cId);
        if (!courseSourceMap.has(cId)) courseSourceMap.set(cId, isAdmin ? 'staff' : 'full');
      }
    }
    if (user.fullAccess && !pinIsActive) {
      activeSourceTags.add('Manual');
      activePackageCandidates.push({ rank: 3, label: 'Full LMS Package – Tier 3' });
    }
  }

  const couponEntitlements = entitlements.filter((e) => e.source === 'coupon');
  const activeCouponEntitlements = liveEntitlements.filter((e) => e.source === 'coupon');
  const sortedActiveCoupons = [...activeCouponEntitlements].sort((a, b) => {
    const rankDiff = (TIER_RANK[b.packageTier] || 0) - (TIER_RANK[a.packageTier] || 0);
    if (rankDiff !== 0) return rankDiff;
    return new Date(b.grantedAt || b.createdAt) - new Date(a.grantedAt || a.createdAt);
  });
  const activeCouponEntitlement = sortedActiveCoupons[0] || null;
  const latestCouponEntitlement = activeCouponEntitlement || couponEntitlements[0] || null;

  activePackageCandidates.sort((a, b) => b.rank - a.rank);
  const effectiveAccessPackage =
    activePackageCandidates[0]?.label ||
    (allowedCourseIdSet.size > 0 && activation?.packageName ? activation.packageName : '') ||
    (allowedCourseIdSet.size > 0 ? 'Course Access' : '');

  let effectiveAccessStatus = 'Not Enrolled';
  if (user.status === 'suspended') {
    effectiveAccessStatus = 'Suspended';
  } else if (allowedCourseIdSet.size > 0 || user.fullAccess || isAdmin) {
    effectiveAccessStatus = 'Active';
  } else if (pinIsPending || hasPendingEntitlement || pendingPackageEnrollments.length > 0) {
    effectiveAccessStatus = 'Pending';
  } else if (hasExpiredEntitlement || hasExpiredGrant || pinIsExpiredOrRevoked) {
    effectiveAccessStatus = 'Expired';
  } else if (user.programEnrolled === 'Enrolled') {
    effectiveAccessStatus = 'Pending';
  }

  const orderedSources = ['Coupon', 'PIN', 'Manual', 'Payment', 'Free'].filter((s) => activeSourceTags.has(s));
  const hasLiveAccessNow = user.status !== 'suspended' && (allowedCourseIdSet.size > 0 || Boolean(user.fullAccess) || isAdmin);
  const isProgramEnrolledNow = Boolean(
    hasLiveAccessNow ||
      pinIsPending ||
      hasPendingEntitlement ||
      pendingPackageEnrollments.length > 0 ||
      user.programEnrolled === 'Enrolled'
  );
  const presentation = resolveActivationPresentation({
    isSuspended: user.status === 'suspended',
    isAdmin,
    isProgramEnrolled: isProgramEnrolledNow,
    hasLiveAccess: hasLiveAccessNow,
    activeSources: orderedSources,
    hasPinActivated: pinIsActive,
    hasPinPending: pinIsPending,
    hasExpiredOrRevoked: hasExpiredEntitlement || hasExpiredGrant || pinIsExpiredOrRevoked,
  });

  return {
    user,
    allowedCourseIdSet,
    suspendedCourseIdSet,
    courseSourceMap,
    portalAccess: {
      jobPortal: jobPortalAllowed,
      projectPortal: projectPortalAllowed,
    },
    portalAccessMeta,
    activeSources: orderedSources,
    pinState: {
      isActive: pinIsActive,
      isPending: pinIsPending,
      isRevoked: pinIsExpiredOrRevoked,
      courseIds: pinCourseIds,
      activation,
    },
    couponEntitlements,
    activeCouponEntitlement,
    latestCouponEntitlement,
    effectiveAccessPackage,
    effectiveEnrollmentMethod: orderedSources.join(', '),
    effectiveAccessStatus,
    activationMethod: presentation.activationMethod,
    activationMethodLabel: presentation.activationMethodLabel,
    lmsAccessStatus: presentation.lmsAccessStatus,
    lmsAccessLabel: presentation.lmsAccessLabel,
    pinActivationStatus: presentation.pinActivationStatus,
    hasFullCourseAccess: Boolean(isAdmin || user.fullAccess),
  };
}

/**
 * Grants an independent coupon entitlement upon verified checkout/redemption.
 * Never alters existing PIN DeviceActivation records and never sets `Program Enrolled`.
 */
async function grantCouponEntitlement({
  student,
  coupon,
  enrollment = null,
  grantedBy = null,
  externalProgramEnrolledAtGrant = false,
  expiresAt = null,
}) {
  if (!student || !coupon) {
    const err = new Error('Student and coupon are required for coupon entitlement');
    err.status = 400;
    throw err;
  }

  const { tierDef, courseIds } = await resolveCouponPackageTier(coupon);
  if (!courseIds.length) {
    const err = new Error('No courses are configured for this coupon tier.');
    err.status = 400;
    err.code = 'COUPON_NO_COURSES';
    throw err;
  }

  let computedExpiresAt = expiresAt || null;
  if (!computedExpiresAt && coupon.accessDurationDays && Number(coupon.accessDurationDays) > 0) {
    computedExpiresAt = new Date(Date.now() + Number(coupon.accessDurationDays) * 24 * 60 * 60 * 1000);
  }

  const filter = enrollment?._id
    ? { studentId: student._id, enrollmentId: enrollment._id, source: 'coupon' }
    : { studentId: student._id, couponId: coupon._id, source: 'coupon', status: 'active' };

  const packageTier = tierDef?.key || '';
  const packageName = tierDef?.label || coupon.programName || coupon.code;
  const packageIdentifier = tierDef?.packageIdentifier || enrollment?.packageIdentifier || '';

  const entitlement = await UserEntitlement.findOneAndUpdate(
    filter,
    {
      $set: {
        studentId: student._id,
        source: 'coupon',
        status: 'active',
        packageTier,
        packageName,
        packageIdentifier,
        couponId: coupon._id,
        couponCode: coupon.code,
        enrollmentId: enrollment?._id || null,
        courseIds,
        // Tier 3 (Full LMS) or grantsFullAccess unlocks both portals;
        // Tier 1, Tier 2, and custom coupons only unlock portals explicitly ticked by admin.
        portalAccess: resolveCouponPortalAccess(coupon),
        programEnrollmentRequired: Boolean(coupon.requiresProgramEnrollment),
        externalProgramEnrolledAtGrant: Boolean(externalProgramEnrolledAtGrant),
        grantedBy: grantedBy || null,
        grantedAt: new Date(),
        expiresAt: computedExpiresAt,
        revokedAt: null,
        revocationReason: '',
        metadata: {
          programName: coupon.programName || packageName,
          hasInternship: Boolean(coupon.hasInternship),
          internshipDurationDays: coupon.internshipDurationDays ?? null,
          hasPlacementSupport: Boolean(coupon.hasPlacementSupport),
          hasAiJobPortal: resolveCouponPortalAccess(coupon).jobPortal,
          hasProjectPortal: resolveCouponPortalAccess(coupon).projectPortal,
          transactionId: enrollment?.transactionId || '',
        },
      },
    },
    { upsert: true, new: true }
  );

  // Sync non-destructively to CourseAccess only where no independent non-coupon grant owns the course
  for (const cId of courseIds) {
    const existing = await CourseAccess.findOne({ studentId: student._id, courseId: cId });
    if (!existing) {
      await CourseAccess.create({
        studentId: student._id,
        courseId: cId,
        active: true,
        suspended: false,
        source: 'coupon',
        grantedBy: grantedBy || undefined,
      });
    } else if (!existing.active || existing.source === 'coupon') {
      existing.active = true;
      existing.suspended = false;
      existing.suspensionReason = '';
      if (!existing.source || existing.source === 'coupon') {
        existing.source = 'coupon';
      }
      await existing.save();
    }
  }

  return entitlement;
}

/**
 * Marks a specific entitlement expired or revoked, cleaning up CourseAccess rows
 * that were sourced ONLY from that entitlement and are not covered by any remaining
 * active PIN, Coupon, Manual, or Enrollment entitlement.
 */
async function deactivateEntitlement(entitlementId, { status = 'revoked', reason = '' } = {}) {
  const ent = await UserEntitlement.findById(entitlementId);
  if (!ent) return null;

  ent.status = status === 'expired' ? 'expired' : 'revoked';
  if (ent.status === 'revoked') {
    ent.revokedAt = new Date();
    ent.revocationReason = String(reason || '').trim();
  } else if (!ent.expiresAt || new Date(ent.expiresAt) > new Date()) {
    ent.expiresAt = new Date();
  }
  await ent.save();

  // Recompute remaining active access so independently granted PIN/manual courses stay unlocked
  const effective = await resolveEffectiveStudentAccess(ent.studentId);
  for (const cIdObj of ent.courseIds || []) {
    const cId = String(cIdObj);
    if (!effective.allowedCourseIdSet.has(cId)) {
      await CourseAccess.deleteOne({
        studentId: ent.studentId,
        courseId: cIdObj,
        source: ent.source,
      });
    }
  }

  return ent;
}

module.exports = {
  isLiveGrant,
  isEntitlementLive,
  resolveActivationPresentation,
  resolveCouponPackageTier,
  resolveCouponPortalAccess,
  resolvePinCourseIds,
  resolveEffectiveStudentAccess,
  grantCouponEntitlement,
  deactivateEntitlement,
};
