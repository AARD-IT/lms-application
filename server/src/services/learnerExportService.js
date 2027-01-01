/**
 * Learner Profile Export & Spreadsheet Preparation Service
 * Provides structured, clean dictionary mapping of learner profile data
 * to facilitate future Excel / Google Sheet integration without dummy connections.
 */

const { resolveCategoryByInput } = require('../constants');

const SPREADSHEET_COLUMNS = [
  'User ID',
  'Full Name',
  'Email Address',
  'Primary Phone (Phone 1)',
  'Secondary Phone (Phone 2)',
  'Age',
  'City',
  'Country',
  'Highest Qualification',
  'Work Status',
  'College Name',
  'Department',
  'Year of Study',
  'Organization Name',
  'Designation',
  'Current Designation',
  'Employment Status',
  'Career Gap',
  'Career Gap Duration',
  'Career Gap Reason',
  'Current Company',
  'Joining Date',
  'Current CTC (LPA)',
  'Previous Company',
  'Previous Designation',
  'Resume Drive Link',
  'Payment Receipt Drive Link',
  'Payment Receipt Notes',
  'Learning Objectives',
  'Career Headline',
  'Program Joining Date',
  'Profile Completed',
  'Onboarding Submitted At',
  'Assigned Package',
  'Assigned PIN Category',
  'Activation Status',
  'Payment Status',
  'Registered At',
  'Last Synced At',
];

const SIGNUP_SPREADSHEET_COLUMNS = [
  'First Name',
  'Full Name',
  'Last Name',
  'Email Address',
  'Phone Number',
  'Signup Date & Time',
  'Account Role',
  'Registration Status',
  'Profile Completed',
  'Program Enrolled',
  'Coupon Applied',
  'Coupon Applied',
  'Access Package',
  'Enrollment Method',
  'LMS Access Status',
  'Coupon Code',
  'Enrollment Category',
  'Enrollment Source',
  'Coupon Redemption Status',
  'User ID',
];

/**
 * Safely splits a learner's full name into first/last components when explicit
 * firstName/lastName fields are absent on historical records.
 */
function splitNameParts(fullName = '', explicitFirst = '', explicitLast = '') {
  const cleanFirst = String(explicitFirst || '').trim();
  const cleanLast = String(explicitLast || '').trim();
  if (cleanFirst || cleanLast) {
    return { firstName: cleanFirst, lastName: cleanLast };
  }
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: '', lastName: '' };
  if (parts.length === 1) return { firstName: parts[0], lastName: '' };
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(' '),
  };
}

/**
 * Prepares strictly non-secret learner signup metadata for the Google Sheets
 * `signup` worksheet. Never includes passwords, hashes, JWTs, session IDs,
 * or reset tokens.
 */
function prepareSignupSpreadsheetRow(user, extra = {}) {
  if (!user) return null;
  const fullName = String(user.name || '').trim();
  const { firstName, lastName } = splitNameParts(fullName, user.firstName, user.lastName);
  const signupTimestamp = user.createdAt ? new Date(user.createdAt).toISOString() : '';

  return {
    'User ID': String(user._id || user.id || ''),
    'First Name': firstName,
    'Last Name': lastName,
    'Full Name': fullName,
    'Email Address': String(user.email || '').trim().toLowerCase(),
    'Phone Number': String(user.phone || '').trim(),
    'Signup Date & Time': signupTimestamp,
    'Account Role': String(user.role || 'student'),
    'Registration Status': String(user.status || 'active'),
    'Profile Completed': user.profileCompleted ? 'Yes' : 'No',
    ...(extra.programEnrolled !== undefined ? { 'Program Enrolled': extra.programEnrolled } : {}),
    ...(extra.couponApplied !== undefined ? { 'Coupon Applied': extra.couponApplied } : {}),
    ...(extra.couponCode !== undefined ? { 'Coupon Code': extra.couponCode } : {}),
    ...(extra.accessPackage !== undefined ? { 'Access Package': extra.accessPackage } : {}),
    ...(extra.enrollmentMethod !== undefined ? { 'Enrollment Method': extra.enrollmentMethod } : {}),
    ...(extra.lmsAccessStatus !== undefined ? { 'LMS Access Status': extra.lmsAccessStatus } : {}),
    ...(extra.enrollmentCategory !== undefined ? { 'Enrollment Category': extra.enrollmentCategory } : {}),
    ...(extra.enrollmentSource !== undefined ? { 'Enrollment Source': extra.enrollmentSource } : {}),
    ...(extra.couponRedemptionStatus !== undefined
      ? { 'Coupon Redemption Status': extra.couponRedemptionStatus }
      : {}),
  };
}

