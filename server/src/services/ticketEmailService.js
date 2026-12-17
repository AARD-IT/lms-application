const mailService = require('./mailService');
const settingsService = require('./settingsService');
const TicketNotification = require('../models/TicketNotification');
const { appUrl } = require('../utils/url');

const TIME_ZONE = process.env.APP_TIMEZONE || 'Asia/Kolkata';

function formatIST(date) {
  if (!date) return '';
  const value = new Date(date);
  if (Number.isNaN(value.getTime())) return '';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: TIME_ZONE,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZoneName: 'short',
  }).format(value);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const STATUS_LABELS = {
  open: 'Open',
  under_review: 'Under Review',
  awaiting_student_response: 'Awaiting Student Response',
  resolved: 'Resolved',
  closed: 'Closed',
};

const STATUS_COLORS = {
  open: '#2563eb',
  under_review: '#d97706',
  awaiting_student_response: '#7c3aed',
  resolved: '#16a34a',
  closed: '#475569',
};

const REQUIRED_SUPPORT_RECIPIENTS = [
  'supportteam@analyticsavenue.in',
  'lavanya.consultant@analyticsavenue.in',
];

const PRIORITY_LABELS = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
};

/** Resolves all configured support notification recipients (always includes required addresses). */
async function resolveSupportNotificationRecipients() {
  const { email } = await settingsService.get();
  const configured = Array.isArray(email?.supportNotificationRecipients) ? email.supportNotificationRecipients : [];
  const envList = String(process.env.SUPPORT_NOTIFICATION_RECIPIENTS || '')
    .split(/[,\n;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const all = [...REQUIRED_SUPPORT_RECIPIENTS, ...envList, ...configured]
    .map((addr) => String(addr || '').trim().toLowerCase())
    .filter((addr) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr));
  return Array.from(new Set(all));
}

/**
 * Base email layout wrapper following Analytics Avenue LMS theme
 */
function wrapHtmlTemplate({ title, heading, badgeText, badgeColor, contentHtml, ctaText, ctaLink, footerNote }) {
  const deepNavy = '#101827';
  const electricBlue = '#4361EE';
  const lightGrey = '#F8FAFC';
  const slateText = '#1E293B';
  const mutedText = '#64748B';

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(title)}</title>
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0;padding:0;background-color:${lightGrey};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${slateText};">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:${lightGrey};padding:30px 15px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" style="max-width:600px;background:#ffffff;border-radius:12px;border:1px solid #E2E8F0;overflow:hidden;box-shadow:0 4px 6px -1px rgba(0,0,0,0.05);" cellspacing="0" cellpadding="0">
          <!-- Header Bar -->
          <tr>
            <td style="background:${deepNavy};padding:24px 30px;border-bottom:3px solid ${electricBlue};">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td>
                    <h2 style="margin:0;color:#ffffff;font-size:20px;font-weight:700;letter-spacing:0.5px;">Analytics Avenue</h2>
                    <p style="margin:4px 0 0 0;color:#94A3B8;font-size:12px;text-transform:uppercase;letter-spacing:1px;">Learner Support Desk</p>
                  </td>
                  ${badgeText ? `
                  <td align="right">
                    <span style="display:inline-block;padding:6px 12px;background:${badgeColor || electricBlue};color:#ffffff;font-size:12px;font-weight:600;border-radius:20px;">
                      ${escapeHtml(badgeText)}
                    </span>
                  </td>` : ''}
                </tr>
              </table>
            </td>
          </tr>

          <!-- Main Body -->
          <tr>
            <td style="padding:32px 30px 24px 30px;">
              <h1 style="margin:0 0 16px 0;font-size:20px;font-weight:700;color:${deepNavy};line-height:1.4;">
                ${escapeHtml(heading)}
              </h1>
              ${contentHtml}

              ${ctaText && ctaLink ? `
              <div style="margin:28px 0 10px 0;text-align:center;">
                <a href="${escapeHtml(ctaLink)}" target="_blank" style="display:inline-block;padding:12px 28px;background:${electricBlue};color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;border-radius:8px;box-shadow:0 2px 4px rgba(67,97,238,0.25);">
                  ${escapeHtml(ctaText)} &rarr;
                </a>
              </div>` : ''}
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background:#F1F5F9;padding:20px 30px;border-top:1px solid #E2E8F0;color:${mutedText};font-size:12px;line-height:1.6;">
              <p style="margin:0;">${footerNote || 'This is an automated notification from Analytics Avenue Support System.'}</p>
              <p style="margin:6px 0 0 0;color:#94A3B8;">&copy; ${new Date().getFullYear()} Analytics Avenue. All rights reserved.</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Record notification log safely in MongoDB
 */
async function recordNotificationLog({
  ticketId,
  ticketObjectId,
  notificationType,
  recipient,
  recipientRole,
  subject,
  deliveryStatus,
  provider,
  errorDetails,
}) {
  try {
    await TicketNotification.create({
      ticketId,
      ticketObjectId,
      notificationType,
      recipient,
      recipientRole,
      subject,
      deliveryStatus,
      provider: provider || '',
      sentAt: new Date(),
      errorDetails: errorDetails || '',
    });
  } catch (err) {
    console.error('[TicketNotification] Failed to record log:', err.message);
  }
}

/**
 * Builds the New Support Ticket subject, plain-text, and responsive HTML email body.
 */
function buildNewTicketEmailPayload(ticket) {
  const subject = `New Support Ticket Raised – ${ticket.ticketId}`;
  const reviewLink = `${appUrl()}/admin/tickets/${ticket._id}`;
  const submittedTime = formatIST(ticket.createdAt || new Date());
  const statusLabel = STATUS_LABELS[ticket.status] || ticket.status || 'Open';
  const priorityLabel = PRIORITY_LABELS[ticket.priority] || 'Medium';
  const hasProof = Boolean(String(ticket.proofDriveLink || '').trim());
  const proofDisplay = hasProof ? ticket.proofDriveLink : 'No attachment provided';

  const detailsRows = [
    ['Ticket ID', ticket.ticketId],
    ['Learner', ticket.studentName],
    ['Email', ticket.studentEmail],
    ...(ticket.studentPhone ? [['Phone', ticket.studentPhone]] : []),
    ['Technology', ticket.technology],
    ...(ticket.issueTitle ? [['Issue Title', ticket.issueTitle]] : []),
    ['Priority', priorityLabel],
    ['Status', statusLabel],
    ['Submitted At', submittedTime],
    ['Proof Link', proofDisplay],
  ];

  const text = [
    'A new support ticket has been submitted through the Analytics Avenue LMS.',
    '',
    'Ticket Details:',
    `Ticket ID: ${ticket.ticketId}`,
    `Learner: ${ticket.studentName}`,
    `Email: ${ticket.studentEmail}`,
    ...(ticket.studentPhone ? [`Phone: ${ticket.studentPhone}`] : []),
    `Technology: ${ticket.technology}`,
    ...(ticket.issueTitle ? [`Issue Title: ${ticket.issueTitle}`] : []),
    `Description: ${ticket.issueDescription}`,
    `Priority: ${priorityLabel}`,
    `Status: ${statusLabel}`,
    `Submitted At: ${submittedTime}`,
    `Proof Attachment: ${proofDisplay}`,
    '',
    `Please review and respond to this ticket through the Admin Ticket Management dashboard: ${reviewLink}`,
  ].join('\n');

  const rowsHtml = detailsRows
    .map(([label, val]) => {
      const valueHtml =
        label === 'Proof Link' && hasProof
          ? `<a href="${escapeHtml(val)}" target="_blank" style="color:#4361EE;text-decoration:underline;word-break:break-all;">${escapeHtml(val)}</a>`
          : escapeHtml(val);
      return `
      <tr>
        <td style="padding:8px 12px;color:#64748B;font-size:13px;font-weight:600;width:150px;background:#F8FAFC;border:1px solid #E2E8F0;">${escapeHtml(label)}</td>
        <td style="padding:8px 12px;color:#0F172A;font-size:13px;font-weight:500;border:1px solid #E2E8F0;">${valueHtml}</td>
      </tr>`;
    })
    .join('');

  const contentHtml = `
    <p style="font-size:14px;color:#334155;margin:0 0 16px 0;line-height:1.5;">
      A new support ticket has been submitted through the Analytics Avenue LMS and is ready for review.
    </p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin-bottom:20px;">
      ${rowsHtml}
    </table>
    <div style="background:#F8FAFC;border-left:4px solid #4361EE;padding:14px 16px;border-radius:4px;margin-bottom:20px;">
      <h3 style="margin:0 0 8px 0;font-size:13px;font-weight:700;color:#1E293B;text-transform:uppercase;letter-spacing:0.5px;">Full Issue Description</h3>
      <p style="margin:0;font-size:14px;color:#334155;white-space:pre-wrap;line-height:1.5;">${escapeHtml(ticket.issueDescription)}</p>
    </div>
    <div style="background:${hasProof ? '#EFF6FF' : '#F8FAFC'};border:1px solid ${hasProof ? '#BFDBFE' : '#E2E8F0'};padding:12px 16px;border-radius:6px;margin-bottom:20px;">
      <span style="font-size:12px;font-weight:700;color:${hasProof ? '#1D4ED8' : '#475569'};text-transform:uppercase;letter-spacing:0.5px;">Proof Attachment</span><br>
      ${
        hasProof
          ? `<a href="${escapeHtml(ticket.proofDriveLink)}" target="_blank" style="color:#4361EE;font-size:13px;word-break:break-all;text-decoration:underline;">${escapeHtml(ticket.proofDriveLink)}</a>`
          : `<span style="font-size:13px;color:#64748B;">No attachment provided</span>`
      }
    </div>`;

  const html = wrapHtmlTemplate({
    title: subject,
    heading: `New Support Ticket – ${ticket.ticketId}`,
    badgeText: `${ticket.technology} · ${priorityLabel}`,
    badgeColor: ticket.priority === 'urgent' || ticket.priority === 'high' ? '#DC2626' : '#4361EE',
    contentHtml,
    ctaText: 'Review Ticket in Admin Dashboard',
    ctaLink: reviewLink,
    footerNote: 'You received this notification because you are a configured support recipient for Analytics Avenue LMS.',
  });

  return { subject, text, html };
}

/**
 * Delivers one recipient email inside an atomic TicketNotification claim.
 * Never duplicates an already-sent notification and never throws.
 */
async function deliverSupportTicketEmailForRecipient({
  ticket,
  recipient,
  payload,
  mailSender = mailService.sendMail,
  isRetry = false,
}) {
  const cleanRecipient = String(recipient || '').trim().toLowerCase();
  const idempotencyKey = `ticket_created:${ticket._id}:${cleanRecipient}`;

  let logDoc = await TicketNotification.findOne({
    ticketObjectId: ticket._id,
    notificationType: 'ticket_created',
    recipient: cleanRecipient,
  });

  if (logDoc) {
    if (logDoc.deliveryStatus === 'sent' || logDoc.deliveryStatus === 'processing') {
      return { recipient: cleanRecipient, skippedDuplicate: true, deliveryStatus: logDoc.deliveryStatus };
    }
    if (!isRetry && logDoc.deliveryStatus === 'failed') {
      return { recipient: cleanRecipient, skippedAlreadyFailed: true, deliveryStatus: 'failed' };
    }
    const claimed = await TicketNotification.findOneAndUpdate(
      { _id: logDoc._id, deliveryStatus: 'failed' },
      { $set: { deliveryStatus: 'processing', lastAttemptAt: new Date() }, $inc: { retryCount: 1 } },
      { new: true }
    );
    if (!claimed) return { recipient: cleanRecipient, skippedDuplicate: true };
    logDoc = claimed;
  } else {
    try {
      logDoc = await TicketNotification.create({
        ticketId: ticket.ticketId,
        ticketObjectId: ticket._id,
        notificationType: 'ticket_created',
        recipient: cleanRecipient,
        recipientRole: 'company_support',
        subject: payload.subject,
        deliveryStatus: 'processing',
        idempotencyKey,
        lastAttemptAt: new Date(),
      });
    } catch (err) {
      if (err && err.code === 11000) {
        return { recipient: cleanRecipient, skippedDuplicate: true, deliveryStatus: 'sent' };
      }
      throw err;
    }
  }

  let res;
  try {
    res = await mailSender({
      to: cleanRecipient,
      subject: payload.subject,
      text: payload.text,
      html: payload.html,
    });
  } catch (err) {
    res = { sent: false, provider: '', error: err?.message || 'Unexpected mail failure' };
  }

  const now = new Date();
  if (res?.sent) {
    await TicketNotification.updateOne(
      { _id: logDoc._id },
      {
        $set: {
          deliveryStatus: 'sent',
          provider: res.provider || '',
          providerMessageId: res.messageId || '',
          sentAt: now,
          lastAttemptAt: now,
          nextRetryAt: null,
          errorDetails: '',
        },
      }
    );
    return {
      recipient: cleanRecipient,
      sent: true,
      deliveryStatus: 'sent',
      provider: res.provider || '',
      messageId: res.messageId || '',
    };
  }

  const retryAttempt = Number(logDoc.retryCount || 0);
  const nextRetryAt = retryAttempt < (logDoc.maxRetries || 3) ? new Date(now.getTime() + 60 * 1000 * 2 ** retryAttempt) : null;

  await TicketNotification.updateOne(
    { _id: logDoc._id },
    {
      $set: {
        deliveryStatus: 'failed',
        provider: res?.provider || '',
        lastAttemptAt: now,
        nextRetryAt,
        errorDetails: String(res?.error || 'Email delivery failed').slice(0, 500),
      },
    }
  );
  return {
    recipient: cleanRecipient,
    sent: false,
    deliveryStatus: 'failed',
    provider: res?.provider || '',
    error: res?.error || 'Email delivery failed',
  };
}

/**
 * Email 1: New Ticket Raised
 * Sends independently to BOTH support recipients (supportteam@analyticsavenue.in
 * and lavanya.consultant@analyticsavenue.in) + any additional configured recipients.
 */
async function sendNewTicketAdminNotification(ticket, { mailSender = mailService.sendMail, recipientsOverride = null } = {}) {
  const recipients = Array.isArray(recipientsOverride) && recipientsOverride.length
    ? Array.from(new Set(recipientsOverride.map((r) => String(r).trim().toLowerCase()).filter(Boolean)))
    : await resolveSupportNotificationRecipients();
  const payload = buildNewTicketEmailPayload(ticket);
  const results = [];

  for (const recipient of recipients) {
    const outcome = await deliverSupportTicketEmailForRecipient({
      ticket,
      recipient,
      payload,
      mailSender,
      isRetry: false,
    });
    results.push(outcome);
  }

  return {
    ticketId: ticket.ticketId,
    recipients,
    results,
    sent: results.every((r) => r.sent || r.skippedDuplicate),
  };
}

/**
 * Resolves the ticket owner's registered email and name using their User record.
 */
async function resolveTicketOwnerRecipient(ticket) {
  if (!ticket) return { email: '', name: '', skippedReason: 'Ticket missing' };
  const User = require('../models/User');
  let owner = null;
  if (ticket.studentId) {
    const studentObjectId = ticket.studentId?._id || ticket.studentId;
    owner = await User.findById(studentObjectId).select('name email status').lean();
  }
  if (owner && owner.status === 'deleted') {
    return { email: '', name: owner.name || ticket.studentName || 'Learner', skippedReason: 'Ticket owner account deleted' };
  }
  const cleanEmail = String(owner?.email || ticket.studentEmail || '').trim().toLowerCase();
  const cleanName = String(owner?.name || ticket.studentName || 'Learner').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { email: '', name: cleanName, skippedReason: 'No valid registered learner email address' };
  }
  return { email: cleanEmail, name: cleanName, skippedReason: '' };
}

