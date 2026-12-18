const crypto = require('crypto');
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
    sequenceNumber: { type: Number, index: true },
    internalTicketId: { type: String, unique: true, sparse: true, index: true },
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

let ticketNumberingMutex = Promise.resolve();

function formatDisplayTicketId(seq) {
  const num = Math.max(1, Number(seq) || 1);
  return `AA-TKT-${String(num).padStart(4, '0')}`;
}

function generateInternalTicketId() {
  return `TKT-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
}

/**
 * Serializes ticket numbering/deletion operations in-process to prevent
 * concurrent race conditions or duplicate sequential display numbers.
 */
supportTicketSchema.statics.withTicketNumberingLock = async function (taskFn) {
  const previous = ticketNumberingMutex;
  let release;
  ticketNumberingMutex = new Promise((resolve) => {
    release = resolve;
  });

  await previous;
  try {
    return await taskFn();
  } finally {
    release();
  }
};

/**
 * Runs a unit of work inside a MongoDB transaction when supported,
 * gracefully falling back to direct execution on standalone instances.
 */
supportTicketSchema.statics.runInTicketTransaction = async function (workFn) {
  const session = await mongoose.startSession();
  try {
    let result;
    try {
      await session.withTransaction(async () => {
        result = await workFn(session);
      });
      return result;
    } catch (err) {
      const msg = String(err?.message || '');
      const isTxUnsupported =
        err?.code === 20 ||
        /Transaction numbers are only allowed on a replica set/i.test(msg) ||
        /does not support transactions/i.test(msg);
      if (!isTxUnsupported) {
        throw err;
      }
      return await workFn(null);
    }
  } finally {
    await session.endSession();
  }
};

supportTicketSchema.statics.formatDisplayTicketId = formatDisplayTicketId;
supportTicketSchema.statics.generateInternalTicketId = generateInternalTicketId;

/**
 * Atomically renumbers all remaining tickets in ascending creation order
 * (createdAt ASC, _id ASC) starting at AA-TKT-0001 without gaps.
 * Uses a two-phase bulkWrite with timestamps:false so createdAt/updatedAt,
 * replies, attachments, and histories remain completely unchanged.
 */
supportTicketSchema.statics.renumberSequentialTickets = async function ({ session = null } = {}) {
  const query = this.find({}, { _id: 1, ticketId: 1, sequenceNumber: 1, internalTicketId: 1, createdAt: 1 })
    .sort({ createdAt: 1, _id: 1 });
  if (session) query.session(session);
  const docs = await query.lean();

  if (docs.length === 0) {
    return { totalRemaining: 0, updatedCount: 0, changes: [] };
  }

  const usedInternalIds = new Set(
    docs.map((d) => String(d.internalTicketId || '').trim()).filter(Boolean)
  );

  const phase1Ops = [];
  const phase2Ops = [];
  const changes = [];

  docs.forEach((doc, index) => {
    const seq = index + 1;
    const expectedTicketId = formatDisplayTicketId(seq);

    let internalId = String(doc.internalTicketId || '').trim();
    if (!internalId) {
      const legacyCode = String(doc.ticketId || '').trim();
      if (legacyCode && !legacyCode.startsWith('__RENUMBER__') && !usedInternalIds.has(legacyCode)) {
        internalId = legacyCode;
      } else {
        do {
          internalId = generateInternalTicketId();
        } while (usedInternalIds.has(internalId));
      }
      usedInternalIds.add(internalId);
    }

    const ticketIdChanged = doc.ticketId !== expectedTicketId;
    const seqChanged = doc.sequenceNumber !== seq;
    const internalMissing = !doc.internalTicketId;

    if (!ticketIdChanged && !seqChanged && !internalMissing) {
      return;
    }

    if (ticketIdChanged) {
      phase1Ops.push({
        updateOne: {
          filter: { _id: doc._id },
          update: {
            $set: {
              ticketId: `__RENUMBER__${String(doc._id)}`,
              sequenceNumber: -seq,
              internalTicketId: internalId,
            },
          },
        },
      });
    }

    phase2Ops.push({
      updateOne: {
        filter: { _id: doc._id },
        update: {
          $set: {
            ticketId: expectedTicketId,
            sequenceNumber: seq,
            internalTicketId: internalId,
          },
        },
      },
    });

    changes.push({
      _id: String(doc._id),
      internalTicketId: internalId,
      previousTicketId: doc.ticketId,
      newTicketId: expectedTicketId,
      sequenceNumber: seq,
    });
  });

  if (phase1Ops.length > 0) {
    await this.bulkWrite(phase1Ops, { session: session || undefined, timestamps: false, ordered: false });
  }
  if (phase2Ops.length > 0) {
    await this.bulkWrite(phase2Ops, { session: session || undefined, timestamps: false, ordered: false });
  }

  return {
    totalRemaining: docs.length,
    updatedCount: changes.length,
    changes,
  };
};

/**
 * Backfills missing internalTicketId values and ensures gap-free sequential numbering.
 */
supportTicketSchema.statics.reconcileSequentialNumbering = async function () {
  return this.withTicketNumberingLock(() =>
    this.runInTicketTransaction((session) => this.renumberSequentialTickets({ session }))
  );
};

/**
 * Ensures current tickets have no gaps, then allocates the next sequential
 * display number (AA-TKT-0001+) and an immutable internalTicketId.
 */
supportTicketSchema.statics.allocateNextTicketIdentity = async function ({ session = null } = {}) {
  const reconciliation = await this.renumberSequentialTickets({ session });
  const nextSeq = reconciliation.totalRemaining + 1;
  return {
    sequenceNumber: nextSeq,
    ticketId: formatDisplayTicketId(nextSeq),
    internalTicketId: generateInternalTicketId(),
    reconciledCount: reconciliation.updatedCount,
  };
};

/**
 * Generates the next sequential display ticket ID: AA-TKT-0001, AA-TKT-0002, etc.
 */
supportTicketSchema.statics.generateTicketId = async function () {
  const docs = await this.find({}, { _id: 1 }).lean();
  return formatDisplayTicketId(docs.length + 1);
};

supportTicketSchema.statics.TECHNOLOGIES = TECHNOLOGIES;
supportTicketSchema.statics.STATUSES = STATUSES;
supportTicketSchema.statics.PRIORITIES = PRIORITIES;

module.exports = mongoose.model('SupportTicket', supportTicketSchema);

