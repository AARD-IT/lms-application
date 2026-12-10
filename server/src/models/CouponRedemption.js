const mongoose = require('mongoose');

const couponRedemptionSchema = new mongoose.Schema(
  {
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    studentEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    couponId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Coupon',
      default: null,
      index: true,
    },
    couponCode: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      index: true,
    },
    couponPackage: {
      type: String,
      enum: ['', 'basic_lms', 'partial_lms', 'full_lms'],
      default: '',
      index: true,
    },
    couponPackageLabel: {
      type: String,
      default: '',
      trim: true,
    },
    enrollmentCategory: {
      type: String,
      enum: ['Category A', 'Category B', 'Not Enrolled', 'Admin Approved', ''],
      default: 'Not Enrolled',
      index: true,
    },
    eligibleCategory: {
      type: String,
      enum: ['category_a', 'category_b', 'admin_approved', 'all', ''],
      default: '',
    },
    status: {
      type: String,
      enum: ['redeemed', 'pending', 'failed', 'invalid', 'not_eligible'],
      required: true,
      index: true,
    },
    isCategoryConflict: {
      type: Boolean,
      default: false,
      index: true,
    },
    originalAmount: { type: Number, default: 0 },
    discountApplied: { type: Number, default: 0 },
    finalAmount: { type: Number, default: 0 },
    paymentReference: { type: String, default: '', trim: true },
    resultingAccessPackage: { type: String, default: '', trim: true },
    enrollmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Enrollment',
      default: null,
      index: true,
    },
    entitlementId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'UserEntitlement',
      default: null,
    },
    reason: { type: String, default: '', trim: true },
    redeemedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

couponRedemptionSchema.index({ studentId: 1, status: 1, createdAt: -1 });
couponRedemptionSchema.index({ couponCode: 1, status: 1 });

module.exports = mongoose.model('CouponRedemption', couponRedemptionSchema);
