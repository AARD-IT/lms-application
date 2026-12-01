const mongoose = require('mongoose');
const Coupon = require('../models/Coupon');
const Course = require('../models/Course');
const packageService = require('../services/packageService');
const couponService = require('../services/couponService');
const activity = require('../services/activityService');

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
    } else {
      const pkg = await packageService.getPackageByIdOrIdentifier(packageIdentifier || 'full-lms');
      if (!pkg) {
        return res.status(404).json({ error: 'Package configuration not found' });
      }
      baseAmount = Number(pkg.price) || 0;
      resolvedTargetType = pkg.identifier === 'full-lms' ? 'full_lms' : 'package';
    }

    const result = await couponService.validateAndCalculateDiscount({
      code,
      baseAmount,
      targetType: resolvedTargetType,
      courseId,
    });

    res.json({
      valid: true,
      code: result.code,
      description: result.description,
      discountType: result.discountType,
      discountValue: result.discountValue,
      originalAmount: result.originalAmount,
      discountAmount: result.discountAmount,
      finalAmount: result.finalAmount,
    });
  } catch (err) {
    if (err.status === 400) {
      return res.status(400).json({ error: err.message, code: err.code || 'INVALID_COUPON' });
    }
    next(err);
  }
}

/** GET /api/admin/coupons */
async function listCoupons(_req, res, next) {
  try {
    const coupons = await Coupon.find({}).sort({ createdAt: -1 });
    res.json(coupons);
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/coupons */
async function createCoupon(req, res, next) {
  try {
    const {
      code,
      description = '',
      discountType = 'percent',
      discountValue,
      maxDiscountAmount = null,
      minPurchaseAmount = 0,
      applicableTo = 'all',
      courseIds = [],
      expiresAt = null,
      maxUses = null,
      active = true,
    } = req.body || {};

    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) return res.status(400).json({ error: 'Coupon code is required' });

    const valueNum = Number(discountValue);
    if (!Number.isFinite(valueNum) || valueNum <= 0) {
      return res.status(400).json({ error: 'Discount value must be greater than 0' });
    }
    if (discountType === 'percent' && valueNum > 100) {
      return res.status(400).json({ error: 'Percentage discount cannot exceed 100%' });
    }

    const existing = await Coupon.findOne({ code: cleanCode });
    if (existing) {
      return res.status(409).json({ error: `Coupon "${cleanCode}" already exists` });
    }

    const coupon = await Coupon.create({
      code: cleanCode,
      description: String(description).trim(),
      discountType: discountType === 'flat' ? 'flat' : 'percent',
      discountValue: valueNum,
      maxDiscountAmount: maxDiscountAmount ? Number(maxDiscountAmount) : null,
      minPurchaseAmount: Number(minPurchaseAmount) || 0,
      applicableTo,
      courseIds: Array.isArray(courseIds) ? courseIds : [],
      expiresAt: expiresAt ? new Date(expiresAt) : null,
      maxUses: maxUses ? Number(maxUses) : null,
      active: Boolean(active),
      createdBy: req.user._id,
    });

    await activity.log(req, {
      category: 'payment',
      action: 'coupon.created',
      summary: `Created coupon ${coupon.code} (${coupon.discountType === 'percent' ? `${coupon.discountValue}%` : `₹${coupon.discountValue}`})`,
      entityType: 'coupon',
      entityId: coupon._id,
    });

    res.status(201).json(coupon);
  } catch (err) {
    next(err);
  }
}

/** PATCH /api/admin/coupons/:id */
async function toggleCoupon(req, res, next) {
  try {
    const coupon = await Coupon.findById(req.params.id);
    if (!coupon) return res.status(404).json({ error: 'Coupon not found' });
    coupon.active = req.body?.active !== undefined ? Boolean(req.body.active) : !coupon.active;
    await coupon.save();
    res.json(coupon);
  } catch (err) {
    next(err);
  }
}

/** DELETE /api/admin/coupons/:id */
async function deleteCoupon(req, res, next) {
  try {
    const deleted = await Coupon.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Coupon not found' });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  validateCoupon,
  listCoupons,
  createCoupon,
  toggleCoupon,
  deleteCoupon,
};
