const mongoose = require('mongoose');

const TECHNOLOGIES = [
  'Python',
  'SQL',
  'Power BI',
  'Data Analytics',
  'Data Science',
  'Machine Learning',
  'Generative AI',
  'Other',
];

const STATUSES = [
  'open',
  'under_review',
  'awaiting_student_response',
  'resolved',
  'closed',
];

const messageSchema = new mongoose.Schema(
  {
    senderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    senderRole: { type: String, enum: ['student', 'admin'], required: true },
    senderName: { type: String, required: true },
    message: { type: String, required: true, trim: true },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const statusHistorySchema = new mongoose.Schema(
  {
    status: { type: String, enum: STATUSES, required: true },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    changerName: { type: String, default: '' },
    note: { type: String, default: '' },
    changedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const PRIORITIES = ['low', 'medium', 'high', 'urgent'];

const editHistorySchema = new mongoose.Schema(
  {
    field: { type: String, required: true, trim: true },
    fieldLabel: { type: String, required: true, trim: true },
    previousValue: { type: String, default: '' },
    newValue: { type: String, default: '' },
    editedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    editorName: { type: String, required: true, trim: true },
    editedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const supportTicketSchema = new mongoose.Schema(
  {
    ticketId: { type: String, required: true, unique: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    studentName: { type: String, required: true, trim: true },
    studentEmail: { type: String, required: true, trim: true, lowercase: true },
    studentPhone: { type: String, default: '', trim: true },
    technology: { type: String, enum: TECHNOLOGIES, required: true, index: true },
    issueTitle: { type: String, default: '', trim: true },
    issueDescription: { type: String, required: true, trim: true },
    proofDriveLink: { type: String, required: false, default: '', trim: true },
    priority: { type: String, enum: PRIORITIES, default: 'medium', index: true },
    status: { type: String, enum: STATUSES, default: 'open', index: true },
    internalRemarks: { type: String, default: '', trim: true },
    clientRequestId: { type: String, default: '', trim: true },
    assignedAdminId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    messages: { type: [messageSchema], default: [] },
    statusHistory: { type: [statusHistorySchema], default: [] },
    editHistory: { type: [editHistorySchema], default: [] },
    lastActivityAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true }
);

supportTicketSchema.index(
  { studentId: 1, clientRequestId: 1 },
  { unique: true, partialFilterExpression: { clientRequestId: { $gt: '' } } }
);

/**
 * Generates a clean sequential ticket ID: AA-TKT-1001, AA-TKT-1002, etc.
 */
supportTicketSchema.statics.generateTicketId = async function () {
  const existing = await this.find({ ticketId: /^AA-TKT-\d+$/ }, { ticketId: 1 }).lean();
  let maxNum = 1000;
  for (const row of existing) {
    const match = String(row.ticketId || '').match(/^AA-TKT-(\d+)$/);
    if (match) {
      const parsed = parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > maxNum) maxNum = parsed;
    }
  }
  return `AA-TKT-${maxNum + 1}`;
};

supportTicketSchema.statics.TECHNOLOGIES = TECHNOLOGIES;
supportTicketSchema.statics.STATUSES = STATUSES;
supportTicketSchema.statics.PRIORITIES = PRIORITIES;

module.exports = mongoose.model('SupportTicket', supportTicketSchema);

