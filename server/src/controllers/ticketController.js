const SupportTicket = require('../models/SupportTicket');
const TicketNotification = require('../models/TicketNotification');
const User = require('../models/User');
const {
  sendNewTicketAdminNotification,
  sendAdminReplyNotification,
  sendStatusUpdateNotification,
  retryFailedTicketNotifications,
  STATUS_LABELS,
} = require('../services/ticketEmailService');
const { notifyAdmins, notifyUser } = require('../services/notificationService');
const activity = require('../services/activityService');

const GOOGLE_DRIVE_REGEX = /https?:\/\/(drive|docs)\.google\.com\/[^\s]+/i;

const PRIORITY_LABELS = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
};

const escapeRegex = (val) => String(val || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Strips internal admin-only fields before returning a ticket to a learner. */
function sanitizeTicketForStudent(doc) {
  if (!doc) return doc;
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  delete obj.internalRemarks;
  delete obj.editHistory;
  return obj;
}

function formatUserLabel(user) {
  if (!user) return 'Unassigned';
  return user.email ? `${user.name} (${user.email})` : user.name || 'Unassigned';
}

/**
 * Resolves a ticket by MongoDB _id, current sequential display code (ticketId),
 * or immutable internalTicketId fallback.
 */
async function findTicketByIdentifier(targetId, { select = null, populate = null, lean = false, session = null } = {}) {
  const normalized = String(targetId || '').trim();
  if (!normalized) return null;

  const isObjectId = /^[0-9a-fA-F]{24}$/.test(normalized);
  const runQuery = async (filter) => {
    let q = SupportTicket.findOne(filter);
    if (session) q = q.session(session);
    if (select) q = q.select(select);
    if (populate) q = q.populate(populate);
    if (lean) q = q.lean();
    return q;
  };

  if (isObjectId) {
    return runQuery({ _id: normalized });
  }

  const byDisplayCode = await runQuery({ ticketId: normalized });
  if (byDisplayCode) return byDisplayCode;

  return runQuery({ internalTicketId: normalized });
}

/**
 * Computes synchronized ticket counts across all statuses.
 */
async function computeTicketStats(session = null) {
  let pipeline = SupportTicket.aggregate([
    {
      $group: {
        _id: '$status',
        count: { $sum: 1 },
      },
    },
  ]);
  if (session) pipeline = pipeline.session(session);
  const counts = await pipeline;

  const stats = {
    total: 0,
    open: 0,
    under_review: 0,
    awaiting_student_response: 0,
    resolved: 0,
    closed: 0,
  };

  counts.forEach((item) => {
    if (stats[item._id] !== undefined) {
      stats[item._id] = item.count;
    }
    stats.total += item.count;
  });

  return stats;
}

/* ------------------------------------------------------------- STUDENT APIs */

/**
 * POST /api/tickets
 * Student raises a new ticket.
 */
async function createTicket(req, res, next) {
  try {
    const { technology, issueDescription, proofDriveLink, issueTitle = '', priority = 'medium', clientRequestId = '' } = req.body || {};

    // Idempotency guard for repeated / retried submissions of the same clientRequestId
    const cleanReqId = String(clientRequestId || '').trim().slice(0, 120);
      if (cleanReqId) {
        const existing = await SupportTicket.findOne({ studentId: req.user._id, clientRequestId: cleanReqId });
        if (existing) {
          return res.status(200).json({
            success: true,
            duplicatePrevented: true,
            message: `Support ticket ${existing.ticketId} created successfully.`,
            ticket: sanitizeTicketForStudent(existing),
          });
        }
      }

    // Validation
    if (!technology || !SupportTicket.TECHNOLOGIES.includes(technology)) {
      return res.status(400).json({
        error: `Please select a valid technology: ${SupportTicket.TECHNOLOGIES.join(', ')}`,
      });
    }

    const cleanDesc = String(issueDescription || '').trim();
    if (!cleanDesc || cleanDesc.length < 10) {
      return res.status(400).json({
        error: 'Please describe your issue in detail (at least 10 characters).',
      });
    }

    const cleanLink = proofDriveLink === null || proofDriveLink === undefined ? '' : String(proofDriveLink).trim();
    if (cleanLink && !GOOGLE_DRIVE_REGEX.test(cleanLink)) {
      return res.status(400).json({
        error: 'Please provide a valid Google Drive or Google Docs URL for the proof.',
      });
    }

    const cleanPriority = SupportTicket.PRIORITIES.includes(String(priority).toLowerCase())
      ? String(priority).toLowerCase()
      : 'medium';

    const creationOutcome = await SupportTicket.withTicketNumberingLock(() =>
      SupportTicket.runInTicketTransaction(async (session) => {
        if (cleanReqId) {
          const existingQuery = SupportTicket.findOne({ studentId: req.user._id, clientRequestId: cleanReqId });
          if (session) existingQuery.session(session);
          const existing = await existingQuery;
          if (existing) {
            return { duplicatePrevented: true, ticket: existing };
          }
        }

        const identity = await SupportTicket.allocateNextTicketIdentity({ session });
        const now = new Date();
        const doc = new SupportTicket({
          ticketId: identity.ticketId,
          sequenceNumber: identity.sequenceNumber,
          internalTicketId: identity.internalTicketId,
          studentId: req.user._id,
          studentName: req.user.name,
          studentEmail: req.user.email,
          studentPhone: String(req.user.phone || '').trim(),
          technology,
          issueTitle: String(issueTitle || '').trim().slice(0, 180),
          issueDescription: cleanDesc,
          proofDriveLink: cleanLink,
          priority: cleanPriority,
          status: 'open',
          clientRequestId: cleanReqId,
          lastActivityAt: now,
          messages: [
            {
              senderId: req.user._id,
              senderRole: 'student',
              senderName: req.user.name,
              message: cleanDesc,
              createdAt: now,
            },
          ],
          statusHistory: [
            {
              status: 'open',
              changedBy: req.user._id,
              changerName: req.user.name,
              note: 'Ticket opened by student',
              changedAt: now,
            },
          ],
        });

        try {
          await doc.save({ session: session || undefined });
          return { duplicatePrevented: false, ticket: doc };
        } catch (saveErr) {
          if (saveErr && saveErr.code === 11000 && cleanReqId && saveErr.keyPattern?.clientRequestId) {
            const existingQuery = SupportTicket.findOne({ studentId: req.user._id, clientRequestId: cleanReqId });
            if (session) existingQuery.session(session);
            const existing = await existingQuery;
            if (existing) {
              return { duplicatePrevented: true, ticket: existing };
            }
          }
          throw saveErr;
        }
      })
    );

    const ticket = creationOutcome.ticket;
    if (creationOutcome.duplicatePrevented) {
      return res.status(200).json({
        success: true,
        duplicatePrevented: true,
        message: `Support ticket ${ticket.ticketId} created successfully.`,
        ticket: sanitizeTicketForStudent(ticket),
      });
    }

    const ticketId = ticket.ticketId;

    // Send admin support emails & real-time bell notifications ONLY after ticket is persisted
    sendNewTicketAdminNotification(ticket).catch((err) =>
      console.error('[TicketEmail] Failed to send new ticket admin email:', err.message)
    );

    notifyAdmins({
      type: 'support_ticket',
      title: `New Ticket: ${ticket.ticketId}`,
      message: `${req.user.name} submitted a ticket for ${ticket.technology}: "${cleanDesc.slice(0, 80)}${cleanDesc.length > 80 ? '...' : ''}"`,
      link: `/admin/tickets/${ticket._id}`,
    }).catch((err) => console.error('[TicketNotify] Failed to notify admins:', err.message));

    await activity.log(req, {
      category: 'support',
      action: 'ticket.created',
      actorType: 'learner',
      activityGroup: 'learner',
      summary: `Submitted support ticket ${ticket.ticketId} (${ticket.technology})`,
      entityType: 'ticket',
      entityId: ticket._id,
    });

    res.status(201).json({
      success: true,
      message: `Support ticket ${ticketId} created successfully.`,
      ticket: sanitizeTicketForStudent(ticket),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/tickets/my-tickets
 * Student gets their own tickets.
 */
async function getMyTickets(req, res, next) {
  try {
    const { status, search } = req.query || {};
    const filter = { studentId: req.user._id };

    if (status && status !== 'all' && SupportTicket.STATUSES.includes(status)) {
      filter.status = status;
    }

    if (search && String(search).trim()) {
      const pattern = new RegExp(escapeRegex(String(search).trim()), 'i');
      filter.$or = [
        { ticketId: pattern },
        { internalTicketId: pattern },
        { technology: pattern },
        { issueDescription: pattern },
      ];
    }

    const tickets = await SupportTicket.find(filter)
      .sort({ lastActivityAt: -1, createdAt: -1 })
      .lean();

    res.json({
      success: true,
      count: tickets.length,
      tickets: tickets.map(sanitizeTicketForStudent),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/tickets/:id
 * Retrieve details of a single ticket (student or admin).
 */
async function getTicketById(req, res, next) {
  try {
    const targetId = req.params.ticketId || req.params.id;
    if (!targetId) {
      return res.status(400).json({ error: 'Ticket ID is required' });
    }
    const ticket = await findTicketByIdentifier(targetId, {
      populate: { path: 'assignedAdminId', select: 'name email role adminRole' },
      lean: true,
    });

    if (!ticket) {
      return res.status(404).json({ error: 'Ticket not found' });
    }

    // Authorization: student can only view their own ticket; admin can view all
    if (req.user.role !== 'admin' && String(ticket.studentId) !== String(req.user._id)) {
      return res.status(403).json({ error: 'You are not authorized to view this ticket.' });
    }

    let emailNotifications = [];
    if (req.user.role === 'admin') {
      emailNotifications = await TicketNotification.find({ ticketObjectId: ticket._id })
        .sort({ createdAt: -1 })
        .lean();
    }

    const ticketPayload =
      req.user.role === 'admin'
        ? { ...ticket, emailNotifications }
        : sanitizeTicketForStudent(ticket);

    res.json({
      success: true,
      ticket: ticketPayload,
      ...(req.user.role === 'admin' ? { emailNotifications } : {}),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/tickets/:id/reply
 * Student replies to an existing ticket.
 */
async function studentReply(req, res, next) {
  try {
    const targetId = req.params.ticketId || req.params.id;
    const { message } = req.body || {};

    const cleanMsg = String(message || '').trim();
    if (!cleanMsg || cleanMsg.length < 2) {
      return res.status(400).json({ error: 'Please enter a valid reply message.' });
    }

    const ticket = await findTicketByIdentifier(targetId);
    if (!ticket) {
      return res.status(404).json({ error: 'Ticket not found' });
    }

    if (String(ticket.studentId) !== String(req.user._id)) {
      return res.status(403).json({ error: 'You are not authorized to reply to this ticket.' });
    }

    const reply = {
      senderId: req.user._id,
      senderRole: 'student',
      senderName: req.user.name,
      message: cleanMsg,
      createdAt: new Date(),
    };

    ticket.messages.push(reply);
    ticket.lastActivityAt = new Date();

    // If ticket was awaiting student response, switch back to under review
    if (ticket.status === 'awaiting_student_response') {
      ticket.status = 'under_review';
      ticket.statusHistory.push({
        status: 'under_review',
        changedBy: req.user._id,
        changerName: req.user.name,
        note: 'Student replied; status resumed to Under Review',
        changedAt: new Date(),
      });
    }

    await ticket.save();

    notifyAdmins({
      type: 'support_ticket',
      title: `Student Replied: ${ticket.ticketId}`,
      message: `${req.user.name} replied on ticket ${ticket.ticketId}: "${cleanMsg.slice(0, 80)}"`,
      link: `/admin/tickets/${ticket._id}`,
    }).catch((err) => console.error('[TicketNotify] Failed to notify admins of reply:', err.message));

    await activity.log(req, {
      category: 'support',
      action: 'ticket.replied',
      actorType: 'learner',
      activityGroup: 'learner',
      summary: `Replied on support ticket ${ticket.ticketId}`,
      entityType: 'ticket',
      entityId: ticket._id,
    });

    res.json({
      success: true,
      message: 'Reply sent successfully.',
      ticket: sanitizeTicketForStudent(ticket),
    });
  } catch (err) {
    next(err);
  }
}

/* --------------------------------------------------------------- ADMIN APIs */

/**
 * GET /api/admin/tickets
 * Admin lists tickets with search, filters and pagination.
 */
async function listAdminTickets(req, res, next) {
  try {
    const { status, technology, priority, search, from, to, page = 1, limit = 50 } = req.query || {};
    const filter = {};

    if (status && status !== 'all' && SupportTicket.STATUSES.includes(status)) {
      filter.status = status;
    }

    if (technology && technology !== 'all' && SupportTicket.TECHNOLOGIES.includes(technology)) {
      filter.technology = technology;
    }

    if (priority && priority !== 'all' && SupportTicket.PRIORITIES.includes(priority)) {
      filter.priority = priority;
    }

    if (from || to) {
      const range = {};
      if (from) {
        const start = new Date(from);
        if (!Number.isNaN(start.getTime())) range.$gte = start;
      }
      if (to) {
        const end = new Date(to);
        if (!Number.isNaN(end.getTime())) {
          end.setHours(23, 59, 59, 999);
          range.$lte = end;
        }
      }
      if (Object.keys(range).length) {
        filter.createdAt = range;
      }
    }

    if (search && String(search).trim()) {
      const pattern = new RegExp(escapeRegex(String(search).trim()), 'i');
      filter.$or = [
        { ticketId: pattern },
        { internalTicketId: pattern },
        { studentName: pattern },
        { studentEmail: pattern },
        { technology: pattern },
        { issueTitle: pattern },
        { issueDescription: pattern },
      ];
    }

    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
    const total = await SupportTicket.countDocuments(filter);
    const totalPages = Math.max(1, Math.ceil(total / safeLimit));
    const safePage = Math.min(Math.max(1, Number(page) || 1), totalPages);
    const skip = (safePage - 1) * safeLimit;

    const [tickets, stats] = await Promise.all([
      SupportTicket.find(filter)
        .populate('assignedAdminId', 'name email adminRole')
        .sort({ lastActivityAt: -1, createdAt: -1 })
        .skip(skip)
        .limit(safeLimit)
        .lean(),
      computeTicketStats(),
    ]);

    res.json({
      success: true,
      total,
      page: safePage,
      totalPages,
      limit: safeLimit,
      stats,
      tickets,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/admin/tickets/assignees
 * Lists active support/admin staff available for ticket assignment.
 */
async function listTicketAssignees(req, res, next) {
  try {
    const assignees = await User.find({ role: 'admin', status: { $ne: 'deleted' } })
      .select('name email adminRole')
      .sort({ name: 1 })
      .lean();
    res.json({ success: true, assignees });
  } catch (err) {
    next(err);
  }
}

/**
 * PUT/PATCH /api/admin/tickets/:ticketId
 * Admin edits ticket fields (title, description, category, priority, status, assignee, remarks, proof link)
 * while preserving ticketId, original learner identity/ownership, and full audit history.
 */
async function updateTicket(req, res, next) {
  try {
    if (req.user?.role !== 'admin') {
      return res.status(403).json({ error: 'Only authorized admins can edit tickets.' });
    }

    const targetId = req.params.ticketId || req.params.id;
    const ticket = await findTicketByIdentifier(targetId, {
      populate: { path: 'assignedAdminId', select: 'name email' },
    });
    if (!ticket) {
      return res.status(404).json({ error: 'Ticket not found' });
    }

    const body = req.body || {};
    const now = new Date();
    const auditEntries = [];
    const recordChange = (field, fieldLabel, previousValue, newValue) => {
      auditEntries.push({
        field,
        fieldLabel,
        previousValue: String(previousValue ?? ''),
        newValue: String(newValue ?? ''),
        editedBy: req.user._id,
        editorName: req.user.name,
        editedAt: now,
      });
    };

    if (body.issueTitle !== undefined) {
      const nextTitle = String(body.issueTitle || '').trim().slice(0, 180);
      const prevTitle = String(ticket.issueTitle || '').trim();
      if (nextTitle !== prevTitle) {
        recordChange('issueTitle', 'Ticket Title', prevTitle || '—', nextTitle || '—');
        ticket.issueTitle = nextTitle;
      }
    }

    if (body.issueDescription !== undefined) {
      const nextDesc = String(body.issueDescription || '').trim();
      if (!nextDesc || nextDesc.length < 10) {
        return res.status(400).json({ error: 'Issue description must be at least 10 characters.' });
      }
      const prevDesc = String(ticket.issueDescription || '').trim();
      if (nextDesc !== prevDesc) {
        recordChange('issueDescription', 'Issue Description', prevDesc, nextDesc);
        ticket.issueDescription = nextDesc;
      }
    }

    if (body.technology !== undefined) {
      const nextTech = String(body.technology || '').trim();
      if (!SupportTicket.TECHNOLOGIES.includes(nextTech)) {
        return res.status(400).json({
          error: `Please select a valid technology: ${SupportTicket.TECHNOLOGIES.join(', ')}`,
        });
      }
      if (nextTech !== ticket.technology) {
        recordChange('technology', 'Technology / Category', ticket.technology, nextTech);
        ticket.technology = nextTech;
      }
    }

    if (body.priority !== undefined) {
      const nextPriority = String(body.priority || '').trim().toLowerCase();
      if (!SupportTicket.PRIORITIES.includes(nextPriority)) {
        return res.status(400).json({
          error: `Invalid priority. Choose one of: ${SupportTicket.PRIORITIES.join(', ')}`,
        });
      }
      if (nextPriority !== ticket.priority) {
        recordChange(
          'priority',
          'Priority',
          PRIORITY_LABELS[ticket.priority] || ticket.priority,
          PRIORITY_LABELS[nextPriority] || nextPriority
        );
        ticket.priority = nextPriority;
      }
    }

    if (body.proofDriveLink !== undefined) {
      const nextLink = body.proofDriveLink === null ? '' : String(body.proofDriveLink).trim();
      if (nextLink && !GOOGLE_DRIVE_REGEX.test(nextLink)) {
        return res.status(400).json({ error: 'Please provide a valid Google Drive or Google Docs URL.' });
      }
      const prevLink = String(ticket.proofDriveLink || '').trim();
      if (nextLink !== prevLink) {
        recordChange('proofDriveLink', 'Proof Link', prevLink || 'None', nextLink || 'None');
        ticket.proofDriveLink = nextLink;
      }
    }

    if (body.internalRemarks !== undefined) {
      const nextRemarks = body.internalRemarks === null ? '' : String(body.internalRemarks).trim().slice(0, 2000);
      const prevRemarks = String(ticket.internalRemarks || '').trim();
      if (nextRemarks !== prevRemarks) {
        recordChange('internalRemarks', 'Internal Admin Remarks', prevRemarks || 'None', nextRemarks || 'None');
        ticket.internalRemarks = nextRemarks;
      }
    }

    if (body.assignedAdminId !== undefined) {
      const rawAssigneeId = body.assignedAdminId === null ? '' : String(body.assignedAdminId).trim();
      const prevAssigneeObj =
        ticket.assignedAdminId && typeof ticket.assignedAdminId === 'object' ? ticket.assignedAdminId : null;
      const prevAssigneeId = prevAssigneeObj ? String(prevAssigneeObj._id) : ticket.assignedAdminId ? String(ticket.assignedAdminId) : '';

      if (rawAssigneeId !== prevAssigneeId) {
        if (!rawAssigneeId) {
          recordChange('assignedAdminId', 'Assigned Support Member', formatUserLabel(prevAssigneeObj), 'Unassigned');
          ticket.assignedAdminId = undefined;
        } else {
          if (!/^[0-9a-fA-F]{24}$/.test(rawAssigneeId)) {
            return res.status(400).json({ error: 'Invalid support team member identifier.' });
          }
          const assignee = await User.findOne({ _id: rawAssigneeId, role: 'admin', status: { $ne: 'deleted' } })
            .select('name email')
            .lean();
          if (!assignee) {
            return res.status(400).json({ error: 'Selected support team member is not an active admin account.' });
          }
          recordChange(
            'assignedAdminId',
            'Assigned Support Member',
            formatUserLabel(prevAssigneeObj),
            formatUserLabel(assignee)
          );
          ticket.assignedAdminId = assignee._id;
        }
      }
    }

    const prevStatus = ticket.status;
    let statusChanged = false;
    if (body.status !== undefined) {
      const nextStatus = String(body.status || '').trim();
      if (!SupportTicket.STATUSES.includes(nextStatus)) {
        return res.status(400).json({
          error: `Invalid status. Choose one of: ${SupportTicket.STATUSES.join(', ')}`,
        });
      }
      if (nextStatus !== prevStatus) {
        statusChanged = true;
        recordChange(
          'status',
          'Status',
          STATUS_LABELS[prevStatus] || prevStatus,
          STATUS_LABELS[nextStatus] || nextStatus
        );
        ticket.status = nextStatus;
        ticket.statusHistory.push({
          status: nextStatus,
          changedBy: req.user._id,
          changerName: req.user.name,
          note:
            String(body.statusNote || '').trim() ||
            `Status updated from ${STATUS_LABELS[prevStatus] || prevStatus} to ${STATUS_LABELS[nextStatus] || nextStatus}`,
          changedAt: now,
        });
      }
    }

    let emailNotification = { attempted: false };
    if (auditEntries.length > 0) {
      ticket.editHistory.push(...auditEntries);
      ticket.lastActivityAt = now;
      await ticket.save();

      await activity.log(req, {
        category: 'support',
        action: 'ticket.updated',
        actorType: 'admin',
        activityGroup: 'admin',
        summary: `Updated ticket ${ticket.ticketId}: ${auditEntries.map((e) => e.fieldLabel).join(', ')}`,
        entityType: 'ticket',
        entityId: ticket._id,
      });

      if (statusChanged) {
        const statusNote = String(body.statusNote || '').trim();
        try {
          emailNotification = await sendStatusUpdateNotification(ticket, ticket.status, statusNote, {
            prevStatus,
            idempotencyKey: body.clientRequestId ? `edit-status:${body.clientRequestId}` : '',
          });
        } catch (emailErr) {
          console.error('[TicketEmail] Failed to send status update email:', emailErr.message);
          emailNotification = { attempted: true, sent: false, error: emailErr?.message || 'Email delivery failed' };
        }
        notifyUser(ticket.studentId, {
          type: 'support_ticket',
          title: `Ticket Status Updated: ${STATUS_LABELS[ticket.status] || ticket.status}`,
          message: `Your ticket ${ticket.ticketId} status has been updated to "${STATUS_LABELS[ticket.status] || ticket.status}".`,
          link: `/my-tickets/${ticket._id}`,
        }).catch((err) => console.error('[TicketNotify] Failed to notify student of status:', err.message));
      }
    }

    const [updatedTicket, emailNotifications] = await Promise.all([
      SupportTicket.findById(ticket._id).populate('assignedAdminId', 'name email role adminRole').lean(),
      TicketNotification.find({ ticketObjectId: ticket._id }).sort({ createdAt: -1 }).lean(),
    ]);

    res.json({
      success: true,
      unchanged: auditEntries.length === 0,
      changedFields: auditEntries.map((e) => e.field),
      message: auditEntries.length === 0 ? 'No changes detected.' : `Ticket ${ticket.ticketId} updated successfully.`,
      emailNotification,
      ticket: { ...updatedTicket, emailNotifications },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/admin/tickets/stats
 * Admin dashboard summary statistics.
 */
async function getAdminTicketStats(req, res, next) {
  try {
    const stats = await computeTicketStats();
    res.json({ success: true, stats });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /api/admin/tickets/:id/status
 * Admin updates ticket status.
 */
async function updateTicketStatus(req, res, next) {
  try {
    const targetId = req.params.ticketId || req.params.id;
    const { status, note, clientRequestId = '' } = req.body || {};

    if (!status || !SupportTicket.STATUSES.includes(status)) {
      return res.status(400).json({
        error: `Invalid status. Choose one of: ${SupportTicket.STATUSES.join(', ')}`,
      });
    }

    const ticket = await findTicketByIdentifier(targetId);
    if (!ticket) {
      return res.status(404).json({ error: 'Ticket not found' });
    }

    const prevStatus = ticket.status;
    if (status === prevStatus) {
      const [populatedTicket, emailNotifications] = await Promise.all([
        SupportTicket.findById(ticket._id).populate('assignedAdminId', 'name email role adminRole').lean(),
        TicketNotification.find({ ticketObjectId: ticket._id }).sort({ createdAt: -1 }).lean(),
      ]);
      return res.json({
        success: true,
        unchanged: true,
        message: `Ticket status is already ${STATUS_LABELS[status] || status}.`,
        emailNotification: { attempted: false, skippedUnchanged: true, sent: false },
        ticket: { ...populatedTicket, emailNotifications },
      });
    }

    const now = new Date();
    ticket.editHistory.push({
      field: 'status',
      fieldLabel: 'Status',
      previousValue: STATUS_LABELS[prevStatus] || prevStatus,
      newValue: STATUS_LABELS[status] || status,
      editedBy: req.user._id,
      editorName: req.user.name,
      editedAt: now,
    });
    ticket.status = status;
    ticket.assignedAdminId = req.user._id;
    ticket.lastActivityAt = now;

    ticket.statusHistory.push({
      status,
      changedBy: req.user._id,
      changerName: req.user.name,
      note: note || `Status updated from ${STATUS_LABELS[prevStatus] || prevStatus} to ${STATUS_LABELS[status] || status}`,
      changedAt: now,
    });

    await ticket.save();

    await activity.log(req, {
      category: 'support',
      action: 'ticket.status_updated',
      actorType: 'admin',
      activityGroup: 'admin',
      summary: `Updated ticket ${ticket.ticketId} status from ${STATUS_LABELS[prevStatus] || prevStatus} to ${STATUS_LABELS[status] || status}`,
      entityType: 'ticket',
      entityId: ticket._id,
    });

    // Send email and in-app notification strictly after DB commit without rolling back on mail failure
    let emailNotification = { attempted: true, sent: false };
    try {
      emailNotification = await sendStatusUpdateNotification(ticket, status, note, {
        prevStatus,
        idempotencyKey: clientRequestId ? `status:${String(clientRequestId).trim()}` : '',
      });
    } catch (emailErr) {
      console.error('[TicketEmail] Failed to send status update email:', emailErr.message);
      emailNotification = { attempted: true, sent: false, error: emailErr?.message || 'Email delivery failed' };
    }

    notifyUser(ticket.studentId, {
      type: 'support_ticket',
      title: `Ticket Status Updated: ${STATUS_LABELS[status] || status}`,
      message: `Your ticket ${ticket.ticketId} status has been updated to "${STATUS_LABELS[status] || status}".`,
      link: `/my-tickets/${ticket._id}`,
    }).catch((err) => console.error('[TicketNotify] Failed to notify student of status:', err.message));

    const [populatedTicket, emailNotifications] = await Promise.all([
      SupportTicket.findById(ticket._id).populate('assignedAdminId', 'name email role adminRole').lean(),
      TicketNotification.find({ ticketObjectId: ticket._id }).sort({ createdAt: -1 }).lean(),
    ]);

    res.json({
      success: true,
      unchanged: false,
      message: `Status updated to ${STATUS_LABELS[status] || status}.`,
      emailNotification,
      ticket: { ...populatedTicket, emailNotifications },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/admin/tickets/:id/reply
 * Admin replies to ticket and optionally updates status (sending one consolidated email).
 */
async function adminReply(req, res, next) {
  try {
    const targetId = req.params.ticketId || req.params.id;
    const { message, newStatus, clientRequestId = '' } = req.body || {};

    const cleanMsg = String(message || '').trim();
    if (!cleanMsg || cleanMsg.length < 2) {
      return res.status(400).json({ error: 'Please enter a valid reply message.' });
    }

    if (newStatus && !SupportTicket.STATUSES.includes(newStatus)) {
      return res.status(400).json({
        error: `Invalid status. Choose one of: ${SupportTicket.STATUSES.join(', ')}`,
      });
    }

    const ticket = await findTicketByIdentifier(targetId);
    if (!ticket) {
      return res.status(404).json({ error: 'Ticket not found' });
    }

    const cleanReqId = String(clientRequestId || '').trim().slice(0, 120);
    const now = new Date();
    const prevStatus = ticket.status;
    let statusChanged = false;

    const reply = {
      senderId: req.user._id,
      senderRole: 'admin',
      senderName: req.user.name,
      message: cleanMsg,
      createdAt: now,
    };

    ticket.messages.push(reply);
    ticket.assignedAdminId = req.user._id;
    ticket.lastActivityAt = now;

    if (newStatus && newStatus !== prevStatus) {
      statusChanged = true;
      ticket.editHistory.push({
        field: 'status',
        fieldLabel: 'Status',
        previousValue: STATUS_LABELS[prevStatus] || prevStatus,
        newValue: STATUS_LABELS[newStatus] || newStatus,
        editedBy: req.user._id,
        editorName: req.user.name,
        editedAt: now,
      });
      ticket.status = newStatus;
      ticket.statusHistory.push({
        status: newStatus,
        changedBy: req.user._id,
        changerName: req.user.name,
        note: `Status changed to ${STATUS_LABELS[newStatus] || newStatus} upon reply`,
        changedAt: now,
      });
    }

    await ticket.save();
    const savedMsgId = String(ticket.messages[ticket.messages.length - 1]?._id || '');

    await activity.log(req, {
      category: 'support',
      action: 'ticket.admin_replied',
      actorType: 'admin',
      activityGroup: 'admin',
      summary: statusChanged
        ? `Replied on ${ticket.ticketId} and updated status to ${STATUS_LABELS[newStatus] || newStatus}`
        : `Replied on support ticket ${ticket.ticketId}`,
      entityType: 'ticket',
      entityId: ticket._id,
    });

    // Send ONE consolidated email (reply + status change if status changed) strictly after DB commit
    let emailNotification = { attempted: true, sent: false };
    try {
      emailNotification = await sendAdminReplyNotification(ticket, cleanMsg, req.user.name, {
        prevStatus: statusChanged ? prevStatus : '',
        newStatus: ticket.status,
        idempotencyKey: cleanReqId ? `reply:${cleanReqId}` : savedMsgId ? `reply-msg:${savedMsgId}` : '',
      });
    } catch (emailErr) {
      console.error('[TicketEmail] Failed to send admin reply email:', emailErr.message);
      emailNotification = { attempted: true, sent: false, error: emailErr?.message || 'Email delivery failed' };
    }

    notifyUser(ticket.studentId, {
      type: 'support_ticket',
      title: statusChanged
        ? `Update on Ticket ${ticket.ticketId} (${STATUS_LABELS[ticket.status] || ticket.status})`
        : `Response on Support Ticket ${ticket.ticketId}`,
      message: `${req.user.name} responded: "${cleanMsg.slice(0, 80)}"`,
      link: `/my-tickets/${ticket._id}`,
    }).catch((err) => console.error('[TicketNotify] Failed to notify student of admin reply:', err.message));

    const [populatedTicket, emailNotifications] = await Promise.all([
      SupportTicket.findById(ticket._id).populate('assignedAdminId', 'name email role adminRole').lean(),
      TicketNotification.find({ ticketObjectId: ticket._id }).sort({ createdAt: -1 }).lean(),
    ]);

    res.json({
      success: true,
      message: 'Reply saved successfully.',
      statusChanged,
      emailNotification,
      ticket: { ...populatedTicket, emailNotifications },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/admin/tickets/:ticketId/retry-emails
 * Admin manually retries failed ticket_created notifications for a ticket.
 */
async function retryTicketEmails(req, res, next) {
  try {
    const targetId = req.params.ticketId || req.params.id;
    const ticket = await findTicketByIdentifier(targetId, { lean: true });
    if (!ticket) return res.status(404).json({ error: 'Ticket not found' });

    const retrySummary = await retryFailedTicketNotifications({ ticketObjectId: ticket._id, force: true });
    // Also ensure any missing required recipients are queued cleanly without duplicating already-sent ones
    const sendSummary = await sendNewTicketAdminNotification(ticket);
    const emailNotifications = await TicketNotification.find({ ticketObjectId: ticket._id }).sort({ createdAt: -1 }).lean();

    res.json({ success: true, retrySummary, sendSummary, emailNotifications });
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /api/admin/tickets/:ticketId
 * Permanently deletes a single support ticket (admin-only).
 */
async function deleteTicket(req, res, next) {
  try {
    if (req.user?.role !== 'admin') {
      return res.status(403).json({ error: 'Only authorized admins can delete tickets.' });
    }

    const targetId = String(req.params.ticketId || req.params.id || '').trim();
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(targetId);
    const isTicketCode = /^AA-TKT-\d+$/i.test(targetId);
    const isInternalCode = /^TKT-[0-9A-F]+$/i.test(targetId);
    if (!isObjectId && !isTicketCode && !isInternalCode) {
      return res.status(400).json({ error: 'Invalid ticket ID format.' });
    }

    const outcome = await SupportTicket.withTicketNumberingLock(() =>
      SupportTicket.runInTicketTransaction(async (session) => {
        const existing = await findTicketByIdentifier(targetId, {
          select: '_id ticketId internalTicketId studentEmail technology',
          lean: true,
          session,
        });
        if (!existing) {
          return { notFound: true };
        }

        await Promise.all([
          SupportTicket.deleteOne({ _id: existing._id }, { session: session || undefined }),
          TicketNotification.deleteMany({ ticketObjectId: existing._id }, { session: session || undefined }),
        ]);

        const renumberResult = await SupportTicket.renumberSequentialTickets({ session });
        const stats = await computeTicketStats(session);

        return {
          notFound: false,
          existing,
          renumberResult,
          stats,
        };
      })
    );

    if (outcome.notFound) {
      return res.status(404).json({ error: 'Ticket not found or has already been deleted.' });
    }

    await activity.log(req, {
      category: 'support',
      action: 'ticket.deleted',
      actorType: 'admin',
      activityGroup: 'admin',
      summary: `Deleted support ticket ${outcome.existing.ticketId} (${outcome.existing.technology})`,
      entityType: 'ticket',
      entityId: outcome.existing._id,
    });

    res.json({
      success: true,
      deletedId: String(outcome.existing._id),
      ticketId: outcome.existing.ticketId,
      totalRemaining: outcome.renumberResult.totalRemaining,
      renumberedCount: outcome.renumberResult.updatedCount,
      stats: outcome.stats,
      message: `Ticket ${outcome.existing.ticketId} deleted successfully.`,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/admin/tickets/bulk-delete
 * Permanently deletes multiple selected support tickets (admin-only).
 */
async function bulkDeleteTickets(req, res, next) {
  try {
    if (req.user?.role !== 'admin') {
      return res.status(403).json({ error: 'Only authorized admins can delete tickets.' });
    }

    const rawIds = req.body?.ticketIds;
    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      return res.status(400).json({ error: 'Please select at least one ticket to delete.' });
    }
    if (rawIds.length > 200) {
      return res.status(400).json({ error: 'You can delete at most 200 tickets at once.' });
    }

    const uniqueIds = Array.from(new Set(rawIds.map((id) => String(id || '').trim()).filter(Boolean)));
    if (uniqueIds.length === 0 || uniqueIds.some((id) => !/^[0-9a-fA-F]{24}$/.test(id))) {
      return res.status(400).json({ error: 'One or more ticket IDs are invalid.' });
    }

    const outcome = await SupportTicket.withTicketNumberingLock(() =>
      SupportTicket.runInTicketTransaction(async (session) => {
        const existingQuery = SupportTicket.find({ _id: { $in: uniqueIds } }).select('_id ticketId');
        if (session) existingQuery.session(session);
        const existing = await existingQuery.lean();
        if (!existing.length) {
          return { notFound: true };
        }

        const existingIds = existing.map((t) => t._id);
        const deleteResult = await SupportTicket.deleteMany(
          { _id: { $in: existingIds } },
          { session: session || undefined }
        );
        await TicketNotification.deleteMany(
          { ticketObjectId: { $in: existingIds } },
          { session: session || undefined }
        );

        const renumberResult = await SupportTicket.renumberSequentialTickets({ session });
        const stats = await computeTicketStats(session);

        return {
          notFound: false,
          existing,
          existingIds,
          deletedCount: deleteResult.deletedCount || existing.length,
          renumberResult,
          stats,
        };
      })
    );

    if (outcome.notFound) {
      return res.status(404).json({ error: 'No matching tickets found (they may have already been deleted).' });
    }

    const ticketCodeList = outcome.existing.map((t) => t.ticketId).slice(0, 10).join(', ');
    await activity.log(req, {
      category: 'support',
      action: 'ticket.bulk_deleted',
      actorType: 'admin',
      activityGroup: 'admin',
      summary: `Bulk deleted ${outcome.deletedCount} support ticket(s): ${ticketCodeList}${
        outcome.existing.length > 10 ? '...' : ''
      }`,
      entityType: 'ticket',
    });

    res.json({
      success: true,
      deletedCount: outcome.deletedCount,
      deletedIds: outcome.existingIds.map(String),
      deletedTicketIds: outcome.existing.map((t) => t.ticketId),
      totalRemaining: outcome.renumberResult.totalRemaining,
      renumberedCount: outcome.renumberResult.updatedCount,
      stats: outcome.stats,
      message: `Deleted ${outcome.deletedCount} ticket(s) successfully.`,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  createTicket,
  getMyTickets,
  getTicketById,
  studentReply,
  listAdminTickets,
  listTicketAssignees,
  getAdminTicketStats,
  updateTicket,
  updateTicketStatus,
  adminReply,
  retryTicketEmails,
  deleteTicket,
  bulkDeleteTickets,
};

