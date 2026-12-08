const Coupon = require('../models/Coupon');
const Enrollment = require('../models/Enrollment');

function badRequest(message, code = 'INVALID_COUPON') {
  const err = new Error(message);
  err.status = 400;
  err.code = code;
  return err;
}

function computeCouponStatus(coupon, now = new Date()) {
  if (!coupon) return 'inactive';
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
    coupon.pricingMode === 'fixed_price' ||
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
function buildProgramDetails(coupon) {
  if (!hasProgramConfiguration(coupon)) return null;
  const rawCourses = Array.isArray(coupon.grantCourseIds) ? coupon.grantCourseIds : [];
  const grantCourses = rawCourses
    .filter((c) => c && typeof c === 'object' && c._id && c.published !== false)
    .map((c) => ({
      _id: c._id,
      title: c.title,
      slug: c.slug,
      price: c.price,
    }));

  return {
    programName: coupon.programName || '',
    pricingMode: coupon.pricingMode || 'discount',
    fixedFinalPrice: coupon.fixedFinalPrice ?? null,
    programOriginalPrice: coupon.programOriginalPrice ?? null,
    programDomains: Array.isArray(coupon.programDomains) ? coupon.programDomains : [],
    programBenefits: Array.isArray(coupon.programBenefits) ? coupon.programBenefits : [],
    grantCourses,
    grantsFullAccess: Boolean(coupon.grantsFullAccess),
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
function extractProgramSnapshot(coupon) {
  if (!hasProgramConfiguration(coupon)) return undefined;
  const grantCourseIds = (Array.isArray(coupon.grantCourseIds) ? coupon.grantCourseIds : [])
    .map((c) => (c && typeof c === 'object' ? c._id : c))
    .filter(Boolean);

  return {
    programName: coupon.programName || '',
    programDomains: Array.isArray(coupon.programDomains) ? [...coupon.programDomains] : [],
    programBenefits: Array.isArray(coupon.programBenefits) ? [...coupon.programBenefits] : [],
    grantCourseIds,
    grantsFullAccess: Boolean(coupon.grantsFullAccess),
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
    throw badRequest('Invalid coupon code. Please check and try again.');
  }

  const now = new Date();
  if (!coupon.active) {
    throw badRequest('This coupon code is currently inactive.', 'COUPON_INACTIVE');
  }

  if (coupon.startsAt && new Date(coupon.startsAt) > now) {
    const formattedStart = new Date(coupon.startsAt).toLocaleString('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
    throw badRequest(`This coupon is not active yet. Valid from ${formattedStart}.`, 'COUPON_NOT_STARTED');
  }

  if (coupon.expiresAt && new Date(coupon.expiresAt) <= now) {
    throw badRequest('This coupon code has expired.', 'COUPON_EXPIRED');
  }

  if (coupon.maxUses != null && Number(coupon.usedCount || 0) >= Number(coupon.maxUses)) {
    throw badRequest('This coupon has reached its maximum usage limit.', 'COUPON_EXHAUSTED');
  }

  // User eligibility restrictions (email whitelist or explicit user IDs)
  const restrictedEmails = (coupon.eligibleEmails || []).map((e) => String(e).toLowerCase().trim()).filter(Boolean);
  const restrictedUserIds = (coupon.eligibleUserIds || []).map((id) => String(id));
  if (restrictedEmails.length > 0 || restrictedUserIds.length > 0) {
    if (!user) {
      throw badRequest('Please sign in to verify your eligibility for this coupon.', 'COUPON_AUTH_REQUIRED');
    }
    const userEmail = String(user.email || '').toLowerCase().trim();
    const userIdStr = String(user._id || user.id || '');
    const emailAllowed = restrictedEmails.includes(userEmail);
    const idAllowed = restrictedUserIds.includes(userIdStr);
    if (!emailAllowed && !idAllowed) {
      throw badRequest('This coupon is restricted and not eligible for your account.', 'COUPON_USER_INELIGIBLE');
    }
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
      throw badRequest(
        'You have already reached the usage limit for this coupon.',
        'COUPON_USER_LIMIT'
      );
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

  if (coupon.pricingMode === 'fixed_price' && coupon.fixedFinalPrice != null) {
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

  const programDetails = buildProgramDetails(coupon);

  return {
    valid: true,
    coupon,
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
  }

  return updated;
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
  validateAndCalculateDiscount,
  redeemCouponForEnrollment,
  incrementCouponUsage,
};
