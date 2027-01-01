const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const DeviceActivation = require('../models/DeviceActivation');
const activity = require('../services/activityService');
const mailService = require('../services/mailService');
const settingsService = require('../services/settingsService');
const { notifyAdmins } = require('../services/notificationService');
const {
  notifySessionTerminated,
  hasLiveSocketForSession,
  disconnectUserSockets,
} = require('../services/socketService');
const {
  isUserSessionCurrentlyActive,
  buildSessionClaimFilter,
} = require('../middleware/authMiddleware');
const { SESSION_TTL_MS, USER_ROLES } = require('../constants');
const {
  syncLearnerProfileToSheets,
  syncStudentSignupToSheets,
} = require('../services/learnerSheetsSyncService');
const { appUrl } = require('../utils/url');
const {
  MIN_PASSWORD_LENGTH,
  normaliseEmail,
  validateWorkStatusDetails,
  deriveOnboardingDefaultsFromWorkStatus,
  validateRegistrationInput,
} = require('../utils/authValidation');

const JWT_SECRET = process.env.JWT_SECRET || 'fallback-dev-secret-key-change-in-prod';
const JWT_EXPIRES_IN = '7d';

// Five wrong passwords lock the account for fifteen minutes.
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const RESET_TOKEN_MINUTES = 60;

function generateToken(user, sessionId = null) {
  const payload = { id: user._id, email: user.email };
  if (sessionId) payload.sessionId = sessionId;
  return jwt.sign(payload, JWT_SECRET, {
    expiresIn: JWT_EXPIRES_IN,
  });
}

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

async function register(req, res, next) {
  try {
    const { valid, errors, sanitized } = validateRegistrationInput(req.body);
    if (!valid) {
      const firstError = Object.values(errors)[0] || 'Please fix the highlighted fields';
      return res.status(400).json({ error: firstError, errors });
    }

    const {
      firstName,
      lastName,
      name,
      email,
      password,
      phone,
      workStatus,
      collegeName,
      department,
      yearOfStudy,
      organizationName,
      designation,
    } = sanitized;

    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(409).json({
        error: 'Email is already registered',
        errors: { email: 'Email is already registered' },
      });
    }

    const sessionId = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex');
    const clientDeviceId = String(req.headers['x-device-id'] || req.body?.deviceId || '').trim() || null;
    const now = new Date();
    const onboardingDefaults = deriveOnboardingDefaultsFromWorkStatus({
      workStatus,
      collegeName,
      department,
      organizationName,
      designation,
    });

    // Only safe profile/credential fields are taken — role is always student.
    // Issue a session immediately so the new student lands signed in on Browse Courses.
    const user = new User({
      name,
      firstName,
      lastName,
      email,
      password,
      phone,
      workStatus,
      collegeName,
      department,
      yearOfStudy,
      organizationName,
      designation,
      ...onboardingDefaults,
      role: USER_ROLES.STUDENT,
      lastLoginAt: now,
      lastActivityAt: now,
      sessionExpiresAt: new Date(now.getTime() + SESSION_TTL_MS),
      activeDeviceId: clientDeviceId,
      currentSessionId: sessionId,
      activationWorkflow: 'category_pin',
    });
    await user.save();

    // Initialize DeviceActivation record for the new student
    await DeviceActivation.findOneAndUpdate(
      { studentId: user._id },
      {
        $setOnInsert: {
          studentId: user._id,
          email: user.email,
          activationWorkflow: 'category_pin',
          paymentStatus: 'pending',
          status: 'payment_pending',
          isActivated: false,
          authorizedCourses: [],
        },
      },
      { upsert: true, new: true }
    );

    await notifyAdmins(
      {
        type: 'learner_registered',
        title: 'New learner registered',
        message: `${user.name} (${user.email}) just created an account.`,
        link: `/admin/learners/${user._id}`,
      },
      { setting: 'admin.learnerRegistered' }
    );

    // Non-blocking synchronization of new student signup into Google Sheets `signup` tab.
    // Never fails user creation if Sheets API is unavailable; failures are marked for retry.
    syncStudentSignupToSheets(user).catch((err) => {
      console.error('[sheets-signup] Background signup sync error:', err.message);
    });

    await activity.log(
      { user, ip: req.ip },
      {
        category: 'learner',
        action: 'learner.registered',
        actorType: 'learner',
        activityGroup: 'learner',
        summary: `${user.name} (${user.email}) registered a new learner account`,
        entityType: 'user',
        entityId: user._id,
      }
    );

    const token = generateToken(user, sessionId);
    res.status(201).json({
      student: user,
      token,
      message: 'Account created successfully.',
    });
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(409).json({
        error: 'Email is already registered',
        errors: { email: 'Email is already registered' },
      });
    }
    next(err);
  }
}