/**
 * Resolves the canonical display name ("Category A", "Category B", or "Category C")
 * strictly from backend-validated activation/package fields. Never guesses on
 * ambiguous or unactivated records and never exposes raw 4-digit PINs.
 */
function resolveAssignedPinCategory(activation = null) {
  if (!activation) return '';

  const explicitCategory = String(activation.pinCategory || activation.sheetsVerifiedCategory || '')
    .trim()
    .toUpperCase();
  if (explicitCategory === 'A' || explicitCategory === 'B' || explicitCategory === 'C') {
    return `Category ${explicitCategory}`;
  }

  // Only infer from historical packageIdentifier when activation actually completed.
  const isActivated = activation.isActivated === true || activation.status === 'activated';
  if (!isActivated) return '';

  const pkgIdent = String(
    activation.packageIdentifier || activation.packageId?.identifier || ''
  ).trim().toLowerCase();
  if (!['core-skills', 'advanced-skills', 'full-lms'].includes(pkgIdent)) {
    return '';
  }

  const matched = resolveCategoryByInput(pkgIdent);
  return matched?.category ? `Category ${matched.category}` : '';
}

/**
 * Maps internal User, DeviceActivation, and Entitlement states to the canonical
 * spreadsheet Activation Status values:
 *   Active | Pending | Inactive | Suspended | Expired
 */
function resolveCanonicalActivationStatus(user, activation = null, effectiveAccess = null, now = new Date()) {
  if (!user) return 'Inactive';
  if (user.status === 'suspended') return 'Suspended';
  if (user.status === 'deleted') return 'Inactive';

  const pinExpired =
    Boolean(activation?.pinExpiresAt) &&
    !activation?.isActivated &&
    activation?.status === 'pin_generated' &&
    new Date(activation.pinExpiresAt) <= now;

  if (activation?.status === 'expired' || pinExpired) {
    return 'Expired';
  }
  if (effectiveAccess?.effectiveAccessStatus === 'Expired' && activation?.status !== 'revoked') {
    return 'Expired';
  }

  if (
    activation?.isActivated === true ||
    activation?.status === 'activated' ||
    user.fullAccess === true ||
    effectiveAccess?.effectiveAccessStatus === 'Active'
  ) {
    return 'Active';
  }

  if (
    ['payment_pending', 'payment_verified', 'course_authorized', 'pin_generated'].includes(activation?.status) ||
    effectiveAccess?.effectiveAccessStatus === 'Pending'
  ) {
    return 'Pending';
  }

  return 'Inactive';
}

