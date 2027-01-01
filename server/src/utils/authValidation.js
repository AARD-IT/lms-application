const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_ALLOWED_PATTERN = /^[+]?[\d\s()-]+$/;
const MIN_PASSWORD_LENGTH = 8;
const MAX_NAME_LENGTH = 40;
const MAX_FULL_NAME_LENGTH = 80;
const MAX_PHONE_LENGTH = 20;
const MAX_WORK_ORG_LENGTH = 120;
const MAX_WORK_DETAIL_LENGTH = 80;

const WORK_STATUS_OPTIONS = [
  'Student',
  'Working',
  'Professional',
  'Unemployed',
  'Career Gap',
];

const WORK_STATUS_CANONICAL = new Map(
  WORK_STATUS_OPTIONS.map((opt) => [opt.toLowerCase(), opt])
);

const normaliseEmail = (value) => String(value || '').trim().toLowerCase();

function normaliseWorkStatus(value) {
  const clean = String(value || '').trim().toLowerCase();
  return WORK_STATUS_CANONICAL.get(clean) || '';
}

/**
 * Validates Work Status and its dynamic Student / Working / Professional fields.
 * Clears inactive conditional fields so stale organization/college data is never persisted.
 */
function validateWorkStatusDetails(payload = {}, { requireStatus = false } = {}) {
  const errors = {};
  const hasWorkStatus = Object.prototype.hasOwnProperty.call(payload, 'workStatus');
  const rawStatus = hasWorkStatus ? String(payload.workStatus ?? '').trim() : '';
  const workStatus = normaliseWorkStatus(rawStatus);

  if (requireStatus || (hasWorkStatus && rawStatus !== undefined)) {
    if (!rawStatus) {
      if (requireStatus || hasWorkStatus) {
        errors.workStatus = 'Work status is required';
      }
    } else if (!workStatus) {
      errors.workStatus = 'Please select a valid work status';
    }
  }

  let collegeName = '';
  let department = '';
  let yearOfStudy = '';
  let organizationName = '';
  let designation = '';

  if (workStatus === 'Student') {
    collegeName = String(payload.collegeName || '').trim().slice(0, MAX_WORK_ORG_LENGTH);
    department = String(payload.department || '').trim().slice(0, MAX_WORK_DETAIL_LENGTH);
    yearOfStudy = String(payload.yearOfStudy || '').trim().slice(0, MAX_WORK_DETAIL_LENGTH);

    if (!collegeName) errors.collegeName = 'College name is required';
    if (!department) errors.department = 'Department is required';
    if (!yearOfStudy) errors.yearOfStudy = 'Year of study is required';
  } else if (workStatus === 'Working' || workStatus === 'Professional') {
    organizationName = String(payload.organizationName || '').trim().slice(0, MAX_WORK_ORG_LENGTH);
    designation = String(payload.designation || '').trim().slice(0, MAX_WORK_DETAIL_LENGTH);

    if (!organizationName) errors.organizationName = 'Organization name is required';
    if (!designation) errors.designation = 'Designation is required';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    sanitized: {
      workStatus,
      collegeName,
      department,
      yearOfStudy,
      organizationName,
      designation,
    },
  };
}

/**
 * Derives compatible onboarding fields from the registration Work Status payload.
 */
function deriveOnboardingDefaultsFromWorkStatus({
  workStatus,
  collegeName,
  department,
  organizationName,
  designation,
} = {}) {
  if (workStatus === 'Student') {
    return {
      employmentStatus: 'Fresher',
      ...(collegeName
        ? {
            education: department ? `${collegeName} — ${department}` : collegeName,
          }
        : {}),
    };
  }
  if (workStatus === 'Working' || workStatus === 'Professional') {
    return {
      employmentStatus: 'Currently Employed',
      currentCompany: organizationName || '',
      currentDesignation: designation || '',
    };
  }
  if (workStatus === 'Unemployed') {
    return {
      employmentStatus: 'Unemployed',
    };
  }
  if (workStatus === 'Career Gap') {
    return {
      employmentStatus: 'Career Break',
      hasCareerGap: true,
    };
  }
  return {};
}

