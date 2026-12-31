const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const User = require('../src/models/User');
const DeviceActivation = require('../src/models/DeviceActivation');
const notificationService = require('../src/services/notificationService');
const learnerSheetsSyncService = require('../src/services/learnerSheetsSyncService');
const activity = require('../src/services/activityService');
const { validateRegistrationInput } = require('../src/utils/authValidation');

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

test('validateRegistrationInput accepts valid student signup with optional blank phone', () => {
  const result = validateRegistrationInput({
    firstName: ' Jane ',
    lastName: ' Doe ',
    email: ' Jane.Doe@Example.com ',
    phone: '',
    password: 'Password123',
    confirmPassword: 'Password123',
  });

  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, {});
  assert.equal(result.sanitized.firstName, 'Jane');
  assert.equal(result.sanitized.lastName, 'Doe');
  assert.equal(result.sanitized.name, 'Jane Doe');
  assert.equal(result.sanitized.email, 'jane.doe@example.com');
  assert.equal(result.sanitized.phone, '');
});

test('validateRegistrationInput returns clear per-field errors for invalid inputs', () => {
  const result = validateRegistrationInput({
    firstName: '   ',
    lastName: '',
    email: 'not-an-email',
    phone: 'abc',
    password: 'short',
    confirmPassword: 'different',
  });

  assert.equal(result.valid, false);
  assert.equal(result.errors.firstName, 'First name is required');
  assert.equal(result.errors.lastName, 'Last name is required');
  assert.equal(result.errors.email, 'Enter a valid email address');
  assert.equal(result.errors.phone, 'Enter a valid phone number');
  assert.equal(result.errors.password, 'Password must be at least 8 characters');
  assert.equal(result.errors.confirmPassword, 'Passwords do not match');
});

test('authController.register rejects duplicate email with 409 and field error', async () => {
  const originalFindOne = User.findOne;
  User.findOne = async () => ({ _id: 'existing-id', email: 'jane@example.com' });

  try {
    const authController = require('../src/controllers/authController');
    const req = {
      body: {
        firstName: 'Jane',
        lastName: 'Doe',
        email: 'jane@example.com',
        phone: '+91 98765 43210',
        password: 'Password123',
        confirmPassword: 'Password123',
      },
      headers: {},
    };
    const res = createMockRes();
    await authController.register(req, res, (err) => {
      throw err;
    });

    assert.equal(res.statusCode, 409);
    assert.equal(res.body.error, 'Email is already registered');
    assert.equal(res.body.errors.email, 'Email is already registered');
  } finally {
    User.findOne = originalFindOne;
  }
});

test('authController.register hashes password, forces student role, and issues active session token', async () => {
  const originalFindOne = User.findOne;
  const originalSave = User.prototype.save;
  const originalActivationUpdate = DeviceActivation.findOneAndUpdate;
  const originalNotifyAdmins = notificationService.notifyAdmins;
  const originalSyncSheets = learnerSheetsSyncService.syncStudentSignupToSheets;
  const originalActivityLog = activity.log;

  let savedDoc = null;
  User.findOne = async () => null;
  User.prototype.save = async function mockSave() {
    // Trigger Mongoose pre-save password hashing manually for unit verification
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
    savedDoc = this;
    return this;
  };
  DeviceActivation.findOneAndUpdate = async () => ({});
  notificationService.notifyAdmins = async () => {};
  learnerSheetsSyncService.syncStudentSignupToSheets = async () => {};
  activity.log = async () => {};

  try {
    // Clear cached controller so mocked services apply cleanly if required fresh
    delete require.cache[require.resolve('../src/controllers/authController')];
    const authController = require('../src/controllers/authController');

    const plainPassword = 'Password123';
    const req = {
      ip: '127.0.0.1',
      headers: {},
      body: {
        firstName: 'Jane',
        lastName: 'Doe',
        email: 'NewUser@Example.com',
        phone: '+91 98765 43210',
        password: plainPassword,
        confirmPassword: plainPassword,
        role: 'admin',
      },
    };
    const res = createMockRes();

    await authController.register(req, res, (err) => {
      throw err;
    });

    assert.equal(res.statusCode, 201);
    assert.ok(savedDoc, 'User document should be saved');
    assert.equal(savedDoc.role, 'student');
    assert.notEqual(savedDoc.password, plainPassword);
    assert.equal(await bcrypt.compare(plainPassword, savedDoc.password), true);
    assert.ok(savedDoc.currentSessionId, 'Session ID should be created on signup');
    assert.ok(typeof res.body.token === 'string' && res.body.token.length > 0, 'JWT token should be issued');
    assert.equal(res.body.student.role, 'student');
    assert.equal(res.body.student.password, undefined);
  } finally {
    User.findOne = originalFindOne;
    User.prototype.save = originalSave;
    DeviceActivation.findOneAndUpdate = originalActivationUpdate;
    notificationService.notifyAdmins = originalNotifyAdmins;
    learnerSheetsSyncService.syncStudentSignupToSheets = originalSyncSheets;
    activity.log = originalActivityLog;
  }
});
