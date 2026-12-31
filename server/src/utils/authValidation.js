const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_ALLOWED_PATTERN = /^[+]?[\d\s()-]+$/;
const MIN_PASSWORD_LENGTH = 8;
const MAX_NAME_LENGTH = 40;
const MAX_FULL_NAME_LENGTH = 80;
const MAX_PHONE_LENGTH = 20;

const normaliseEmail = (value) => String(value || '').trim().toLowerCase();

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
    },
  };
}

module.exports = {
  MIN_PASSWORD_LENGTH,
  normaliseEmail,
  validateRegistrationInput,
};
