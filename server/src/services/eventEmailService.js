const settingsService = require('./settingsService');
const mailService = require('./mailService');
const { sanitizeHtml } = require('../utils/sanitizeHtml');
const { appUrl } = require('../utils/url');

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const APP_TIMEZONE = process.env.APP_TIMEZONE || 'Asia/Kolkata';
const JOIN_WINDOW_MS = 24 * 60 * 60 * 1000;

const UPGRADE_EMAIL_SUBJECT = 'Access Required – National Level Placement Drive';
const UPGRADE_EMAIL_PARAGRAPHS = [
  'Dear Student,',
  'You currently do not have access to attend the National Level Placement Drive.',
  'To participate in this placement drive, you need to upgrade your LMS package and complete the required payment.',
  'Please contact our team to understand the available packages, complete your payment, and activate your placement drive access.',
  'Once your access is activated, you will be eligible to participate in the placement drive.',
  'For assistance, please contact the Analytics Avenue team.',
];
const UPGRADE_EMAIL_SIGNOFF = ['Regards,', 'Analytics Avenue Team'];

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function htmlToPlainText(html) {
  return String(html || '')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(p|div|li|h[1-6]|tr)\s*>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function formatEventDateRange(event) {
  if (!event?.startsAt) return { dateStr: '', timeSpan: '' };
  const starts = new Date(event.startsAt);
  if (Number.isNaN(starts.getTime())) return { dateStr: '', timeSpan: '' };
  const dateStr = starts.toLocaleDateString('en-IN', {
    timeZone: APP_TIMEZONE,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const startTimeStr = starts.toLocaleTimeString('en-IN', {
    timeZone: APP_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
  const endTimeStr =
    event.endsAt && new Date(event.endsAt).getTime() > starts.getTime()
      ? new Date(event.endsAt).toLocaleTimeString('en-IN', {
          timeZone: APP_TIMEZONE,
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        })
      : '';
  return {
    dateStr,
    timeSpan: endTimeStr ? `${startTimeStr} – ${endTimeStr}` : startTimeStr,
  };
}

function resolveJoinVisibilityForEmail(event, now = new Date()) {
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const startsMs = event?.startsAt ? new Date(event.startsAt).getTime() : NaN;
  const endsMs = event?.endsAt ? new Date(event.endsAt).getTime() : NaN;
  const isPast =
    !Number.isFinite(startsMs) ||
    (Number.isFinite(endsMs) && endsMs > startsMs ? nowMs >= endsMs : nowMs >= startsMs);
  const withinWindow = !isPast && startsMs - nowMs <= JOIN_WINDOW_MS;
  const rawJoinUrl = String(event?.joinUrl || '').trim();
  const includesJoinUrl = Boolean(withinWindow && rawJoinUrl);

  let joinStatusNote = '';
  if (isPast) {
    joinStatusNote = '';
  } else if (includesJoinUrl) {
    joinStatusNote = rawJoinUrl;
  } else if (rawJoinUrl) {
    joinStatusNote = 'Joining link will unlock automatically 24 hours before the event start time on your LMS Events page.';
  }

  return {
    includesJoinUrl,
    joinUrl: includesJoinUrl ? rawJoinUrl : '',
    joinStatusNote,
  };
}

/**
 * Builds the Event Announcement email strictly for ELIGIBLE learners.
 * Respects the 24-hour joining-link visibility window.
 */
function buildEventEmail({ to, name, platformName, event, audienceLabel, link, now = new Date() }) {
  const { dateStr, timeSpan } = formatEventDateRange(event);
  const modeLabel = event.mode ? String(event.mode).toUpperCase() : 'ONLINE';
  const greeting = name ? `Hi ${name},` : 'Hi,';
  const joinState = resolveJoinVisibilityForEmail(event, now);
  const cleanDescriptionHtml = event.descriptionHtml ? sanitizeHtml(String(event.descriptionHtml)) : '';
  const descriptionText = htmlToPlainText(cleanDescriptionHtml);

  const details = [
    ['Event', event.title],
    ['Type', String(event.type || 'Event').toUpperCase()],
    ['Mode', modeLabel],
    dateStr ? ['Date', dateStr] : null,
    timeSpan ? ['Time', `${timeSpan} IST`] : null,
    event.location ? ['Location / Venue', event.location] : null,
    event.host ? ['Host', event.host] : null,
    audienceLabel ? ['Eligible Audience', audienceLabel] : null,
    joinState.includesJoinUrl
      ? ['Joining Link', joinState.joinUrl]
      : joinState.joinStatusNote
        ? ['Joining Link', joinState.joinStatusNote]
        : null,
  ].filter(Boolean);

  const textParts = [
    greeting,
    '',
    `You are invited to an upcoming LMS event on ${platformName}.`,
    '',
    ...details.map(([label, value]) => `${label}: ${value}`),
  ];

  if (event.summary) {
    textParts.push('', event.summary);
  }
  if (descriptionText) {
    textParts.push('', 'Event Description:', descriptionText);
  }
  if (joinState.includesJoinUrl) {
    textParts.push('', 'Join the session directly:', joinState.joinUrl);
  }
  textParts.push(
    '',
    'View full event details in your LMS dashboard:',
    link,
    '',
    `You are receiving this announcement because your account has active eligible access on ${platformName}.`
  );

  const text = textParts.join('\n');

  const rowsHtml = details
    .map(([label, value]) => {
      const valueHtml =
        label === 'Joining Link' && joinState.includesJoinUrl
          ? `<a href="${escapeHtml(value)}" style="color:#2450eb;text-decoration:underline;word-break:break-all">${escapeHtml(value)}</a>`
          : escapeHtml(value);
      return (
        `<tr>` +
        `<td style="padding:6px 16px 6px 0;color:#64748b;font-size:13px;white-space:nowrap;vertical-align:top">${escapeHtml(label)}</td>` +
        `<td style="padding:6px 0;color:#0f172a;font-size:13px;font-weight:600">${valueHtml}</td>` +
        `</tr>`
      );
    })
    .join('');

  const html =
    `<div style="font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;line-height:1.55;max-width:580px;margin:0 auto">` +
    `<p style="margin:0 0 12px">${escapeHtml(greeting)}</p>` +
    `<p style="margin:0 0 16px">You are invited to an upcoming LMS event on <strong>${escapeHtml(platformName)}</strong>.</p>` +
    `<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:14px 18px;margin:0 0 18px">` +
    `<table style="border-collapse:collapse;width:100%">${rowsHtml}</table>` +
    `</div>` +
    (event.summary ? `<p style="margin:0 0 14px;color:#334155;font-size:14px">${escapeHtml(event.summary)}</p>` : '') +
    (cleanDescriptionHtml
      ? `<div style="margin:0 0 18px;color:#334155;font-size:14px;border-top:1px solid #e2e8f0;padding-top:12px">${cleanDescriptionHtml}</div>`
      : '') +
    `<p style="margin:0 0 22px">` +
    (joinState.includesJoinUrl
      ? `<a href="${escapeHtml(joinState.joinUrl)}" style="display:inline-block;background:#2450eb;color:#ffffff;text-decoration:none;font-weight:600;font-size:13px;padding:10px 18px;border-radius:8px;margin-right:10px">Join Session</a>`
      : '') +
    `<a href="${escapeHtml(link)}" style="display:inline-block;background:${
      joinState.includesJoinUrl ? '#f1f5f9;color:#0f172a;border:1px solid #cbd5e1' : '#2450eb;color:#ffffff'
    };text-decoration:none;font-weight:600;font-size:13px;padding:10px 18px;border-radius:8px">View Event Details</a>` +
    `</p>` +
    `<p style="margin:0;color:#64748b;font-size:12px">You are receiving this announcement because your account has active eligible access on ${escapeHtml(platformName)}.</p>` +
    `</div>`;

  return {
    to,
    subject: `[${platformName}] New Event: ${event.title}`,
    text,
    html,
    includesJoinUrl: joinState.includesJoinUrl,
    joinStatusNote: joinState.joinStatusNote,
  };
}

/**
 * Builds the Access Upgrade Notification email strictly for NON-ELIGIBLE learners.
 * Must NEVER include Google Meet / joining links, meeting credentials, event details,
 * or any direct link/button granting access to the restricted event.
 */
function buildEventUpgradeEmail({ to }) {
  const text = [
    ...UPGRADE_EMAIL_PARAGRAPHS.flatMap((line, idx) => (idx === UPGRADE_EMAIL_PARAGRAPHS.length - 1 ? [line] : [line, ''])),
    '',
    ...UPGRADE_EMAIL_SIGNOFF,
  ].join('\n');

  const paragraphsHtml = UPGRADE_EMAIL_PARAGRAPHS.map(
    (line) => `<p style="margin:0 0 14px;color:#1e293b;font-size:14px;line-height:1.6">${escapeHtml(line)}</p>`
  ).join('');

  const html =
    `<div style="font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;max-width:580px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;background:#ffffff">` +
    `<h2 style="margin:0 0 16px;font-size:17px;font-weight:700;color:#0f172a">${escapeHtml(UPGRADE_EMAIL_SUBJECT)}</h2>` +
    paragraphsHtml +
    `<p style="margin:18px 0 0;color:#0f172a;font-size:14px;line-height:1.6">` +
    `${escapeHtml(UPGRADE_EMAIL_SIGNOFF[0])}<br/>` +
    `<strong>${escapeHtml(UPGRADE_EMAIL_SIGNOFF[1])}</strong>` +
    `</p>` +
    `</div>`;

  return {
    to,
    subject: UPGRADE_EMAIL_SUBJECT,
    text,
    html,
  };
}

/**
 * Counts unique deliverable email addresses in a recipient list, excluding any
 * addresses present in `excludedEmails` (case-insensitive).
 */
function countValidDispatchEmails(learners = [], { excludedEmails = new Set() } = {}) {
  const seen = new Set();
  for (const learner of learners) {
    const email = String(learner?.email || '').trim().toLowerCase();
    if (!email || !EMAIL_PATTERN.test(email)) continue;
    if (excludedEmails.has(email) || seen.has(email)) continue;
    seen.add(email);
  }
  return seen.size;
}

async function dispatchDeduplicatedEventEmails(learners = [], buildMessage, { excludedEmails = new Set() } = {}) {
  try {
    const enabled = await settingsService.isNotificationEnabled('learner', 'newEvent');
    if (!enabled) {
      return { attempted: false, skippedSetting: true, sent: 0, failed: 0, uniqueEmails: 0 };
    }

    const settings = await settingsService.get();
    const platformName = settings.general?.platformName || 'Analytics Avenue LMS';

    const seenEmails = new Set();
    const messages = [];
    const recipientMeta = [];
    for (const learner of learners) {
      const email = String(learner?.email || '').trim().toLowerCase();
      if (!email || !EMAIL_PATTERN.test(email) || excludedEmails.has(email) || seenEmails.has(email)) continue;
      seenEmails.add(email);
      messages.push(buildMessage({ learner, email, platformName }));
      recipientMeta.push({
        studentId: learner._id,
        name: learner.name || '',
        email,
      });
    }

    if (!messages.length) {
      return { attempted: false, sent: 0, failed: 0, uniqueEmails: 0, deliveryLogs: [] };
    }

    const result = await mailService.sendMany(messages);
    const sentAt = new Date();
    const outcomes = Array.isArray(result.outcomes) ? result.outcomes : [];
    const deliveryLogs = recipientMeta.map((meta, idx) => {
      const outcome = outcomes[idx];
      const wasSent = outcome ? Boolean(outcome.sent) : Number(result.sent || 0) >= messages.length;
      return {
        studentId: meta.studentId,
        name: meta.name,
        email: meta.email,
        status: wasSent ? 'sent' : 'failed',
        sentAt,
        error: outcome?.error || (!wasSent ? result.error || 'Delivery failed' : ''),
      };
    });

    return {
      attempted: true,
      uniqueEmails: messages.length,
      sent: Number(result.sent || 0),
      failed: Number(result.failed || 0),
      notConfigured: Boolean(result.notConfigured),
      error: result.error || '',
      deliveryLogs,
    };
  } catch (err) {
    console.error('[EventEmail] Error sending event emails:', err.message);
    return {
      attempted: true,
      uniqueEmails: 0,
      sent: 0,
      failed: learners.length,
      error: err.message || 'Email delivery failed',
    };
  }
}

/**
 * Sends event announcement emails to a deduplicated list of eligible learners.
 * Never throws; returns a structured delivery summary.
 */
async function sendEventAnnouncementEmails(event, learners = [], { audienceLabel = '', now = new Date() } = {}) {
  const link = `${appUrl()}/events?id=${event._id}`;
  return dispatchDeduplicatedEventEmails(learners, ({ learner, email, platformName }) =>
    buildEventEmail({
      to: email,
      name: learner.name,
      platformName,
      event,
      audienceLabel,
      link,
      now,
    })
  );
}

/**
 * Sends separate Access Required upgrade emails to selected non-eligible batch learners.
 * Strictly excludes any email belonging to Group A and never exposes meeting links or event access.
 */
async function sendEventUpgradeEmails(promoLearners = [], { excludedEmails = new Set() } = {}) {
  return dispatchDeduplicatedEventEmails(
    promoLearners,
    ({ email }) => buildEventUpgradeEmail({ to: email }),
    { excludedEmails }
  );
}

module.exports = {
  UPGRADE_EMAIL_SUBJECT,
  UPGRADE_EMAIL_PARAGRAPHS,
  UPGRADE_EMAIL_SIGNOFF,
  buildEventEmail,
  buildEventUpgradeEmail,
  countValidDispatchEmails,
  sendEventAnnouncementEmails,
  sendEventUpgradeEmails,
  formatEventDateRange,
  resolveJoinVisibilityForEmail,
};