/**
 * Shared atomic delivery and retry/idempotency tracking for any ticket email notification.
 */
async function deliverTrackedTicketEmail({
  ticket,
  notificationType,
  recipient,
  recipientRole = 'student',
  payload,
  idempotencyKey = '',
  payloadSnapshot = null,
  mailSender = mailService.sendMail,
  isRetry = false,
  existingLogId = null,
}) {
  const cleanRecipient = String(recipient || '').trim().toLowerCase();
  if (!cleanRecipient) {
    return { recipient: '', sent: false, deliveryStatus: 'failed', error: 'Recipient email missing' };
  }

  let logDoc = null;
  if (existingLogId) {
    logDoc = await TicketNotification.findById(existingLogId);
  } else if (notificationType === 'ticket_created') {
    logDoc = await TicketNotification.findOne({
      ticketObjectId: ticket._id,
      notificationType: 'ticket_created',
      recipient: cleanRecipient,
    });
  } else if (idempotencyKey) {
    logDoc = await TicketNotification.findOne({
      ticketObjectId: ticket._id,
      notificationType,
      recipient: cleanRecipient,
      idempotencyKey,
    });
  }

  if (logDoc) {
    if (logDoc.deliveryStatus === 'sent' || logDoc.deliveryStatus === 'processing') {
      return {
        recipient: cleanRecipient,
        skippedDuplicate: true,
        sent: logDoc.deliveryStatus === 'sent',
        deliveryStatus: logDoc.deliveryStatus,
        provider: logDoc.provider || '',
        messageId: logDoc.providerMessageId || '',
        notificationId: String(logDoc._id),
      };
    }
    if (!isRetry && logDoc.deliveryStatus === 'failed') {
      return {
        recipient: cleanRecipient,
        skippedAlreadyFailed: true,
        sent: false,
        deliveryStatus: 'failed',
        error: logDoc.errorDetails || 'Email delivery previously failed',
        notificationId: String(logDoc._id),
      };
    }
    const claimed = await TicketNotification.findOneAndUpdate(
      { _id: logDoc._id, deliveryStatus: 'failed' },
      { $set: { deliveryStatus: 'processing', lastAttemptAt: new Date() }, $inc: { retryCount: 1 } },
      { new: true }
    );
    if (!claimed) {
      return {
        recipient: cleanRecipient,
        skippedDuplicate: true,
        sent: false,
        deliveryStatus: logDoc.deliveryStatus,
        notificationId: String(logDoc._id),
      };
    }
    logDoc = claimed;
  } else {
    try {
      logDoc = await TicketNotification.create({
        ticketId: ticket.ticketId,
        ticketObjectId: ticket._id,
        notificationType,
        recipient: cleanRecipient,
        recipientRole,
        subject: payload.subject,
        deliveryStatus: 'processing',
        idempotencyKey: idempotencyKey || `${notificationType}:${ticket._id}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
        payloadSnapshot,
        lastAttemptAt: new Date(),
      });
    } catch (err) {
      if (err && err.code === 11000) {
        return { recipient: cleanRecipient, skippedDuplicate: true, sent: true, deliveryStatus: 'sent' };
      }
      throw err;
    }
  }

  let res;
  try {
    res = await mailSender({
      to: cleanRecipient,
      subject: payload.subject,
      text: payload.text,
      html: payload.html,
    });
  } catch (err) {
    res = { sent: false, provider: '', error: err?.message || 'Unexpected mail failure' };
  }

  const now = new Date();
  if (res?.sent) {
    await TicketNotification.updateOne(
      { _id: logDoc._id },
      {
        $set: {
          deliveryStatus: 'sent',
          provider: res.provider || '',
          providerMessageId: res.messageId || '',
          sentAt: now,
          lastAttemptAt: now,
          nextRetryAt: null,
          errorDetails: '',
        },
      }
    );
    return {
      recipient: cleanRecipient,
      sent: true,
      deliveryStatus: 'sent',
      provider: res.provider || '',
      messageId: res.messageId || '',
      notificationId: String(logDoc._id),
    };
  }

  const retryAttempt = Number(logDoc.retryCount || 0);
  const nextRetryAt =
    retryAttempt < (logDoc.maxRetries || 3) ? new Date(now.getTime() + 60 * 1000 * 2 ** retryAttempt) : null;
  const errMsg = String(res?.error || 'Email delivery failed').slice(0, 500);

  await TicketNotification.updateOne(
    { _id: logDoc._id },
    {
      $set: {
        deliveryStatus: 'failed',
        provider: res?.provider || '',
        lastAttemptAt: now,
        nextRetryAt,
        errorDetails: errMsg,
      },
    }
  );
  return {
    recipient: cleanRecipient,
    sent: false,
    deliveryStatus: 'failed',
    provider: res?.provider || '',
    error: errMsg,
    notificationId: String(logDoc._id),
  };
}

/**
 * Safely retries failed ticket notifications (ticket_created, admin_reply, status_updated)
 * without duplicating any already-sent recipient rows.
 */
async function retryFailedTicketNotifications({ ticketObjectId = null, force = false, mailSender = mailService.sendMail } = {}) {
  const SupportTicket = require('../models/SupportTicket');
  const now = new Date();
  const filter = {
    notificationType: { $in: ['ticket_created', 'admin_reply', 'status_updated'] },
    deliveryStatus: 'failed',
    ...(ticketObjectId ? { ticketObjectId } : {}),
    ...(force ? {} : { retryCount: { $lt: 3 }, $or: [{ nextRetryAt: null }, { nextRetryAt: { $lte: now } }] }),
  };

  const failedLogs = await TicketNotification.find(filter).limit(50).lean();
  if (!failedLogs.length) return { checked: 0, retried: 0, sent: 0, failed: 0, results: [] };

  const ticketIds = Array.from(new Set(failedLogs.map((l) => String(l.ticketObjectId)).filter(Boolean)));
  const tickets = await SupportTicket.find({ _id: { $in: ticketIds } }).lean();
  const ticketMap = new Map(tickets.map((t) => [String(t._id), t]));

  const results = [];
  let sent = 0;
  let failed = 0;

  for (const log of failedLogs) {
    const ticket = ticketMap.get(String(log.ticketObjectId));
    if (!ticket) continue;

    let payload = null;
    let targetRecipient = log.recipient;

    if (log.notificationType === 'ticket_created') {
      payload = buildNewTicketEmailPayload(ticket);
    } else {
      const owner = await resolveTicketOwnerRecipient(ticket);
      if (!owner.email) continue;
      targetRecipient = owner.email;
      const snap = log.payloadSnapshot || {};
      if (log.notificationType === 'admin_reply') {
        payload = buildAdminReplyEmailPayload(ticket, {
          ownerName: owner.name,
          replyMessage: snap.replyMessage || '',
          adminName: snap.adminName || 'Support Team',
          prevStatus: snap.prevStatus || '',
          newStatus: snap.newStatus || ticket.status,
        });
      } else if (log.notificationType === 'status_updated') {
        payload = buildStatusUpdateEmailPayload(ticket, {
          ownerName: owner.name,
          prevStatus: snap.prevStatus || '',
          newStatus: snap.newStatus || ticket.status,
          note: snap.note || '',
        });
      }
    }

    if (!payload) continue;

    const out = await deliverTrackedTicketEmail({
      ticket,
      notificationType: log.notificationType,
      recipient: targetRecipient,
      recipientRole: log.recipientRole || 'student',
      payload,
      mailSender,
      isRetry: true,
      existingLogId: log._id,
    });
    results.push(out);
    if (out.sent) sent += 1;
    else if (!out.skippedDuplicate) failed += 1;
  }

  return { checked: failedLogs.length, retried: results.length, sent, failed, results };
}

let retryLoopTimer = null;
function startTicketRetryLoop() {
  if (retryLoopTimer) return;
  retryLoopTimer = setInterval(() => {
    retryFailedTicketNotifications().catch((err) =>
      console.error('[TicketEmail] Retry sweep error:', err?.message || err)
    );
  }, 60 * 1000);
  if (typeof retryLoopTimer.unref === 'function') retryLoopTimer.unref();
}

/** Builds Email 2 payload (Admin Reply, consolidated with Status Change if status also changed). */
function buildAdminReplyEmailPayload(
  ticket,
  { ownerName = '', replyMessage = '', adminName = 'Support Team', prevStatus = '', newStatus = '' } = {}
) {
  const recipientName = ownerName || ticket.studentName || 'Learner';
  const ticketSubject = ticket.issueTitle || `${ticket.technology} Support Query`;
  const effectiveStatus = newStatus || ticket.status;
  const statusChanged = Boolean(prevStatus && newStatus && prevStatus !== newStatus);
  const prevStatusLabel = prevStatus ? STATUS_LABELS[prevStatus] || prevStatus : '';
  const statusLabel = STATUS_LABELS[effectiveStatus] || effectiveStatus;
  const subject = `Update on Your Support Ticket – ${ticket.ticketId}`;
  const ticketLink = `${appUrl()}/my-tickets/${ticket._id}`;
  const replyTime = formatIST(new Date());

  const text = [
    `Hello ${recipientName},`,
    '',
    'Our support team has responded to your support ticket.',
    '',
    'Ticket Details:',
    `Ticket ID: ${ticket.ticketId}`,
    `Subject: ${ticketSubject}`,
    `Admin Reply: ${replyMessage}`,
    ...(statusChanged
      ? [`Previous Status: ${prevStatusLabel}`, `New Status: ${statusLabel}`]
      : [`Current Status: ${statusLabel}`]),
    `Updated On: ${replyTime}`,
    '',
    `Please log in to your LMS dashboard to view the complete conversation and follow up if required: ${ticketLink}`,
    '',
    'Regards,',
    'Analytics Avenue Support Team',
  ].join('\n');

  const contentHtml = `
    <p style="font-size:15px;color:#334155;margin:0 0 16px 0;">
      Hello <strong>${escapeHtml(recipientName)}</strong>,
    </p>
    <p style="font-size:14px;color:#334155;margin:0 0 16px 0;line-height:1.5;">
      Our support team has responded to your support ticket${statusChanged ? ' and updated its status' : ''}.
    </p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin-bottom:20px;font-size:13px;">
      <tr>
        <td style="padding:8px 12px;color:#64748B;font-weight:600;width:140px;background:#F8FAFC;border:1px solid #E2E8F0;">Ticket ID</td>
        <td style="padding:8px 12px;color:#0F172A;font-weight:700;border:1px solid #E2E8F0;">${escapeHtml(ticket.ticketId)}</td>
      </tr>
      <tr>
        <td style="padding:8px 12px;color:#64748B;font-weight:600;background:#F8FAFC;border:1px solid #E2E8F0;">Subject</td>
        <td style="padding:8px 12px;color:#0F172A;font-weight:500;border:1px solid #E2E8F0;">${escapeHtml(ticketSubject)}</td>
      </tr>
      ${
        statusChanged
          ? `
      <tr>
        <td style="padding:8px 12px;color:#64748B;font-weight:600;background:#F8FAFC;border:1px solid #E2E8F0;">Previous Status</td>
        <td style="padding:8px 12px;color:#475569;font-weight:500;border:1px solid #E2E8F0;">${escapeHtml(prevStatusLabel)}</td>
      </tr>
      <tr>
        <td style="padding:8px 12px;color:#64748B;font-weight:600;background:#F8FAFC;border:1px solid #E2E8F0;">New Status</td>
        <td style="padding:8px 12px;font-weight:700;color:${STATUS_COLORS[effectiveStatus] || '#4361EE'};border:1px solid #E2E8F0;">${escapeHtml(statusLabel)}</td>
      </tr>`
          : `
      <tr>
        <td style="padding:8px 12px;color:#64748B;font-weight:600;background:#F8FAFC;border:1px solid #E2E8F0;">Current Status</td>
        <td style="padding:8px 12px;font-weight:700;color:${STATUS_COLORS[effectiveStatus] || '#4361EE'};border:1px solid #E2E8F0;">${escapeHtml(statusLabel)}</td>
      </tr>`
      }
    </table>
    <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-left:4px solid #4361EE;border-radius:8px;padding:16px;margin-bottom:20px;">
      <div style="font-size:12px;font-weight:600;color:#64748B;text-transform:uppercase;margin-bottom:8px;">
        Admin Reply &bull; ${escapeHtml(adminName)} &bull; ${escapeHtml(replyTime)}
      </div>
      <div style="font-size:14px;color:#0F172A;white-space:pre-wrap;line-height:1.6;">${escapeHtml(replyMessage)}</div>
    </div>`;

  const html = wrapHtmlTemplate({
    title: subject,
    heading: statusChanged ? `Reply & Status Update: ${statusLabel}` : 'Update on Your Support Ticket',
    badgeText: statusLabel,
    badgeColor: STATUS_COLORS[effectiveStatus] || '#4361EE',
    contentHtml,
    ctaText: 'View Ticket & Conversation',
    ctaLink: ticketLink,
    footerNote: 'Please log in to your LMS dashboard to view the complete conversation and follow up if required.',
  });

  return { subject, text, html };
}

/**
 * Email 2: Admin Reply (consolidated with status change when both happen together)
 * Sent strictly to the ticket owner's registered email address.
 */
async function sendAdminReplyNotification(
  ticket,
  replyMessage,
  adminName = 'Support Team',
  { prevStatus = '', newStatus = '', idempotencyKey = '', mailSender = mailService.sendMail } = {}
) {
  const owner = await resolveTicketOwnerRecipient(ticket);
  if (!owner.email) {
    return { attempted: false, sent: false, recipient: '', error: owner.skippedReason };
  }

  const effectiveNewStatus = newStatus || ticket.status;
  const payload = buildAdminReplyEmailPayload(ticket, {
    ownerName: owner.name,
    replyMessage,
    adminName,
    prevStatus,
    newStatus: effectiveNewStatus,
  });

  const out = await deliverTrackedTicketEmail({
    ticket,
    notificationType: 'admin_reply',
    recipient: owner.email,
    recipientRole: 'student',
    payload,
    idempotencyKey,
    payloadSnapshot: {
      replyMessage: String(replyMessage || ''),
      adminName,
      prevStatus,
      newStatus: effectiveNewStatus,
    },
    mailSender,
    isRetry: false,
  });

  return { attempted: true, ...out, notificationType: 'admin_reply' };
}

/** Builds Email 3 payload (Ticket Status Change). */
function buildStatusUpdateEmailPayload(
  ticket,
  { ownerName = '', prevStatus = '', newStatus = '', note = '' } = {}
) {
  const recipientName = ownerName || ticket.studentName || 'Learner';
  const ticketSubject = ticket.issueTitle || `${ticket.technology} Support Query`;
  const effectiveStatus = newStatus || ticket.status;
  const prevStatusLabel = prevStatus ? STATUS_LABELS[prevStatus] || prevStatus : '—';
  const statusLabel = STATUS_LABELS[effectiveStatus] || effectiveStatus;
  const subject = `Support Ticket Status Updated – ${ticket.ticketId}`;
  const ticketLink = `${appUrl()}/my-tickets/${ticket._id}`;
  const updateTime = formatIST(new Date());

  let statusExplanation = '';
  switch (effectiveStatus) {
    case 'open':
      statusExplanation = 'Your support ticket is currently open and queued for our support team.';
      break;
    case 'under_review':
      statusExplanation = 'Our technical and academic mentors are actively investigating your query and reviewing the details provided.';
      break;
    case 'awaiting_student_response':
      statusExplanation = 'We require some additional clarification or details from you to proceed. Please check the conversation history and reply.';
      break;
    case 'resolved':
      statusExplanation = 'Your issue has been marked as resolved. If you require further assistance or the issue persists, you can reply directly in the ticket.';
      break;
    case 'closed':
      statusExplanation = 'This support ticket has been closed. Thank you for reaching out to Analytics Avenue Support.';
      break;
    default:
      statusExplanation = `Your ticket status has been updated to ${statusLabel}.`;
  }

  const text = [
    `Hello ${recipientName},`,
    '',
    'The status of your support ticket has been updated by our support team.',
    '',
    'Ticket Details:',
    `Ticket ID: ${ticket.ticketId}`,
    `Subject: ${ticketSubject}`,
    `Previous Status: ${prevStatusLabel}`,
    `New Status: ${statusLabel}`,
    ...(note ? [`Note: ${note}`] : []),
    `Updated On: ${updateTime}`,
    '',
    statusExplanation,
    '',
    `Please log in to your LMS dashboard for further details: ${ticketLink}`,
    '',
    'Regards,',
    'Analytics Avenue Support Team',
  ].join('\n');

  const contentHtml = `
    <p style="font-size:15px;color:#334155;margin:0 0 16px 0;">
      Hello <strong>${escapeHtml(recipientName)}</strong>,
    </p>
    <p style="font-size:14px;color:#334155;margin:0 0 16px 0;line-height:1.5;">
      The status of your support ticket has been updated by our support team.
    </p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin-bottom:20px;font-size:13px;">
      <tr>
        <td style="padding:8px 12px;color:#64748B;font-weight:600;width:140px;background:#F8FAFC;border:1px solid #E2E8F0;">Ticket ID</td>
        <td style="padding:8px 12px;color:#0F172A;font-weight:700;border:1px solid #E2E8F0;">${escapeHtml(ticket.ticketId)}</td>
      </tr>
      <tr>
        <td style="padding:8px 12px;color:#64748B;font-weight:600;background:#F8FAFC;border:1px solid #E2E8F0;">Subject</td>
        <td style="padding:8px 12px;color:#0F172A;font-weight:500;border:1px solid #E2E8F0;">${escapeHtml(ticketSubject)}</td>
      </tr>
      <tr>
        <td style="padding:8px 12px;color:#64748B;font-weight:600;background:#F8FAFC;border:1px solid #E2E8F0;">Previous Status</td>
        <td style="padding:8px 12px;color:#475569;font-weight:500;border:1px solid #E2E8F0;">${escapeHtml(prevStatusLabel)}</td>
      </tr>
      <tr>
        <td style="padding:8px 12px;color:#64748B;font-weight:600;background:#F8FAFC;border:1px solid #E2E8F0;">New Status</td>
        <td style="padding:8px 12px;font-weight:700;color:${STATUS_COLORS[effectiveStatus] || '#4361EE'};border:1px solid #E2E8F0;">${escapeHtml(statusLabel)}</td>
      </tr>
    </table>
    <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;padding:16px;margin-bottom:20px;">
      <p style="margin:0;font-size:14px;color:#334155;line-height:1.5;">
        ${escapeHtml(statusExplanation)}
      </p>
      ${note ? `
      <div style="margin-top:12px;padding-top:12px;border-top:1px dashed #CBD5E1;font-size:13px;color:#475569;font-style:italic;">
        &ldquo;${escapeHtml(note)}&rdquo;
      </div>` : ''}
    </div>`;

  const html = wrapHtmlTemplate({
    title: subject,
    heading: `Ticket Status Updated: ${statusLabel}`,
    badgeText: ticket.technology,
    badgeColor: '#4361EE',
    contentHtml,
    ctaText: 'Open Ticket in LMS',
    ctaLink: ticketLink,
    footerNote: 'Please log in to your LMS dashboard for further details.',
  });

  return { subject, text, html };
}

/**
 * Email 3: Ticket Status Updates
 * Sent strictly to the ticket owner's registered email address when ticket status changes.
 */
async function sendStatusUpdateNotification(
  ticket,
  newStatus,
  note = '',
  { prevStatus = '', idempotencyKey = '', mailSender = mailService.sendMail } = {}
) {
  if (prevStatus && newStatus === prevStatus) {
    return { attempted: false, sent: false, skippedUnchanged: true, recipient: '' };
  }

  const owner = await resolveTicketOwnerRecipient(ticket);
  if (!owner.email) {
    return { attempted: false, sent: false, recipient: '', error: owner.skippedReason };
  }

  const payload = buildStatusUpdateEmailPayload(ticket, {
    ownerName: owner.name,
    prevStatus,
    newStatus,
    note,
  });

  const out = await deliverTrackedTicketEmail({
    ticket,
    notificationType: 'status_updated',
    recipient: owner.email,
    recipientRole: 'student',
    payload,
    idempotencyKey,
    payloadSnapshot: {
      prevStatus,
      newStatus,
      note: String(note || ''),
    },
    mailSender,
    isRetry: false,
  });

  return { attempted: true, ...out, notificationType: 'status_updated' };
}

module.exports = {
  REQUIRED_SUPPORT_RECIPIENTS,
  resolveSupportNotificationRecipients,
  resolveTicketOwnerRecipient,
  buildNewTicketEmailPayload,
  buildAdminReplyEmailPayload,
  buildStatusUpdateEmailPayload,
  sendNewTicketAdminNotification,
  retryFailedTicketNotifications,
  startTicketRetryLoop,
  sendAdminReplyNotification,
  sendStatusUpdateNotification,
  STATUS_LABELS,
};

