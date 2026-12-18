const settingsService = require('./settingsService');
const mailService = require('./mailService');
const { appUrl } = require('../utils/url');

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const APP_TIMEZONE = process.env.APP_TIMEZONE || 'Asia/Kolkata';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatEventDateRange(event) {
  if (!event?.startsAt) return { dateStr: '', timeSpan: '' };
  const starts = new Date(event.startsAt);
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

function buildEventEmail({ to, name, platformName, event, audienceLabel, link }) {
  const { dateStr, timeSpan } = formatEventDateRange(event);
  const modeLabel = event.mode ? String(event.mode).toUpperCase() : 'ONLINE';
  const greeting = name ? `Hi ${name},` : 'Hi,';

  const details = [
    ['Event', event.title],
    ['Type', String(event.type || 'Event').toUpperCase()],
    ['Mode', modeLabel],
    dateStr ? ['Date', dateStr] : null,
    timeSpan ? ['Time', `${timeSpan} IST`] : null,
    event.location ? ['Venue / Location', event.location] : null,
    event.host ? ['Host', event.host] : null,
    audienceLabel ? ['Audience', audienceLabel] : null,
  ].filter(Boolean);

  const text = [
    greeting,
    '',
    `A new LMS event has been scheduled on ${platformName}.`,
    '',
    ...details.map(([label, value]) => `${label}: ${value}`),
    ...(event.summary ? ['', event.summary] : []),
    '',
    'View full event details in your LMS dashboard:',
    link,
    '',
    `You are receiving this announcement because you are enrolled in an eligible program on ${platformName}.`,
  ].join('\n');

  const rowsHtml = details
    .map(
      ([label, value]) =>
        `<tr>` +
        `<td style="padding:6px 16px 6px 0;color:#64748b;font-size:13px;white-space:nowrap;vertical-align:top">${escapeHtml(label)}</td>` +
        `<td style="padding:6px 0;color:#0f172a;font-size:13px;font-weight:600">${escapeHtml(value)}</td>` +
        `</tr>`
    )
    .join('');

  const html =
    `<div style="font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;line-height:1.55;max-width:560px;margin:0 auto">` +
    `<p style="margin:0 0 12px">${escapeHtml(greeting)}</p>` +
    `<p style="margin:0 0 16px">A new LMS event has been scheduled on <strong>${escapeHtml(platformName)}</strong>.</p>` +
    `<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:14px 18px;margin:0 0 18px">` +
    `<table style="border-collapse:collapse;width:100%">${rowsHtml}</table>` +
    `</div>` +
    (event.summary ? `<p style="margin:0 0 18px;color:#334155;font-size:14px">${escapeHtml(event.summary)}</p>` : '') +
    `<p style="margin:0 0 22px">` +
    `<a href="${escapeHtml(link)}" style="display:inline-block;background:#4361ee;color:#ffffff;text-decoration:none;font-weight:600;font-size:13px;padding:10px 18px;border-radius:8px">View Event Details</a>` +
    `</p>` +
    `<p style="margin:0;color:#64748b;font-size:12px">You are receiving this announcement because you are enrolled in an eligible program on ${escapeHtml(platformName)}.</p>` +
    `</div>`;

  return {
    to,
    subject: `[${platformName}] New Event: ${event.title}`,
    text,
    html,
  };
}

function buildEventUpgradeEmail({ to, name, currentPackageName, platformName, upgradeLink }) {
  const greeting = name ? `Hello ${name},` : 'Hello Learner,';
  const pkgPhrase = currentPackageName ? ` (${currentPackageName})` : '';

  const text = [
    greeting,
    '',
    `A live learning session is currently being organized on ${platformName} for selected learning packages.`,
    '',
    `Your current package${pkgPhrase} does not include access to this particular live event.`,
    '',
    'Upgrade your learning package to unlock access to more live sessions, workshops, and advanced learning opportunities.',
    '',
    'Explore Upgrade Options:',
    upgradeLink,
  ].join('\n');

  const html =
    `<div style="font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;line-height:1.6;max-width:560px;margin:0 auto">` +
    `<h2 style="margin:0 0 14px;font-size:18px;color:#101827">Live Event Happening on Analytics Avenue!</h2>` +
    `<p style="margin:0 0 12px">${escapeHtml(greeting)}</p>` +
    `<p style="margin:0 0 12px">A live learning session is currently being organized on <strong>${escapeHtml(platformName)}</strong> for selected learning packages.</p>` +
    `<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:14px 18px;margin:0 0 16px">` +
    `<p style="margin:0;color:#334155;font-size:14px">Your current package${pkgPhrase ? ` (<strong>${escapeHtml(currentPackageName)}</strong>)` : ''} does not include access to this particular live event.</p>` +
    `</div>` +
    `<p style="margin:0 0 18px;color:#334155;font-size:14px">Upgrade your learning package to unlock access to more live sessions, workshops, and advanced learning opportunities.</p>` +
    `<p style="margin:0 0 22px">` +
    `<a href="${escapeHtml(upgradeLink)}" style="display:inline-block;background:#7c3aed;color:#ffffff;text-decoration:none;font-weight:600;font-size:13px;padding:10px 18px;border-radius:8px">Explore Upgrade Options</a>` +
    `</p>` +
    `<p style="margin:0;color:#64748b;font-size:12px">Explore the available packages and upgrade your learning experience on ${escapeHtml(platformName)}.</p>` +
    `</div>`;

  return {
    to,
    subject: `[${platformName}] Live Event Happening on Analytics Avenue! – Upgrade Options`,
    text,
    html,
  };
}

async function dispatchDeduplicatedEventEmails(learners = [], buildMessage) {
  try {
    const enabled = await settingsService.isNotificationEnabled('learner', 'newEvent');
    if (!enabled) {
      return { attempted: false, skippedSetting: true, sent: 0, failed: 0, uniqueEmails: 0 };
    }

    const settings = await settingsService.get();
    const platformName = settings.general?.platformName || 'Analytics Avenue LMS';

    const seenEmails = new Set();
    const messages = [];
    for (const learner of learners) {
      const email = String(learner?.email || '').trim().toLowerCase();
      if (!email || !EMAIL_PATTERN.test(email) || seenEmails.has(email)) continue;
      seenEmails.add(email);
      messages.push(buildMessage({ learner, email, platformName }));
    }

    if (!messages.length) {
      return { attempted: false, sent: 0, failed: 0, uniqueEmails: 0 };
    }

    const result = await mailService.sendMany(messages);
    return {
      attempted: true,
      uniqueEmails: messages.length,
      sent: Number(result.sent || 0),
      failed: Number(result.failed || 0),
      notConfigured: Boolean(result.notConfigured),
      error: result.error || '',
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
async function sendEventAnnouncementEmails(event, learners = [], { audienceLabel = '' } = {}) {
  const link = `${appUrl()}/events?id=${event._id}`;
  return dispatchDeduplicatedEventEmails(learners, ({ learner, email, platformName }) =>
    buildEventEmail({
      to: email,
      name: learner.name,
      platformName,
      event,
      audienceLabel,
      link,
    })
  );
}

/**
 * Sends separate informational upgrade emails to non-eligible batch learners.
 * Never includes private meeting links or event join actions.
 */
async function sendEventUpgradeEmails(promoLearners = []) {
  const upgradeLink = `${appUrl()}/courses?tab=packages`;
  return dispatchDeduplicatedEventEmails(promoLearners, ({ learner, email, platformName }) =>
    buildEventUpgradeEmail({
      to: email,
      name: learner.name,
      currentPackageName: learner.currentPackageName || '',
      platformName,
      upgradeLink,
    })
  );
}

module.exports = {
  sendEventAnnouncementEmails,
  sendEventUpgradeEmails,
  formatEventDateRange,
};
