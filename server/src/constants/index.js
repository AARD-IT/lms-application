/**
 * Centralized business statuses, roles, and configuration enums for the LMS backend.
 * Eliminates scattered magic strings and hardcoded status values across models and controllers.
 */

const COURSE_ACCESS_STATUS = Object.freeze({
  ACCESS_GRANTED: 'ACCESS_GRANTED',
  ACTIVATION_PENDING: 'ACTIVATION_PENDING',
  PAYMENT_PENDING: 'PAYMENT_PENDING',
  LOCKED: 'LOCKED',
  SUSPENDED: 'SUSPENDED',
});

const ACTIVATION_STATUS = Object.freeze({
  PAYMENT_PENDING: 'payment_pending',
  PAYMENT_VERIFIED: 'payment_verified',
  COURSE_AUTHORIZED: 'course_authorized',
  PIN_GENERATED: 'pin_generated',
  NOT_ACTIVATED: 'not_activated',
  ACTIVATED: 'activated',
  EXPIRED: 'expired',
  REVOKED: 'revoked',
});

const PAYMENT_STATUS = Object.freeze({
  PENDING: 'pending',
  VERIFIED: 'verified',
  COMPLETED: 'completed',
  FAILED: 'failed',
  REFUNDED: 'refunded',
  CANCELLED: 'cancelled',
});

const USER_ROLES = Object.freeze({
  STUDENT: 'student',
  ADMIN: 'admin',
});

const ADMIN_ROLES = Object.freeze({
  SUPER_ADMIN: 'super_admin',
  SUPPORT: 'support',
  REVIEWER: 'reviewer',
});

const ENROLLMENT_GATEWAYS = Object.freeze({
  MANUAL: 'manual',
  RAZORPAY: 'razorpay',
  FREE: 'free',
});

const PAYMENT_SOURCES = Object.freeze({
  LMS_RAZORPAY: 'lms_razorpay',
  EXTERNAL_RAZORPAY: 'external_razorpay',
  MANUAL_ADMIN: 'manual_admin',
  FREE_COUPON: 'free_or_coupon',
  OTHER: 'other',
});

const PAYMENT_SOURCE_LABELS = Object.freeze({
  [PAYMENT_SOURCES.LMS_RAZORPAY]: 'LMS Razorpay',
  [PAYMENT_SOURCES.EXTERNAL_RAZORPAY]: 'External Company Razorpay',
  [PAYMENT_SOURCES.MANUAL_ADMIN]: 'Manual Admin Verified',
  [PAYMENT_SOURCES.FREE_COUPON]: 'Free / Coupon Access',
  [PAYMENT_SOURCES.OTHER]: 'Other Verified Source',
});

const TIER_TO_PACKAGE_IDENTIFIER = Object.freeze({
  1: 'core-skills',
  2: 'advanced-skills',
  3: 'full-lms',
});

const classATier = Number(process.env.LMS_CLASS_A_TIER || 2);
const classBTier = Number(process.env.LMS_CLASS_B_TIER || 1);
const classAPin = String(process.env.LMS_CLASS_A_PIN || '8625').trim();
const classBPin = String(process.env.LMS_CLASS_B_PIN || '7314').trim();
const fullAccessPin = String(process.env.LMS_FULL_ACCESS_PIN || '4957').trim();

/**
 * Centralized Class A / Class B / Full LMS PIN & Tier configuration:
 * - Class A (first spreadsheet tab) -> Tier 2 (Advanced Skills Package) using PIN 8625
 * - Class B (second spreadsheet tab) -> Tier 1 (Core Skills Package) using PIN 7314
 * - Full LMS eligible students -> Tier 3 (Full LMS Package) using PIN 4957
 */
const FIXED_PIN_CATEGORIES = Object.freeze({
  A: Object.freeze({
    category: 'A',
    className: 'Class A',
    pin: classAPin,
    packageIdentifier: TIER_TO_PACKAGE_IDENTIFIER[classATier] || 'advanced-skills',
    tier: classATier,
    sheetTabEnv: 'LMS_CLASS_A_TAB',
    sheetTabName: String(process.env.LMS_CLASS_A_TAB || 'Class A').trim(),
    sheetTabIndex: 0,
    name: 'Class A – Advanced Skills Package (Tier 2)',
    packageName: 'Advanced Skills Package – Tier 2',
    accessSummary: 'Python for Data Analytics, SQL, Power BI, Statistics, Workshop',
    isFullAccess: false,
  }),
  B: Object.freeze({
    category: 'B',
    className: 'Class B',
    pin: classBPin,
    packageIdentifier: TIER_TO_PACKAGE_IDENTIFIER[classBTier] || 'core-skills',
    tier: classBTier,
    sheetTabEnv: 'LMS_CLASS_B_TAB',
    sheetTabName: String(process.env.LMS_CLASS_B_TAB || 'Class B').trim(),
    sheetTabIndex: 1,
    name: 'Class B – Core Skills Package (Tier 1)',
    packageName: 'Core Skills Package – Tier 1',
    accessSummary: 'Python for Data Analytics, SQL, Power BI',
    isFullAccess: false,
  }),
  C: Object.freeze({
    category: 'C',
    className: 'Full LMS',
    pin: fullAccessPin,
    packageIdentifier: 'full-lms',
    tier: 3,
    sheetTabEnv: null,
    sheetTabName: null,
    sheetTabIndex: null,
    name: 'Full LMS Package – Tier 3',
    packageName: 'Full LMS Package – Tier 3',
    accessSummary: 'Full LMS Access (Python, SQL, Power BI, Statistics, Workshop, Data Science, Generative AI)',
    isFullAccess: true,
  }),
});

