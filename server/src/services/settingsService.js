const crypto = require('crypto');
const Setting = require('../models/Setting');
const { checkUrl, extractSpreadsheetId, checkAppsScriptUrl } = require('../utils/url');

/**
 * Platform settings: branding, payment gateway, email, notification switches
 * and the learning rules (lesson completion, certificate eligibility, access
 * duration).
 *
 * Stored as one document and cached in memory — progress saves read the
 * learning rules on every call, so this must not cost a query each time.
 * The cache is replaced on every update, and this is a single-process server,
 * so it can never be stale for longer than one write.
 */

const REQUIRED_SUPPORT_RECIPIENTS = [
  'supportteam@analyticsavenue.in',
  'lavanya.consultant@analyticsavenue.in',
];

function normalizeSupportRecipients(list) {
  const incoming = Array.isArray(list)
    ? list
    : String(list || '')
        .split(/[,\n;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
  const envExtra = String(process.env.SUPPORT_NOTIFICATION_RECIPIENTS || '')
    .split(/[,\n;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const merged = [...REQUIRED_SUPPORT_RECIPIENTS, ...envExtra, ...incoming]
    .map((e) => String(e || '').trim().toLowerCase())
    .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
  return Array.from(new Set(merged));
}

const KEY = 'platform';

/** Every setting and its default. A stored document is merged over this. */
const DEFAULTS = {
  branding: {
    platformName: 'AnalyticsAvenue',
    tagline: 'EduTech',
    // The logo image is fixed in the app (client/public/logos) and is not a
    // setting. A logoUrl saved by an older version is ignored by merge().
    supportEmail: '',
  },
  // The branded panel on the left of the sign-in, sign-up and password pages.
  loginPage: {
    heading: 'Learning that remembers where you left off.',
    description:
      'Structured lessons, secure video delivery and progress tracking that keeps every course moving forward.',
    // One bullet per line.
    points: [
      'Pick up any lesson exactly where you stopped',
      'Track completion across every enrolled course',
      'Earn a certificate when a course is finished',
    ].join('\n'),
    // Optional picture under the text — an upcoming batch, an event poster.
    imageUrl: '',
    imageAlt: '',
  },
  // The landing page hero. An empty image keeps the built-in mentor photo.
  homepage: {
    heroImageUrl: '',
    heroImageAlt: 'Analytics Avenue data expert',
    // Optional: clicking the image opens this page (an event, an announcement).
    heroImageLink: '',
  },
  // Where "Enroll Now" enquiries are copied: a Google Apps Script web app
  // attached to the sheet (server/apps-script/EnquiriesSheet.gs).
  integrations: {
    googleSheetEnabled: true,
    // The deployed web app's /exec URL. Rows are sent here.
    googleSheetWebAppUrl: '',
    // Sent with every request and checked by the Apps Script. Stored in MongoDB
    // via Admin Settings (or overridden cleanly by GOOGLE_SHEET_SECRET env var).
    googleSheetSecret: '',
    // Only used for the "Open sheet" button.
    googleSheetId: '1Lk7DjAxcAgfDKZ197vEkcyDXXbSgt1-2BOGDUBpggBM',
    // Blank = the LMS_ENQUIRIES tab (the script's default), created if missing.
    googleSheetTab: '',
    // Spreadsheet ID for learner onboarding profile synchronization.
    onboardingSheetId: '1Lk7DjAxcAgfDKZ197vEkcyDXXbSgt1-2BOGDUBpggBM',
    // Optional specific sheet tab name (blank = auto-detects from workbook's 3 sheets).
    onboardingSheetTab: '',
  },
  // Fixed text on the certificate template. The learner name, course name and
  // month/year are filled in per certificate.
  certificate: {
    companyName: 'Analytics Avenue',
    tagline: 'Building Smarter Teams with AI and L&D',
    title: 'Course Completion Certificate',
    issuerName: 'Subramani',
    issuerTitle: 'Data Scientist',
    issuerRole: 'Chief Data Scientist Mentor',
  },
  payments: {
    // 'manual' — the learner pays by UPI / bank transfer and an admin marks it paid.
    // 'razorpay' — Razorpay Checkout; a verified payment enrols the learner automatically.
    gateway: 'manual',
    currency: 'INR',
    autoEnrolOnSuccess: true,
    razorpayKeyId: '',
    razorpayKeySecret: '',
    razorpayWebhookSecret: '',
    upiId: '',
    bankDetails: '',
    instructions: '',
  },
  email: {
    enabled: false,
    // 'resend' | 'smtp'; '' picks Resend when an API key is available.
    provider: '',
    // Resend (https://resend.com). May instead be set as RESEND_API_KEY in server/.env.
    resendApiKey: '',
    smtpHost: '',
    smtpPort: 587,
    smtpSecure: false,
    smtpUser: '',
    smtpPass: '',
    fromName: 'AnalyticsAvenue',
    fromEmail: '',
    // Also email a copy of in-app notifications, not just password resets.
    notificationCopies: false,
    // Email the assigned learners when a task is published ("Publish now and
    // notify learners") — a separate channel from the in-app bell, so it
    // reaches learners who are signed out.
    taskEmails: true,
    supportNotificationRecipients: [...REQUIRED_SUPPORT_RECIPIENTS],
  },
  notifications: {
    admin: {
      learnerRegistered: true,
      paymentReceived: true,
      paymentPending: true,
      paymentFailed: true,
      taskSubmitted: true,
      learnerEnrolled: true,
      certificateIssued: true,
      newEnquiry: true,
      reviewPosted: true,
    },
    learner: {
      newCourse: true,
      newTask: true,
      taskReviewed: true,
      newEvent: true,
      paymentConfirmed: true,
      certificateReady: true,
    },
  },
  learning: {
    // Share of a lesson video that has to be watched for it to count as complete.
    lessonCompletePercent: 90,
    // Share of a course's lessons that has to be complete to finish the course
    // and earn its certificate.
    certificateCompletionPercent: 100,
    // When on, a course certificate also needs an accepted task submission
    // for that course.
    requireAcceptedTask: false,
    // 0 = lifetime access; otherwise access ends this many days after enrolment.
    accessDurationDays: 0,
    // When off, enrolling in a free course waits for an admin like a paid one.
    freeCourseSelfEnrol: true,
    // All lessons in authorized courses are immediately accessible (no sequential lock).
    sequentialLessons: false,
  },
  activation: {
    systemEnabled: true,
    defaultPinHash: '',
    defaultPinSalt: '',
    pinLength: 4,
    defaultExpiryHours: 24,
    maxFailedAttempts: 5,
    lockoutDurationMinutes: 15,
  },
};

const DEFAULT_SYSTEM_PIN = '1234';

function hashPin(pin, salt) {
  return crypto.createHmac('sha256', salt).update(String(pin).trim()).digest('hex');
}

function verifyPin(candidatePin, salt, storedHash) {
  if (!candidatePin || !salt || !storedHash) return false;
  const candidateHash = hashPin(candidatePin, salt);
  const bufA = Buffer.from(candidateHash, 'hex');
  const bufB = Buffer.from(storedHash, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function ensureDefaultPin(settings) {
  if (!settings.activation) {
    settings.activation = { ...DEFAULTS.activation };
  }
  if (!settings.activation.defaultPinHash || !settings.activation.defaultPinSalt) {
    const salt = crypto.randomBytes(16).toString('hex');
    settings.activation.defaultPinSalt = salt;
    settings.activation.defaultPinHash = hashPin(DEFAULT_SYSTEM_PIN, salt);
  }
  if (settings.activation.systemEnabled === undefined) {
    settings.activation.systemEnabled = true;
  }
  return settings;
}

/** Fields never sent to the browser in clear; the admin sees `hasX` flags instead. */
const SECRET_FIELDS = {
  payments: ['razorpayKeySecret', 'razorpayWebhookSecret'],
  email: ['smtpPass', 'resendApiKey'],
  // The admin gets it inside the ready-to-paste Apps Script instead.
  integrations: ['googleSheetSecret'],
  activation: ['defaultPinHash', 'defaultPinSalt'],
};

let cache = null;

const isPlainObject = (value) => value && typeof value === 'object' && !Array.isArray(value);

/** Defaults with stored values laid over them, one level of sections deep (two for notifications). */
function merge(defaults, stored = {}) {
  const out = {};
  for (const [key, value] of Object.entries(defaults)) {
    const incoming = stored?.[key];
    if (isPlainObject(value)) out[key] = merge(value, isPlainObject(incoming) ? incoming : {});
    else out[key] = incoming === undefined ? value : incoming;
  }
  return out;
}

/** Coerces an incoming value to the type of its default; returns undefined to reject it. */
function coerce(defaultValue, value) {
  if (typeof defaultValue === 'boolean') return Boolean(value);
  if (typeof defaultValue === 'number') {
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  }
  if (Array.isArray(defaultValue)) {
    return normalizeSupportRecipients(value);
  }
  if (typeof defaultValue === 'string') return String(value ?? '').trim().slice(0, 2000);
  return undefined;
}

/** Only known keys, coerced to the right type — never spread a request body into settings. */
function sanitizePatch(defaults, patch) {
  const out = {};
  if (!isPlainObject(patch)) return out;
  for (const [key, value] of Object.entries(patch)) {
    if (!Object.prototype.hasOwnProperty.call(defaults, key)) continue;
    if (isPlainObject(defaults[key])) {
      const nested = sanitizePatch(defaults[key], value);
      if (Object.keys(nested).length) out[key] = nested;
    } else {
      const coerced = coerce(defaults[key], value);
      if (coerced !== undefined) out[key] = coerced;
    }
  }
  return out;
}

/** Range checks that keep the learning rules meaningful. */
function clampLearning(learning) {
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, Math.round(n)));
  learning.lessonCompletePercent = clamp(learning.lessonCompletePercent, 10, 100);
  learning.certificateCompletionPercent = clamp(learning.certificateCompletionPercent, 1, 100);
  learning.accessDurationDays = clamp(learning.accessDurationDays, 0, 3650);
  return learning;
}

/** Every stored link must be http(s) (or one of our own uploads), never javascript: or data:. */
const LINK_FIELDS = [
  ['loginPage', 'imageUrl', 'Sign-in page image', true],
  ['homepage', 'heroImageUrl', 'Homepage image', true],
  ['homepage', 'heroImageLink', 'Homepage image link', false],
];

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

/** Validates and normalises the links in an incoming patch, in place. Throws a 400 on a bad one. */
function validateLinks(clean) {
  for (const [section, key, label, allowUploads] of LINK_FIELDS) {
    if (clean[section]?.[key] === undefined) continue;
    const result = checkUrl(clean[section][key], { allowUploads, label });
    if (result.error) throw badRequest(result.error);
    clean[section][key] = result.value;
  }

  if (clean.integrations?.googleSheetId !== undefined) {
    const raw = clean.integrations.googleSheetId;
    const id = extractSpreadsheetId(raw);
    if (raw && !id) throw badRequest('Paste the Google Sheet link, or the long id from it.');
    clean.integrations.googleSheetId = id;
  }

  if (clean.integrations?.onboardingSheetId !== undefined) {
    const raw = clean.integrations.onboardingSheetId;
    const id = extractSpreadsheetId(raw);
    if (raw && !id) throw badRequest('Paste the Google Sheet link, or the long id from it.');
    clean.integrations.onboardingSheetId = id;
  }

  if (clean.integrations?.googleSheetWebAppUrl !== undefined) {
    const result = checkAppsScriptUrl(clean.integrations.googleSheetWebAppUrl);
    if (result.error) throw badRequest(result.error);
    clean.integrations.googleSheetWebAppUrl = result.value;
  }
}

function applyEnvOverrides(settings) {
  const envSecret = String(process.env.GOOGLE_SHEET_SECRET || '').trim();
  if (!envSecret || !settings?.integrations) return settings;
  return {
    ...settings,
    integrations: {
      ...settings.integrations,
      googleSheetSecret: envSecret,
    },
  };
}

async function loadStored() {
  if (!cache) {
    const doc = await Setting.findOne({ key: KEY }).lean();
    cache = ensureDefaultPin(merge(DEFAULTS, doc?.data));
  }
  return cache;
}

async function get() {
  return applyEnvOverrides(await loadStored());
}

/**
 * Applies a partial update. A secret sent as an empty string is left as it
 * was — the form never receives secrets, so "blank" means "unchanged".
 * Returns { settings, changedSections }.
 */
async function update(patch, userId) {
  const current = await loadStored();

  // Reject any attempt to set or replace PIN values dynamically through Admin Settings
  if (patch.activation) {
    if (patch.activation.defaultPin !== undefined && String(patch.activation.defaultPin).trim() !== '') {
      throw badRequest(
        'Fixed PINs (Class A Tier 2: 8625, Class B Tier 1: 7314, Full LMS Tier 3: 4957) are permanent and cannot be modified.'
      );
    }
    delete patch.activation.defaultPin;
    delete patch.activation.defaultPinHash;
    delete patch.activation.defaultPinSalt;
  }

  const clean = sanitizePatch(DEFAULTS, patch);

  for (const [section, fields] of Object.entries(SECRET_FIELDS)) {
    for (const field of fields) {
      if (clean[section] && clean[section][field] === '') delete clean[section][field];
    }
  }
  validateLinks(clean);

  const next = ensureDefaultPin(merge(DEFAULTS, merge(current, clean)));
  next.learning = clampLearning(next.learning);
  next.email.supportNotificationRecipients = normalizeSupportRecipients(next.email.supportNotificationRecipients);
  if (!['manual', 'razorpay'].includes(next.payments.gateway)) next.payments.gateway = 'manual';
  if (!['', 'resend', 'smtp'].includes(next.email.provider)) next.email.provider = '';
  if (clean.email?.resendApiKey && !/^re_[A-Za-z0-9_-]+$/.test(clean.email.resendApiKey)) {
    throw badRequest('That does not look like a Resend API key — they start with "re_".');
  }
  if (clean.payments?.razorpayKeyId && !/^rzp_(live|test)_[A-Za-z0-9]+$/.test(clean.payments.razorpayKeyId)) {
    throw badRequest('That does not look like a Razorpay Key ID — it starts with "rzp_live_" (or "rzp_test_" for testing).');
  }

  await Setting.findOneAndUpdate(
    { key: KEY },
    { key: KEY, data: next, updatedBy: userId },
    { upsert: true, new: true }
  );
  cache = next;

  return { settings: next, changedSections: Object.keys(clean) };
}

/** The Google Sheet script's shared secret, read from env/settings or created once if absent. */
async function ensureSheetSecret(userId) {
  const current = await get();
  if (current.integrations.googleSheetSecret) return current.integrations.googleSheetSecret;
  const secret = crypto.randomBytes(24).toString('hex');
  await update({ integrations: { googleSheetSecret: secret } }, userId);
  return secret;
}

/** Settings as the admin form sees them: secrets replaced by "is it set" flags. */
function forAdmin(settings) {
  const copy = JSON.parse(JSON.stringify(settings));
  for (const [section, fields] of Object.entries(SECRET_FIELDS)) {
    for (const field of fields) {
      copy[section][`has${field[0].toUpperCase()}${field.slice(1)}`] = Boolean(copy[section][field]);
      copy[section][field] = '';
    }
  }
  if (copy.activation) {
    copy.activation.hasDefaultPin = Boolean(settings.activation?.defaultPinHash);
    copy.activation.systemEnabled = settings.activation?.systemEnabled !== false;
  }
  return copy;
}

/** What any visitor may read: branding, and how to pay. */
function forPublic(settings) {
  const { payments } = settings;
  const razorpayReady =
    payments.gateway === 'razorpay' && Boolean(payments.razorpayKeyId && payments.razorpayKeySecret);
  return {
    branding: settings.branding,
    loginPage: settings.loginPage,
    homepage: settings.homepage,
    certificate: settings.certificate,
    payments: {
      gateway: razorpayReady ? 'razorpay' : 'manual',
      currency: payments.currency,
      razorpayKeyId: razorpayReady ? payments.razorpayKeyId : '',
      upiId: payments.upiId,
      bankDetails: payments.bankDetails,
      instructions: payments.instructions,
    },
    learning: {
      certificateCompletionPercent: settings.learning.certificateCompletionPercent,
      accessDurationDays: settings.learning.accessDurationDays,
    },
  };
}

/** True unless the admin switched this notification off in Settings. */
async function isNotificationEnabled(audience, key) {
  if (!audience || !key) return true;
  const settings = await get();
  return settings.notifications?.[audience]?.[key] !== false;
}

/**
 * Validates a candidate 4-digit PIN against the centralized platform settings.
 * Returns { valid: true } or { valid: false, code, error }
 */
async function verifyDefaultPin(candidatePin) {
  const current = await get();
  if (current.activation?.systemEnabled === false) {
    return {
      valid: false,
      code: 'SYSTEM_DISABLED',
      error: 'Device activation system is currently disabled by administrator. Please contact support.',
    };
  }
  if (!current.activation?.defaultPinHash || !current.activation?.defaultPinSalt) {
    return {
      valid: false,
      code: 'NO_DEFAULT_PIN',
      error: 'No default activation PIN is configured on the platform.',
    };
  }
  const isMatch = verifyPin(candidatePin, current.activation.defaultPinSalt, current.activation.defaultPinHash);
  if (isMatch) {
    return { valid: true };
  }
  return { valid: false, code: 'INVALID_PIN', error: 'Invalid activation PIN' };
}

module.exports = {
  get,
  update,
  forAdmin,
  forPublic,
  isNotificationEnabled,
  ensureSheetSecret,
  verifyDefaultPin,
  hashPin,
  verifyPin,
  DEFAULTS,
};
