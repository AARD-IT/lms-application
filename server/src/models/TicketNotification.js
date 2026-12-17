const mongoose = require('mongoose');

const ticketNotificationSchema = new mongoose.Schema(
  {
    ticketId: { type: String, required: true, index: true },
    ticketObjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'SupportTicket' },
    notificationType: {
      type: String,
      enum: ['ticket_created', 'admin_reply', 'student_reply', 'status_updated'],
      required: true,
      index: true,
    },
    recipient: { type: String, required: true, trim: true, lowercase: true },
    recipientRole: { type: String, enum: ['company_support', 'student', 'admin'], default: 'student' },
    subject: { type: String, default: '' },
    deliveryStatus: { type: String, enum: ['pending', 'processing', 'sent', 'failed'], required: true, index: true },
    provider: { type: String, default: '' },
    providerMessageId: { type: String, default: '' },
    idempotencyKey: { type: String, default: '' },
    payloadSnapshot: { type: mongoose.Schema.Types.Mixed, default: null },
    retryCount: { type: Number, default: 0 },
    maxRetries: { type: Number, default: 3 },
    nextRetryAt: { type: Date, default: null },
    lastAttemptAt: { type: Date, default: Date.now },
    sentAt: { type: Date, default: null },
    errorDetails: { type: String, default: '' },
  },
  { timestamps: true }
);

// Guarantees database-level idempotency so ticket_created emails never duplicate per recipient.
ticketNotificationSchema.index(
  { ticketObjectId: 1, notificationType: 1, recipient: 1 },
  { unique: true, partialFilterExpression: { notificationType: 'ticket_created' } }
);

// Prevents duplicate reply/status notifications when retried with the same idempotencyKey.
ticketNotificationSchema.index(
  { ticketObjectId: 1, notificationType: 1, recipient: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $gt: '' } } }
);

module.exports = mongoose.model('TicketNotification', ticketNotificationSchema);