const FIXED_PIN_LIST = Object.freeze(Object.values(FIXED_PIN_CATEGORIES));

const PORTAL_BENEFIT_LABELS = Object.freeze({
  AI_JOB_PORTAL: 'AI Job Portal Access',
  PROJECT_PORTAL: 'Project Portal Access',
});

/**
 * Three-tier coupon package definitions used alongside existing PIN categories.
 * Course permissions are resolved dynamically from database Course documents;
 * Tier 3 (Full LMS) automatically includes AI Job Portal and Project Portal access.
 * Tier 1 and Tier 2 only grant portal access when explicitly enabled by an admin.
 */
const COUPON_PACKAGE_TIERS = Object.freeze({
  full_lms: Object.freeze({
    key: 'full_lms',
    label: 'Full LMS',
    packageIdentifier: 'full-lms',
    tier: 3,
    portalAccess: Object.freeze({ jobPortal: true, projectPortal: true }),
  }),
  partial_lms: Object.freeze({
    key: 'partial_lms',
    label: 'Partial LMS',
    packageIdentifier: 'advanced-skills',
    tier: 2,
    portalAccess: Object.freeze({ jobPortal: false, projectPortal: false }),
  }),
  basic_lms: Object.freeze({
    key: 'basic_lms',
    label: 'Basic LMS',
    packageIdentifier: 'core-skills',
    tier: 1,
    portalAccess: Object.freeze({ jobPortal: false, projectPortal: false }),
  }),
});

function resolveCouponTierByInput(value) {
  const raw = String(value || '').trim().toLowerCase().replace(/[–—-]+/g, '_').replace(/\s+/g, '_');
  if (!raw) return null;
  if (COUPON_PACKAGE_TIERS[raw]) return COUPON_PACKAGE_TIERS[raw];
  if (raw === 'full' || raw === 'full_lms_package' || raw === 'tier_3') return COUPON_PACKAGE_TIERS.full_lms;
  if (raw === 'partial' || raw === 'partial_lms_package' || raw === 'advanced_skills' || raw === 'tier_2') {
    return COUPON_PACKAGE_TIERS.partial_lms;
  }
  if (raw === 'basic' || raw === 'basic_lms_package' || raw === 'core_skills' || raw === 'tier_1') {
    return COUPON_PACKAGE_TIERS.basic_lms;
  }
  return null;
}

const RESTRICTED_COURSE_MESSAGE = 'Upgrade your learning package to access this course.';

function resolveCategoryByPin(pin) {
  const cleanPin = String(pin || '').trim();
  return FIXED_PIN_LIST.find((c) => c.pin === cleanPin) || null;
}

function resolveCategoryByInput(value) {
  const clean = String(value || '').trim().toUpperCase();
  if (!clean) return null;
  if (FIXED_PIN_CATEGORIES[clean]) return FIXED_PIN_CATEGORIES[clean];
  const lower = clean.toLowerCase();
  const normalized = lower
    .replace(/[–—-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const exactMatch = FIXED_PIN_LIST.find(
    (c) =>
      c.packageIdentifier === lower ||
      c.pin === lower ||
      c.className.toLowerCase() === lower ||
      c.name.toLowerCase().replace(/[–—-]/g, ' ').replace(/\s+/g, ' ').trim() === normalized ||
      c.packageName.toLowerCase().replace(/[–—-]/g, ' ').replace(/\s+/g, ' ').trim() === normalized ||
      `tier ${c.tier}` === normalized ||
      `tier_${c.tier}` === lower ||
      `category_${c.category.toLowerCase()}` === lower ||
      `category ${c.category.toLowerCase()}` === normalized ||
      `class_${c.category.toLowerCase()}` === lower ||
      `class ${c.category.toLowerCase()}` === normalized ||
      (c.sheetTabName && c.sheetTabName.toLowerCase() === lower)
  );
  if (exactMatch) return exactMatch;

  // Match package name prefixes/substrings when onboarding sheet specifies tier/package descriptions
  if (normalized.includes('full lms') || normalized.includes('tier 3') || normalized === 'category c' || normalized === 'class c') {
    return FIXED_PIN_CATEGORIES.C;
  }
  if (normalized.includes('advanced skills') || normalized.includes('tier 2')) {
    return FIXED_PIN_CATEGORIES.A;
  }
  if (normalized.includes('core skills') || normalized.includes('tier 1')) {
    return FIXED_PIN_CATEGORIES.B;
  }
  return null;
}

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_STALE_MS =
  Math.max(1, Number(process.env.LMS_SESSION_INACTIVITY_MINUTES || 15)) * 60 * 1000;

module.exports = {
  COURSE_ACCESS_STATUS,
  ACTIVATION_STATUS,
  PAYMENT_STATUS,
  USER_ROLES,
  ADMIN_ROLES,
  ENROLLMENT_GATEWAYS,
  PAYMENT_SOURCES,
  PAYMENT_SOURCE_LABELS,
  FIXED_PIN_CATEGORIES,
  FIXED_PIN_LIST,
  COUPON_PACKAGE_TIERS,
  PORTAL_BENEFIT_LABELS,
  RESTRICTED_COURSE_MESSAGE,
  resolveCategoryByPin,
  resolveCategoryByInput,
  resolveCouponTierByInput,
  SESSION_TTL_MS,
  SESSION_STALE_MS,
};
