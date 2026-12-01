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

/**
 * Predefined, immutable 3-Category Fixed PIN Access System.
 * PINs are permanent category access keys and must never be generated,
 * regenerated, or edited dynamically.
 */
const FIXED_PIN_CATEGORIES = Object.freeze({
  A: Object.freeze({
    category: 'A',
    pin: '7314',
    packageIdentifier: 'core-skills',
    tier: 1,
    name: 'Category A – Core Skills Package',
    packageName: 'Core Skills Package – Tier 1',
    accessSummary: 'Python for Data Analytics, SQL, Power BI',
    isFullAccess: false,
  }),
  B: Object.freeze({
    category: 'B',
    pin: '8625',
    packageIdentifier: 'advanced-skills',
    tier: 2,
    name: 'Category B – Advanced Skills Package',
    packageName: 'Advanced Skills Package – Tier 2',
    accessSummary: 'Python for Data Analytics, SQL, Power BI, Statistics, Workshop',
    isFullAccess: false,
  }),
  C: Object.freeze({
    category: 'C',
    pin: '4957',
    packageIdentifier: 'full-lms',
    tier: 3,
    name: 'Category C – Full LMS Package',
    packageName: 'Full LMS Package – Tier 3',
    accessSummary: 'Full LMS Access (Python, SQL, Power BI, Statistics, Workshop, Data Science, Generative AI)',
    isFullAccess: true,
  }),
});

const FIXED_PIN_LIST = Object.freeze(Object.values(FIXED_PIN_CATEGORIES));

function resolveCategoryByPin(pin) {
  const cleanPin = String(pin || '').trim();
  return FIXED_PIN_LIST.find((c) => c.pin === cleanPin) || null;
}

function resolveCategoryByInput(value) {
  const clean = String(value || '').trim().toUpperCase();
  if (FIXED_PIN_CATEGORIES[clean]) return FIXED_PIN_CATEGORIES[clean];
  const lower = clean.toLowerCase();
  return (
    FIXED_PIN_LIST.find(
      (c) =>
        c.packageIdentifier === lower ||
        c.pin === lower ||
        `category_${c.category.toLowerCase()}` === lower ||
        `category ${c.category.toLowerCase()}` === lower
    ) || null
  );
}

module.exports = {
  COURSE_ACCESS_STATUS,
  ACTIVATION_STATUS,
  PAYMENT_STATUS,
  USER_ROLES,
  ADMIN_ROLES,
  ENROLLMENT_GATEWAYS,
  FIXED_PIN_CATEGORIES,
  FIXED_PIN_LIST,
  resolveCategoryByPin,
  resolveCategoryByInput,
};
