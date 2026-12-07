const DeviceActivation = require('../models/DeviceActivation');
const CourseAccess = require('../models/CourseAccess');
const packageService = require('./packageService');
const notificationService = require('./notificationService');

/**
 * Formats the learner-facing activation notification message containing the
 * authorized package name, category, backend-resolved PIN, and instructions
 * to activate via Browse Courses -> Activate Package with PIN.
 */
function buildPinNotificationPayload({ catConfig, pkg, courseTitles, source, isActivated }) {
  const pkgLabel = pkg?.name || catConfig.packageName || catConfig.name;
  if (isActivated) {
    return {
      type: 'access_granted',
      title: `${catConfig.name} Access Updated`,
      message:
        source === 'google_sheets'
          ? `Your Google Sheets onboarding verification updated your package to "${pkgLabel}" (Category ${catConfig.category} – Tier ${catConfig.tier}). Included courses: ${courseTitles.join(', ')}.`
          : `Your payment has been verified and your access for "${pkgLabel}" (Category ${catConfig.category} – Tier ${catConfig.tier}) is active. Included courses: ${courseTitles.join(', ')}.`,
      link: '/my-courses',
    };
  }

  const verificationLead =
    source === 'google_sheets'
      ? `Your Google Sheets onboarding profile has been verified and your account is authorized for "${pkgLabel}" (Category ${catConfig.category} – Tier ${catConfig.tier}).`
      : `Your payment has been verified and your account is authorized for "${pkgLabel}" (Category ${catConfig.category} – Tier ${catConfig.tier}).`;

  return {
    type: 'activation_pin',
    title: `${catConfig.name} Authorized — Activation PIN Ready`,
    message: [
      verificationLead,
      '',
      `Category Activation PIN: ${catConfig.pin}`,
      '',
      'How to activate your courses:',
      '1. Open Browse Courses',
      '2. Click "Activate Package with PIN"',
      `3. Enter your 4-digit PIN (${catConfig.pin}) to unlock your courses.`,
    ].join('\n'),
    link: '/courses',
  };
}

/**
 * Authorizes a student for a fixed category package (A, B, or C), reconciles
 * CourseAccess & fullAccess if already activated, and sends at most one PIN
 * notification per assigned category via atomic claim on `lastPinNotifiedCategory`.
 */
