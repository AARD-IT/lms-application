const mongoose = require('mongoose');

const INSTALLMENT_STATUSES = ['pending', 'partial', 'completed', 'failed', 'cancelled'];

const installmentHistorySchema = new mongoose.Schema(
  {
    status: { type: String, enum: INSTALLMENT_STATUSES, required: true },
    amountPaid: { type: Number, default: 0 },
    reference: { type: String, default: '' },
    note: { type: String, default: '' },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

/**
 * Individual installment or scheduled due obligation tied to an Enrollment.
 * Supports multiple pending installments per learner/enrollment and partial
 * payments verified via Razorpay or Admin confirmation.
 */
const paymentInstallmentSchema = new mongoose.Schema(
  {
    enrollmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Enrollment',
      required: true,
      index: true,
    },
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    courseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', default: null, index: true },
    packageId: { type: mongoose.Schema.Types.ObjectId, ref: 'Package', default: null },
    packageIdentifier: { type: String, default: '', trim: true },
    packageName: { type: String, default: '', trim: true },

    installmentNumber: { type: Number, default: 1, min: 1 },
    label: { type: String, default: 'Installment 1', trim: true },

    amount: { type: Number, required: true, min: 0 },
    paidAmount: { type: Number, default: 0, min: 0 },
    currency: { type: String, default: 'INR' },
    dueDate: { type: Date, required: true, index: true },

    status: {
      type: String,
      enum: INSTALLMENT_STATUSES,
      default: 'pending',
      index: true,
    },

    gateway: { type: String, default: 'manual' },
    paymentSource: {
      type: String,
      enum: ['', 'lms_razorpay', 'external_razorpay', 'manual_admin', 'free_or_coupon', 'other'],
      default: '',
    },
    gatewayOrderId: { type: String, index: true, sparse: true },
    pendingOrderAmount: { type: Number, default: 0 },
    reference: { type: String, default: '', trim: true },
    failureReason: { type: String, default: '', trim: true },

    confirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    confirmedAt: { type: Date, default: null },

    remindersPaused: { type: Boolean, default: false },
    pausedAt: { type: Date, default: null },
    pausedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    pauseReason: { type: String, default: '', trim: true },

    history: { type: [installmentHistorySchema], default: [] },
  },
  { timestamps: true }
);

paymentInstallmentSchema.index({ enrollmentId: 1, installmentNumber: 1 }, { unique: true });
paymentInstallmentSchema.index({ studentId: 1, status: 1, dueDate: 1 });

paymentInstallmentSchema.set('toJSON', {
  transform(_doc, ret) {
    ret.id = ret._id;
    delete ret.__v;
    return ret;
  },
});

const PaymentInstallment = mongoose.model('PaymentInstallment', paymentInstallmentSchema);
PaymentInstallment.STATUSES = INSTALLMENT_STATUSES;

module.exports = PaymentInstallment;
