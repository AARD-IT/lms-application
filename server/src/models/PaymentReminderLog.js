const mongoose = require('mongoose');

/**
 * Audit and idempotency ledger for every payment due reminder attempt.
 *
 * The unique compound index on `(targetKey, stageKey)` guarantees at the
 * database level that no scheduled reminder stage can ever be sent twice
 * for the same payment or installment — even across concurrent executions,
 * server restarts, or notification retries.
 */
const paymentReminderLogSchema = new mongoose.Schema(
  {
    targetType: { type: String, enum: ['enrollment', 'installment', 'upgrade'], required: true },
    targetKey: { type: String, required: true, index: true },

    notificationCategory: {
      type: String,
      enum: ['payment_reminder', 'package_upgrade'],
      default: 'payment_reminder',
      index: true,
    },
    packageTier: { type: String, default: '', index: true },
    paymentSource: { type: String, default: '' },
    paymentReference: { type: String, default: '' },

    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    enrollmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Enrollment', default: null, index: true },
    installmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'PaymentInstallment', default: null, index: true },
    courseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', default: null },
    packageIdentifier: { type: String, default: '', trim: true },
    courseOrPackageName: { type: String, default: '', trim: true },

    stageKey: { type: String, required: true, trim: true },
    stageLabel: { type: String, default: '', trim: true },
    templateKey: { type: String, default: '', trim: true },
    isManual: { type: Boolean, default: false },
    triggerSource: {
      type: String,
      enum: ['scheduler', 'catchup', 'manual', 'external_cron', 'retry', 'test'],
      default: 'scheduler',
    },

    amount: { type: Number, default: 0 },
    outstandingAmount: { type: Number, default: 0 },
    dueDate: { type: Date, default: null },

    title: { type: String, default: '' },
    message: { type: String, default: '' },
    notificationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Notification', default: null },

    emailStatus: { type: String, enum: ['not_requested', 'sent', 'failed'], default: 'not_requested' },
    emailFailureReason: { type: String, default: '' },

    scheduledFor: { type: Date, required: true, index: true },
    sentAt: { type: Date, default: null, index: true },
    deliveryStatus: {
      type: String,
      enum: ['processing', 'sent', 'failed', 'skipped'],
      default: 'processing',
      index: true,
    },
    failureReason: { type: String, default: '' },
    retryCount: { type: Number, default: 0 },
    lastRetryAt: { type: Date, default: null },

    paymentCompletedAfterReminder: { type: Boolean, default: false, index: true },
    paymentCompletedAt: { type: Date, default: null },

    triggeredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

paymentReminderLogSchema.index({ targetKey: 1, stageKey: 1 }, { unique: true });
paymentReminderLogSchema.index({ studentId: 1, createdAt: -1 });
paymentReminderLogSchema.index({ enrollmentId: 1, deliveryStatus: 1 });

paymentReminderLogSchema.set('toJSON', {
  transform(_doc, ret) {
    ret.id = ret._id;
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model('PaymentReminderLog', paymentReminderLogSchema);
