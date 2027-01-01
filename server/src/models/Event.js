const mongoose = require('mongoose');

/**
 * A scheduled activity students should know about: a webinar, workshop,
 * batch start, placement drive or any other dated programme.
 *
 * Admin-authored through the dashboard; students only ever read these.
 */
const eventSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },

    // Short plain-text blurb for the card.
    summary: { type: String, default: '' },
    // Formatted long copy, sanitised on write like course descriptions.
    descriptionHtml: { type: String, default: '' },

    type: {
      type: String,
      enum: ['webinar', 'workshop', 'program', 'placement', 'other'],
      default: 'webinar',
      index: true,
    },

    startsAt: { type: Date, required: true, index: true },
    // Optional: a one-off talk has no meaningful end time.
    endsAt: { type: Date },

    // Event mode: online | offline | hybrid
    mode: {
      type: String,
      enum: ['online', 'offline', 'hybrid'],
      default: 'online',
    },

    // "Online", "Zoom", a campus name — free text so it suits either.
    location: { type: String, default: '' },
    // Joining link. Shown only once the event is close, see the controller.
    joinUrl: { type: String, default: '' },

    host: { type: String, default: '' },
    // Optional thumbnail or banner image
    thumbnailUrl: { type: String, default: '' },
    // Optional tie to a course, so it can be targeted at that course's students.
    courseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Course' },
    // Explicit Section A audience mode:
    // - 'all': all verified paid learners (default for backwards compatibility)
    // - 'batches': restricted to selected packageIds/targetBatches and/or courseId
    // - 'none': no batch-based Section A audience (e.g. manual Section C selection only)
    audienceMode: {
      type: String,
      enum: ['all', 'batches', 'none'],
      default: 'all',
      index: true,
    },
    // Optional tie to one or more existing learner batches/packages (e.g. ['core-skills', 'full-lms']).
    packageId: { type: mongoose.Schema.Types.ObjectId, ref: 'Package', default: null, index: true },
    targetBatch: { type: String, default: '', trim: true, index: true },
    targetBatchName: { type: String, default: '', trim: true },
    packageIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Package' }],
    targetBatches: { type: [String], default: [], index: true },
    targetBatchNames: { type: [String], default: [] },
    // Optional non-eligible batches selected by admin to receive a separate informational upgrade notice.
    promoPackageIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Package' }],
    promoBatches: { type: [String], default: [], index: true },
    promoBatchNames: { type: [String], default: [] },

    // Section C: Event-scoped manual learner approvals.
    // Approving or revoking here NEVER changes a learner's package, payment status, or other LMS access.
    manuallyApprovedLearners: {
      type: [
        {
          studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
          approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
          approvedByName: { type: String, default: '' },
          approvedByEmail: { type: String, default: '' },
          approvedAt: { type: Date, default: Date.now },
          wasEligibleAtApproval: { type: Boolean, default: false },
        },
      ],
      default: [],
    },
    // Audit trail for manual event approvals and revocations.
    manualApprovalHistory: {
      type: [
        {
          studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
          action: { type: String, enum: ['approved', 'revoked'], required: true },
          actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
          actorName: { type: String, default: '' },
          actorEmail: { type: String, default: '' },
          wasEligible: { type: Boolean, default: false },
          actedAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },

    // Recorded summary of the most recent in-app + email announcement delivery (Group A + Group B tracked separately).
    notificationDelivery: {
      lastSentAt: { type: Date, default: null },
      audienceLabel: { type: String, default: '' },
      targetedCount: { type: Number, default: 0 },
      inAppSent: { type: Number, default: 0 },
      emailSent: { type: Number, default: 0 },
      emailFailed: { type: Number, default: 0 },
      emailError: { type: String, default: '' },
      notifiedUserIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
      announcementLogs: {
        type: [
          {
            studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
            name: { type: String, default: '' },
            email: { type: String, default: '' },
            status: { type: String, enum: ['sent', 'failed', 'skipped'], default: 'sent' },
            sentAt: { type: Date, default: Date.now },
            error: { type: String, default: '' },
          },
        ],
        default: [],
      },
      promoAudienceLabel: { type: String, default: '' },
      promoTargetedCount: { type: Number, default: 0 },
      promoInAppSent: { type: Number, default: 0 },
      promoEmailSent: { type: Number, default: 0 },
      promoEmailFailed: { type: Number, default: 0 },
      promoEmailError: { type: String, default: '' },
      promoNotifiedUserIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
      upgradeLogs: {
        type: [
          {
            studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
            name: { type: String, default: '' },
            email: { type: String, default: '' },
            status: { type: String, enum: ['sent', 'failed', 'skipped'], default: 'sent' },
            sentAt: { type: Date, default: Date.now },
            error: { type: String, default: '' },
          },
        ],
        default: [],
      },
    },

    // Draft events stay out of the student-facing list.
    published: { type: Boolean, default: true, index: true },

    // Optional stable slug & flags for seeded workshops requiring task-gated slot booking.
    slug: { type: String, trim: true, lowercase: true, unique: true, sparse: true },
    isPlacementWorkshop: { type: Boolean, default: false, index: true },
    showInPlacementTab: { type: Boolean, default: false, index: true },
    requiresSlotBooking: { type: Boolean, default: false },

    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

// The student list is always "published, ordered by when it starts".
eventSchema.index({ published: 1, startsAt: 1 });

eventSchema.set('toJSON', {
  transform(_doc, ret) {
    ret.id = ret._id;
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model('Event', eventSchema);
