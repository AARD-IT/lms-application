const crypto = require('crypto');
const mongoose = require('mongoose');
const Coupon = require('../models/Coupon');
const CouponRedemption = require('../models/CouponRedemption');
const Course = require('../models/Course');
const DeviceActivation = require('../models/DeviceActivation');
const Enrollment = require('../models/Enrollment');
const ExternalPaymentVerification = require('../models/ExternalPaymentVerification');
const Notification = require('../models/Notification');
const User = require('../models/User');
const UserEntitlement = require('../models/UserEntitlement');
const packageService = require('../services/packageService');
const couponService = require('../services/couponService');
const activity = require('../services/activityService');
const { syncStudentSignupToSheets } = require('../services/learnerSheetsSyncService');

const { resolveCouponTierByInput, PORTAL_BENEFIT_LABELS } = require('../constants');

function parseOptionalDate(val, label) {
  if (val === undefined || val === null || val === '') return null;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) {
    const err = new Error(`Invalid ${label}`);
    err.status = 400;
    throw err;
  }
  return d;
}

function parseEligibleEmails(input) {
  if (!input) return [];
  const rawList = Array.isArray(input) ? input : String(input).split(/[\s,;]+/);
  return Array.from(
    new Set(
      rawList
        .map((e) => String(e || '').trim().toLowerCase())
        .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))
    )
  );
}

function decorateCoupon(doc) {
  const json = typeof doc.toJSON === 'function' ? doc.toJSON() : { ...doc };
  const now = new Date();
  json.computedStatus = couponService.computeCouponStatus(doc, now);
  json.isPriceConfigured =
    !(json.pricingMode === 'fixed_price' && json.fixedFinalPrice == null) &&
    !(json.pricingMode === 'access_grant' && json.couponTier === 'full_lms' && json.externalPaymentAmount == null);
  json.redemptionCount = Array.isArray(json.redemptions) ? json.redemptions.length : json.usedCount || 0;
  const activeResCount = couponService.getActiveReservations(doc, now).length;
  json.activeReservations = activeResCount;
  json.spotsLeft =
    json.maxUses != null ? Math.max(0, Number(json.maxUses) - (Number(json.usedCount || 0) + activeResCount)) : null;
  const isFullPlan = json.couponTier === 'full_lms' || Boolean(json.grantsFullAccess);
  json.hasAiJobPortal = isFullPlan ? true : Boolean(json.hasAiJobPortal);
  json.hasProjectPortal = isFullPlan ? true : Boolean(json.hasProjectPortal);
  json.portalAccess = {
    jobPortal: json.hasAiJobPortal,
    projectPortal: json.hasProjectPortal,
  };
  return json;
}

/**
 * GET /api/coupons/offer/:code
 * Public server-time offer summary (banner state, spots left, DB price & countdown).
 */