function prepareLearnerSpreadsheetRow(user, activation = null, extra = {}) {
  if (!user) return null;

  const assignedPinCategory = resolveAssignedPinCategory(activation);
  const activationStatus = resolveCanonicalActivationStatus(user, activation, extra.effectiveAccess || null);
  const syncedAtValue = extra.syncedAt || user.googleSheetsSyncedAt || null;
  const lastSyncedAtStr = syncedAtValue ? new Date(syncedAtValue).toISOString() : '';

  return {
    'User ID': String(user._id || user.id || ''),
    'Learner Name': user.name || '',
    'Full Name': user.name || '',
    'Email': user.email || '',
    'Email Address': user.email || '',
    'Primary Phone (Phone 1)': user.phone || '',
    'Secondary Phone (Phone 2)': user.phone2 || '',
    'Age': user.age != null ? user.age : '',
    'City': user.city || '',
    'Country': user.country || 'India',
    'Highest Qualification': user.education || '',
    'Work Status': user.workStatus || '',
    'College Name': user.collegeName || '',
    'Department': user.department || '',
    'Year of Study': user.yearOfStudy || '',
    'Organization Name': user.organizationName || '',
    'Designation': user.designation || '',
    'Current Designation': user.currentDesignation || '',
    'Employment Status': user.employmentStatus || 'Fresher',
    'Career Gap': user.hasCareerGap ? 'Yes' : 'No',
    'Career Gap Duration': user.careerGapDuration || '',
    'Career Gap Reason': user.careerGapReason || '',
    'Current Company': user.currentCompany || '',
    'Joining Date': user.joiningDate ? new Date(user.joiningDate).toISOString().split('T')[0] : '',
    'Current CTC (LPA)': user.currentCtc ? Number(user.currentCtc) || user.currentCtc : '',
    'Previous Company': user.previousCompany || '',
    'Previous Designation': user.previousDesignation || '',
    'Resume Drive Link': user.resumeUrl || '',
    'Payment Receipt Drive Link': user.paymentReceiptUrl || '',
    'Payment Receipt Notes': user.paymentReceiptNotes || '',
    'Learning Objectives': user.learningObjectives || user.bio || '',
    'Career Headline': user.headline || '',
    'Program Joining Date': user.programJoiningDate ? new Date(user.programJoiningDate).toISOString().split('T')[0] : '',
    'Profile Completed': user.profileCompleted ? 'Yes' : 'No',
    'Onboarding Submitted At': user.onboardingSubmittedAt ? new Date(user.onboardingSubmittedAt).toISOString() : '',
    'Assigned Package':
      extra.effectiveAccess?.effectiveAccessPackage ||
      activation?.packageName ||
      'None Assigned',
    'Assigned PIN Category': assignedPinCategory,
    'Activation Status': activationStatus,
    'Payment Status':
      activation?.paymentStatus === 'verified' ||
      extra.effectiveAccess?.effectiveAccessStatus === 'Active'
        ? 'Verified'
        : 'Pending Admin Verification',
    'Registered At': user.createdAt ? new Date(user.createdAt).toISOString() : '',
    'Last Synced At': lastSyncedAtStr,

    // Raw keys for programmatic JSON consumers
    userId: String(user._id || user.id || ''),
    name: user.name || '',
    email: user.email || '',
    phone1: user.phone || '',
    phone2: user.phone2 || '',
    age: user.age != null ? user.age : '',
    city: user.city || '',
    country: user.country || 'India',
    education: user.education || '',
    currentDesignation: user.currentDesignation || '',
    employmentStatus: user.employmentStatus || 'Fresher',
    hasCareerGap: user.hasCareerGap ? 'Yes' : 'No',
    careerGapDuration: user.careerGapDuration || '',
    careerGapReason: user.careerGapReason || '',
    currentCompany: user.currentCompany || '',
    joiningDate: user.joiningDate ? new Date(user.joiningDate).toISOString().split('T')[0] : '',
    currentCtc: user.currentCtc || '',
    previousCompany: user.previousCompany || '',
    previousDesignation: user.previousDesignation || '',
    resumeUrl: user.resumeUrl || '',
    paymentReceiptUrl: user.paymentReceiptUrl || '',
    paymentReceiptNotes: user.paymentReceiptNotes || '',
    learningObjectives: user.learningObjectives || user.bio || '',
    headline: user.headline || '',
    programJoiningDate: user.programJoiningDate ? new Date(user.programJoiningDate).toISOString().split('T')[0] : '',
    assignedPackage: activation?.packageName || '',
    assignedPinCategory,
    activationStatus,
    lastSyncedAt: lastSyncedAtStr,
    paymentStatus: activation?.paymentStatus || '',
    createdAt: user.createdAt ? new Date(user.createdAt).toISOString() : '',
  };
}

module.exports = {
  prepareLearnerSpreadsheetRow,
  prepareSignupSpreadsheetRow,
  splitNameParts,
  resolveAssignedPinCategory,
  resolveCanonicalActivationStatus,
  SPREADSHEET_COLUMNS,
  SIGNUP_SPREADSHEET_COLUMNS,
};
