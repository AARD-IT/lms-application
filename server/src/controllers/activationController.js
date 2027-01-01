const crypto = require('crypto');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const DeviceActivation = require('../models/DeviceActivation');
const User = require('../models/User');
const Course = require('../models/Course');
const CourseAccess = require('../models/CourseAccess');
const Enrollment = require('../models/Enrollment');
const Notification = require('../models/Notification');
const { sendActivationResetEmail, sendActivationRevokedEmail } = require('../services/activationEmailService');
const { grantCourseAccess } = require('../services/enrolmentService');
const packageService = require('../services/packageService');
const activity = require('../services/activityService');
const settingsService = require('../services/settingsService');
const {
  verifyStudentClassEligibility,
  syncLearnerProfileToSheets,
  syncStudentSignupToSheets,
} = require('../services/learnerSheetsSyncService');
const { resolveEffectiveStudentAccess } = require('../services/entitlementService');
const { applyCategoryAuthorization } = require('../services/packageAuthorizationService');

const activationStatusSyncCooldown = new Map();
const STATUS_SYNC_COOLDOWN_MS = 30 * 1000;

/**
 * Safely triggers a non-fatal onboarding Google Sheets sync after backend
 * authorization or activation has succeeded. Never rejects or breaks callers.
 */
async function syncStudentSheetsSafely(student, req) {
  if (!student) return;
  try {
    const sheetsClient = req?.app?.get?.('onboardingSheetsClient') || undefined;
    await syncLearnerProfileToSheets(student, sheetsClient ? { sheetsClient } : {});
  } catch (err) {
    console.error('[sheets-sync] activation sync error:', err?.message || err);
  }
}
const {
  ACTIVATION_STATUS,
  PAYMENT_STATUS,
  FIXED_PIN_CATEGORIES,
  FIXED_PIN_LIST,
  resolveCategoryByPin,
  resolveCategoryByInput,
  SESSION_TTL_MS,
} = require('../constants');
const { disconnectUserSockets, hasLiveSocketForSession } = require('../services/socketService');
const { isUserSessionCurrentlyActive } = require('../middleware/authMiddleware');

const JWT_SECRET = process.env.JWT_SECRET || 'fallback-dev-secret-key-change-in-prod';
const JWT_EXPIRES_IN = '7d';

/**
 * Generate cryptographically secure 4-digit PIN (0000 - 9999)
 */
function generateRandomPin() {
  const pinNum = crypto.randomInt(0, 10000);
  return String(pinNum).padStart(4, '0');
}

/**
 * Hash PIN using HMAC-SHA256 with unique random salt
 */
function hashPin(pin, salt) {
  return crypto.createHmac('sha256', salt).update(String(pin).trim()).digest('hex');
}

/**
 * Constant-time hash verification
 */
