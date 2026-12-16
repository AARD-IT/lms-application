const mongoose = require('mongoose');

const externalPaymentVerificationSchema = new mongoose.Schema(
  {
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    studentName: {
      type: String,
      required: true,
      trim: true,
    },
    studentEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    couponTier: {
      type: String,
      enum: ['basic_lms', 'partial_lms', 'full_lms'],
      required: true,
      index: true,
    },
    packageName: {
      type: String,
      default: '',
      trim: true,
    },
    amountReceived: {
      type: Number,
      default: null,
      min: 0,
    },
    dueDate: {
      type: Date,
      default: null,
    },
    outstandingAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    isUpgradePayment: {
      type: Boolean,
      default: false,
    },
    upgradeFromPackage: {
      type: String,
      default: '',
      trim: true,
    },
    paymentSource: {
      type: String,
      default: 'external_razorpay',
    },
    razorpayPaymentId: {
      type: String,
      required: true,
      trim: true,
    },
    paymentDate: {
      type: Date,
      required: true,
      default: Date.now,
    },
    status: {
      type: String,
      enum: ['pending_verification', 'verified', 'rejected'],
      default: 'pending_verification',
      index: true,
    },
    assignedCouponId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Coupon',
      default: null,
      index: true,
    },
    assignedCouponCode: {
      type: String,
      default: '',
      uppercase: true,
      trim: true,
      index: true,
    },
    couponActivationStatus: {
      type: String,
      enum: ['unassigned', 'assigned', 'redeemed'],
      default: 'unassigned',
      index: true,
    },
    notes: {
      type: String,
      default: '',
      trim: true,
    },
    rejectedReason: {
      type: String,
      default: '',
      trim: true,
    },
    verifiedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    verifiedAt: {
      type: Date,
      default: null,
    },
    redeemedAt: {
      type: Date,
      default: null,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

// Strictly prevent the same non-empty Razorpay payment ID from being used for multiple candidates
externalPaymentVerificationSchema.index(
  { razorpayPaymentId: 1 },
  {
    unique: true,
    partialFilterExpression: { razorpayPaymentId: { $gt: '' } },
  }
);

module.exports = mongoose.model('ExternalPaymentVerification', externalPaymentVerificationSchema);
