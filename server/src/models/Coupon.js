const mongoose = require('mongoose');

const redemptionSchema = new mongoose.Schema(
  {
    enrollmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Enrollment',
      required: true,
    },
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    studentName: { type: String, default: '' },
    studentEmail: { type: String, default: '' },
    transactionId: { type: String, default: '' },
    packageIdentifier: { type: String, default: '' },
    courseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', default: null },
    originalAmount: { type: Number, default: 0 },
    discountAmount: { type: Number, default: 0 },
    finalAmount: { type: Number, default: 0 },
    redeemedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const couponSchema = new mongoose.Schema(
  {
    code: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      index: true,
    },
    description: {
      type: String,
      default: '',
      trim: true,
    },
    discountType: {
      type: String,
      enum: ['percent', 'flat'],
      default: 'percent',
    },
    discountValue: {
      type: Number,
      default: 0,
      min: 0,
    },
    pricingMode: {
      type: String,
      enum: ['discount', 'fixed_price'],
      default: 'discount',
    },
    fixedFinalPrice: {
      type: Number,
      default: null,
      min: 0,
    },
    programOriginalPrice: {
      type: Number,
      default: null,
      min: 0,
    },
    programName: {
      type: String,
      default: '',
      trim: true,
    },
    programDomains: [
      {
        type: String,
        trim: true,
      },
    ],
    programBenefits: [
      {
        type: String,
        trim: true,
      },
    ],
    grantCourseIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Course',
      },
    ],
    grantsFullAccess: {
      type: Boolean,
      default: false,
    },
    hasInternship: {
      type: Boolean,
      default: false,
    },
    internshipDurationDays: {
      type: Number,
      default: null,
      min: 0,
    },
    hasPlacementSupport: {
      type: Boolean,
      default: false,
    },
    hasCertificates: {
      type: Boolean,
      default: true,
    },
    hasDoubtSupport: {
      type: Boolean,
      default: true,
    },
    maxDiscountAmount: {
      type: Number,
      default: null,
    },
    minPurchaseAmount: {
      type: Number,
      default: 0,
    },
    applicableTo: {
      type: String,
      enum: ['all', 'full_lms', 'package', 'course'],
      default: 'all',
      index: true,
    },
    packageIdentifiers: [
      {
        type: String,
        lowercase: true,
        trim: true,
      },
    ],
    courseIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Course',
      },
    ],
    eligibleEmails: [
      {
        type: String,
        lowercase: true,
        trim: true,
      },
    ],
    eligibleUserIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    active: {
      type: Boolean,
      default: true,
      index: true,
    },
    startsAt: {
      type: Date,
      default: null,
    },
    expiresAt: {
      type: Date,
      default: null,
    },
    maxUses: {
      type: Number,
      default: null,
    },
    perUserLimit: {
      type: Number,
      default: null,
    },
    usedCount: {
      type: Number,
      default: 0,
    },
    redemptions: {
      type: [redemptionSchema],
      default: [],
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
  },
  { timestamps: true }
);

couponSchema.set('toJSON', {
  transform(_doc, ret) {
    ret.id = ret._id;
    delete ret.__v;
    return ret;
  },
});

const Coupon = mongoose.model('Coupon', couponSchema);

module.exports = Coupon;
