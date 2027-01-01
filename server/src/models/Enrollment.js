const mongoose = require('mongoose');
const crypto = require('crypto');
const { PAYMENT_STATUS, ENROLLMENT_GATEWAYS } = require('../constants');

/**
 * A student's request to join a course — the record behind the course
 * details page's "Proceed to payment" button, and the transaction the admin
 * Payments page lists.
 *
 * Free courses skip straight to `completed` and the access grant is created
 * in the same request. Paid courses land in `pending` and become `completed`
 * (successful) either when the gateway confirms the payment or when an admin
 * marks it paid; either way the learner is enrolled automatically. A
 * declined or abandoned gateway payment becomes `failed`.
 */
const STATUSES = [
  PAYMENT_STATUS.PENDING,
  PAYMENT_STATUS.COMPLETED,
  PAYMENT_STATUS.FAILED,
  PAYMENT_STATUS.CANCELLED,
  PAYMENT_STATUS.REFUNDED,
];

const historySchema = new mongoose.Schema(
  {
    status: { type: String, enum: STATUSES },
    note: { type: String, default: '' },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const enrollmentSchema = new mongoose.Schema(
  {
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    courseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', default: null, index: true },
    packageId: { type: mongoose.Schema.Types.ObjectId, ref: 'Package', default: null, index: true },
    packageIdentifier: { type: String, default: '', trim: true },
    packageName: { type: String, default: '', trim: true },

    status: { type: String, enum: STATUSES, default: 'pending', index: true },

    // Human-readable id shown to the learner and the admin, e.g. TXN-20261016-7F3C9B.
    transactionId: { type: String, unique: true, sparse: true },

    // Captured at checkout so a later price change cannot rewrite history.
    originalAmount: { type: Number, default: 0 },
    discountAmount: { type: Number, default: 0 },
    couponCode: { type: String, default: '', uppercase: true, trim: true },
    couponId: { type: mongoose.Schema.Types.ObjectId, ref: 'Coupon', default: null },
    couponRedeemed: { type: Boolean, default: false },
    programSnapshot: {
      couponTier: { type: String, default: '' },
      programName: { type: String, default: '' },
      programDomains: { type: [String], default: [] },
      programBenefits: { type: [String], default: [] },
      grantCourseIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Course' }],
      grantsFullAccess: { type: Boolean, default: false },
      portalAccess: {
        jobPortal: { type: Boolean, default: false },
        projectPortal: { type: Boolean, default: false },
      },
      hasInternship: { type: Boolean, default: false },
      internshipDurationDays: { type: Number, default: null },
      hasPlacementSupport: { type: Boolean, default: false },
      hasCertificates: { type: Boolean, default: true },
      hasDoubtSupport: { type: Boolean, default: true },
    },
    amount: { type: Number, default: 0 },
    paidAmount: { type: Number, default: 0, min: 0 },
    dueDate: { type: Date, default: null, index: true },
    hasInstallments: { type: Boolean, default: false },
    remindersPaused: { type: Boolean, default: false },
    pausedAt: { type: Date, default: null },
    pausedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    pauseReason: { type: String, default: '', trim: true },
    currency: { type: String, default: 'INR' },
    method: { type: String, default: '' }, // 'free' | 'upi' | 'card' | 'netbanking' | 'bank-transfer' | 'razorpay'
    // The gateway's payment id, or the bank / UPI reference an admin typed in.
    reference: { type: String, default: '' },

    gateway: { type: String, default: 'manual' }, // 'manual' | 'razorpay'
    paymentSource: {
      type: String,
      enum: ['', 'lms_razorpay', 'external_razorpay', 'manual_admin', 'free_or_coupon', 'other'],
      default: '',
      index: true,
    },
    paymentType: {
      type: String,
      enum: ['course', 'package', 'upgrade', 'installment'],
      default: 'course',
    },
    externalPaymentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ExternalPaymentVerification',
      default: null,
    },
    refundAmount: { type: Number, default: 0, min: 0 },
    refundedAt: { type: Date, default: null },
    refundReference: { type: String, default: '' },
    adminReviewRequired: { type: Boolean, default: false, index: true },
    adminReviewStatus: {
      type: String,
      enum: ['', 'pending_refund', 'auto_refunded', 'resolved'],
      default: '',
    },
    adminReviewReason: { type: String, default: '' },
    settledPaymentIds: { type: [String], default: [] },
    settlementInProgress: { type: Boolean, default: false },
    gatewayOrderId: { type: String, index: true, sparse: true },
    failureReason: { type: String, default: '' },
    attempts: { type: Number, default: 1 },

    // Every status change, newest last — the per-learner payment history.
    history: { type: [historySchema], default: [] },

    confirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    confirmedAt: { type: Date },
  },
  { timestamps: true }
);

// A student has at most one live enrolment per individual course, and at most one
// enrolment row per package tier (e.g. core-skills, advanced-skills, full-lms).
enrollmentSchema.index(
  { studentId: 1, courseId: 1 },
  { unique: true, partialFilterExpression: { courseId: { $type: 'objectId' } } }
);
enrollmentSchema.index(
  { studentId: 1, packageIdentifier: 1 },
  { unique: true, partialFilterExpression: { packageIdentifier: { $gt: '' } } }
);
enrollmentSchema.index({ createdAt: -1 });

enrollmentSchema.statics.generateTransactionId = function generateTransactionId() {
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `TXN-${day}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
};

/**
 * Safely migrates legacy non-partial `studentId_1_courseId_1` unique index so
 * package enrollments (which share courseId: null) can coexist per package tier.
 */
enrollmentSchema.statics.ensureIndexesCompatible = async function ensureIndexesCompatible() {
  try {
    const indexes = await this.collection.indexes();
    const legacyIdx = indexes.find(
      (idx) => idx.name === 'studentId_1_courseId_1' && !idx.partialFilterExpression
    );
    if (legacyIdx) {
      await this.collection.dropIndex('studentId_1_courseId_1');
    }
    await this.syncIndexes();
  } catch (err) {
    console.warn('[db] Enrollment index migration warning:', err.message);
  }
};

enrollmentSchema.set('toJSON', {
  transform(_doc, ret) {
    ret.id = ret._id;
    // Rows created before transaction ids existed still need something to show.
    if (!ret.transactionId) ret.transactionId = `TXN-${String(ret._id).slice(-8).toUpperCase()}`;
    delete ret.__v;
    return ret;
  },
});

const Enrollment = mongoose.model('Enrollment', enrollmentSchema);
Enrollment.STATUSES = STATUSES;

module.exports = Enrollment;