async function applyCategoryAuthorization({
  student,
  catConfig,
  pkg: explicitPkg = null,
  verified = true,
  source = 'manual',
  performedBy = null,
  auditAction = 'category_authorized',
  auditNotes = '',
  paymentAmount,
  paymentReference,
  paymentNotes,
  sheetsTab = '',
  markSheetsOverride = false,
  notify = true,
}) {
  if (!student) {
    const err = new Error('Student record is required');
    err.status = 400;
    err.code = 'STUDENT_REQUIRED';
    throw err;
  }

  if (student.role !== 'student') {
    const err = new Error('Cannot authorize a course category for an admin account');
    err.status = 400;
    err.code = 'INVALID_ACCOUNT_ROLE';
    throw err;
  }

  if (student.status === 'suspended') {
    const err = new Error('Student account is suspended. Reactivate account first.');
    err.status = 403;
    err.code = 'STUDENT_SUSPENDED';
    throw err;
  }

  if (!catConfig || !catConfig.category) {
    const err = new Error('Valid category (Category A, Category B, or Category C) is required');
    err.status = 400;
    err.code = 'INVALID_CATEGORY';
    throw err;
  }

  const pkg = explicitPkg || (await packageService.getPackageByIdOrIdentifier(catConfig.packageIdentifier));
  if (!pkg) {
    const err = new Error('Configured package for selected category not found');
    err.status = 404;
    err.code = 'PACKAGE_NOT_FOUND';
    throw err;
  }

  const categoryCourses = await packageService.resolveCoursesForCategory(catConfig.category);
  if (!categoryCourses || categoryCourses.length === 0) {
    const err = new Error('No published courses resolved for this category');
    err.status = 400;
    err.code = 'NO_COURSES_IN_CATEGORY';
    throw err;
  }

  const courseIds = categoryCourses.map((c) => c._id);
  const courseTitles = categoryCourses.map((c) => c.title);

  let activation = await DeviceActivation.findOne({ studentId: student._id });
  if (!activation) {
    try {
      activation = await DeviceActivation.create({
        studentId: student._id,
        email: student.email,
      });
    } catch {
      activation = await DeviceActivation.findOne({ studentId: student._id });
    }
  }

  const isVerified = Boolean(verified);
  const prevCategory = activation.pinCategory || '';
  const prevPaymentStatus = activation.paymentStatus;
  const prevStatus = activation.status;
  const prevCourseIdsKey = (activation.authorizedCourses || []).map((id) => String(id)).sort().join(',');
  const nextCourseIdsKey = courseIds.map((id) => String(id)).sort().join(',');

  activation.packageId = pkg._id;
  activation.packageIdentifier = catConfig.packageIdentifier;
  activation.packageName = pkg.name;
  activation.pinCategory = catConfig.category;
  activation.authorizedCourses = courseIds;

  activation.paymentStatus = isVerified ? 'verified' : 'pending';
  activation.paymentVerifiedAt = isVerified ? (activation.paymentVerifiedAt || new Date()) : null;
  activation.paymentVerifiedBy = isVerified ? (performedBy || activation.paymentVerifiedBy || null) : null;

  if (paymentAmount !== undefined && paymentAmount !== '') {
    const amt = Number(paymentAmount);
    if (Number.isNaN(amt) || amt < 0) {
      const err = new Error('Payment amount must be a valid non-negative number');
      err.status = 400;
      err.code = 'INVALID_AMOUNT';
      throw err;
    }
    activation.paymentAmount = amt;
  } else if (!activation.paymentAmount) {
    activation.paymentAmount = pkg.price || 0;
  }

  if (paymentReference !== undefined) {
    activation.paymentReference = String(paymentReference).trim();
  } else if (source === 'google_sheets' && !activation.paymentReference) {
    activation.paymentReference = sheetsTab
      ? `Google Sheets Verified (${sheetsTab})`
      : 'Google Sheets Onboarding Verified';
  }

  if (paymentNotes !== undefined) {
    activation.paymentNotes = String(paymentNotes).trim();
  } else if (source === 'google_sheets' && !activation.paymentNotes) {
    activation.paymentNotes = 'Automatically verified and authorized via Google Sheets onboarding sync.';
  }

  activation.authorizationSource = source;
  if (source === 'google_sheets') {
    activation.sheetsVerificationStatus = 'verified';
    activation.sheetsVerifiedAt = new Date();
    activation.sheetsVerifiedCategory = catConfig.category;
    activation.sheetsVerifiedTab = sheetsTab || activation.sheetsVerifiedTab || '';
    activation.sheetsVerificationError = '';
  } else if (source === 'manual' && markSheetsOverride) {
    activation.sheetsOverrideByAdmin = true;
  }

  // Clear legacy per-learner PIN hashes
  activation.pinHash = null;
  activation.pinSalt = null;
  activation.failedPinAttempts = 0;
  activation.lockedUntil = null;

  if (!activation.isActivated) {
    activation.status = isVerified ? 'course_authorized' : 'payment_pending';
  }

  const changedMeaningfully =
    source === 'manual' ||
    prevCategory !== catConfig.category ||
    prevPaymentStatus !== activation.paymentStatus ||
    prevStatus !== activation.status ||
    prevCourseIdsKey !== nextCourseIdsKey;

  if (changedMeaningfully) {
    activation.auditLog.push({
      action: auditAction,
      performedBy: performedBy || undefined,
      performedAt: new Date(),
      details: {
        source,
        sheetsTab: sheetsTab || undefined,
        pinCategory: catConfig.category,
        packageId: pkg._id,
        packageIdentifier: catConfig.packageIdentifier,
        packageName: pkg.name,
        coursesCount: courseIds.length,
        courseTitles,
        paymentStatus: activation.paymentStatus,
        paymentReference: activation.paymentReference,
        paymentAmount: activation.paymentAmount,
        notes: auditNotes || undefined,
      },
    });
  }

  await activation.save();

  // Remove any stale package-sourced grants outside the newly selected category,
  // preserving individual Razorpay / manual / complimentary course grants.
  await CourseAccess.deleteMany({
    studentId: student._id,
    source: 'package',
    courseId: { $nin: courseIds },
  });

  if (activation.isActivated && isVerified) {
    for (const cId of courseIds) {
      await CourseAccess.findOneAndUpdate(
        { studentId: student._id, courseId: cId },
        {
          $set: {
            active: true,
            suspended: false,
            suspensionReason: '',
            source: 'package',
            packageId: pkg._id,
          },
          $setOnInsert: {
            studentId: student._id,
            courseId: cId,
          },
        },
        { upsert: true, new: true }
      );
    }

    if (catConfig.category === 'C' || catConfig.isFullAccess) {
      student.fullAccess = true;
      await student.save();
    } else if (!student.fullAccessGrantedBy) {
      student.fullAccess = false;
      await student.save();
    }
  }

  let notification = null;
  let notificationSentNow = false;
  if (isVerified && notify) {
    const previousNotifiedCategory = activation.lastPinNotifiedCategory || '';
    const claimed = await DeviceActivation.findOneAndUpdate(
      { _id: activation._id, lastPinNotifiedCategory: { $ne: catConfig.category } },
      {
        $set: {
          lastPinNotifiedCategory: catConfig.category,
          pinNotificationSentAt: new Date(),
        },
      },
      { new: true }
    );

    if (claimed) {
      try {
        const payload = buildPinNotificationPayload({
          catConfig,
          pkg,
          courseTitles,
          source,
          isActivated: activation.isActivated,
        });
        notification = await notificationService.notifyUser(student._id, payload);
        notificationSentNow = Boolean(notification);
        if (notification?._id) {
          await DeviceActivation.updateOne(
            { _id: activation._id },
            { $set: { pinNotificationId: notification._id } }
          );
          activation.pinNotificationId = notification._id;
        }
        activation.lastPinNotifiedCategory = catConfig.category;
        activation.pinNotificationSentAt = claimed.pinNotificationSentAt;
      } catch (notifErr) {
        console.error('[package-auth] PIN notification delivery failed:', notifErr?.message || notifErr);
        await DeviceActivation.updateOne(
          { _id: activation._id },
          {
            $set: {
              lastPinNotifiedCategory: previousNotifiedCategory,
            },
          }
        ).catch(() => {});
      }
    }
  }

  const freshActivation = await DeviceActivation.findById(activation._id)
    .populate('authorizedCourses', 'title thumbnail accent price category slug')
    .populate('packageId', 'name identifier slug tier description price features')
    .populate('paymentVerifiedBy', 'name email');

  return {
    activation: freshActivation,
    pkg,
    catConfig,
    courseIds,
    courseTitles,
    changedMeaningfully,
    notification,
    notificationSentNow,
  };
}

module.exports = {
  buildPinNotificationPayload,
  applyCategoryAuthorization,
};
