const mongoose = require('mongoose');

const userEntitlementSchema = new mongoose.Schema(
  {
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    source: {
      type: String,
      enum: ['coupon', 'pin', 'manual', 'payment'],
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['active', 'pending', 'expired', 'revoked'],
      default: 'active',
      index: true,
    },
    packageTier: {
      type: String,
      enum: ['', 'full_lms', 'partial_lms', 'basic_lms'],
      default: '',
      index: true,
    },
    packageName: {
      type: String,
      default: '',
      trim: true,
    },
    packageIdentifier: {
      type: String,
      default: '',
      trim: true,
    },
    couponId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Coupon',
      default: null,
      index: true,
    },
    couponCode: {
      type: String,
      default: '',
      uppercase: true,
      trim: true,
    },
    enrollmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Enrollment',
      default: null,
      index: true,
    },
    courseIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Course',
      },
    ],
    portalAccess: {
      jobPortal: { type: Boolean, default: false },
      projectPortal: { type: Boolean, default: false },
    },
    programEnrollmentRequired: {
      type: Boolean,
      default: false,
    },
    externalProgramEnrolledAtGrant: {
      type: Boolean,
      default: false,
    },
    grantedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    grantedAt: {
      type: Date,
      default: Date.now,
    },
    expiresAt: {
      type: Date,
      default: null,
    },
    revokedAt: {
      type: Date,
      default: null,
    },
    revocationReason: {
      type: String,
      default: '',
      trim: true,
    },
    isUpgrade: {
      type: Boolean,
      default: false,
    },
    upgradedFromPackage: {
      type: String,
      default: '',
      trim: true,
    },
    upgradedFromEntitlementId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'UserEntitlement',
      default: null,
    },
    paymentSource: {
      type: String,
      default: '',
      trim: true,
    },
    verifiedPaymentRef: {
      type: String,
      default: '',
      trim: true,
    },
    amountPaid: {
      type: Number,
      default: null,
      min: 0,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: undefined,
    },
  },
  { timestamps: true }
);

userEntitlementSchema.index({ studentId: 1, status: 1 });
userEntitlementSchema.index({ studentId: 1, source: 1, status: 1 });

module.exports = mongoose.model('UserEntitlement', userEntitlementSchema);