function verifyPinHash(candidatePin, salt, storedHash) {
  if (!candidatePin || !salt || !storedHash) return false;
  const candidateHash = hashPin(candidatePin, salt);
  const bufA = Buffer.from(candidateHash, 'hex');
  const bufB = Buffer.from(storedHash, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function generateAuthToken(user, sessionId, deviceActivationId) {
  const payload = {
    id: user._id,
    email: user.email,
  };
  if (sessionId) payload.sessionId = sessionId;
  if (deviceActivationId) payload.deviceActivationId = deviceActivationId;
  return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
}

/* --------------------------------------------------------------------------
 * ADMIN CONTROLLERS
 * -------------------------------------------------------------------------- */

/**
 * GET /api/admin/activation/student/:studentId
 * Fetch student activation record with full course details and history
 */
async function getStudentActivation(req, res, next) {
  try {
    const { studentId } = req.params;
    if (!mongoose.isValidObjectId(studentId)) {
      return res.status(400).json({ error: 'Invalid student ID' });
    }

    const student = await User.findById(studentId).select(
      'name email phone city education headline bio profileCompleted onboardingSubmittedAt status lastLoginAt activationWorkflow createdAt'
    );
    if (!student) {
      return res.status(404).json({ error: 'Student not found' });
    }

    const courseGrants = await CourseAccess.find({ studentId }).select('courseId source active suspended');
    const courseSources = {};
    for (const cg of courseGrants) {
      courseSources[String(cg.courseId)] = {
        source: cg.source || 'manual',
        active: cg.active,
        suspended: cg.suspended,
      };
    }

    let activation = await DeviceActivation.findOne({ studentId })
      .populate('authorizedCourses', 'title thumbnail accent price category')
      .populate('packageId', 'name identifier slug tier description price features')
      .populate('paymentVerifiedBy', 'name email')
      .populate('pinGeneratedBy', 'name email')
      .populate('revokedBy', 'name email')
      .populate('resetHistory.resetBy', 'name email')
      .populate('auditLog.performedBy', 'name email');

    if (!activation) {
      // Find any existing enrollment for this student to pre-fill payment info
      const enrollment = await Enrollment.findOne({ studentId })
        .populate('courseId', 'title thumbnail')
        .sort({ createdAt: -1 });

      return res.json({
        exists: false,
        student,
        courseSources,
        activation: {
          studentId: student._id,
          email: student.email,
          paymentStatus: enrollment?.status === 'completed' ? 'verified' : 'pending',
          paymentAmount: enrollment?.amount || 0,
          paymentReference: enrollment?.reference || '',
          authorizedCourses: enrollment?.courseId ? [enrollment.courseId] : [],
          status: 'payment_pending',
          isActivated: false,
        },
      });
    }

    res.json({
      exists: true,
      student,
      courseSources,
      activation,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/admin/activation/list
 * List all activation records with filtering and pagination
 */
async function listActivations(req, res, next) {
  try {
    const { status, search, page = 1, limit = 50 } = req.query;
    const filter = {};

    if (status && DeviceActivation.STATUSES.includes(status)) {
      filter.status = status;
    }

    if (search) {
      const pattern = new RegExp(search.trim(), 'i');
      filter.$or = [{ email: pattern }, { paymentReference: pattern }];
    }

    const total = await DeviceActivation.countDocuments(filter);
    const activations = await DeviceActivation.find(filter)
      .populate('studentId', 'name email phone status')
      .populate('authorizedCourses', 'title thumbnail')
      .sort({ updatedAt: -1 })
      .skip((Number(page) - 1) * Number(limit))
      .limit(Number(limit));

    // Calculate status counts
    const statusCounts = await DeviceActivation.aggregate([
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);

    const counts = {};
    for (const item of statusCounts) {
      counts[item._id] = item.count;
    }

    res.json({
      activations,
      total,
      counts,
      page: Number(page),
      pages: Math.ceil(total / Number(limit)),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/admin/activation/verify-payment
 * Manual payment verification and optional course authorization by administrator
 */
async function verifyPayment(req, res, next) {
  try {
    const {
      studentId,
      paymentReference,
      paymentAmount,
      paymentNotes,
      verified = true,
      courseIds,
      courseId,
    } = req.body || {};

    if (!studentId || !mongoose.isValidObjectId(studentId)) {
      return res.status(400).json({ error: 'Valid student ID is required', code: 'INVALID_STUDENT_ID' });
    }

    const student = await User.findById(studentId);
    if (!student) {
      return res.status(404).json({ error: 'Student not found', code: 'STUDENT_NOT_FOUND' });
    }

    if (student.role === 'admin') {
      return res.status(400).json({ error: 'Cannot activate course payment for an admin account', code: 'INVALID_ACCOUNT_ROLE' });
    }

    if (student.status === 'suspended') {
      return res.status(403).json({ error: 'Student account is suspended. Reactivate account first.', code: 'STUDENT_SUSPENDED' });
    }

    // Process and validate courseIds if provided
    let verifiedCourseIds = [];
    const incomingCourseIds = Array.isArray(courseIds)
      ? courseIds
      : courseId
      ? [courseId]
      : [];

    if (incomingCourseIds.length > 0) {
      for (const cId of incomingCourseIds) {
        if (!mongoose.isValidObjectId(cId)) {
          return res.status(400).json({ error: `Invalid course ID: ${cId}`, code: 'INVALID_COURSE_ID' });
        }
      }

      const existingCourses = await Course.find({ _id: { $in: incomingCourseIds } }).select('_id title');
      if (existingCourses.length !== incomingCourseIds.length) {
        return res.status(404).json({ error: 'One or more selected courses do not exist', code: 'COURSE_NOT_FOUND' });
      }
      verifiedCourseIds = existingCourses.map((c) => c._id);
    }

    // Find or create activation record safely without duplicates
    let activation = await DeviceActivation.findOne({ studentId: student._id });
    if (!activation) {
      activation = new DeviceActivation({
        studentId: student._id,
        email: student.email,
        status: 'payment_pending',
      });
    }

    const isVerified = Boolean(verified);
    activation.paymentStatus = isVerified ? 'verified' : 'pending';
    activation.paymentVerifiedAt = isVerified ? new Date() : null;
    activation.paymentVerifiedBy = isVerified ? req.user._id : null;
    if (paymentReference !== undefined) activation.paymentReference = String(paymentReference).trim();
    if (paymentAmount !== undefined) {
      const amt = Number(paymentAmount);
      if (Number.isNaN(amt) || amt < 0) {
        return res.status(400).json({ error: 'Payment amount must be a positive number', code: 'INVALID_AMOUNT' });
      }
      activation.paymentAmount = amt;
    }
    if (paymentNotes !== undefined) activation.paymentNotes = String(paymentNotes).trim();

    // Associate authorized courses if provided
    if (verifiedCourseIds.length > 0) {
      const mergedCourses = new Set([
        ...(activation.authorizedCourses || []).map(String),
        ...verifiedCourseIds.map(String),
      ]);
      activation.authorizedCourses = Array.from(mergedCourses);
    }

    // Advance lifecycle status
    if (isVerified) {
      if (['payment_pending', 'payment_verified'].includes(activation.status)) {
        activation.status = activation.authorizedCourses?.length ? 'course_authorized' : 'payment_verified';
      }
    } else {
      activation.status = 'payment_pending';
    }

    activation.auditLog.push({
      action: isVerified ? 'payment_verified' : 'payment_unverified',
      performedBy: req.user._id,
      performedAt: new Date(),
      details: {
        paymentReference: activation.paymentReference,
        paymentAmount: activation.paymentAmount,
        notes: activation.paymentNotes,
        authorizedCoursesCount: activation.authorizedCourses?.length || 0,
      },
    });

    await activation.save();

    // Sync with existing CourseAccess and Enrollment architecture
    if (isVerified && verifiedCourseIds.length > 0) {
      for (const cId of verifiedCourseIds) {
        const cObj = await Course.findById(cId);
        if (cObj) {
          await grantCourseAccess(student._id, cObj, {
            by: req.user._id,
            source: 'manual',
            learnerNotice: false,
            notifyStaff: false,
          });
        }
      }
    } else if (activation.paymentReference || verifiedCourseIds.length > 0) {
      const enrollmentFilter = { studentId: student._id };
      if (verifiedCourseIds.length > 0) {
        enrollmentFilter.courseId = { $in: verifiedCourseIds };
      }
      await Enrollment.updateMany(
        enrollmentFilter,
        {
          $set: {
            status: isVerified ? 'completed' : 'pending',
            reference: activation.paymentReference || '',
            confirmedAt: isVerified ? new Date() : null,
            confirmedBy: isVerified ? req.user._id : null,
          },
        }
      );
    }

    await activity.log(
      { user: req.user, ip: req.ip },
      {
        category: 'payment',
        action: 'activation.payment_verified',
        summary: `${req.user.name} marked payment as ${isVerified ? 'verified' : 'pending'} for ${student.name} (${student.email})`,
        entityType: 'user',
        entityId: student._id,
      }
    );

    await syncStudentSheetsSafely(student, req);
    syncStudentSignupToSheets(student).catch((syncErr) => {
      console.error('[sheets-signup] pin activation sync error:', syncErr?.message || syncErr);
    });

    const populated = await DeviceActivation.findById(activation._id)
      .populate('authorizedCourses', 'title thumbnail accent price category')
      .populate('paymentVerifiedBy', 'name email');

    res.json({
      message: isVerified ? 'Payment verified successfully' : 'Payment marked pending',
      activation: populated,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/admin/activation/authorize-courses
 * Step 2: Admin selects and authorizes specific courses for student
 */
async function authorizeCourses(req, res, next) {
  try {
    const { studentId, courseIds } = req.body || {};
    if (!studentId || !mongoose.isValidObjectId(studentId)) {
      return res.status(400).json({ error: 'Valid student ID is required' });
    }

    if (!Array.isArray(courseIds) || courseIds.length === 0) {
      return res.status(400).json({ error: 'Select at least one course to authorize' });
    }

    const validCourseIds = courseIds.filter((id) => mongoose.isValidObjectId(id));
    if (validCourseIds.length !== courseIds.length) {
      return res.status(400).json({ error: 'One or more selected course IDs are invalid' });
    }

    const existingCoursesCount = await Course.countDocuments({ _id: { $in: validCourseIds } });
    if (existingCoursesCount !== validCourseIds.length) {
      return res.status(400).json({ error: 'One or more selected courses do not exist' });
    }

    const student = await User.findById(studentId);
    if (!student) {
      return res.status(404).json({ error: 'Student not found' });
    }

    let activation = await DeviceActivation.findOne({ studentId });
    if (!activation) {
      activation = new DeviceActivation({
        studentId: student._id,
        email: student.email,
        status: 'payment_pending',
      });
    }

    // Preserve any existing courses the learner already has paid access to via Razorpay
    const paidGrants = await CourseAccess.find({
      studentId,
      active: true,
      source: { $in: ['payment', 'razorpay'] },
    }).select('courseId');
    const paidCourseIds = paidGrants.map((g) => String(g.courseId));

    const mergedCourseIds = Array.from(new Set([...validCourseIds.map(String), ...paidCourseIds]));
    activation.authorizedCourses = mergedCourseIds;

    // Advance status if payment is already verified
    if (activation.paymentStatus === 'verified' && ['payment_verified', 'payment_pending'].includes(activation.status)) {
      activation.status = 'course_authorized';
    }

    activation.auditLog.push({
      action: 'courses_authorized',
      performedBy: req.user._id,
      performedAt: new Date(),
      details: { courseIds: validCourseIds, mergedCourseIds },
    });

    await activation.save();

    // Ensure database-backed CourseAccess and Enrollment records exist for all authorized courses
    for (const cId of validCourseIds) {
      const cObj = await Course.findById(cId);
      if (cObj) {
        await grantCourseAccess(student._id, cObj, {
          by: req.user._id,
          source: 'manual',
          learnerNotice: false,
          notifyStaff: false,
        });
      }
    }

    await activity.log(
      { user: req.user, ip: req.ip },
      {
        category: 'learner',
        action: 'activation.courses_authorized',
        summary: `${req.user.name} authorized ${validCourseIds.length} course(s) for ${student.name}`,
        entityType: 'user',
        entityId: student._id,
      }
    );

    await syncStudentSheetsSafely(student, req);
    syncStudentSignupToSheets(student).catch(() => {});

    const populated = await DeviceActivation.findById(activation._id)
      .populate('authorizedCourses', 'title thumbnail accent price category')
      .populate('paymentVerifiedBy', 'name email');

    res.json({
      message: `${validCourseIds.length} course(s) authorized successfully`,
      activation: populated,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/admin/activation/categories
 * Staff-only endpoint returning centralized 3-category PIN configuration.
 * Never exposed to student-facing routes.
 */
async function getFixedCategories(_req, res) {
  return res.json(FIXED_PIN_LIST);
}

/**
 * POST /api/admin/activation/authorize-category
 * Admin reviews payment, marks it verified, selects Class A (Tier 2), Class B (Tier 1), or Full LMS (Tier 3),
 * and authorizes the dynamically mapped courses for the learner.
 * Fixed PINs (Class A / Tier 2: 8625, Class B / Tier 1: 7314, Full LMS / Tier 3: 4957) are never generated, regenerated, or modified.
 */
async function authorizeCategory(req, res, next) {
  try {
    const {
      studentId,
      category,
      packageId,
      packageIdentifier,
      paymentAmount,
      paymentReference,
      paymentNotes,
      verified = true,
      overrideSheetsAssignment = false,
    } = req.body || {};

    if (!studentId || !mongoose.isValidObjectId(studentId)) {
      return res.status(400).json({ error: 'Valid student ID is required', code: 'INVALID_STUDENT_ID' });
    }

    const student = await User.findById(studentId);
    if (!student) {
      return res.status(404).json({ error: 'Student not found', code: 'STUDENT_NOT_FOUND' });
    }

    if (student.role === 'admin') {
      return res.status(400).json({ error: 'Cannot authorize a course category for an admin account', code: 'INVALID_ACCOUNT_ROLE' });
    }

    if (student.status === 'suspended') {
      return res.status(403).json({ error: 'Student account is suspended. Reactivate account first.', code: 'STUDENT_SUSPENDED' });
    }

    // Resolve fixed category (A, B, or C)
    let catConfig = resolveCategoryByInput(category || packageIdentifier);
    let pkg = null;

    if (!catConfig && packageId) {
      pkg = await packageService.getPackageByIdOrIdentifier(packageId);
      if (pkg) {
        catConfig = resolveCategoryByInput(pkg.identifier);
      }
    }

    if (!catConfig) {
      return res.status(400).json({
        error: 'Valid category (Category A, Category B, or Category C) is required',
        code: 'INVALID_CATEGORY',
      });
    }

    if (!pkg) {
      pkg = await packageService.getPackageByIdOrIdentifier(catConfig.packageIdentifier);
    }

    if (!pkg) {
      return res.status(404).json({ error: 'Configured package for selected category not found', code: 'PACKAGE_NOT_FOUND' });
    }

    const existingActivation = await DeviceActivation.findOne({ studentId: student._id }).lean();
    if (
      existingActivation?.authorizationSource === 'google_sheets' &&
      existingActivation?.sheetsVerificationStatus === 'verified' &&
      existingActivation?.pinCategory &&
      existingActivation.pinCategory !== catConfig.category &&
      !overrideSheetsAssignment
    ) {
      return res.status(409).json({
        error: `Learner was already verified via Google Sheets for Category ${existingActivation.pinCategory} (${existingActivation.sheetsVerifiedTab || 'Google Sheets'}). Confirm override to change their category manually.`,
        code: 'SHEETS_OVERRIDE_REQUIRED',
        sheetsVerifiedCategory: existingActivation.pinCategory,
        sheetsVerifiedTab: existingActivation.sheetsVerifiedTab || '',
      });
    }

    const isVerified = Boolean(verified);
    let authResult;
    try {
      authResult = await applyCategoryAuthorization({
        student,
        catConfig,
        pkg,
        verified: isVerified,
        source: 'manual',
        performedBy: req.user._id,
        auditAction: overrideSheetsAssignment ? 'category_override_authorized' : 'category_authorized',
        auditNotes: overrideSheetsAssignment ? 'Manual admin override of Google Sheets assignment.' : '',
        paymentAmount,
        paymentReference,
        paymentNotes,
        markSheetsOverride: Boolean(overrideSheetsAssignment),
        notify: isVerified,
      });
    } catch (authErr) {
      return res.status(authErr.status || 400).json({
        error: authErr.message,
        code: authErr.code || 'CATEGORY_AUTHORIZATION_FAILED',
      });
    }

    await activity.log(
      { user: req.user, ip: req.ip },
      {
        category: 'security',
        action: 'activation.category_authorized',
        summary: `${req.user.name} verified payment & authorized Category ${catConfig.category} (${pkg.name}) for ${student.name}`,
        entityType: 'user',
        entityId: student._id,
      }
    );

    await syncStudentSheetsSafely(student, req);
    syncStudentSignupToSheets(student).catch((syncErr) => {
      console.error('[sheets-signup] pin activation sync error:', syncErr?.message || syncErr);
    });

    res.json({
      message: `Payment ${isVerified ? 'verified' : 'recorded'} and Category ${catConfig.category} (${pkg.name}) authorized for ${student.name}.`,
      category: catConfig.category,
      activation: authResult.activation,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/admin/activation/generate-package-pin
 * Deprecated: Random per-learner PIN generation is permanently disabled.
 * Fixed PINs (Class A Tier 2: 8625, Class B Tier 1: 7314, Full LMS Tier 3: 4957) are used instead.
 */
async function generatePackagePin(_req, res) {
  return res.status(410).json({
    error:
      'Dynamic PIN generation is disabled. Use Class A (8625), Class B (7314), or Full LMS (4957) authorization via /api/admin/activation/authorize-category.',
    code: 'DYNAMIC_PIN_DEPRECATED',
  });
}

/**
 * POST /api/admin/activation/regenerate-package-pin
 * Deprecated: Fixed category PINs cannot be regenerated.
 */
async function regeneratePackagePin(_req, res) {
  return res.status(410).json({
    error: 'Fixed PINs (Class A: 8625, Class B: 7314, Full LMS: 4957) cannot be regenerated or modified.',
    code: 'DYNAMIC_PIN_DEPRECATED',
  });
}

/**
 * POST /api/admin/activation/generate-pin
 * Deprecated: Dynamic PIN generation is disabled.
 */
async function generatePin(_req, res) {
  return res.status(410).json({
    error:
      'Dynamic PIN generation is disabled. Use Class A (8625), Class B (7314), or Full LMS (4957) authorization via /api/admin/activation/authorize-category.',
    code: 'DYNAMIC_PIN_DEPRECATED',
  });
}

/**
 * POST /api/admin/activation/reset
 * Admin resets device activation (e.g., student changed computer / lost access)
 * Clears the hardware device binding so student can activate on new device using the central default PIN.
 * Does NOT generate student-specific PINs.
 */
async function resetActivation(req, res, next) {
  try {
    const { studentId, reason = '' } = req.body || {};
    if (!studentId || !mongoose.isValidObjectId(studentId)) {
      return res.status(400).json({ error: 'Valid student ID is required' });
    }

    const activation = await DeviceActivation.findOne({ studentId });
    if (!activation) {
      return res.status(404).json({ error: 'Activation record not found' });
    }

    const student = await User.findById(studentId);
    if (!student) {
      return res.status(404).json({ error: 'Student not found' });
    }

    // Preserve reset history
    activation.resetHistory.push({
      resetAt: new Date(),
      resetBy: req.user._id,
      reason: String(reason || 'Admin reset activation').trim(),
      previousDeviceId: activation.activationDeviceId,
      previousActivatedAt: activation.activatedAt,
    });

    // Invalidate old device binding
    activation.isActivated = false;
    activation.activationDeviceId = null;
    activation.activationSessionId = null;
    activation.activatedAt = null;
    activation.deviceInfo = {
      userAgent: '',
      ip: '',
      browser: '',
      os: '',
      platform: '',
      activatedAt: null,
      lastSeenAt: null,
    };
    activation.failedPinAttempts = 0;
    activation.lockedUntil = null;
    activation.pinHash = null;
    activation.pinSalt = null;
    activation.pinExpiresAt = null;

    activation.status =
      activation.paymentStatus === 'verified' && activation.authorizedCourses?.length
        ? 'course_authorized'
        : 'payment_pending';

    activation.auditLog.push({
      action: 'activation_reset',
      performedBy: req.user._id,
      performedAt: new Date(),
      details: {
        reason,
        deviceBindingCleared: true,
      },
    });

    await activation.save();

    // Release active/stale session and device lock on User while preserving courses,
    // enrollments, payments, and category records.
    await User.updateOne(
      { _id: student._id },
      {
        $set: {
          currentSessionId: null,
          activeDeviceId: null,
          sessionExpiresAt: null,
          lastActivityAt: null,
        },
      }
    );
    disconnectUserSockets(student._id);

    await activity.log(
      { user: req.user, ip: req.ip },
      {
        category: 'security',
        action: 'activation.reset',
        summary: `${req.user.name} reset device activation for ${student.name} (${student.email}). Reason: ${reason || 'N/A'}`,
        entityType: 'user',
        entityId: student._id,
      }
    );

    await syncStudentSheetsSafely(student, req);
    syncStudentSignupToSheets(student).catch(() => {});

    const populated = await DeviceActivation.findById(activation._id)
      .populate('authorizedCourses', 'title thumbnail accent price category')
      .populate('paymentVerifiedBy', 'name email')
      .populate('resetHistory.resetBy', 'name email');

    res.json({
      message: 'Device activation reset successfully. Old device binding cleared. Learner may activate on their new device with the central activation PIN.',
      activation: populated,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/admin/activation/revoke
 * Admin revokes activation immediately
 */
async function revokeActivation(req, res, next) {
  try {
    const { studentId, reason = '' } = req.body || {};
    if (!studentId || !mongoose.isValidObjectId(studentId)) {
      return res.status(400).json({ error: 'Valid student ID is required' });
    }

    const activation = await DeviceActivation.findOne({ studentId });
    if (!activation) {
      return res.status(404).json({ error: 'Activation record not found' });
    }

    const student = await User.findById(studentId);
    if (!student) {
      return res.status(404).json({ error: 'Student not found' });
    }

    activation.status = 'revoked';
    activation.isActivated = false;
    activation.revokedAt = new Date();
    activation.revokedBy = req.user._id;
    activation.revocationReason = String(reason || '').trim();
    // Invalidate active PIN
    activation.pinHash = null;
    activation.pinSalt = null;

    activation.auditLog.push({
      action: 'activation_revoked',
      performedBy: req.user._id,
      performedAt: new Date(),
      details: { reason: activation.revocationReason },
    });

    await activation.save();

    // Suspend CourseAccess grants for this student's authorized courses
    if (activation.authorizedCourses?.length) {
      await CourseAccess.updateMany(
        { studentId: student._id, courseId: { $in: activation.authorizedCourses } },
        {
          $set: {
            suspended: true,
            suspensionReason: `Activation revoked by admin: ${activation.revocationReason || 'Revoked'}`,
            suspendedBy: req.user._id,
            suspendedAt: new Date(),
          },
        }
      );
    }

    try {
      await sendActivationRevokedEmail({
        studentName: student.name,
        email: student.email,
        reason: activation.revocationReason,
      });
    } catch {}

    await activity.log(
      { user: req.user, ip: req.ip },
      {
        category: 'security',
        action: 'activation.revoked',
        summary: `${req.user.name} revoked activation for ${student.name}. Reason: ${activation.revocationReason || 'N/A'}`,
        entityType: 'user',
        entityId: student._id,
      }
    );

    await syncStudentSheetsSafely(student, req);
    syncStudentSignupToSheets(student).catch(() => {});

    const populated = await DeviceActivation.findById(activation._id)
      .populate('authorizedCourses', 'title thumbnail accent price category')
      .populate('revokedBy', 'name email');

    res.json({
      message: 'Activation revoked successfully',
      activation: populated,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/admin/activation/reauthorize
 * Re-authorize a revoked or expired activation
 */
async function reauthorizeActivation(req, res, next) {
  try {
    const { studentId } = req.body || {};
    if (!studentId || !mongoose.isValidObjectId(studentId)) {
      return res.status(400).json({ error: 'Valid student ID is required' });
    }

    const activation = await DeviceActivation.findOne({ studentId });
    if (!activation) {
      return res.status(404).json({ error: 'Activation record not found' });
    }

    activation.status = activation.authorizedCourses?.length ? 'course_authorized' : 'payment_verified';
    activation.revokedAt = null;
    activation.revokedBy = null;
    activation.revocationReason = '';

    activation.auditLog.push({
      action: 'reauthorized',
      performedBy: req.user._id,
      performedAt: new Date(),
    });

    await activation.save();

    const studentUser = await User.findById(studentId);
    if (studentUser) {
      await syncStudentSheetsSafely(studentUser, req);
      syncStudentSignupToSheets(studentUser).catch(() => {});
    }

    const populated = await DeviceActivation.findById(activation._id)
      .populate('authorizedCourses', 'title thumbnail accent price category');

    res.json({
      message: 'Activation re-authorized successfully. You can now authorize a category for this learner.',
      activation: populated,
    });
  } catch (err) {
    next(err);
  }
}

/* --------------------------------------------------------------------------
 * STUDENT PIN ACTIVATION & AUTHENTICATION (SYSTEM A & SYSTEM B CHECKS)
 * -------------------------------------------------------------------------- */

/**
 * POST /api/auth/activate
 * Student enters 4-digit category PIN for immediate activation and course unlocking.
 * Backend strictly validates:
 *   1. Authenticated / identified eligible learner (active account, onboarding profile completed).
 *   2. Valid category PIN resolved centrally on the backend (Category A, B, or C).
 *   3. Respects any Admin-assigned category boundary or requested package scope.
 *   4. No waiting for additional manual Admin approval after valid category PIN validation.
 *   5. Atomically binds device, grants only applicable category courses, and returns fresh session.
 */
async function activateDevice(req, res, next) {
  try {
    const {
      email: rawEmail,
      pin: rawPin,
      packageIdentifier: rawPackageIdentifier,
      category: rawCategory,
      deviceId: rawDeviceId,
      deviceInfo = {},
    } = req.body || {};

    const email = String(rawEmail || req.user?.email || '').trim().toLowerCase();
    const pin = String(rawPin || '').trim();

    if (!email || !pin) {
      return res.status(400).json({ error: 'Email and 4-digit activation PIN are required' });
    }

    if (!/^\d{4}$/.test(pin)) {
      return res.status(400).json({ error: 'Activation PIN must be exactly 4 digits' });
    }

    // Prevent one authenticated learner from activating another learner's account
    if (req.user && req.user.email && req.user.email.toLowerCase() !== email && req.user.role !== 'admin') {
      return res.status(403).json({
        error: 'You can only activate packages on your own signed-in learner account.',
        code: 'ACCOUNT_MISMATCH',
      });
    }

    // 1. Verify student exists and is eligible
    const student = req.user && req.user.email.toLowerCase() === email ? req.user : await User.findOne({ email });
    if (!student) {
      return res.status(404).json({ error: 'No student account found with this email address' });
    }

    if (student.role === 'admin') {
      return res.status(400).json({ error: 'Admin accounts do not require student PIN activation.' });
    }

    if (student.status === 'suspended' || student.status === 'deleted') {
      return res.status(403).json({ error: 'This learner account is not active. Please contact support.' });
    }

    // Onboarding eligibility check
    if (!student.profileCompleted) {
      return res.status(403).json({
        error: 'Please complete your onboarding profile before activating a course package.',
        code: 'ONBOARDING_INCOMPLETE',
      });
    }

    // 2. Find or create activation record for this learner cleanly (no duplicates)
    let activation = await DeviceActivation.findOne({ studentId: student._id });
    if (!activation) {
      activation = await DeviceActivation.findOneAndUpdate(
        { studentId: student._id },
        {
          $setOnInsert: {
            studentId: student._id,
            email: student.email,
            paymentStatus: 'pending',
            status: 'not_activated',
            isActivated: false,
            authorizedCourses: [],
          },
        },
        { upsert: true, new: true }
      );
    }

    // 3. Centralized Platform Settings Check & Brute Force Lockout
    const settings = await settingsService.get();
    if (settings.activation?.systemEnabled === false) {
      return res.status(403).json({
        error: 'The device activation system is currently disabled by administrator. Please contact support.',
        code: 'SYSTEM_DISABLED',
      });
    }

    if (activation.lockedUntil && activation.lockedUntil > new Date()) {
      const remainingMinutes = Math.ceil((activation.lockedUntil.getTime() - Date.now()) / 60000);
      return res.status(429).json({
        error: `Too many failed PIN attempts. Account locked. Try again in ${remainingMinutes} minute${remainingMinutes === 1 ? '' : 's'}.`,
        code: 'PIN_THROTTLED',
      });
    }

    // 4. Revocation check
    if (activation.status === 'revoked') {
      return res.status(403).json({
        error: 'Your course activation has been revoked by the administrator. Please contact support.',
        code: 'ACTIVATION_REVOKED',
      });
    }

    // 5. CRITICAL REQUIREMENT: Check if already activated on another device (System B attempt)
    if (activation.isActivated || activation.status === 'activated') {
      return res.status(409).json({
        error: 'Your activation PIN has already been used on another device. This access has already been activated. Please contact the administrator if you need to reset your activation.',
        code: 'ALREADY_ACTIVATED_ON_OTHER_DEVICE',
      });
    }

    // 6. Determine if learner already has an Admin-assigned category restriction or requested package scope
    let preAssignedCategory = null;
    if (activation.pinCategory) {
      preAssignedCategory = resolveCategoryByInput(activation.pinCategory);
    } else if (activation.packageIdentifier) {
      preAssignedCategory = resolveCategoryByInput(activation.packageIdentifier);
    } else if (activation.packageId) {
      const assignedPkg = await packageService.getPackageByIdOrIdentifier(String(activation.packageId));
      if (assignedPkg) {
        preAssignedCategory = resolveCategoryByInput(assignedPkg.identifier);
      }
    }

    const requestedPackageScope =
      rawCategory || rawPackageIdentifier ? resolveCategoryByInput(rawCategory || rawPackageIdentifier) : null;

    const isLegacyLearner =
      student.activationWorkflow !== 'category_pin' ||
      activation.activationWorkflow !== 'category_pin';

    // 7. Validate PIN AND Class / Full-LMS / Legacy Eligibility securely on the backend.
    // Never grant access based on PIN alone.
    const submittedCategory = resolveCategoryByPin(pin);
    let isPinValid = false;
    let assignedCategory = null;
    let usedLegacyIndividualPin = false;
    let pinMismatchReason = '';
    let eligibilityCheckResult = null;

    if (submittedCategory) {
      if (preAssignedCategory && preAssignedCategory.category !== submittedCategory.category) {
        isPinValid = false;
        pinMismatchReason = `The entered PIN does not match your authorized course category (${preAssignedCategory.name}).`;
      } else if (requestedPackageScope && requestedPackageScope.category !== submittedCategory.category) {
        isPinValid = false;
        pinMismatchReason = `The entered PIN does not match the selected package (${requestedPackageScope.name}).`;
      } else {
        isPinValid = true;
        assignedCategory = submittedCategory;
      }
    } else if (isLegacyLearner && activation.pinHash && activation.pinSalt) {
      // Backward compatibility strictly for pre-existing legacy learners who already
      // received a hashed individual PIN before manual PIN generation was disabled.
      isPinValid = verifyPinHash(pin, activation.pinSalt, activation.pinHash);
      if (isPinValid) {
        usedLegacyIndividualPin = true;
        assignedCategory = preAssignedCategory;
      }
    }

    if (!isPinValid) {
      const maxAttempts = settings.activation?.maxFailedAttempts || 5;
      const lockoutMinutes = settings.activation?.lockoutDurationMinutes || 15;

      activation.failedPinAttempts = (activation.failedPinAttempts || 0) + 1;
      if (activation.failedPinAttempts >= maxAttempts) {
        activation.lockedUntil = new Date(Date.now() + lockoutMinutes * 60000);
      }
      await activation.save();

      const remainingTries = Math.max(0, maxAttempts - activation.failedPinAttempts);
      return res.status(401).json({
        error:
          remainingTries > 0
            ? `${pinMismatchReason || 'Invalid activation PIN.'} ${remainingTries} attempt${remainingTries === 1 ? '' : 's'} remaining.`
            : `Invalid activation PIN. Account locked for ${lockoutMinutes} minutes due to multiple failed attempts.`,
        code: 'INVALID_PIN',
      });
    }

    // 7b. Enforce Class Roster / Verified Google Sheets Onboarding / Full LMS Eligibility (PIN alone is never sufficient;
    // existing legacy individual-PIN records honor their already-issued pre-cutoff authorization)
    const isVerifiedViaSheetsOnboarding =
      activation.authorizationSource === 'google_sheets' &&
      activation.sheetsVerificationStatus === 'verified' &&
      activation.paymentStatus === 'verified' &&
      activation.pinCategory === assignedCategory?.category;

    if (!usedLegacyIndividualPin && assignedCategory && (assignedCategory.category === 'A' || assignedCategory.category === 'B')) {
      if (!isVerifiedViaSheetsOnboarding) {
        try {
          eligibilityCheckResult = await verifyStudentClassEligibility({
            email: student.email,
            categoryConfig: assignedCategory,
            sheetsClient: req.app?.get?.('sheetsClient') || undefined,
          });
        } catch (rosterErr) {
          return res.status(rosterErr.status || 503).json({
            error: 'Unable to verify class eligibility from Google Sheets right now. Please contact administrator.',
            detail: rosterErr.message,
            code: rosterErr.code || 'CLASS_ROSTER_UNAVAILABLE',
          });
        }

        if (!eligibilityCheckResult?.eligible) {
          return res.status(403).json({
            error: `Your account email (${student.email}) is not eligible for ${assignedCategory.className} (Tier ${assignedCategory.tier}) activation with this PIN.`,
            code: 'CLASS_NOT_ELIGIBLE',
          });
        }
      }
    } else if (!usedLegacyIndividualPin && assignedCategory && (assignedCategory.category === 'C' || assignedCategory.isFullAccess)) {
      const hasVerifiedFullLmsAuth =
        activation.paymentStatus === 'verified' &&
        (activation.pinCategory === 'C' || activation.packageIdentifier === 'full-lms');
      const hasCompletedFullLmsEnrollment = Boolean(
        await Enrollment.exists({
          studentId: student._id,
          packageIdentifier: 'full-lms',
          status: 'completed',
        })
      );
      if (!hasVerifiedFullLmsAuth && !hasCompletedFullLmsEnrollment && !student.fullAccess) {
        return res.status(403).json({
          error: 'Your account is not eligible for Full LMS PIN activation. Please enroll in the Full LMS Package or request Admin authorization.',
          code: 'FULL_LMS_NOT_ELIGIBLE',
        });
      }
    }

    // 8. Dynamically resolve authorized courses from database according to the validated category
    // or preserve legacy learner's existing authorized courses if activated with legacy individual PIN
    let resolvedCourseIds = [];
    let resolvedPkg = null;

    if (usedLegacyIndividualPin && activation.authorizedCourses?.length > 0) {
      resolvedCourseIds = activation.authorizedCourses;
      if (assignedCategory) {
        resolvedPkg = await packageService.getPackageByIdOrIdentifier(assignedCategory.packageIdentifier);
      }
    } else if (assignedCategory) {
      const categoryCourses = await packageService.resolveCoursesForCategory(assignedCategory.category);
      resolvedCourseIds = categoryCourses.map((c) => c._id);
      resolvedPkg = await packageService.getPackageByIdOrIdentifier(assignedCategory.packageIdentifier);
    } else {
      resolvedCourseIds = activation.authorizedCourses || [];
    }

    if (!resolvedCourseIds || resolvedCourseIds.length === 0) {
      return res.status(400).json({
        error: 'No courses are currently available for this package. Please contact administrator.',
        code: 'NO_COURSES',
      });
    }

    // Single-device session guard: prevent activating from a second device while an active session exists elsewhere
    const clientDeviceId =
      (rawDeviceId && String(rawDeviceId).trim()) ||
      (req.headers['x-device-id'] && String(req.headers['x-device-id']).trim()) ||
      null;
    const now = new Date();
    const liveSocket = hasLiveSocketForSession(student._id, student.currentSessionId);
    if (
      isUserSessionCurrentlyActive(student, liveSocket, now) &&
      (!clientDeviceId || (student.activeDeviceId && student.activeDeviceId !== clientDeviceId))
    ) {
      return res.status(403).json({
        error: 'This account is currently signed in on another device. Please log out from that device first before activating here.',
        code: 'ACTIVE_SESSION_EXISTS',
      });
    }

    // 9. ATOMIC FIRST DEVICE ACTIVATION & AUTHORIZATION
    const sessionId = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex');
    const finalDeviceId =
      clientDeviceId ||
      (crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex'));

    const updateSet = {
      isActivated: true,
      status: 'activated',
      paymentStatus: 'verified',
      paymentVerifiedAt: activation.paymentVerifiedAt || new Date(),
      activatedAt: new Date(),
      activationDeviceId: finalDeviceId,
      activationSessionId: sessionId,
      pinConsumedAt: new Date(),
      pinHash: null,
      pinSalt: null,
      failedPinAttempts: 0,
      lockedUntil: null,
      authorizedCourses: resolvedCourseIds,
      deviceInfo: {
        userAgent: req.headers['user-agent'] || '',
        ip: req.ip || req.connection?.remoteAddress || '',
        platform: deviceInfo?.platform || '',
        browser: deviceInfo?.browser || '',
        os: deviceInfo?.os || '',
        activatedAt: new Date(),
        lastSeenAt: new Date(),
      },
    };
    if (assignedCategory) {
      updateSet.pinCategory = assignedCategory.category;
      updateSet.packageIdentifier = assignedCategory.packageIdentifier;
      if (resolvedPkg) {
        updateSet.packageId = resolvedPkg._id;
        updateSet.packageName = resolvedPkg.name;
      }
    }

    const updatedActivation = await DeviceActivation.findOneAndUpdate(
      {
        _id: activation._id,
        isActivated: false,
      },
      {
        $set: updateSet,
        $push: {
          auditLog: {
            action: 'first_device_activated',
            performedBy: student._id,
            performedAt: new Date(),
            details: {
              pinCategory: assignedCategory?.category || null,
              deviceId: finalDeviceId,
              ip: req.ip,
              userAgent: req.headers['user-agent'],
              coursesUnlocked: resolvedCourseIds.length,
            },
          },
        },
      },
      { new: true }
    ).populate('authorizedCourses', 'title thumbnail accent price category slug');

    if (!updatedActivation) {
      // Race condition: another request just activated it
      return res.status(409).json({
        error: 'Your activation PIN has already been used on another device. This access has already been activated.',
        code: 'ALREADY_ACTIVATED_ON_OTHER_DEVICE',
      });
    }

    // 11. Unlock ONLY the courses resolved for this validated category (preserving independent Razorpay/manual grants)
    await CourseAccess.deleteMany({
      studentId: student._id,
      source: 'package',
      courseId: { $nin: resolvedCourseIds },
    });

    for (const courseId of resolvedCourseIds) {
      const existingGrant = await CourseAccess.findOne({ studentId: student._id, courseId });
      const accessSource =
        existingGrant?.source && existingGrant.source !== 'package' ? existingGrant.source : 'package';
      await CourseAccess.findOneAndUpdate(
        { studentId: student._id, courseId },
        {
          $set: {
            active: true,
            suspended: false,
            suspensionReason: '',
            source: accessSource,
            packageId: resolvedPkg?._id || activation.packageId || null,
          },
          $setOnInsert: {
            studentId: student._id,
            courseId,
          },
        },
        { upsert: true, new: true }
      );
    }

    // Category C (Full LMS Package) grants Full LMS Access
    if (assignedCategory?.category === 'C' || activation.packageIdentifier === 'full-lms') {
      student.fullAccess = true;
    } else if (!student.fullAccessGrantedBy) {
      student.fullAccess = false;
    }

    // Send LMS confirmation notification to student
    try {
      await Notification.create({
        userId: student._id,
        type: 'access_granted',
        title: 'Package Activated Successfully!',
        message: `Congratulations! Your courses for "${updatedActivation.packageName || 'course package'}" have been unlocked. Start learning now!`,
        link: '/my-courses',
      });
    } catch {}

    // 12. Establish student's authenticated session
    const sessionNow = new Date();
    student.currentSessionId = sessionId;
    student.activeDeviceId = finalDeviceId;
    student.lastLoginAt = sessionNow;
    student.lastActivityAt = sessionNow;
    student.sessionExpiresAt = new Date(sessionNow.getTime() + SESSION_TTL_MS);
    await student.save();

    const token = generateAuthToken(student, sessionId, finalDeviceId);

    await activity.log(
      { user: student, ip: req.ip },
      {
        category: 'security',
        action: 'activation.device_activated',
        summary: `Learner ${student.name} activated Category ${assignedCategory?.category || 'package'} on device (${finalDeviceId.slice(0, 8)}...)`,
        entityType: 'user',
        entityId: student._id,
      }
    );

    await syncStudentSheetsSafely(student, req);
    syncStudentSignupToSheets(student).catch((syncErr) => {
      console.error('[sheets-signup] pin activation sync error:', syncErr?.message || syncErr);
    });

    res.json({
      message: 'Device activation successful! Your course access is unlocked.',
      token,
      student,
      deviceId: finalDeviceId,
      pinCategory: assignedCategory?.category || null,
      className: assignedCategory?.className || null,
      tier: assignedCategory?.tier || null,
      packageIdentifier: assignedCategory?.packageIdentifier || updatedActivation.packageIdentifier || null,
      authorizedCourses: updatedActivation.authorizedCourses,
      activation: {
        status: updatedActivation.status,
        isActivated: updatedActivation.isActivated,
        activatedAt: updatedActivation.activatedAt,
        deviceId: finalDeviceId,
        pinCategory: assignedCategory?.category || null,
        className: assignedCategory?.className || null,
        tier: assignedCategory?.tier || null,
        packageIdentifier: assignedCategory?.packageIdentifier || updatedActivation.packageIdentifier || null,
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/auth/activation-status
 * Check activation status for currently signed-in student / device.
 * Dynamically evaluates database records across User, DeviceActivation, and Package models.
 */
async function getActivationStatus(req, res, next) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const student = req.user;
    let activation = await DeviceActivation.findOne({ studentId: student._id })
      .populate('packageId', 'name slug identifier tier price description')
      .populate('authorizedCourses', 'title thumbnail accent price category slug');

    // If profile is completed and learner is still awaiting verification, run cooldown-guarded
    // Google Sheets onboarding verification so newly added roster/sheet learners authorize automatically.
    const forceRefresh = req.query?.refresh === '1' || req.query?.refresh === 'true';
    const studentKey = String(student._id);
    const lastSyncAttempt = activationStatusSyncCooldown.get(studentKey) || 0;
    const shouldAutoVerifyViaSheets =
      student.role === 'student' &&
      student.profileCompleted &&
      !activation?.isActivated &&
      activation?.paymentStatus !== 'verified' &&
      activation?.authorizationSource !== 'manual' &&
      (forceRefresh || Date.now() - lastSyncAttempt > STATUS_SYNC_COOLDOWN_MS);

    if (shouldAutoVerifyViaSheets) {
      activationStatusSyncCooldown.set(studentKey, Date.now());
      await syncStudentSheetsSafely(student, req);
      activation = await DeviceActivation.findOne({ studentId: student._id })
        .populate('packageId', 'name slug identifier tier price description')
        .populate('authorizedCourses', 'title thumbnail accent price category slug');
    }

    const clientDeviceId = req.headers['x-device-id'];
    const isCurrentDevice = Boolean(
      activation?.activationDeviceId &&
      clientDeviceId &&
      activation.activationDeviceId === clientDeviceId
    );

    // Dynamic, database-driven status determination
    let currentStatus = 'profile_incomplete';
    const paymentStatus = activation?.paymentStatus || 'pending';
    const isActivated = Boolean(activation?.isActivated && activation?.status === 'activated');

    if (!student.profileCompleted) {
      currentStatus = 'profile_incomplete';
    } else if (isActivated) {
      currentStatus = 'activated';
    } else if (activation?.status === 'revoked') {
      currentStatus = 'activation_revoked';
    } else if (
      activation?.paymentStatus === 'verified' &&
      (activation?.pinCategory || activation?.packageId || activation?.status === 'course_authorized')
    ) {
      currentStatus = 'course_authorized';
    } else if (activation?.paymentStatus === 'verified') {
      currentStatus = 'payment_verified';
    } else {
      currentStatus = 'payment_pending';
    }

    let enrolledProgram = null;
    if (activation?.programBenefitsSnapshot?.couponCode || activation?.programBenefitsSnapshot?.programName) {
      enrolledProgram = activation.programBenefitsSnapshot;
    } else {
      const latestCompletedPkg = await Enrollment.findOne({
        studentId: student._id,
        status: 'completed',
        packageIdentifier: { $gt: '' },
      })
        .sort({ confirmedAt: -1, updatedAt: -1 })
        .select('packageName couponCode programSnapshot')
        .lean();
      if (latestCompletedPkg?.programSnapshot?.programName || latestCompletedPkg?.programSnapshot?.programBenefits?.length) {
        enrolledProgram = {
          programName: latestCompletedPkg.programSnapshot.programName || latestCompletedPkg.packageName || '',
          couponCode: latestCompletedPkg.couponCode || '',
          programDomains: latestCompletedPkg.programSnapshot.programDomains || [],
          programBenefits: latestCompletedPkg.programSnapshot.programBenefits || [],
          hasInternship: Boolean(latestCompletedPkg.programSnapshot.hasInternship),
          internshipDurationDays: latestCompletedPkg.programSnapshot.internshipDurationDays ?? null,
          hasPlacementSupport: Boolean(latestCompletedPkg.programSnapshot.hasPlacementSupport),
          hasCertificates: latestCompletedPkg.programSnapshot.hasCertificates !== false,
          hasDoubtSupport: latestCompletedPkg.programSnapshot.hasDoubtSupport !== false,
          hasAiJobPortal: Boolean(latestCompletedPkg.programSnapshot.portalAccess?.jobPortal),
          hasProjectPortal: Boolean(latestCompletedPkg.programSnapshot.portalAccess?.projectPortal),
          portalAccess: {
            jobPortal: Boolean(latestCompletedPkg.programSnapshot.portalAccess?.jobPortal),
            projectPortal: Boolean(latestCompletedPkg.programSnapshot.portalAccess?.projectPortal),
          },
        };
      }
    }

    const effectiveAccess = await resolveEffectiveStudentAccess(student);

    if (!enrolledProgram && effectiveAccess.activeCouponEntitlement) {
      const ent = effectiveAccess.activeCouponEntitlement;
      enrolledProgram = {
        programName: ent.metadata?.programName || ent.packageName || '',
        couponCode: ent.couponCode || '',
        programDomains: [],
        programBenefits: [
          ...(ent.portalAccess?.jobPortal ? ['AI Job Portal Access'] : []),
          ...(ent.portalAccess?.projectPortal ? ['Project Portal Access'] : []),
        ],
        hasInternship: Boolean(ent.metadata?.hasInternship),
        internshipDurationDays: ent.metadata?.internshipDurationDays ?? null,
        hasPlacementSupport: Boolean(ent.metadata?.hasPlacementSupport),
        hasCertificates: true,
        hasDoubtSupport: true,
        hasAiJobPortal: Boolean(ent.portalAccess?.jobPortal),
        hasProjectPortal: Boolean(ent.portalAccess?.projectPortal),
        portalAccess: {
          jobPortal: Boolean(ent.portalAccess?.jobPortal),
          projectPortal: Boolean(ent.portalAccess?.projectPortal),
        },
        expiresAt: ent.expiresAt || null,
      };
    }

    res.json({
      hasActivation: Boolean(activation),
      status: currentStatus,
      rawStatus: activation?.status || 'payment_pending',
      paymentStatus,
      isActivated,
      profileCompleted: Boolean(student.profileCompleted),
      activationWorkflow: student.activationWorkflow || activation?.activationWorkflow || 'legacy',
      hasLegacyPin: Boolean(
        activation?.pinHash || activation?.pinCreatedAt || activation?.status === 'pin_generated'
      ),
      pinCreatedAt: activation?.pinCreatedAt || null,
      pinConsumedAt: activation?.pinConsumedAt || null,
      activatedAt: activation?.activatedAt || null,
      isCurrentDevice,
      pinCategory: activation?.pinCategory || null,
      packageName:
        activation?.packageName ||
        activation?.packageId?.name ||
        effectiveAccess.effectiveAccessPackage ||
        null,
      packageIdentifier: activation?.packageIdentifier || activation?.packageId?.identifier || null,
      package: activation?.packageId || null,
      enrolledProgram,
      programEnrolled: student.programEnrolled || '',
      portalAccess: effectiveAccess.portalAccess,
      portalAccessMeta: effectiveAccess.portalAccessMeta,
      activeSources: effectiveAccess.activeSources,
      effectiveAccessPackage: effectiveAccess.effectiveAccessPackage,
      effectiveAccessStatus: effectiveAccess.effectiveAccessStatus,
      activeCoupon: effectiveAccess.activeCouponEntitlement
        ? {
            tier: effectiveAccess.activeCouponEntitlement.packageTier || '',
            label: effectiveAccess.activeCouponEntitlement.packageName || '',
            code: effectiveAccess.activeCouponEntitlement.couponCode || '',
            expiresAt: effectiveAccess.activeCouponEntitlement.expiresAt || null,
          }
        : null,
      authorizedCourses: activation?.authorizedCourses || [],
      onboardingDetailsSubmittedAt: activation?.onboardingDetailsSubmittedAt || student.onboardingSubmittedAt || null,
      authorizationSource: activation?.authorizationSource || '',
      sheetsVerificationStatus: activation?.sheetsVerificationStatus || 'pending',
      sheetsVerifiedAt: activation?.sheetsVerifiedAt || null,
      sheetsVerifiedCategory: activation?.sheetsVerifiedCategory || '',
      sheetsVerifiedTab: activation?.sheetsVerifiedTab || '',
      sheetsVerificationError: activation?.sheetsVerificationError || '',
      hasPinNotification: Boolean(activation?.pinNotificationSentAt),
      lastPinNotifiedCategory: activation?.lastPinNotifiedCategory || '',
      pinNotificationSentAt: activation?.pinNotificationSentAt || null,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getFixedCategories,
  getStudentActivation,
  listActivations,
  verifyPayment,
  authorizeCategory,
  authorizeCourses,
  generatePin,
  generatePackagePin,
  regeneratePackagePin,
  resetActivation,
  revokeActivation,
  reauthorizeActivation,
  activateDevice,
  getActivationStatus,
  hashPin,
  generateRandomPin,
  verifyPinHash,
};