/**
 * Validates LMS learner registration fields consistently with the frontend form.
 * Never logs or exposes plaintext passwords.
 */
function validateRegistrationInput(body = {}) {
  const payload = body && typeof body === 'object' ? body : {};
  const errors = {};

  const hasFirstName = Object.prototype.hasOwnProperty.call(payload, 'firstName');
  const hasLastName = Object.prototype.hasOwnProperty.call(payload, 'lastName');

  let rawFirstName = hasFirstName ? String(payload.firstName || '').trim() : '';
  let rawLastName = hasLastName ? String(payload.lastName || '').trim() : '';

  // Support legacy { name } callers only when split name fields were not supplied.
  if (!hasFirstName && !hasLastName && typeof payload.name === 'string' && payload.name.trim()) {
    const parts = payload.name.trim().split(/\s+/);
    rawFirstName = parts[0] || '';
    rawLastName = parts.slice(1).join(' ');
  }

  if (!rawFirstName) {
    errors.firstName = 'First name is required';
  } else if (rawFirstName.length > MAX_NAME_LENGTH) {
    errors.firstName = `First name must be ${MAX_NAME_LENGTH} characters or fewer`;
  }

  if (!rawLastName) {
    errors.lastName = 'Last name is required';
  } else if (rawLastName.length > MAX_NAME_LENGTH) {
    errors.lastName = `Last name must be ${MAX_NAME_LENGTH} characters or fewer`;
  }

  const email = normaliseEmail(payload.email);
  if (!email) {
    errors.email = 'Email address is required';
  } else if (!EMAIL_PATTERN.test(email)) {
    errors.email = 'Enter a valid email address';
  }

  const rawPhone = String(payload.phone || '').trim();
  if (rawPhone) {
    const digits = rawPhone.replace(/\D/g, '');
    if (
      rawPhone.length > MAX_PHONE_LENGTH ||
      !PHONE_ALLOWED_PATTERN.test(rawPhone) ||
      digits.length < 7 ||
      digits.length > 15
    ) {
      errors.phone = 'Enter a valid phone number';
    }
  }

  const rawPassword = typeof payload.password === 'string' ? payload.password : '';
  if (!rawPassword) {
    errors.password = 'Password is required';
  } else if (rawPassword.length < MIN_PASSWORD_LENGTH) {
    errors.password = `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  }

  const rawConfirmPassword =
    typeof payload.confirmPassword === 'string' ? payload.confirmPassword : '';
  if (!rawConfirmPassword) {
    errors.confirmPassword = 'Please confirm your password';
  } else if (rawConfirmPassword !== rawPassword) {
    errors.confirmPassword = 'Passwords do not match';
  }

  // Validate Work Status and conditional Student / Working / Professional fields
  // whenever workStatus is included in the registration payload (always sent by the form).
  const hasWorkStatusKey = Object.prototype.hasOwnProperty.call(payload, 'workStatus');
  const workResult = hasWorkStatusKey
    ? validateWorkStatusDetails(payload, { requireStatus: true })
    : {
        valid: true,
        errors: {},
        sanitized: {
          workStatus: '',
          collegeName: '',
          department: '',
          yearOfStudy: '',
          organizationName: '',
          designation: '',
        },
      };
  Object.assign(errors, workResult.errors);

  const firstName = rawFirstName.slice(0, MAX_NAME_LENGTH);
  const lastName = rawLastName.slice(0, MAX_NAME_LENGTH);
  const name = `${firstName} ${lastName}`.trim().slice(0, MAX_FULL_NAME_LENGTH);

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    sanitized: {
      firstName,
      lastName,
      name,
      email,
      phone: rawPhone.slice(0, MAX_PHONE_LENGTH),
      password: rawPassword,
      ...workResult.sanitized,
    },
  };
}

module.exports = {
  MIN_PASSWORD_LENGTH,
  WORK_STATUS_OPTIONS,
  normaliseEmail,
  normaliseWorkStatus,
  validateWorkStatusDetails,
  deriveOnboardingDefaultsFromWorkStatus,
  validateRegistrationInput,
};
