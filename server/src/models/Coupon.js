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
    paymentId: { type: String, default: '' },
    packageIdentifier: { type: String, default: '' },
    courseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', default: null },
    originalAmount: { type: Number, default: 0 },
    discountAmount: { type: Number, default: 0 },
    finalAmount: { type: Number, default: 0 },
    redeemedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const reservationSchema = new mongoose.Schema(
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
    orderId: { type: String, default: '' },
    transactionId: { type: String, default: '' },
    reservedAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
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
      enum: ['discount', 'fixed_price', 'access_grant'],
      default: 'discount',
    },
    isAccessCoupon: {
      type: Boolean,
      default: false,
      index: true,
    },
    externalPaymentAmount: {
      type: Number,
      default: null,
      min: 0,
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
    couponTier: {
      type: String,
      enum: ['', 'full_lms', 'partial_lms', 'basic_lms'],
      default: '',
      index: true,
    },
    eligibleCategory: {
      type: String,
      enum: ['category_a', 'category_b', 'admin_approved', 'all'],
      default: 'all',
      index: true,
    },
    requiresProgramEnrollment: {
      type: Boolean,
      default: false,
    },
    accessDurationDays: {
      type: Number,
      default: null,
      min: 1,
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
    hasAiJobPortal: {
      type: Boolean,
      default: false,
    },
    hasProjectPortal: {
      type: Boolean,
      default: false,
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
    assignedToUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    assignedToEmail: {
      type: String,
      lowercase: true,
      trim: true,
      default: '',
      index: true,
    },
    externalPaymentVerificationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ExternalPaymentVerification',
      default: null,
    },
    active: {
      type: Boolean,
      default: true,
      index: true,
    },
    firstActivatedAt: {
      type: Date,
      default: null,
    },
    activationDurationHours: {
      type: Number,
      default: null,
      min: 1,
    },
    newYear72hMigratedAt: {
      type: Date,
      default: null,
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
    reservations: {
      type: [reservationSchema],
      default: [],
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
