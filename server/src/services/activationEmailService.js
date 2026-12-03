const mailService = require('./mailService');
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

/**
 * Base email layout wrapper following Analytics Avenue theme:
 * Deep Navy: #101827, Electric Blue: #4361EE, Light Grey: #F8FAFC, Dark Slate: #1E293B
 */
function wrapEmailTemplate({ title, heading, subtitle, contentHtml, footerNote }) {
  const deepNavy = '#101827';
  const electricBlue = '#4361EE';
  const lightGrey = '#F8FAFC';
  const slateText = '#1E293B';
  const mutedText = '#64748B';

  return `<!DOCTYPE html>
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
              <h2 style="margin:0;color:#ffffff;font-size:20px;font-weight:700;letter-spacing:0.5px;">Analytics Avenue</h2>
              <p style="margin:4px 0 0 0;color:#94A3B8;font-size:12px;text-transform:uppercase;letter-spacing:1px;">Security & Course Activation</p>
            </td>
          </tr>
          <!-- Main Content -->
          <tr>
            <td style="padding:32px 30px;">
              <h1 style="margin:0 0 8px 0;font-size:20px;font-weight:700;color:${deepNavy};">${escapeHtml(heading)}</h1>
              ${subtitle ? `<p style="margin:0 0 24px 0;font-size:14px;color:${mutedText};">${escapeHtml(subtitle)}</p>` : ''}
              ${contentHtml}
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td style="background:#F1F5F9;padding:20px 30px;border-top:1px solid #E2E8F0;text-align:center;">
              <p style="margin:0;font-size:12px;color:${mutedText};">
                ${footerNote || 'This is an automated notification from Analytics Avenue LMS. If you did not request this, please contact support immediately.'}
              </p>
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
 * Deprecated: Manual individual PIN emails are disabled for new learners.
 * Preserved as a safe no-op export for module compatibility.
 */
async function sendActivationPinEmail() {
  return {
    skipped: true,
    disabled: true,
    reason: 'Manual individual PIN generation and email delivery have been removed for new learners.',
  };
}

/**
 * Sends notification when device activation is reset by Admin
 */
async function sendActivationResetEmail({ studentName, email }) {
  const url = `${appUrl()}/courses`;
  const contentHtml = `
    <p style="margin:0 0 16px 0;font-size:15px;line-height:1.5;">Dear <strong>${escapeHtml(studentName)}</strong>,</p>
    <p style="margin:0 0 16px 0;font-size:15px;line-height:1.5;">
      Your device activation for Analytics Avenue LMS has been reset by the administrator. Previous device bindings have been cleared.
    </p>
    <p style="margin:0 0 16px 0;font-size:15px;line-height:1.5;">
      You can now reactivate your authorized course package on your new device from <a href="${escapeHtml(url)}" style="color:#4361EE;font-weight:600;">Browse Courses</a> using your assigned category PIN.
    </p>
  `;

  const html = wrapEmailTemplate({
    title: 'LMS Device Activation Reset',
    heading: 'Device Activation Reset by Administrator',
    contentHtml,
  });

  return await mailService.sendMail({
    to: email,
    subject: 'LMS Device Activation Reset - Analytics Avenue',
    text: `Hi ${studentName},\n\nYour LMS device activation has been reset by the administrator. You can now reactivate from ${url}.\n\nAnalytics Avenue LMS`,
    html,
  });
}

/**
 * Sends notification when device activation is revoked by Admin
 */
async function sendActivationRevokedEmail({ studentName, email, reason }) {
  const contentHtml = `
    <p style="margin:0 0 16px 0;font-size:15px;line-height:1.5;">Dear <strong>${escapeHtml(studentName)}</strong>,</p>
    <p style="margin:0 0 16px 0;font-size:15px;line-height:1.5;">
      Your course device activation has been revoked by the administrator.
    </p>
    ${reason ? `<p style="margin:0 0 16px 0;font-size:14px;color:#B91C1C;"><strong>Reason:</strong> ${escapeHtml(reason)}</p>` : ''}
    <p style="margin:0 0 16px 0;font-size:14px;color:#64748B;">
      If you believe this is in error, please contact support.
    </p>
  `;

  const html = wrapEmailTemplate({
    title: 'Course Activation Revoked',
    heading: 'Course Activation Revoked',
    contentHtml,
  });

  return await mailService.sendMail({
    to: email,
    subject: 'Course Activation Revoked - Analytics Avenue',
    text: `Hi ${studentName},\n\nYour course activation has been revoked.\nReason: ${reason || 'N/A'}\n\nAnalytics Avenue LMS`,
    html,
  });
}

module.exports = {
  sendActivationPinEmail,
  sendActivationResetEmail,
  sendActivationRevokedEmail,
  formatIST,
};