async function login(req, res, next) {
  try {
    const email = normaliseEmail(req.body?.email);
    const { password } = req.body || {};

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const user = await User.findOne({ email });
    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    if (user.lockUntil && user.lockUntil > new Date()) {
      const minutes = Math.ceil((user.lockUntil - Date.now()) / 60000);
      return res.status(429).json({
        error: `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}, or reset your password.`,
      });
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      user.failedLoginAttempts = (user.failedLoginAttempts || 0) + 1;
      if (user.failedLoginAttempts >= MAX_FAILED_LOGINS) {
        user.lockUntil = new Date(Date.now() + LOCK_MINUTES * 60000);
        user.failedLoginAttempts = 0;
        if (user.role === 'admin') {
          await activity.log(
            { user, ip: req.ip },
            {
              category: 'security',
              action: 'auth.locked',
              summary: `Admin account ${user.email} locked after ${MAX_FAILED_LOGINS} failed sign-in attempts`,
              entityType: 'user',
              entityId: user._id,
            }
          );
        }
      }
      await user.save();
      await activity.log(
        { user, ip: req.ip },
        {
          category: 'security',
          action: 'auth.login_failed',
          actorType: user.role === 'admin' ? 'admin' : 'learner',
          activityGroup: 'security',
          summary: `Failed sign-in attempt for ${user.email}`,
          entityType: 'user',
          entityId: user._id,
        }
      );
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    // Checked after the password so a suspended account's existence is not
    // revealed to someone guessing.
    if (user.status === 'deleted') {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    if (user.status === 'suspended') {
      await activity.log(
        { user, ip: req.ip },
        {
          category: 'security',
          action: 'auth.login_blocked_suspended',
          actorType: user.role === 'admin' ? 'admin' : 'learner',
          activityGroup: 'security',
          summary: `Suspended account sign-in attempt blocked for ${user.email}`,
          entityType: 'user',
          entityId: user._id,
        }
      );
      return res.status(403).json({ error: 'Your account is suspended. Please contact support.' });
    }

    // Single-device login enforcement for learners:
    // Allow login on the same device or after explicit logout / expired / stale session;
    // block another device while an active session is open without disrupting the active device.
    const clientDeviceId = String(req.headers['x-device-id'] || req.body?.deviceId || '').trim() || null;
    const now = new Date();
    const sessionExpiresAt = new Date(now.getTime() + SESSION_TTL_MS);
    const sessionId = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex');
    let isActivated = false;
    let responseUser = user;

    if (user.role !== 'admin') {
      const activation = await DeviceActivation.findOne({ studentId: user._id });
      isActivated = Boolean(activation?.isActivated && activation.status === 'activated');

      const liveSocket = hasLiveSocketForSession(user._id, user.currentSessionId);
      const hasActiveSession = isUserSessionCurrentlyActive(user, liveSocket, now);
      const boundDeviceId =
        user.activeDeviceId || (hasActiveSession ? activation?.activationDeviceId : null);
      const isSameDevice = Boolean(clientDeviceId && boundDeviceId && clientDeviceId === boundDeviceId);

      const sessionConflictPayload = () => ({
        error: isActivated
          ? 'This account is currently active on another device. Please log out from your active device first, or contact the administrator if you need a session reset.'
          : 'This account is currently signed in on another device. Please log out from that device first before signing in here.',
        code: isActivated ? 'ALREADY_ACTIVATED_ON_OTHER_DEVICE' : 'ACTIVE_SESSION_EXISTS',
      });

      if (hasActiveSession && !isSameDevice) {
        return res.status(403).json(sessionConflictPayload());
      }

      const claimed = await User.findOneAndUpdate(
        buildSessionClaimFilter(user._id, clientDeviceId, now),
        {
          $set: {
            currentSessionId: sessionId,
            activeDeviceId: clientDeviceId || boundDeviceId || null,
            lastActivityAt: now,
            sessionExpiresAt,
            failedLoginAttempts: 0,
            lastLoginAt: now,
          },
          $unset: { lockUntil: '' },
        },
        { new: true }
      );

      if (!claimed) {
        return res.status(403).json(sessionConflictPayload());
      }

      responseUser = claimed;

      if (isActivated && activation) {
        await DeviceActivation.updateOne(
          { _id: activation._id },
          {
            $set: {
              activationDeviceId: clientDeviceId || activation.activationDeviceId || null,
              activationSessionId: sessionId,
              'deviceInfo.lastSeenAt': now,
            },
          }
        );
      }

      // Disconnect any leftover stale sockets belonging to prior sessions for this user
      notifySessionTerminated(user._id, sessionId);
    } else {
      user.currentSessionId = sessionId;
      user.activeDeviceId = clientDeviceId;
      user.lastActivityAt = now;
      user.sessionExpiresAt = sessionExpiresAt;
      user.failedLoginAttempts = 0;
      user.lockUntil = undefined;
      user.lastLoginAt = now;
      await user.save();

      notifySessionTerminated(user._id, sessionId);
    }

    if (responseUser.role === 'admin') {
      await activity.log(
        { user: responseUser, ip: req.ip },
        {
          category: 'security',
          action: 'auth.admin_login',
          actorType: 'admin',
          activityGroup: 'security',
          summary: `${responseUser.name} signed in to the admin panel`,
          entityType: 'user',
          entityId: responseUser._id,
        }
      );
    } else {
      await activity.log(
        { user: responseUser, ip: req.ip },
        {
          category: 'learner',
          action: 'auth.learner_login',
          actorType: 'learner',
          activityGroup: 'learner',
          summary: `${responseUser.name} signed in to LMS`,
          entityType: 'user',
          entityId: responseUser._id,
        }
      );
    }

    const token = generateToken(responseUser, sessionId);
    res.json({ student: responseUser, token, isActivated, deviceId: responseUser.activeDeviceId || clientDeviceId });
  } catch (err) {
    next(err);
  }
}

async function getMe(req, res, next) {
  try {
    // req.user will be attached by authMiddleware
    if (!req.user) {
      return res.status(401).json({ error: 'Not authenticated' });
    }
    res.json(req.user);
  } catch (err) {
    next(err);
  }
}

/** Validates that a string is a well-formed Google Drive or Google Docs link */
function isValidDriveUrl(url) {
  if (!url) return true;
  const trimmed = String(url).trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    return /^(drive|docs|colab\.research)\.google\.com$/i.test(parsed.hostname.replace(/^www\./, ''));
  } catch {
    return false;
  }
}

/**
 * PUT /api/auth/complete-profile
 * Learner submits comprehensive personal, contact, educational, employment,
 * career gap, document (Drive links) and objective details during onboarding.
 */
async function completeProfile(req, res, next) {
  try {
    const {
      name,
      phone,
      phone2,
      age,
      city,
      country,
      education,
      headline,
      bio,
      learningObjectives,
      currentDesignation,
      employmentStatus,
      hasCareerGap,
      careerGapDuration,
      careerGapReason,
      currentCompany,
      joiningDate,
      programJoiningDate,
      currentCtc,
      previousCompany,
      previousDesignation,
      resumeUrl,
      paymentReceiptUrl,
      paymentReceiptNotes,
    } = req.body || {};

    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    if (!phone || !String(phone).trim()) {
      return res.status(400).json({ error: 'Phone number is required' });
    }
    const cleanPhone = String(phone).trim();
    if (!/^[+\d][\d\s-]{6,19}$/.test(cleanPhone)) {
      return res.status(400).json({ error: 'Please enter a valid contact phone number' });
    }

    if (phone2 && String(phone2).trim()) {
      const cleanPhone2 = String(phone2).trim();
      if (!/^[+\d][\d\s-]{6,19}$/.test(cleanPhone2)) {
        return res.status(400).json({ error: 'Please enter a valid secondary phone number' });
      }
      req.user.phone2 = cleanPhone2.slice(0, 20);
    } else if (phone2 !== undefined) {
      req.user.phone2 = '';
    }

    if (age === undefined || age === null || String(age).trim() === '') {
      return res.status(400).json({ error: 'Age is required' });
    }
    const parsedAge = Number(age);
    if (isNaN(parsedAge) || parsedAge < 16 || parsedAge > 100) {
      return res.status(400).json({ error: 'Please enter a valid age between 16 and 100' });
    }
    req.user.age = parsedAge;

    if (!city || !String(city).trim()) {
      return res.status(400).json({ error: 'City / location is required' });
    }
    if (!education || !String(education).trim()) {
      return res.status(400).json({ error: 'Educational background is required' });
    }
    if (!programJoiningDate || !String(programJoiningDate).trim()) {
      return res.status(400).json({ error: 'Program Joining Date is required' });
    }
    const parsedProgramJoiningDate = new Date(programJoiningDate);
    if (isNaN(parsedProgramJoiningDate.getTime())) {
      return res.status(400).json({ error: 'Please enter a valid Program Joining Date' });
    }

    // Google Drive Link Validations
    if (resumeUrl && String(resumeUrl).trim()) {
      const trimmedResume = String(resumeUrl).trim();
      if (!isValidDriveUrl(trimmedResume)) {
        return res.status(400).json({ error: 'Resume link must be a valid Google Drive URL (https://drive.google.com/...)' });
      }
      req.user.resumeUrl = trimmedResume;
    } else if (resumeUrl !== undefined) {
      req.user.resumeUrl = '';
    }

    if (paymentReceiptUrl && String(paymentReceiptUrl).trim()) {
      const trimmedReceipt = String(paymentReceiptUrl).trim();
      if (!isValidDriveUrl(trimmedReceipt)) {
        return res.status(400).json({ error: 'Payment receipt link must be a valid Google Drive URL (https://drive.google.com/...)' });
      }
      req.user.paymentReceiptUrl = trimmedReceipt;
    } else if (paymentReceiptUrl !== undefined) {
      req.user.paymentReceiptUrl = '';
    }

    if (name && String(name).trim()) {
      req.user.name = String(name).trim().slice(0, 80);
    }
    req.user.phone = cleanPhone.slice(0, 20);
    req.user.city = String(city).trim().slice(0, 80);
    req.user.country = country && String(country).trim() ? String(country).trim().slice(0, 80) : req.user.country || 'India';
    req.user.education = String(education).trim().slice(0, 120);

    if (currentDesignation !== undefined) req.user.currentDesignation = String(currentDesignation).trim().slice(0, 120);
    if (employmentStatus !== undefined) req.user.employmentStatus = String(employmentStatus).trim().slice(0, 40) || 'Fresher';
    if (hasCareerGap !== undefined) req.user.hasCareerGap = Boolean(hasCareerGap);
    if (careerGapDuration !== undefined) req.user.careerGapDuration = String(careerGapDuration).trim().slice(0, 80);
    if (careerGapReason !== undefined) req.user.careerGapReason = String(careerGapReason).trim().slice(0, 500);

    if (currentCompany !== undefined) req.user.currentCompany = String(currentCompany).trim().slice(0, 120);
    if (joiningDate !== undefined) req.user.joiningDate = joiningDate ? new Date(joiningDate) : null;
    req.user.programJoiningDate = parsedProgramJoiningDate;
    if (currentCtc !== undefined) req.user.currentCtc = String(currentCtc).trim().slice(0, 60);

    if (previousCompany !== undefined) req.user.previousCompany = String(previousCompany).trim().slice(0, 120);
    if (previousDesignation !== undefined) req.user.previousDesignation = String(previousDesignation).trim().slice(0, 120);

    if (paymentReceiptNotes !== undefined) req.user.paymentReceiptNotes = String(paymentReceiptNotes).trim().slice(0, 500);
    if (learningObjectives !== undefined) req.user.learningObjectives = String(learningObjectives).trim().slice(0, 1000);
    if (headline !== undefined) req.user.headline = String(headline).trim().slice(0, 120);
    if (bio !== undefined) req.user.bio = String(bio).trim().slice(0, 1000);

    req.user.profileCompleted = true;
    req.user.profileCompletedAt = req.user.profileCompletedAt || new Date();
    req.user.onboardingSubmittedAt = req.user.onboardingSubmittedAt || new Date();
    await req.user.save();

    // Update DeviceActivation onboarding details timestamp & metadata
    await DeviceActivation.findOneAndUpdate(
      { studentId: req.user._id },
      {
        $set: {
          onboardingDetailsSubmittedAt: new Date(),
          ...(req.user.paymentReceiptUrl ? { paymentReceiptUrl: req.user.paymentReceiptUrl } : {}),
        },
        $setOnInsert: {
          studentId: req.user._id,
          email: req.user.email,
          activationWorkflow: req.user.activationWorkflow || 'category_pin',
          status: 'payment_pending',
          paymentStatus: 'pending',
        },
      },
      { upsert: true, new: true }
    );

    // Trigger Admin notification
    await notifyAdmins(
      {
        type: 'learner_registered',
        title: 'New Learner Onboarding Submitted',
        message: `${req.user.name} (${req.user.email}) submitted comprehensive onboarding profile.`,
        link: `/admin/learners/${req.user._id}?tab=profile`,
      },
      { setting: 'admin.learnerRegistered' }
    );

    // Attempt timely Google Sheets onboarding sync + auto-authorization (fail-closed, non-fatal)
    const sheetsClient = req.app?.get?.('onboardingSheetsClient') || undefined;
    const rosterSheetsClient = req.app?.get?.('sheetsClient') || undefined;
    const syncOptions = {
      ...(sheetsClient ? { sheetsClient } : {}),
      ...(rosterSheetsClient ? { rosterSheetsClient } : {}),
    };
    let sheetsSyncResult = null;
    try {
      const syncPromise = syncLearnerProfileToSheets(req.user, syncOptions);
      sheetsSyncResult = await Promise.race([
        syncPromise,
        new Promise((resolve) => setTimeout(() => resolve({ timedOut: true }), 5000)),
      ]);
      if (sheetsSyncResult?.timedOut) {
        syncPromise.catch((err) => {
          console.error('[sheets-sync] completeProfile background error:', err.message);
        });
      }
    } catch (err) {
      console.error('[sheets-sync] completeProfile error:', err.message);
    }

    res.json({
      message: 'Comprehensive profile saved successfully. You can now activate your eligible course category or enroll in a package.',
      student: req.user,
      sheetsVerification: sheetsSyncResult?.autoVerification || null,
    });
  } catch (err) {
    next(err);
  }
}

/** PUT /api/me — the profile fields a user may change about themselves. */
async function updateMe(req, res, next) {
  try {
    const body = req.body || {};
    const textLimits = {
      name: 80,
      phone: 20,
      phone2: 20,
      city: 80,
      country: 80,
      education: 120,
      headline: 120,
      bio: 1000,
      learningObjectives: 1000,
      currentDesignation: 120,
      employmentStatus: 40,
      careerGapDuration: 80,
      careerGapReason: 500,
      currentCompany: 120,
      currentCtc: 60,
      previousCompany: 120,
      previousDesignation: 120,
      paymentReceiptNotes: 500,
    };

    for (const [field, max] of Object.entries(textLimits)) {
      if (body[field] === undefined) continue;
      const value = String(body[field]).trim().slice(0, max);
      if (field === 'name' && !value) return res.status(400).json({ error: 'Name cannot be empty' });
      req.user[field] = value;
    }

    if (body.workStatus !== undefined) {
      const rawWorkStatus = String(body.workStatus || '').trim();
      if (!rawWorkStatus) {
        req.user.workStatus = '';
        req.user.collegeName = '';
        req.user.department = '';
        req.user.yearOfStudy = '';
        req.user.organizationName = '';
        req.user.designation = '';
      } else {
        const workResult = validateWorkStatusDetails(body, { requireStatus: true });
        if (!workResult.valid) {
          const firstError = Object.values(workResult.errors)[0] || 'Please fix the work status details';
          return res.status(400).json({ error: firstError, errors: workResult.errors });
        }
        Object.assign(req.user, workResult.sanitized);
        const derived = deriveOnboardingDefaultsFromWorkStatus(workResult.sanitized);
        if (derived.currentCompany !== undefined && body.currentCompany === undefined) {
          req.user.currentCompany = derived.currentCompany;
        }
        if (derived.currentDesignation !== undefined && body.currentDesignation === undefined) {
          req.user.currentDesignation = derived.currentDesignation;
        }
      }
    }

    if (body.age !== undefined && body.age !== null && String(body.age).trim() !== '') {
      const ageNum = Number(body.age);
      if (!isNaN(ageNum) && ageNum >= 16 && ageNum <= 100) req.user.age = ageNum;
    }
    if (body.hasCareerGap !== undefined) {
      req.user.hasCareerGap = Boolean(body.hasCareerGap);
    }
    if (body.joiningDate !== undefined) {
      req.user.joiningDate = body.joiningDate ? new Date(body.joiningDate) : null;
    }
    if (body.programJoiningDate !== undefined) {
      if (body.programJoiningDate && String(body.programJoiningDate).trim()) {
        const parsed = new Date(body.programJoiningDate);
        if (isNaN(parsed.getTime())) {
          return res.status(400).json({ error: 'Please enter a valid Program Joining Date' });
        }
        req.user.programJoiningDate = parsed;
      } else {
        req.user.programJoiningDate = null;
      }
    }
    if (body.resumeUrl !== undefined) {
      const url = String(body.resumeUrl).trim();
      if (url && !isValidDriveUrl(url)) {
        return res.status(400).json({ error: 'Resume link must be a valid Google Drive URL (https://drive.google.com/...)' });
      }
      req.user.resumeUrl = url;
    }
    if (body.paymentReceiptUrl !== undefined) {
      const url = String(body.paymentReceiptUrl).trim();
      if (url && !isValidDriveUrl(url)) {
        return res.status(400).json({ error: 'Payment receipt link must be a valid Google Drive URL (https://drive.google.com/...)' });
      }
      req.user.paymentReceiptUrl = url;
    }

    if (body.profileCompleted !== undefined) {
      req.user.profileCompleted = Boolean(body.profileCompleted);
      if (req.user.profileCompleted && !req.user.onboardingSubmittedAt) {
        req.user.onboardingSubmittedAt = new Date();
      }
    }

    await req.user.save();

    // Synchronize updated profile to Google Sheets (non-blocking)
    if (req.user.role === 'student') {
      syncLearnerProfileToSheets(req.user).catch((err) => {
        console.error('[sheets-sync] updateMe error:', err.message);
      });
      await activity.log(req, {
        category: 'learner',
        action: 'learner.profile_updated',
        actorType: 'learner',
        activityGroup: 'learner',
        summary: `${req.user.name} updated their learner profile`,
        entityType: 'user',
        entityId: req.user._id,
      });
    }

    res.json(req.user);
  } catch (err) {
    next(err);
  }
}

/** PUT /api/me/password  body: { currentPassword, newPassword } */
async function changePassword(req, res, next) {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Enter your current and new password' });
    }
    if (String(newPassword).length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({ error: `Use at least ${MIN_PASSWORD_LENGTH} characters` });
    }
    if (!(await req.user.comparePassword(currentPassword))) {
      return res.status(400).json({ error: 'Your current password is not correct' });
    }

    const sessionId = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex');
    req.user.password = newPassword;
    req.user.currentSessionId = sessionId;
    await req.user.save();

    // Terminate older sessions across other devices
    notifySessionTerminated(req.user._id, sessionId);

    await activity.log(req, {
      category: 'security',
      action: 'auth.password_changed',
      summary: `${req.user.name} changed their password`,
      entityType: 'user',
      entityId: req.user._id,
    });

    // The change revokes older tokens, this one included — hand back a fresh
    // one with the new sessionId so the session that made the change stays signed in.
    res.json({ success: true, token: generateToken(req.user, sessionId) });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/auth/forgot-password  body: { email }
 *
 * Always answers the same way, so it cannot be used to find out which
 * addresses have accounts. Without SMTP the link is printed to the server
 * console (see mailService).
 */
async function forgotPassword(req, res, next) {
  try {
    const email = normaliseEmail(req.body?.email);
    if (!email) return res.status(400).json({ error: 'Enter your email address' });

    const generic = {
      success: true,
      message: 'If an account exists for that email, a password reset link is on its way.',
    };

    const user = await User.findOne({ email });
    if (!user || user.status === 'suspended') return res.json(generic);

    // At most one email a minute per account.
    const issuedAt = user.resetPasswordExpires
      ? user.resetPasswordExpires.getTime() - RESET_TOKEN_MINUTES * 60000
      : 0;
    if (Date.now() - issuedAt < 60000) return res.json(generic);

    await sendResetLink(user);
    await activity.log(
      { user, ip: req.ip },
      {
        category: 'security',
        action: 'auth.password_reset_requested',
        actorType: user.role === 'admin' ? 'admin' : 'learner',
        activityGroup: 'security',
        summary: `Password reset requested for ${user.email}`,
        entityType: 'user',
        entityId: user._id,
      }
    );
    res.json(generic);
  } catch (err) {
    next(err);
  }
}

/**
 * Issues a fresh single-use reset token and emails the link. Shared by the
 * public "forgot password" form and the admin "send reset link" action.
 * Resolves mailService's { sent, error }.
 */
async function sendResetLink(user) {
  const token = crypto.randomBytes(32).toString('hex');
  user.resetPasswordTokenHash = sha256(token);
  user.resetPasswordExpires = new Date(Date.now() + RESET_TOKEN_MINUTES * 60000);
  await user.save();

  const { branding } = await settingsService.get();
  const url = `${appUrl()}/reset-password?token=${token}&email=${encodeURIComponent(user.email)}`;

  return mailService.sendMail({
    to: user.email,
    subject: `Reset your ${branding.platformName} password`,
    text:
      `Hi ${user.name},\n\nUse this link to choose a new password. It works once and expires in ` +
      `${RESET_TOKEN_MINUTES} minutes:\n\n${url}\n\nIf you did not ask for this, you can ignore this email.`,
    html:
      `<p>Hi ${escapeHtml(user.name)},</p><p>Use the button below to choose a new password. ` +
      `It works once and expires in ${RESET_TOKEN_MINUTES} minutes.</p>` +
      `<p><a href="${url}" style="display:inline-block;padding:10px 18px;background:#2450eb;color:#fff;` +
      `border-radius:8px;text-decoration:none">Reset password</a></p>` +
      `<p style="color:#64748b">If you did not ask for this, you can ignore this email.</p>`,
  });
}

/** POST /api/auth/reset-password  body: { email, token, password } */
async function resetPassword(req, res, next) {
  try {
    const email = normaliseEmail(req.body?.email);
    const { token, password } = req.body || {};
    const invalid = { error: 'This reset link is invalid or has expired. Request a new one.' };

    if (!email || !token) return res.status(400).json(invalid);
    if (!password || String(password).length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({ error: `Use at least ${MIN_PASSWORD_LENGTH} characters` });
    }

    const user = await User.findOne({ email });
    if (
      !user ||
      !user.resetPasswordTokenHash ||
      !user.resetPasswordExpires ||
      user.resetPasswordExpires < new Date() ||
      user.resetPasswordTokenHash !== sha256(String(token))
    ) {
      return res.status(400).json(invalid);
    }

    user.password = password;
    user.resetPasswordTokenHash = undefined;
    user.resetPasswordExpires = undefined;
    user.failedLoginAttempts = 0;
    user.lockUntil = undefined;
    await user.save();

    await activity.log(
      { user, ip: req.ip },
      {
        category: 'security',
        action: 'auth.password_reset',
        summary: `${user.name} reset their password with an emailed link`,
        entityType: 'user',
        entityId: user._id,
      }
    );

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

async function logout(req, res) {
  try {
    if (req.user && req.sessionId) {
      const clientDeviceId =
        String(req.headers['x-device-id'] || req.body?.deviceId || '').trim() || null;

      // Prevent releasing an active session from a mismatched device
      if (req.user.activeDeviceId && clientDeviceId && req.user.activeDeviceId !== clientDeviceId) {
        return res.status(403).json({
          error: 'You can only log out from the currently active device.',
          code: 'DEVICE_MISMATCH',
        });
      }

      const released = await User.findOneAndUpdate(
        { _id: req.user._id, currentSessionId: req.sessionId },
        {
          $set: {
            currentSessionId: null,
            activeDeviceId: null,
            sessionExpiresAt: null,
            lastActivityAt: null,
          },
        },
        { new: true }
      );

      if (released) {
        // Release active session/device lock while preserving activation, category PIN, and course grants
        await DeviceActivation.updateOne(
          { studentId: req.user._id },
          {
            $set: {
              activationDeviceId: null,
              activationSessionId: null,
            },
          }
        );
        disconnectUserSockets(req.user._id, req.sessionId);
        await activity.log(req, {
          category: req.user.role === 'admin' ? 'security' : 'learner',
          action: 'auth.logout',
          actorType: req.user.role === 'admin' ? 'admin' : 'learner',
          activityGroup: req.user.role === 'admin' ? 'security' : 'learner',
          summary: `${req.user.name} signed out`,
          entityType: 'user',
          entityId: req.user._id,
        });
      }
    }
  } catch (err) {
    console.error('[auth] error invalidating session on logout:', err.message);
  }
  res.json({ success: true, message: 'Logged out successfully' });
}

/** GET /api/auth/session — returns active session status under requireAuth */
async function checkSession(req, res) {
  res.json({
    valid: true,
    sessionId: req.sessionId,
    activeDeviceId: req.user?.activeDeviceId || null,
    expiresAt: req.user?.sessionExpiresAt || null,
  });
}

module.exports = {
  register,
  login,
  getMe,
  updateMe,
  changePassword,
  forgotPassword,
  resetPassword,
  sendResetLink,
  logout,
  checkSession,
  completeProfile,
  generateToken,
  MIN_PASSWORD_LENGTH,
};
