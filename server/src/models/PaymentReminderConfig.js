const mongoose = require('mongoose');

const DEFAULT_TEMPLATES = {
  before_7: {
    title: 'Upcoming Payment Reminder',
    message:
      'Your next payment of ₹{amount} for {courseName} is due on {dueDate}. Please complete your payment before the due date to maintain uninterrupted access.',
  },
  before_3: {
    title: 'Payment Due in 3 Days',
    message:
      'This is a reminder that your payment of ₹{amount} for {courseName} is due on {dueDate}. Please plan your payment accordingly.',
  },
  before_1: {
    title: 'Payment Due Tomorrow',
    message:
      'Your payment of ₹{amount} for {courseName} is due tomorrow. Please complete your payment on time.',
  },
  on_due: {
    title: 'Payment Due Today',
    message: 'Your payment of ₹{amount} for {courseName} is due today. Please complete your payment.',
  },
  overdue: {
    title: 'Payment Overdue',
    message:
      'Your payment of ₹{amount} for {courseName} was due on {dueDate} and is still pending. Please complete your payment.',
  },
};

const templateEntrySchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    message: { type: String, required: true, trim: true },
  },
  { _id: false }
);

/**
 * Persistent configuration, scheduler run ledger, and distributed lease lock
 * for automated payment due reminders.
 */
const paymentReminderConfigSchema = new mongoose.Schema(
  {
    key: { type: String, unique: true, default: 'default' },
    enabled: { type: Boolean, default: true },
    timezone: { type: String, default: 'Asia/Kolkata', trim: true },
    dailyRunTime: { type: String, default: '09:00', trim: true },

    // Days before dueDate to trigger reminders (e.g. [7, 3, 1]).
    beforeDueDays: { type: [Number], default: () => [7, 3, 1] },
    sendOnDueDate: { type: Boolean, default: true },
    firstOverdueDay: { type: Number, default: 1, min: 1 },
    overdueRepeatDays: { type: Number, default: 3, min: 1 },
    maxOverdueReminders: { type: Number, default: 5, min: 0 },

    // Channel toggles: email is explicitly decoupled from in-app notifications.
    inAppEnabled: { type: Boolean, default: true },
    emailEnabled: { type: Boolean, default: false },

    // Package-specific automation rules (null/empty inherits global schedule)
    packageSettings: {
      basic_lms: {
        enabled: { type: Boolean, default: true },
        beforeDueDays: { type: [Number], default: () => [7, 3, 1] },
        maxOverdueReminders: { type: Number, default: 5, min: 0 },
      },
      partial_lms: {
        enabled: { type: Boolean, default: true },
        beforeDueDays: { type: [Number], default: () => [7, 3, 1] },
        maxOverdueReminders: { type: Number, default: 5, min: 0 },
      },
      full_lms: {
        enabled: { type: Boolean, default: true },
        beforeDueDays: { type: [Number], default: () => [7, 3, 1] },
        maxOverdueReminders: { type: Number, default: 5, min: 0 },
      },
    },

    upgradeTemplates: {
      basic_lms: {
        title: { type: String, default: 'Complete Your Learning Package Upgrade' },
        message: {
          type: String,
          default:
            'You are currently enrolled in the Basic LMS package. Complete your eligible outstanding payment or contact our admissions team to explore upgrading your access to the Full LMS package, including Statistics, Workshop, Data Science and Generative AI.',
        },
      },
      partial_lms: {
        title: { type: String, default: 'Upgrade to Full LMS' },
        message: {
          type: String,
          default:
            'You currently have access to the Partial LMS package. Complete your eligible remaining payment or contact our admissions team to upgrade to Full LMS and unlock Data Science and Generative AI learning resources along with your existing courses.',
        },
      },
    },

    templates: {
      before_7: { type: templateEntrySchema, default: () => ({ ...DEFAULT_TEMPLATES.before_7 }) },
      before_3: { type: templateEntrySchema, default: () => ({ ...DEFAULT_TEMPLATES.before_3 }) },
      before_1: { type: templateEntrySchema, default: () => ({ ...DEFAULT_TEMPLATES.before_1 }) },
      on_due: { type: templateEntrySchema, default: () => ({ ...DEFAULT_TEMPLATES.on_due }) },
      overdue: { type: templateEntrySchema, default: () => ({ ...DEFAULT_TEMPLATES.overdue }) },
    },

    cronSecret: { type: String, default: '' },

    // Scheduler persistence across server restarts / platform sleep
    lastRunDateKey: { type: String, default: '' },
    lastRunAt: { type: Date, default: null },
    lastRunStatus: { type: String, enum: ['idle', 'running', 'completed', 'failed'], default: 'idle' },
    lastRunSummary: { type: mongoose.Schema.Types.Mixed, default: null },

    // Atomic distributed lock for concurrency protection
    lockOwner: { type: String, default: '' },
    lockedUntil: { type: Date, default: null },

    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

const PaymentReminderConfig = mongoose.model('PaymentReminderConfig', paymentReminderConfigSchema);
PaymentReminderConfig.DEFAULT_TEMPLATES = DEFAULT_TEMPLATES;

module.exports = PaymentReminderConfig;
