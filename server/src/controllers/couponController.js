const mongoose = require('mongoose');
const Coupon = require('../models/Coupon');
const Course = require('../models/Course');
const packageService = require('../services/packageService');
const couponService = require('../services/couponService');
const activity = require('../services/activityService');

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
  json.computedStatus = couponService.computeCouponStatus(doc);
  json.redemptionCount = Array.isArray(json.redemptions) ? json.redemptions.length : json.usedCount || 0;
  return json;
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

    const result = await couponService.validateAndCalculateDiscount({
      code,
      baseAmount,
      targetType: resolvedTargetType,
      packageIdentifier: resolvedPkgIdentifier,
      courseId,
      user: req.user || null,
    });

    res.json({
      valid: true,
      code: result.code,
      description: result.description,
      discountType: result.discountType,
      discountValue: result.discountValue,
      maxDiscountAmount: result.maxDiscountAmount,
      pricingMode: result.pricingMode || 'discount',
      originalAmount: result.originalAmount,
      discountAmount: result.discountAmount,
      finalAmount: result.finalAmount,
      programDetails: result.programDetails || null,
    });
  } catch (err) {
    if (err.status === 400) {
      return res.status(400).json({ error: err.message, code: err.code || 'INVALID_COUPON' });
    }
    next(err);
  }
}

/** GET /api/admin/coupons?search=&status=&applicableTo= */
async function listCoupons(req, res, next) {
  try {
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
    fixedFinalPrice = null,
    programOriginalPrice = null,
    programName = '',
    programDomains = [],
    programBenefits = [],
    grantCourseIds = [],
    grantsFullAccess = false,
    hasInternship = false,
    internshipDurationDays = null,
    hasPlacementSupport = false,
    hasCertificates = true,
    hasDoubtSupport = true,
    applicableTo = 'all',
    packageIdentifiers = [],
    courseIds = [],
    eligibleEmails = [],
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
  const normalizedPricingMode = pricingMode === 'fixed_price' ? 'fixed_price' : 'discount';
  payload.discountType = normalizedType;
  payload.pricingMode = normalizedPricingMode;

  if (normalizedPricingMode === 'fixed_price') {
    const fixedNum = Number(fixedFinalPrice);
    if (fixedFinalPrice === null || fixedFinalPrice === '' || !Number.isFinite(fixedNum) || fixedNum < 0) {
      const err = new Error('Fixed final program price must be 0 or greater');
      err.status = 400;
      throw err;
    }
    payload.fixedFinalPrice = Math.round(fixedNum);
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
  payload.programBenefits = parseStringList(programBenefits);
  payload.grantCourseIds = Array.isArray(grantCourseIds)
    ? Array.from(new Set(grantCourseIds.filter((id) => mongoose.isValidObjectId(id)).map((id) => String(id))))
    : [];
  payload.grantsFullAccess = Boolean(grantsFullAccess);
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

    const existing = await Coupon.findOne({ code: payload.code });
    if (existing) {
      return res.status(409).json({ error: `Coupon "${payload.code}" already exists` });
    }

    const created = await Coupon.create({
      ...payload,
      createdBy: req.user._id,
    });
    const coupon = await Coupon.findById(created._id)
      .populate('courseIds', 'title slug price')
      .populate('grantCourseIds', 'title slug price')
      .populate('createdBy', 'name email');

    await activity.log(req, {
      category: 'payment',
      action: 'coupon.created',
      summary: `Created coupon ${coupon.code} (${
        coupon.pricingMode === 'fixed_price'
          ? `Fixed ₹${coupon.fixedFinalPrice}`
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
    Object.assign(coupon, rest);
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
    coupon.active = req.body?.active !== undefined ? Boolean(req.body.active) : !coupon.active;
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

module.exports = {
  validateCoupon,
  listCoupons,
  getCoupon,
  createCoupon,
  updateCoupon,
  toggleCoupon,
  deleteCoupon,
};