async function getOfferStatus(req, res, next) {
  try {
    const code = String(req.params.code || couponService.NEWYEAR_COUPON_CODE).replace(/\s+/g, '').toUpperCase();
    if (code === couponService.NEWYEAR_COUPON_CODE) {
      await couponService.ensureNewYearCoupon();
    }
    const summary = await couponService.getOfferSummary(code);
    res.json(summary);
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/coupons/validate
 * Public / learner endpoint that validates a coupon code against DB
 * and calculates discounted pricing from authoritative DB prices.
 */
async function validateCoupon(req, res, next) {
  try {
    const { code, targetType = 'full_lms', courseId, packageIdentifier = 'full-lms' } = req.body || {};
    if (!code || !String(code).trim()) {
      return res.status(400).json({ error: 'Please enter a coupon code.' });
    }

    let baseAmount = 0;
    let resolvedTargetType = targetType;
    let resolvedPkgIdentifier = packageIdentifier;

    if (courseId) {
      if (!mongoose.isValidObjectId(courseId)) {
        return res.status(400).json({ error: 'Invalid course ID' });
      }
      const course = await Course.findById(courseId).select('price published');
      if (!course || course.published === false) {
        return res.status(404).json({ error: 'Course not found' });
      }
      baseAmount = Number(course.price) || 0;
      resolvedTargetType = 'course';
      resolvedPkgIdentifier = null;
    } else {
      const pkg = await packageService.getPackageByIdOrIdentifier(packageIdentifier || 'full-lms');
      if (!pkg) {
        return res.status(404).json({ error: 'Package configuration not found' });
      }
      baseAmount = Number(pkg.price) || 0;
      resolvedTargetType = pkg.identifier === 'full-lms' ? 'full_lms' : 'package';
      resolvedPkgIdentifier = pkg.identifier;
    }

    let existingPendingEnrollmentId = null;
    if (req.user?._id && !courseId && resolvedPkgIdentifier) {
      const pendingEnr = await Enrollment.findOne({
        studentId: req.user._id,
        courseId: null,
        packageIdentifier: resolvedPkgIdentifier,
        status: 'pending',
      }).select('_id');
      existingPendingEnrollmentId = pendingEnr?._id || null;
    }

    const result = await couponService.validateAndCalculateDiscount({
      code,
      baseAmount,
      targetType: resolvedTargetType,
      packageIdentifier: resolvedPkgIdentifier,
      courseId,
      user: req.user || null,
      enrollmentId: existingPendingEnrollmentId,
    });

    const isAccessCode = result.pricingMode === 'access_grant' || Boolean(result.coupon?.isAccessCoupon);
    res.json({
      valid: true,
      code: result.code,
      description: result.description,
      isAccessCoupon: isAccessCode,
      discountType: isAccessCode ? 'percent' : result.discountType,
      discountValue: isAccessCode ? 0 : result.discountValue,
      maxDiscountAmount: isAccessCode ? null : result.maxDiscountAmount,
      pricingMode: result.pricingMode || 'discount',
      originalAmount: isAccessCode ? 0 : result.originalAmount,
      discountAmount: isAccessCode ? 0 : result.discountAmount,
      finalAmount: isAccessCode ? 0 : result.finalAmount,
      enrollmentCategory: result.candidateState?.enrollmentCategory || null,
      programDetails: result.programDetails || null,
    });
  } catch (err) {
    if (err.status === 400) {
      if (req.user && req.user.role === 'student') {
        const auditStatus = err.auditStatus || 'invalid';
        couponService
          .recordCouponAttempt({
            student: req.user,
            coupon: err.coupon || null,
            code: req.body?.code || '',
            candidateState: err.candidateState || null,
            status: auditStatus,
            reason: err.message,
          })
          .then(() => syncStudentSignupToSheets(req.user).catch(() => {}))
          .catch(() => {});
      }
      return res.status(400).json({
        error: err.message,
        code: err.code || 'INVALID_COUPON',
        offerEnded: Boolean(err.offerEnded),
        temporarilyReserved: Boolean(err.temporarilyReserved),
        reasonKind: err.reasonKind || null,
      });
    }
    next(err);
  }
}

/**
 * GET /api/coupons/eligible
 * Authenticated learner endpoint returning ONLY coupons the signed-in candidate is
 * eligible to redeem based on external Category A/B or explicit admin approval,
 * along with their own redemption history and per-package course permissions.
 */
async function getEligibleCoupons(req, res, next) {
  try {
    const data = await couponService.listEligibleCouponsForStudent(req.user);
    const [basicCourses, partialCourses, fullCourses] = await Promise.all([
      packageService.resolveCoursesForCouponTier('basic_lms'),
      packageService.resolveCoursesForCouponTier('partial_lms'),
      packageService.resolveCoursesForCouponTier('full_lms'),
    ]);

    res.json({
      enrollmentCategory: data.candidateState.displayEnrollmentCategory || data.candidateState.enrollmentCategory,
      programEnrolled: data.candidateState.programEnrolled,
      fullLmsCouponApproved: data.candidateState.fullLmsCouponApproved,
      hasVerifiedExternalPayment: Boolean(data.candidateState.hasVerifiedExternalPayment),
      eligibleCoupons: data.eligibleCoupons,
      redemptions: data.ownRedemptions,
      packages: {
        basic_lms: {
          label: 'Basic LMS',
          eligibleCourses: basicCourses.map((c) => ({ _id: c._id, title: c.title })),
          restrictedPortals: ['Job Portal', 'Project Portal'],
        },
        partial_lms: {
          label: 'Partial LMS',
          eligibleCourses: partialCourses.map((c) => ({ _id: c._id, title: c.title })),
          restrictedPortals: ['Job Portal', 'Project Portal'],
        },
        full_lms: {
          label: 'Full LMS',
          eligibleCourses: fullCourses.map((c) => ({ _id: c._id, title: c.title })),
          includedPortals: ['AI Job Portal', 'Project Portal'],
          restrictedPortals: [],
        },
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/coupons/activate
 * Authenticated candidate activation endpoint for Razorpay-verified package access coupons.
 * Grants package courses immediately without any in-LMS payment checkout or price exposure.
 */
async function activateWithCoupon(req, res, next) {
  try {
    const { code } = req.body || {};
    const vendorSheetsClient = req.app?.get?.('vendorSheetsClient') || null;
    const signupSheetsClient = req.app?.get?.('signupSheetsClient') || null;

    const result = await couponService.redeemAccessCouponForStudent({
      code,
      user: req.user,
      vendorSheetsClient,
      signupSheetsClient,
    });

    await activity.log(req, {
      category: 'enrollment',
      action: 'coupon.activated_courses',
      summary: `${req.user?.email || 'Learner'} activated ${result.packageName} via access coupon ${result.code}`,
      entityType: 'user',
      entityId: req.user?._id,
    });

    res.json(result);
  } catch (err) {
    if (err.status === 400) {
      return res.status(400).json({
        error: err.message,
        code: err.code || 'INVALID_COUPON',
        offerEnded: Boolean(err.offerEnded),
        temporarilyReserved: Boolean(err.temporarilyReserved),
        reasonKind: err.reasonKind || null,
      });
    }
    next(err);
  }
}

/** GET /api/admin/coupons?search=&status=&applicableTo= */
async function listCoupons(req, res, next) {
  try {
    await couponService.ensureNewYearCoupon();
    const { search = '', status = '', applicableTo = '' } = req.query || {};
    const query = {};
    if (search.trim()) {
      const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      query.$or = [{ code: regex }, { description: regex }];
    }
    if (applicableTo && ['all', 'full_lms', 'package', 'course'].includes(applicableTo)) {
      query.applicableTo = applicableTo;
    }

    const coupons = await Coupon.find(query)
      .populate('courseIds', 'title slug')
      .populate('grantCourseIds', 'title slug price')
      .populate('createdBy', 'name email')
      .sort({ createdAt: -1 });

    let items = coupons.map(decorateCoupon);
    if (status && ['active', 'inactive', 'upcoming', 'expired', 'exhausted'].includes(status)) {
      items = items.filter((c) => c.computedStatus === status);
    }

    res.json(items);
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/coupons/:id */
async function getCoupon(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid coupon ID' });
    }
    const coupon = await Coupon.findById(req.params.id)
      .populate('courseIds', 'title slug price')
      .populate('grantCourseIds', 'title slug price')
      .populate('createdBy', 'name email')
      .populate('updatedBy', 'name email')
      .populate('redemptions.studentId', 'name email')
      .populate('redemptions.courseId', 'title');
    if (!coupon) return res.status(404).json({ error: 'Coupon not found' });

    const decorated = decorateCoupon(coupon);
    // Return newest redemptions first
    decorated.redemptions = [...(decorated.redemptions || [])].sort(
      (a, b) => new Date(b.redeemedAt) - new Date(a.redeemedAt)
    );
    decorated.redemptionRecords = await CouponRedemption.find({ couponId: coupon._id })
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    res.json(decorated);
  } catch (err) {
    next(err);
  }
}

function parseStringList(input) {
  if (!input) return [];
  const raw = Array.isArray(input) ? input : String(input).split(/\r?\n|,/);
  return Array.from(new Set(raw.map((s) => String(s || '').trim()).filter(Boolean)));
}

function buildCouponPayload(body, isUpdate = false) {
  const {
    code,
    description = '',
    discountType = 'percent',
    discountValue = 0,
    maxDiscountAmount = null,
    minPurchaseAmount = 0,
    pricingMode = 'discount',
    isAccessCoupon = false,
    externalPaymentAmount = null,
    fixedFinalPrice = null,
    programOriginalPrice = null,
    assignedToUserId = null,
    assignedToEmail = '',
    programName = '',
    programDomains = [],
    programBenefits = [],
    grantCourseIds = [],
    grantsFullAccess = false,
    couponTier = '',
    eligibleCategory,
    requiresProgramEnrollment = false,
    accessDurationDays = null,
    hasInternship = false,
    internshipDurationDays = null,
    hasPlacementSupport = false,
    hasCertificates = true,
    hasDoubtSupport = true,
    hasAiJobPortal = false,
    hasProjectPortal = false,
    applicableTo = 'all',
    packageIdentifiers = [],
    courseIds = [],
    eligibleEmails = [],
    activationDurationHours = null,
    startsAt = null,
    expiresAt = null,
    maxUses = null,
    perUserLimit = null,
    active = true,
  } = body || {};

  const payload = {};

  if (!isUpdate || code !== undefined) {
    const cleanCode = String(code || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!cleanCode) {
      const err = new Error('Coupon code is required');
      err.status = 400;
      throw err;
    }
    payload.code = cleanCode;
  }

  payload.description = String(description || '').trim();
  const normalizedType = discountType === 'flat' ? 'flat' : 'percent';
  const normalizedPricingMode = ['fixed_price', 'access_grant'].includes(pricingMode)
    ? pricingMode
    : 'discount';
  payload.discountType = normalizedType;
  payload.pricingMode = normalizedPricingMode;
  payload.isAccessCoupon = normalizedPricingMode === 'access_grant' || Boolean(isAccessCoupon);

  const extAmtNum =
    externalPaymentAmount !== null && externalPaymentAmount !== '' && externalPaymentAmount !== undefined
      ? Number(externalPaymentAmount)
      : null;
  if (extAmtNum !== null && (!Number.isFinite(extAmtNum) || extAmtNum < 0)) {
    const err = new Error('External payment reference amount must be 0 or greater');
    err.status = 400;
    throw err;
  }
  payload.externalPaymentAmount = extAmtNum !== null ? Math.round(extAmtNum) : null;

  if (normalizedPricingMode === 'access_grant') {
    payload.isAccessCoupon = true;
    payload.fixedFinalPrice = null;
    payload.programOriginalPrice = null;
    payload.discountValue = 0;
    payload.maxDiscountAmount = null;
    if (
      String(couponTier || '').trim().toLowerCase() === 'full_lms' &&
      payload.externalPaymentAmount === null &&
      Boolean(active)
    ) {
      const err = new Error(
        'Configure the external payment amount for Full LMS before activating this coupon (keep as Draft until configured).'
      );
      err.status = 400;
      throw err;
    }
  } else if (normalizedPricingMode === 'fixed_price') {
    const hasFixedPrice =
      fixedFinalPrice !== null && fixedFinalPrice !== '' && fixedFinalPrice !== undefined;
    if (hasFixedPrice) {
      const fixedNum = Number(fixedFinalPrice);
      if (!Number.isFinite(fixedNum) || fixedNum < 0) {
        const err = new Error('Fixed final program price must be 0 or greater');
        err.status = 400;
        throw err;
      }
      payload.fixedFinalPrice = Math.round(fixedNum);
    } else {
      payload.fixedFinalPrice = null;
      if (Boolean(active)) {
        const err = new Error(
          'Enter the final package amount before activating this coupon, or save it as Draft (inactive).'
        );
        err.status = 400;
        throw err;
      }
    }
    const origNum =
      programOriginalPrice !== null && programOriginalPrice !== '' ? Number(programOriginalPrice) : null;
    if (origNum !== null && (!Number.isFinite(origNum) || origNum < 0)) {
      const err = new Error('Original program price must be 0 or greater');
      err.status = 400;
      throw err;
    }
    payload.programOriginalPrice = origNum !== null ? Math.round(origNum) : null;
    const rawDisc = Number(discountValue);
    payload.discountValue = Number.isFinite(rawDisc) && rawDisc >= 0 ? rawDisc : 0;
    payload.maxDiscountAmount = null;
  } else {
    const valueNum = Number(discountValue);
    if (!Number.isFinite(valueNum) || valueNum <= 0) {
      const err = new Error('Discount value must be greater than 0');
      err.status = 400;
      throw err;
    }
    if (normalizedType === 'percent' && valueNum > 100) {
      const err = new Error('Percentage discount cannot exceed 100%');
      err.status = 400;
      throw err;
    }
    payload.discountValue = valueNum;
    payload.fixedFinalPrice = null;
    const origNum =
      programOriginalPrice !== null && programOriginalPrice !== '' ? Number(programOriginalPrice) : null;
    payload.programOriginalPrice = origNum !== null && Number.isFinite(origNum) && origNum >= 0 ? Math.round(origNum) : null;

    const maxDiscNum = maxDiscountAmount !== null && maxDiscountAmount !== '' ? Number(maxDiscountAmount) : null;
    if (maxDiscNum !== null && (!Number.isFinite(maxDiscNum) || maxDiscNum < 0)) {
      const err = new Error('Maximum discount amount must be 0 or greater');
      err.status = 400;
      throw err;
    }
    payload.maxDiscountAmount = normalizedType === 'percent' && maxDiscNum > 0 ? maxDiscNum : null;
  }

  payload.programName = String(programName || '').trim();
  payload.programDomains = parseStringList(programDomains);
  const parsedBenefits = parseStringList(programBenefits);
  payload.grantCourseIds = Array.isArray(grantCourseIds)
    ? Array.from(new Set(grantCourseIds.filter((id) => mongoose.isValidObjectId(id)).map((id) => String(id))))
    : [];
  const tierDef = couponTier ? resolveCouponTierByInput(couponTier) : null;
  payload.couponTier = tierDef ? tierDef.key : '';
  const allowedCategories = ['category_a', 'category_b', 'admin_approved', 'all'];
  if (eligibleCategory !== undefined && allowedCategories.includes(eligibleCategory)) {
    payload.eligibleCategory = eligibleCategory;
  } else if (tierDef?.key === 'partial_lms') {
    payload.eligibleCategory = 'category_a';
  } else if (tierDef?.key === 'basic_lms') {
    payload.eligibleCategory = 'category_b';
  } else if (tierDef?.key === 'full_lms') {
    payload.eligibleCategory = 'admin_approved';
  } else if (!isUpdate) {
    payload.eligibleCategory = 'all';
  }

  // Tier 3 (Full LMS) or "Grants Full LMS Access" ALWAYS includes both portals.
  // Tier 1, Tier 2, and custom coupons get them only if explicitly ticked by admin.
  const isFullLmsPlan = tierDef?.key === 'full_lms' || Boolean(grantsFullAccess);
  payload.grantsFullAccess = tierDef?.key === 'full_lms' ? true : tierDef ? false : Boolean(grantsFullAccess);
  payload.hasAiJobPortal = isFullLmsPlan ? true : Boolean(hasAiJobPortal);
  payload.hasProjectPortal = isFullLmsPlan ? true : Boolean(hasProjectPortal);

  // Sync portal labels into Included Benefits list (deduplicated)
  const lowerBenefitSet = new Set(parsedBenefits.map((b) => b.toLowerCase()));
  if (payload.hasAiJobPortal && !lowerBenefitSet.has(PORTAL_BENEFIT_LABELS.AI_JOB_PORTAL.toLowerCase())) {
    parsedBenefits.push(PORTAL_BENEFIT_LABELS.AI_JOB_PORTAL);
    lowerBenefitSet.add(PORTAL_BENEFIT_LABELS.AI_JOB_PORTAL.toLowerCase());
  }
  if (payload.hasProjectPortal && !lowerBenefitSet.has(PORTAL_BENEFIT_LABELS.PROJECT_PORTAL.toLowerCase())) {
    parsedBenefits.push(PORTAL_BENEFIT_LABELS.PROJECT_PORTAL);
  }
  payload.programBenefits = parsedBenefits;
  payload.requiresProgramEnrollment = Boolean(requiresProgramEnrollment);
  const parsedDuration =
    accessDurationDays !== null && accessDurationDays !== '' ? Number(accessDurationDays) : null;
  if (parsedDuration !== null && (!Number.isInteger(parsedDuration) || parsedDuration < 1)) {
    const err = new Error('Access duration (days) must be a positive whole number');
    err.status = 400;
    throw err;
  }
  payload.accessDurationDays = parsedDuration;
  payload.hasInternship = Boolean(hasInternship);
  const internDays =
    hasInternship && internshipDurationDays !== null && internshipDurationDays !== ''
      ? Number(internshipDurationDays)
      : null;
  if (internDays !== null && (!Number.isFinite(internDays) || internDays < 1)) {
    const err = new Error('Internship duration (days) must be a positive number');
    err.status = 400;
    throw err;
  }
  payload.internshipDurationDays = hasInternship ? (internDays !== null ? Math.round(internDays) : null) : null;
  payload.hasPlacementSupport = Boolean(hasPlacementSupport);
  payload.hasCertificates = hasCertificates !== false;
  payload.hasDoubtSupport = hasDoubtSupport !== false;

  const minPurchNum = Number(minPurchaseAmount) || 0;
  if (minPurchNum < 0) {
    const err = new Error('Minimum purchase amount cannot be negative');
    err.status = 400;
    throw err;
  }
  payload.minPurchaseAmount = minPurchNum;

  const allowedScopes = ['all', 'full_lms', 'package', 'course'];
  payload.applicableTo = allowedScopes.includes(applicableTo) ? applicableTo : 'all';

  payload.packageIdentifiers =
    payload.applicableTo === 'package' && Array.isArray(packageIdentifiers)
      ? Array.from(new Set(packageIdentifiers.map((p) => String(p).trim().toLowerCase()).filter(Boolean)))
      : payload.applicableTo === 'full_lms'
      ? ['full-lms']
      : [];

  payload.courseIds =
    payload.applicableTo === 'course' && Array.isArray(courseIds)
      ? courseIds.filter((id) => mongoose.isValidObjectId(id))
      : [];

  payload.eligibleEmails = parseEligibleEmails(eligibleEmails);
  payload.assignedToUserId =
    assignedToUserId && mongoose.isValidObjectId(assignedToUserId) ? assignedToUserId : null;
  payload.assignedToEmail = String(assignedToEmail || '').trim().toLowerCase();

  const activationDurNum =
    activationDurationHours !== null && activationDurationHours !== '' && activationDurationHours !== undefined
      ? Number(activationDurationHours)
      : null;
  if (activationDurNum !== null && (!Number.isFinite(activationDurNum) || activationDurNum < 1)) {
    const err = new Error('Validity duration (hours) must be 1 or greater');
    err.status = 400;
    throw err;
  }
  payload.activationDurationHours = activationDurNum !== null ? Math.round(activationDurNum) : null;

  const parsedStart = parseOptionalDate(startsAt, 'start date/time');
  const parsedEnd = parseOptionalDate(expiresAt, 'end date/time');
  if (parsedStart && parsedEnd && parsedEnd <= parsedStart) {
    const err = new Error('End date/time must be after start date/time');
    err.status = 400;
    throw err;
  }
  payload.startsAt = parsedStart;
  payload.expiresAt = parsedEnd;

  const maxUsesNum = maxUses !== null && maxUses !== '' ? Number(maxUses) : null;
  if (maxUsesNum !== null && (!Number.isInteger(maxUsesNum) || maxUsesNum < 1)) {
    const err = new Error('Total usage limit must be a positive whole number');
    err.status = 400;
    throw err;
  }
  payload.maxUses = maxUsesNum;

  const perUserNum = perUserLimit !== null && perUserLimit !== '' ? Number(perUserLimit) : null;
  if (perUserNum !== null && (!Number.isInteger(perUserNum) || perUserNum < 1)) {
    const err = new Error('Per-user usage limit must be a positive whole number');
    err.status = 400;
    throw err;
  }
  payload.perUserLimit = perUserNum;
  payload.active = Boolean(active);

  return payload;
}

/** POST /api/admin/coupons */
async function createCoupon(req, res, next) {
  try {
    const payload = buildCouponPayload(req.body, false);
    if (payload.couponTier) {
      const tierCourses = await packageService.resolveCoursesForCouponTier(payload.couponTier);
      payload.grantCourseIds = tierCourses.map((c) => c._id);
      if (!payload.programName) {
        payload.programName = resolveCouponTierByInput(payload.couponTier)?.label || '';
      }
    }

    const existing = await Coupon.findOne({ code: payload.code });
    if (existing) {
      return res.status(409).json({ error: `Coupon "${payload.code}" already exists` });
    }

    const docData = {
      ...payload,
      createdBy: req.user._id,
    };
    if (docData.active) {
      couponService.applyAdminActivationTiming(docData, true, { now: new Date() });
    }

    const created = await Coupon.create(docData);
    const coupon = await Coupon.findById(created._id)
      .populate('courseIds', 'title slug price')
      .populate('grantCourseIds', 'title slug price')
      .populate('createdBy', 'name email');

    await activity.log(req, {
      category: 'payment',
      action: 'coupon.created',
      summary: `Created coupon ${coupon.code} (${
        coupon.pricingMode === 'fixed_price'
          ? coupon.fixedFinalPrice != null
            ? `Package ₹${coupon.fixedFinalPrice}`
            : 'Draft (Price Unset)'
          : coupon.discountType === 'percent'
          ? `${coupon.discountValue}%`
          : `₹${coupon.discountValue}`
      })`,
      entityType: 'coupon',
      entityId: coupon._id,
    });

    res.status(201).json(decorateCoupon(coupon));
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    next(err);
  }
}

/** PUT /api/admin/coupons/:id */
async function updateCoupon(req, res, next) {
  try {
    const coupon = await Coupon.findById(req.params.id);
    if (!coupon) return res.status(404).json({ error: 'Coupon not found' });

    const hasRedemptions = coupon.usedCount > 0 || (coupon.redemptions && coupon.redemptions.length > 0);
    const payload = buildCouponPayload(req.body, true);

    // Protect audit integrity: do not rename a coupon code that already appears in completed payments
    if (hasRedemptions && payload.code && payload.code !== coupon.code) {
      return res.status(400).json({
        error: 'Cannot rename a coupon code that has already been redeemed in payment records.',
      });
    }

    if (payload.code && payload.code !== coupon.code) {
      const conflict = await Coupon.findOne({ code: payload.code, _id: { $ne: coupon._id } });
      if (conflict) {
        return res.status(409).json({ error: `Coupon "${payload.code}" already exists` });
      }
      coupon.code = payload.code;
    }

    if (payload.maxUses !== null && payload.maxUses < coupon.usedCount) {
      return res.status(400).json({
        error: `Total usage limit cannot be lower than current usage count (${coupon.usedCount}).`,
      });
    }

    const { code: _skipCode, ...rest } = payload;
    if (rest.couponTier) {
      const tierCourses = await packageService.resolveCoursesForCouponTier(rest.couponTier);
      rest.grantCourseIds = tierCourses.map((c) => c._id);
    }
    const hasStartsAtField = Object.prototype.hasOwnProperty.call(req.body || {}, 'startsAt');
    const hasExpiresAtField = Object.prototype.hasOwnProperty.call(req.body || {}, 'expiresAt');
    const hasDurationField = Object.prototype.hasOwnProperty.call(req.body || {}, 'activationDurationHours');

    if (coupon.firstActivatedAt) {
      if (!hasStartsAtField && !rest.startsAt && coupon.startsAt) {
        rest.startsAt = coupon.startsAt;
      }
      if (!hasExpiresAtField) {
        const nextDur = hasDurationField ? rest.activationDurationHours : coupon.activationDurationHours;
        if (
          hasDurationField &&
          nextDur != null &&
          Number(nextDur) > 0 &&
          Number(nextDur) !== Number(coupon.activationDurationHours || 0)
        ) {
          rest.expiresAt = new Date(
            new Date(coupon.firstActivatedAt).getTime() + Number(nextDur) * 60 * 60 * 1000
          );
        } else if (coupon.expiresAt) {
          rest.expiresAt = coupon.expiresAt;
        }
      }
    }
    if (!hasDurationField && coupon.activationDurationHours != null) {
      rest.activationDurationHours = coupon.activationDurationHours;
    }
    if (coupon.code === couponService.NEWYEAR_COUPON_CODE && !coupon.newYear72hMigratedAt) {
      coupon.newYear72hMigratedAt = new Date();
    }
    Object.assign(coupon, rest);
    if (coupon.active) {
      couponService.applyAdminActivationTiming(coupon, true, { now: new Date() });
    }
    coupon.updatedBy = req.user._id;

    await coupon.save();

    const populated = await Coupon.findById(coupon._id)
      .populate('courseIds', 'title slug price')
      .populate('grantCourseIds', 'title slug price')
      .populate('createdBy', 'name email')
      .populate('updatedBy', 'name email');

    await activity.log(req, {
      category: 'payment',
      action: 'coupon.updated',
      summary: `Updated coupon ${coupon.code}`,
      entityType: 'coupon',
      entityId: coupon._id,
    });

    res.json(decorateCoupon(populated || coupon));
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    next(err);
  }
}

/** PATCH /api/admin/coupons/:id */
async function toggleCoupon(req, res, next) {
  try {
    const coupon = await Coupon.findById(req.params.id);
    if (!coupon) return res.status(404).json({ error: 'Coupon not found' });
    const desiredActive = req.body?.active !== undefined ? Boolean(req.body.active) : !coupon.active;
    if (desiredActive) {
      if (
        coupon.pricingMode === 'fixed_price' &&
        (coupon.fixedFinalPrice === null || coupon.fixedFinalPrice === undefined)
      ) {
        return res.status(400).json({
          error: 'Final package amount is not configured yet. Please edit the coupon and enter the price before activating.',
        });
      }
      if (
        coupon.pricingMode === 'access_grant' &&
        coupon.couponTier === 'full_lms' &&
        (coupon.externalPaymentAmount === null || coupon.externalPaymentAmount === undefined)
      ) {
        return res.status(400).json({
          error: 'External payment amount is not configured yet for Full LMS. Edit the coupon to configure it before activating.',
        });
      }
    }
    coupon.active = desiredActive;
    if (desiredActive) {
      couponService.applyAdminActivationTiming(coupon, true, { now: new Date() });
    }
    coupon.updatedBy = req.user._id;
    await coupon.save();

    await activity.log(req, {
      category: 'payment',
      action: coupon.active ? 'coupon.activated' : 'coupon.deactivated',
      summary: `${coupon.active ? 'Activated' : 'Deactivated'} coupon ${coupon.code}`,
      entityType: 'coupon',
      entityId: coupon._id,
    });

    res.json(decorateCoupon(coupon));
  } catch (err) {
    next(err);
  }
}

/** DELETE /api/admin/coupons/:id */
async function deleteCoupon(req, res, next) {
  try {
    const coupon = await Coupon.findById(req.params.id);
    if (!coupon) return res.status(404).json({ error: 'Coupon not found' });
    if (coupon.usedCount > 0 || (coupon.redemptions && coupon.redemptions.length > 0)) {
      return res.status(400).json({
        error: 'Cannot delete a coupon that has already been redeemed. Deactivate it instead to preserve transaction audit records.',
      });
    }
    await Coupon.findByIdAndDelete(coupon._id);
    await activity.log(req, {
      category: 'payment',
      action: 'coupon.deleted',
      summary: `Deleted unused coupon ${coupon.code}`,
      entityType: 'coupon',
      entityId: coupon._id,
    });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

async function buildCouponReportsPayload(query = {}) {
  const { search = '', category = '', packageTier = '', status = '', conflictOnly = '' } = query;
  const studentFilter = { role: 'student', status: { $ne: 'deleted' }, email: { $not: /@deleted\.local$/i } };

  const [
    totalCategoryACandidates,
    totalCategoryBCandidates,
    allCoupons,
    allRedemptions,
    activeEntitlements,
    allStudents,
    externalPaymentsList,
  ] = await Promise.all([
    User.countDocuments({ ...studentFilter, programEnrolledClass: 'Class A' }),
    User.countDocuments({ ...studentFilter, programEnrolledClass: 'Class B' }),
    Coupon.find({}).sort({ createdAt: -1 }).lean(),
    CouponRedemption.find({}).sort({ createdAt: -1 }).limit(1000).lean(),
    UserEntitlement.find({ status: 'active' }).lean(),
    User.find(studentFilter).select('_id fullAccess programEnrolledClass fullLmsCouponApproved').lean(),
    ExternalPaymentVerification.find({}).lean(),
  ]);

  const redeemedRows = allRedemptions.filter((r) => r.status === 'redeemed');
  const pendingRows = allRedemptions.filter((r) => r.status === 'pending');
  const failedRows = allRedemptions.filter((r) => r.status === 'failed');
  const conflictRows = allRedemptions.filter((r) => Boolean(r.isCategoryConflict));

  const couponEnrolledStudentSet = new Set(redeemedRows.map((r) => String(r.studentId)));
  const activeCouponStudentSet = new Set(
    activeEntitlements
      .filter((e) => e.source === 'coupon' && (!e.expiresAt || new Date(e.expiresAt) > new Date()))
      .map((e) => String(e.studentId))
  );
  for (const id of activeCouponStudentSet) couponEnrolledStudentSet.add(id);

  const packageWiseEnrollments = {
    basic_lms: 0,
    partial_lms: 0,
    full_lms: 0,
  };
  for (const ent of activeEntitlements) {
    if (ent.expiresAt && new Date(ent.expiresAt) <= new Date()) continue;
    if (ent.packageTier && packageWiseEnrollments[ent.packageTier] !== undefined) {
      packageWiseEnrollments[ent.packageTier] += 1;
    }
  }

  // Also count active LMS access candidates (PIN + Coupon + Manual/Full Access)
  const activeAccessStudentIds = new Set();
  for (const st of allStudents) {
    if (st.fullAccess) activeAccessStudentIds.add(String(st._id));
  }
  for (const ent of activeEntitlements) {
    if (!ent.expiresAt || new Date(ent.expiresAt) > new Date()) {
      activeAccessStudentIds.add(String(ent.studentId));
    }
  }
  const activePins = await DeviceActivation.find({ isActivated: true, status: 'activated' }).select('studentId').lean();
  for (const p of activePins) {
    if (p.studentId) activeAccessStudentIds.add(String(p.studentId));
  }

  const couponWiseCounts = allCoupons.map((c) => {
    const codeRows = allRedemptions.filter((r) => r.couponCode === c.code);
    return {
      _id: c._id,
      code: c.code,
      couponTier: c.couponTier || '',
      eligibleCategory: c.eligibleCategory || 'all',
      active: Boolean(c.active),
      redeemedCount: Math.max(Number(c.usedCount || 0), codeRows.filter((r) => r.status === 'redeemed').length),
      pendingCount: codeRows.filter((r) => r.status === 'pending').length,
      failedCount: codeRows.filter((r) => r.status === 'failed').length,
    };
  });

  const searchLower = String(search || '').trim().toLowerCase();
  const filteredRedemptions = allRedemptions.filter((r) => {
    if (status && r.status !== status) return false;
    if (packageTier && r.couponPackage !== packageTier) return false;
    if (category && r.enrollmentCategory !== category) return false;
    if (conflictOnly === 'true' && !r.isCategoryConflict) return false;
    if (searchLower) {
      const hay = `${r.studentEmail} ${r.couponCode} ${r.couponPackageLabel} ${r.paymentReference} ${r.enrollmentCategory}`.toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  });

  const [allPublishedCourses, basicCourses, partialCourses, fullCourses] = await Promise.all([
    Course.find({ published: { $ne: false } }).select('_id title slug').lean(),
    packageService.resolveCoursesForCouponTier('basic_lms'),
    packageService.resolveCoursesForCouponTier('partial_lms'),
    packageService.resolveCoursesForCouponTier('full_lms'),
  ]);

  const toPackageMatrix = (allowed, { includesPortals = false } = {}) => {
    const allowedIds = new Set(allowed.map((c) => String(c._id)));
    return {
      eligibleCourses: allowed.map((c) => ({ _id: c._id, title: c.title })),
      eligiblePortals: includesPortals
        ? [
            { _id: 'job-portal', title: 'AI Job Portal' },
            { _id: 'project-portal', title: 'Project Portal' },
          ]
        : [],
      restrictedCourses: [
        ...allPublishedCourses
          .filter((c) => !allowedIds.has(String(c._id)))
          .map((c) => ({ _id: c._id, title: c.title })),
        ...(includesPortals
          ? []
          : [
              { _id: 'job-portal', title: 'AI Job Portal' },
              { _id: 'project-portal', title: 'Project Portal' },
            ]),
      ],
    };
  };

  const now = new Date();
  const activeCouponsCount = allCoupons.filter((c) => couponService.computeCouponStatus(c, now) === 'active').length;
  const assignedCouponIds = new Set(
    externalPaymentsList
      .filter((p) => p.assignedCouponId)
      .map((p) => String(p.assignedCouponId))
  );
  for (const c of allCoupons) {
    if (c.assignedToUserId || c.assignedToEmail) assignedCouponIds.add(String(c._id));
  }
  const availableCouponsCount = allCoupons.filter((c) => {
    if (couponService.computeCouponStatus(c, now) !== 'active') return false;
    return c.maxUses == null || Number(c.usedCount || 0) < Number(c.maxUses);
  }).length;
  const paymentVerificationPending = externalPaymentsList.filter((p) => p.status === 'pending_verification').length;
  const verifiedPaymentsCount = externalPaymentsList.filter((p) => p.status === 'verified').length;
  const rejectedPaymentsCount = externalPaymentsList.filter((p) => p.status === 'rejected').length;

  return {
    metrics: {
      totalCategoryACandidates,
      totalCategoryBCandidates,
      totalCouponEnrolledCandidates: couponEnrolledStudentSet.size,
      totalSuccessfulRedemptions: redeemedRows.length,
      pendingRedemptionsCount: pendingRows.length,
      failedRedemptionsCount: failedRows.length,
      conflictingCategoryCount: conflictRows.length,
      activeLmsAccessCandidates: activeAccessStudentIds.size,
      packageWiseEnrollments,
      totalCoupons: allCoupons.length,
      activeCoupons: activeCouponsCount,
      assignedCoupons: assignedCouponIds.size,
      redeemedCoupons: redeemedRows.length,
      availableCoupons: availableCouponsCount,
      paymentVerificationPending,
      verifiedPayments: verifiedPaymentsCount,
      rejectedPayments: rejectedPaymentsCount,
    },
    couponWiseCounts,
    redemptions: filteredRedemptions,
    packageMatrix: {
      basic_lms: { label: 'Basic LMS (Category B)', ...toPackageMatrix(basicCourses, { includesPortals: false }) },
      partial_lms: { label: 'Partial LMS (Category A)', ...toPackageMatrix(partialCourses, { includesPortals: false }) },
      full_lms: { label: 'Full LMS (Tier 3 / Admin Approved)', ...toPackageMatrix(fullCourses, { includesPortals: true }) },
    },
  };
}

/** GET /api/admin/coupons/reports */
async function getCouponReports(req, res, next) {
  try {
    const report = await buildCouponReportsPayload(req.query);
    res.json(report);
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/coupons/reports/export */
async function exportCouponReportsCsv(req, res, next) {
  try {
    const report = await buildCouponReportsPayload(req.query);
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const headers = [
      'Student ID',
      'Email',
      'Coupon Code',
      'Package',
      'Enrollment Category',
      'Status',
      'Category Conflict',
      'Original Amount',
      'Discount Applied',
      'Final Amount',
      'Payment Reference',
      'Resulting Access Package',
      'Timestamp',
      'Reason',
    ];
    const lines = [
      headers.map(esc).join(','),
      ...report.redemptions.map((r) =>
        [
          r.studentId,
          r.studentEmail,
          r.couponCode,
          r.couponPackageLabel || r.couponPackage || '',
          r.enrollmentCategory,
          r.status,
          r.isCategoryConflict ? 'Yes' : 'No',
          r.originalAmount,
          r.discountApplied,
          r.finalAmount,
          r.paymentReference,
          r.resultingAccessPackage,
          r.redeemedAt || r.createdAt ? new Date(r.redeemedAt || r.createdAt).toISOString() : '',
          r.reason,
        ]
          .map(esc)
          .join(',')
      ),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="coupon-redemption-report.csv"');
    res.send(lines.join('\n'));
  } catch (err) {
    next(err);
  }
}

async function generateUniqueCouponCode(prefix = 'AA') {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const bytes = crypto.randomBytes(6);
    const suffix = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
    const code = `${prefix}${suffix}`;
    // eslint-disable-next-line no-await-in-loop
    const exists = await Coupon.findOne({ code }).lean();
    if (!exists) return code;
  }
  const err = new Error('Could not generate a unique coupon code. Please retry.');
  err.status = 500;
  throw err;
}

/** GET /api/admin/external-payments */
async function listExternalPayments(req, res, next) {
  try {
    const { status = '', packageTier = '', studentId = '', search = '' } = req.query || {};
    const query = {};
    if (status && ['pending_verification', 'verified', 'rejected'].includes(status)) {
      query.status = status;
    }
    if (packageTier && ['basic_lms', 'partial_lms', 'full_lms'].includes(packageTier)) {
      query.couponTier = packageTier;
    }
    if (studentId && mongoose.isValidObjectId(studentId)) {
      query.studentId = studentId;
    }
    if (search.trim()) {
      const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      query.$or = [
        { studentName: regex },
        { studentEmail: regex },
        { razorpayPaymentId: regex },
        { assignedCouponCode: regex },
      ];
    }

    const payments = await ExternalPaymentVerification.find(query)
      .populate('studentId', 'name email programEnrolled programEnrolledClass fullLmsCouponApproved')
      .populate('verifiedBy', 'name email')
      .populate('assignedCouponId', 'code couponTier active usedCount maxUses expiresAt externalPaymentAmount')
      .sort({ createdAt: -1 })
      .lean();

    res.json({
      payments,
      summary: {
        total: payments.length,
        pendingVerification: payments.filter((p) => p.status === 'pending_verification').length,
        verified: payments.filter((p) => p.status === 'verified').length,
        rejected: payments.filter((p) => p.status === 'rejected').length,
        assigned: payments.filter((p) => p.couponActivationStatus === 'assigned').length,
        redeemed: payments.filter((p) => p.couponActivationStatus === 'redeemed').length,
      },
    });
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/external-payments */
async function createExternalPayment(req, res, next) {
  try {
    const {
      studentId,
      studentEmail,
      couponTier,
      amountReceived,
      razorpayPaymentId,
      paymentDate,
      dueDate,
      outstandingAmount,
      isUpgradePayment = false,
      upgradeFromPackage = '',
      notes = '',
      status = 'pending_verification',
    } = req.body || {};

    let student = null;
    if (studentId && mongoose.isValidObjectId(studentId)) {
      student = await User.findById(studentId);
    } else if (studentEmail) {
      const cleanEmail = String(studentEmail).trim().toLowerCase();
      student = await User.findOne({ email: cleanEmail });
    }
    if (!student || student.status === 'deleted') {
      return res.status(404).json({ error: 'Candidate LMS account not found' });
    }
    if (student.role === 'admin') {
      return res.status(400).json({ error: 'Cannot record external course payment for an admin account' });
    }

    const tierDef = resolveCouponTierByInput(couponTier);
    if (!tierDef) {
      return res.status(400).json({ error: 'Valid package (Basic LMS, Partial LMS, or Full LMS) is required' });
    }

    const cleanPayId = String(razorpayPaymentId || '').trim();
    if (!cleanPayId) {
      return res.status(400).json({ error: 'Razorpay Payment ID / transaction reference is required' });
    }

    const dup = await ExternalPaymentVerification.findOne({
      razorpayPaymentId: cleanPayId,
    }).lean();
    if (dup) {
      return res.status(409).json({
        error: `Duplicate Razorpay Payment ID "${cleanPayId}" is already recorded for ${dup.studentEmail}. Duplicate payment references cannot be reused across candidates.`,
      });
    }

    let parsedAmount = null;
    if (amountReceived !== null && amountReceived !== undefined && amountReceived !== '') {
      const n = Number(amountReceived);
      if (!Number.isFinite(n) || n < 0) {
        return res.status(400).json({ error: 'Amount received must be 0 or greater' });
      }
      parsedAmount = Math.round(n);
    }

    const parsedDate = parseOptionalDate(paymentDate, 'payment date') || new Date();
    const parsedDueDate = parseOptionalDate(dueDate, 'due date');
    let parsedOutstanding = 0;
    if (outstandingAmount !== null && outstandingAmount !== undefined && outstandingAmount !== '') {
      const outNum = Number(outstandingAmount);
      if (!Number.isFinite(outNum) || outNum < 0) {
        return res.status(400).json({ error: 'Outstanding amount must be 0 or greater' });
      }
      parsedOutstanding = Math.round(outNum);
    }
    const cleanStatus = ['pending_verification', 'verified', 'rejected'].includes(status)
      ? status
      : 'pending_verification';

    const record = await ExternalPaymentVerification.create({
      studentId: student._id,
      studentName: student.name || student.email,
      studentEmail: String(student.email || '').trim().toLowerCase(),
      couponTier: tierDef.key,
      packageName: tierDef.label,
      amountReceived: parsedAmount,
      dueDate: parsedDueDate,
      outstandingAmount: parsedOutstanding,
      isUpgradePayment: Boolean(isUpgradePayment),
      upgradeFromPackage: String(upgradeFromPackage || '').trim(),
      paymentSource: 'external_razorpay',
      razorpayPaymentId: cleanPayId,
      paymentDate: parsedDate,
      status: cleanStatus,
      notes: String(notes || '').trim(),
      verifiedBy: cleanStatus === 'verified' ? req.user._id : null,
      verifiedAt: cleanStatus === 'verified' ? new Date() : null,
      createdBy: req.user._id,
    });

    await activity.log(req, {
      category: 'payment',
      action: 'external_payment.recorded',
      summary: `Recorded external payment ${cleanPayId} (${tierDef.label}) for ${student.email} [${cleanStatus}]`,
      entityType: 'user',
      entityId: student._id,
    });

    const populated = await ExternalPaymentVerification.findById(record._id)
      .populate('studentId', 'name email programEnrolled programEnrolledClass fullLmsCouponApproved')
      .populate('verifiedBy', 'name email')
      .lean();
    res.status(201).json(populated);
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    if (err.code === 11000) {
      return res.status(409).json({ error: 'Duplicate Razorpay Payment ID already exists in verification records.' });
    }
    next(err);
  }
}

/** PATCH /api/admin/external-payments/:id/verify */
async function verifyExternalPayment(req, res, next) {
  try {
    const record = await ExternalPaymentVerification.findById(req.params.id);
    if (!record) return res.status(404).json({ error: 'External payment record not found' });

    const { status, razorpayPaymentId, amountReceived, paymentDate, dueDate, outstandingAmount, notes, rejectedReason } = req.body || {};
    if (record.couponActivationStatus === 'redeemed' && status && status !== 'verified') {
      return res.status(400).json({
        error: 'Cannot unverify a payment whose assigned coupon has already been redeemed by the candidate.',
      });
    }

    if (razorpayPaymentId !== undefined) {
      const cleanPayId = String(razorpayPaymentId || '').trim();
      if (!cleanPayId) {
        return res.status(400).json({ error: 'Razorpay Payment ID cannot be empty' });
      }
      const dup = await ExternalPaymentVerification.findOne({
        razorpayPaymentId: cleanPayId,
        _id: { $ne: record._id },
      }).lean();
      if (dup) {
        return res.status(409).json({
          error: `Duplicate Razorpay Payment ID "${cleanPayId}" belongs to another candidate (${dup.studentEmail}).`,
        });
      }
      record.razorpayPaymentId = cleanPayId;
    }

    if (amountReceived !== undefined) {
      if (amountReceived === null || amountReceived === '') {
        record.amountReceived = null;
      } else {
        const n = Number(amountReceived);
        if (!Number.isFinite(n) || n < 0) {
          return res.status(400).json({ error: 'Amount received must be 0 or greater' });
        }
        record.amountReceived = Math.round(n);
      }
    }

    if (paymentDate !== undefined && paymentDate !== '') {
      record.paymentDate = parseOptionalDate(paymentDate, 'payment date') || record.paymentDate;
    }
    if (dueDate !== undefined) {
      record.dueDate = dueDate ? parseOptionalDate(dueDate, 'due date') : null;
    }
    if (outstandingAmount !== undefined && outstandingAmount !== '') {
      const outNum = Number(outstandingAmount);
      if (!Number.isFinite(outNum) || outNum < 0) {
        return res.status(400).json({ error: 'Outstanding amount must be 0 or greater' });
      }
      record.outstandingAmount = Math.round(outNum);
    }
    if (notes !== undefined) record.notes = String(notes || '').trim();

    if (status && ['pending_verification', 'verified', 'rejected'].includes(status)) {
      record.status = status;
      if (status === 'verified') {
        record.verifiedBy = req.user._id;
        record.verifiedAt = new Date();
        record.rejectedReason = '';
      } else if (status === 'rejected') {
        record.rejectedReason = String(rejectedReason || '').trim();
        record.verifiedBy = req.user._id;
        record.verifiedAt = new Date();
      } else {
        record.verifiedBy = null;
        record.verifiedAt = null;
      }
    }
    record.updatedBy = req.user._id;
    await record.save();

    await activity.log(req, {
      category: 'payment',
      action: `external_payment.${record.status}`,
      summary: `External payment ${record.razorpayPaymentId} for ${record.studentEmail} marked ${record.status}`,
      entityType: 'user',
      entityId: record.studentId,
    });

    const populated = await ExternalPaymentVerification.findById(record._id)
      .populate('studentId', 'name email programEnrolled programEnrolledClass fullLmsCouponApproved')
      .populate('verifiedBy', 'name email')
      .populate('assignedCouponId', 'code couponTier active usedCount maxUses expiresAt externalPaymentAmount')
      .lean();
    res.json(populated);
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    if (err.code === 11000) {
      return res.status(409).json({ error: 'Duplicate Razorpay Payment ID already exists.' });
    }
    next(err);
  }
}

/** POST /api/admin/external-payments/:id/assign-coupon */
async function assignCouponToExternalPayment(req, res, next) {
  try {
    const record = await ExternalPaymentVerification.findById(req.params.id);
    if (!record) return res.status(404).json({ error: 'External payment record not found' });

    if (record.status !== 'verified') {
      return res.status(400).json({
        error: 'External payment must be Verified by an admin before generating or assigning a coupon code.',
      });
    }
    if (record.couponActivationStatus === 'redeemed') {
      return res.status(400).json({
        error: 'A coupon for this verified payment has already been redeemed.',
      });
    }

    const student = await User.findById(record.studentId);
    if (!student || student.status === 'deleted') {
      return res.status(404).json({ error: 'Candidate user account not found' });
    }

    const {
      mode = 'generate',
      couponId = null,
      couponCode = '',
      externalPaymentAmount = null,
      approveFullLms = false,
      expiresAt = null,
    } = req.body || {};

    const tierDef = resolveCouponTierByInput(record.couponTier);
    if (!tierDef) {
      return res.status(400).json({ error: 'Invalid package tier on payment record' });
    }

    if (record.couponTier === 'full_lms' && approveFullLms) {
      student.fullLmsCouponApproved = true;
      student.fullLmsCouponApprovedBy = req.user._id;
      student.fullLmsCouponApprovedAt = new Date();
      await student.save();
    }

    let targetCoupon = null;

    if (mode === 'assign_existing') {
      const filter =
        couponId && mongoose.isValidObjectId(couponId)
          ? { _id: couponId }
          : { code: String(couponCode || '').trim().toUpperCase() };
      targetCoupon = await Coupon.findOne(filter);
      if (!targetCoupon) {
        return res.status(404).json({ error: 'Selected package coupon was not found' });
      }
      if (targetCoupon.couponTier && targetCoupon.couponTier !== record.couponTier) {
        return res.status(400).json({
          error: `Selected coupon belongs to "${targetCoupon.couponTier}", which does not match this payment package "${record.couponTier}".`,
        });
      }
      if (!targetCoupon.active) {
        return res.status(400).json({ error: 'Cannot assign an inactive/draft coupon. Configure and activate it first.' });
      }
      if (
        targetCoupon.pricingMode === 'access_grant' &&
        targetCoupon.couponTier === 'full_lms' &&
        targetCoupon.externalPaymentAmount == null
      ) {
        return res.status(400).json({
          error: 'Full LMS external payment amount must be configured before assigning this coupon.',
        });
      }
      if (targetCoupon.maxUses != null && Number(targetCoupon.usedCount || 0) >= Number(targetCoupon.maxUses)) {
        return res.status(400).json({ error: 'Selected coupon has already reached its usage limit.' });
      }
      if (
        (targetCoupon.assignedToUserId && String(targetCoupon.assignedToUserId) !== String(student._id)) ||
        (targetCoupon.assignedToEmail && targetCoupon.assignedToEmail !== student.email.toLowerCase())
      ) {
        return res.status(400).json({ error: 'Selected coupon is already assigned to another candidate.' });
      }

      if (targetCoupon.pricingMode !== 'access_grant') {
        targetCoupon.pricingMode = 'access_grant';
        targetCoupon.isAccessCoupon = true;
      }
      if (targetCoupon.eligibleEmails?.length > 0 && !targetCoupon.eligibleEmails.includes(student.email.toLowerCase())) {
        targetCoupon.eligibleEmails.push(student.email.toLowerCase());
      }
      targetCoupon.updatedBy = req.user._id;
      await targetCoupon.save();
    } else {
      const effectiveExtAmount =
        externalPaymentAmount !== null && externalPaymentAmount !== '' && externalPaymentAmount !== undefined
          ? Math.round(Number(externalPaymentAmount))
          : record.amountReceived;

      if (record.couponTier === 'full_lms' && (effectiveExtAmount === null || effectiveExtAmount === undefined)) {
        return res.status(400).json({
          error: 'Enter the verified external payment amount for Full LMS before generating its access coupon.',
        });
      }

      const prefixMap = { basic_lms: 'BASIC', partial_lms: 'PARTIAL', full_lms: 'FULL' };
      const generatedCode = await generateUniqueCouponCode(prefixMap[record.couponTier] || 'AA');
      const tierCourses = await packageService.resolveCoursesForCouponTier(record.couponTier);
      const parsedExpiry = parseOptionalDate(expiresAt, 'expiry date');

      const defaultCategory =
        record.couponTier === 'basic_lms'
          ? 'category_b'
          : record.couponTier === 'partial_lms'
          ? 'category_a'
          : 'admin_approved';

      targetCoupon = await Coupon.create({
        code: generatedCode,
        description: `Verified Razorpay ${record.razorpayPaymentId} access code for ${student.email}`,
        pricingMode: 'access_grant',
        isAccessCoupon: true,
        externalPaymentAmount: effectiveExtAmount ?? null,
        fixedFinalPrice: null,
        programOriginalPrice: null,
        discountType: 'percent',
        discountValue: 0,
        couponTier: tierDef.key,
        eligibleCategory: defaultCategory,
        programName: tierDef.label,
        grantCourseIds: tierCourses.map((c) => c._id),
        grantsFullAccess: false,
        assignedToUserId: student._id,
        assignedToEmail: String(student.email || '').trim().toLowerCase(),
        externalPaymentVerificationId: record._id,
        applicableTo: 'all',
        maxUses: 1,
        perUserLimit: 1,
        expiresAt: parsedExpiry,
        active: true,
        createdBy: req.user._id,
      });

      if (effectiveExtAmount !== null && effectiveExtAmount !== undefined && record.amountReceived == null) {
        record.amountReceived = effectiveExtAmount;
      }
    }

    record.assignedCouponId = targetCoupon._id;
    record.assignedCouponCode = targetCoupon.code;
    record.couponActivationStatus = 'assigned';
    record.updatedBy = req.user._id;
    await record.save();

    await Notification.create({
      userId: student._id,
      type: 'access_granted',
      title: `Course Activation Coupon Ready – ${tierDef.label}`,
      message: `Your payment has been verified. Use coupon code ${targetCoupon.code} on Browse Courses ("Activate Courses with Coupon Code") to unlock your ${tierDef.label} courses.`,
      link: '/courses',
    }).catch(() => {});

    await activity.log(req, {
      category: 'payment',
      action: 'external_payment.coupon_assigned',
      summary: `Assigned access coupon ${targetCoupon.code} (${tierDef.label}) to ${student.email} for Razorpay ref ${record.razorpayPaymentId}`,
      entityType: 'coupon',
      entityId: targetCoupon._id,
    });

    const populated = await ExternalPaymentVerification.findById(record._id)
      .populate('studentId', 'name email programEnrolled programEnrolledClass fullLmsCouponApproved')
      .populate('verifiedBy', 'name email')
      .populate('assignedCouponId', 'code couponTier active usedCount maxUses expiresAt externalPaymentAmount')
      .lean();

    res.json({
      payment: populated,
      coupon: decorateCoupon(targetCoupon),
    });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    next(err);
  }
}

module.exports = {
  getOfferStatus,
  validateCoupon,
  activateWithCoupon,
  getEligibleCoupons,
  listCoupons,
  getCoupon,
  createCoupon,
  updateCoupon,
  toggleCoupon,
  deleteCoupon,
  getCouponReports,
  exportCouponReportsCsv,
  listExternalPayments,
  createExternalPayment,
  verifyExternalPayment,
  assignCouponToExternalPayment,
};
