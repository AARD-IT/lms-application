const Coupon = require('../models/Coupon');

function badRequest(message, code = 'INVALID_COUPON') {
  const err = new Error(message);
  err.status = 400;
  err.code = code;
  return err;
}

/**
 * Validates a coupon code against MongoDB and computes the discounted price.
 * Never trusts prices supplied by the client.
 */
async function validateAndCalculateDiscount({ code, baseAmount, targetType = 'all', courseId = null }) {
  const normalizedCode = String(code || '').trim().toUpperCase();
  if (!normalizedCode) {
    throw badRequest('Please enter a coupon code.');
  }

  const coupon = await Coupon.findOne({ code: normalizedCode });
  if (!coupon) {
    throw badRequest('Invalid coupon code. Please check and try again.');
  }

  if (!coupon.active) {
    throw badRequest('This coupon code is no longer active.');
  }

  if (coupon.expiresAt && new Date(coupon.expiresAt) <= new Date()) {
    throw badRequest('This coupon code has expired.', 'COUPON_EXPIRED');
  }

  if (coupon.maxUses != null && coupon.usedCount >= coupon.maxUses) {
    throw badRequest('This coupon has reached its maximum usage limit.', 'COUPON_EXHAUSTED');
  }

  const price = Math.max(0, Number(baseAmount) || 0);
  if (coupon.minPurchaseAmount > 0 && price < coupon.minPurchaseAmount) {
    throw badRequest(
      `This coupon requires a minimum purchase of ₹${Number(coupon.minPurchaseAmount).toLocaleString('en-IN')}.`
    );
  }

  if (coupon.applicableTo === 'full_lms' && targetType !== 'full_lms') {
    throw badRequest('This coupon applies only to Full LMS enrollment.');
  }
  if (coupon.applicableTo === 'package' && !['package', 'full_lms'].includes(targetType)) {
    throw badRequest('This coupon applies only to program packages.');
  }
  if (coupon.applicableTo === 'course') {
    if (targetType !== 'course') {
      throw badRequest('This coupon applies only to individual course enrollment.');
    }
    if (coupon.courseIds?.length > 0 && (!courseId || !coupon.courseIds.some((id) => String(id) === String(courseId)))) {
      throw badRequest('This coupon is not applicable to the selected course.');
    }
  }

  let discountAmount = 0;
  if (coupon.discountType === 'percent') {
    discountAmount = Math.round((price * Math.min(100, Math.max(0, coupon.discountValue))) / 100);
    if (coupon.maxDiscountAmount != null && coupon.maxDiscountAmount > 0) {
      discountAmount = Math.min(discountAmount, coupon.maxDiscountAmount);
    }
  } else {
    discountAmount = Math.min(price, Math.max(0, coupon.discountValue));
  }

  const finalAmount = Math.max(0, price - discountAmount);

  return {
    valid: true,
    coupon,
    code: coupon.code,
    description: coupon.description,
    discountType: coupon.discountType,
    discountValue: coupon.discountValue,
    originalAmount: price,
    discountAmount,
    finalAmount,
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
  validateAndCalculateDiscount,
  incrementCouponUsage,
};
