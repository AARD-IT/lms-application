const Course = require('../models/Course');
const CourseAccess = require('../models/CourseAccess');
const Enrollment = require('../models/Enrollment');
const settingsService = require('../services/settingsService');
const packageService = require('../services/packageService');
const couponService = require('../services/couponService');
const { notifyUser, notifyAdmins } = require('../services/notificationService');
const { grantCourseAccess, isGrantLive, markPaymentSuccessful, rupees } = require('../services/enrolmentService');

const METHODS = new Set(['free', 'upi', 'card', 'netbanking', 'bank-transfer']);

/** POST /api/enrollments  body: { courseId?, packageIdentifier?, method?, couponCode? } */
async function enrol(req, res, next) {
  try {
    const { courseId, packageIdentifier, method, couponCode } = req.body || {};
    const studentId = req.user._id;

    // --- Full LMS / Package Enrollment Path ---
    if (!courseId && packageIdentifier) {
      const pkg = await packageService.getPackageByIdOrIdentifier(packageIdentifier);
      if (!pkg) return res.status(404).json({ error: 'Package not found' });

      if (pkg.isFullAccess && req.user.fullAccess) {
        return res.status(200).json({
          status: 'completed',
          alreadyEnrolled: true,
          message: 'You already have Full LMS Access.',
        });
      }

      let enrollment = await Enrollment.findOne({ studentId, courseId: null, packageIdentifier: pkg.identifier });
      if (enrollment?.status === 'completed') {
        return res.status(200).json({
          status: 'completed',
          alreadyEnrolled: true,
          message: `You already own "${enrollment.packageName || pkg.name}".`,
        });
      }

      let originalAmount = Math.max(0, Number(pkg.price) || 0);
      let finalAmount = originalAmount;
      let discountAmount = 0;
      let appliedCoupon = '';
      let appliedCouponDoc = null;
      let appliedCandidateState = null;
      let programSnapshot = undefined;
      let resolvedPackageName = pkg.name;

      if (couponCode && String(couponCode).trim()) {
        try {
          const disc = await couponService.validateAndCalculateDiscount({
            code: couponCode,
            baseAmount: originalAmount,
            targetType: pkg.identifier === 'full-lms' ? 'full_lms' : 'package',
            packageIdentifier: pkg.identifier,
            user: req.user,
            enrollmentId: enrollment?._id || null,
          });
          originalAmount = disc.originalAmount;
          finalAmount = disc.finalAmount;
          discountAmount = disc.discountAmount;
          appliedCoupon = disc.code;
          appliedCouponDoc = disc.coupon;
          appliedCandidateState = disc.candidateState || null;
          programSnapshot = couponService.extractProgramSnapshot(disc.coupon, disc.resolvedTierCourses);
          if (programSnapshot?.programName) {
            resolvedPackageName = programSnapshot.programName;
          }
        } catch (couponErr) {
          couponService
            .recordCouponAttempt({
              student: req.user,
              coupon: couponErr.coupon || null,
              code: couponCode,
              candidateState: couponErr.candidateState || null,
              status: couponErr.auditStatus || 'not_eligible',
              reason: couponErr.message,
            })
            .catch(() => {});
          return res.status(400).json({
            error: couponErr.message,
            code: couponErr.code || 'INVALID_COUPON',
            offerEnded: Boolean(couponErr.offerEnded),
          });
        }
      }

      const isFree = finalAmount <= 0;
      const resolvedMethod = isFree ? 'free' : METHODS.has(method) ? method : 'upi';

      if (!enrollment) {
        enrollment = new Enrollment({
          studentId,
          courseId: null,
          packageId: pkg._id,
          packageIdentifier: pkg.identifier,
          packageName: resolvedPackageName,
          transactionId: Enrollment.generateTransactionId(),
          history: [],
        });
      } else {
        enrollment.attempts = (enrollment.attempts || 1) + 1;
        if (!enrollment.transactionId) enrollment.transactionId = Enrollment.generateTransactionId();
      }

      Object.assign(enrollment, {
        packageId: pkg._id,
        packageIdentifier: pkg.identifier,
        packageName: resolvedPackageName,
        originalAmount,
        discountAmount,
        couponCode: appliedCoupon,
        couponId: null,
        couponRedeemed: false,
        adminReviewRequired: false,
        adminReviewStatus: '',
        adminReviewReason: '',
        programSnapshot: programSnapshot || undefined,
        amount: finalAmount,
        currency: 'INR',
        method: resolvedMethod,
        gateway: 'manual',
        status: isFree ? 'completed' : 'pending',
        failureReason: '',
        ...(isFree ? { confirmedAt: new Date() } : {}),
      });
      enrollment.history.push({
        status: enrollment.status,
        note: isFree
          ? `Free package enrolment${appliedCoupon ? ` (coupon ${appliedCoupon})` : ''}`
          : `Package checkout by ${resolvedMethod}${appliedCoupon ? ` (coupon ${appliedCoupon})` : ''}`,
      });
      await enrollment.save();

      if (appliedCoupon && !isFree) {
        try {
          await couponService.reserveCouponSpot({
            code: appliedCoupon,
            enrollmentId: enrollment._id,
            studentId,
            transactionId: enrollment.transactionId,
          });
        } catch (reserveErr) {
          return res.status(400).json({
            error: reserveErr.message,
            code: reserveErr.code || 'OFFER_ENDED',
            offerEnded: Boolean(reserveErr.offerEnded),
          });
        }
      }

      if (isFree) {
        const { granted } = await markPaymentSuccessful(enrollment, { note: 'Free / 100% discounted package enrolment' });
        return res.status(201).json({ ...enrollment.toJSON(), granted });
      }

      if (appliedCoupon) {
        await couponService
          .recordCouponAttempt({
            student: req.user,
            coupon: appliedCouponDoc,
            code: appliedCoupon,
            candidateState: appliedCandidateState,
            status: 'pending',
            originalAmount,
            discountApplied: discountAmount,
            finalAmount,
            paymentReference: enrollment.transactionId,
            enrollmentId: enrollment._id,
            reason: `Checkout started (${resolvedMethod}) — awaiting payment confirmation`,
          })
          .catch(() => {});
      }

      await notifyUser(studentId, {
        type: 'payment',
        title: 'Payment pending',
        message: `We have your enrolment for "${resolvedPackageName}" (${rupees(finalAmount)}). Access opens as soon as your payment is confirmed.`,
        link: '/my-courses',
      });

      await notifyAdmins(
        {
          type: 'payment',
          title: 'Package payment pending',
          message: `${req.user.name} enrolled in "${resolvedPackageName}" (${rupees(finalAmount)} by ${resolvedMethod}).`,
          link: '/admin/payments',
        },
        { setting: 'admin.paymentPending' }
      );

      return res.status(201).json({ ...enrollment.toJSON(), granted: false });
    }

    // --- Individual Course Enrollment Path ---
    if (!courseId) return res.status(400).json({ error: 'courseId is required' });

    const course = await Course.findById(courseId);
    if (!course) return res.status(404).json({ error: 'Course not found' });
    if (course.published === false) {
      return res.status(400).json({ error: 'This course is not open for enrolment yet' });
    }

    // Already has access (Full Access, or a live grant) — nothing to pay for, nothing to queue.
    // Full Access does not bypass an explicit suspension.
    const existingAccess = await CourseAccess.findOne({ studentId, courseId });
    if ((req.user.fullAccess && !existingAccess?.suspended) || isGrantLive(existingAccess)) {
      return res.status(200).json({
        status: 'completed',
        alreadyEnrolled: true,
        message: 'You already have access to this course.',
      });
    }

    const { learning } = await settingsService.get();

    // Price is read from the course, never from the request body.
    const originalAmount = Number(course.price) || 0;
    let amount = originalAmount;
    let discountAmount = 0;
    let appliedCoupon = '';

    if (originalAmount > 0 && couponCode && String(couponCode).trim()) {
      try {
        const disc = await couponService.validateAndCalculateDiscount({
          code: couponCode,
          baseAmount: originalAmount,
          targetType: 'course',
          courseId: course._id,
          user: req.user,
        });
        amount = disc.finalAmount;
        discountAmount = disc.discountAmount;
        appliedCoupon = disc.code;
      } catch (couponErr) {
        return res.status(400).json({ error: couponErr.message, code: couponErr.code || 'INVALID_COUPON' });
      }
    }

    const isFree = amount <= 0;
    const grantNow = isFree && (originalAmount <= 0 ? learning.freeCourseSelfEnrol : true);
    const resolvedMethod = isFree ? 'free' : METHODS.has(method) ? method : 'upi';

    let enrollment = await Enrollment.findOne({ studentId, courseId });
    const status = grantNow ? 'completed' : 'pending';
    const note = isFree
      ? grantNow
        ? `Free enrolment${appliedCoupon ? ` (coupon ${appliedCoupon})` : ''}`
        : 'Free enrolment awaiting approval'
      : `Checkout by ${resolvedMethod}${appliedCoupon ? ` (coupon ${appliedCoupon})` : ''}`;

    if (!enrollment) {
      enrollment = new Enrollment({
        studentId,
        courseId,
        transactionId: Enrollment.generateTransactionId(),
        history: [],
      });
    } else {
      // Re-enrolling after a failure or cancellation reuses the row and its history.
      enrollment.attempts = (enrollment.attempts || 1) + 1;
      if (!enrollment.transactionId) enrollment.transactionId = Enrollment.generateTransactionId();
    }
    Object.assign(enrollment, {
      originalAmount,
      discountAmount,
      couponCode: appliedCoupon,
      couponId: null,
      couponRedeemed: false,
      amount,
      currency: 'INR',
      method: resolvedMethod,
      gateway: 'manual',
      status,
      failureReason: '',
      ...(grantNow ? { confirmedAt: new Date() } : {}),
    });
    enrollment.history.push({ status, note });
    await enrollment.save();

    if (grantNow) {
      if (appliedCoupon) {
        await couponService.incrementCouponUsage(appliedCoupon).catch(() => {});
      }
      await grantCourseAccess(studentId, course, {
        source: 'free',
        learnerNotice: {
          title: 'You are enrolled',
          message: `You now have access to "${course.title}". Start learning any time.`,
        },
      });
      return res.status(201).json({ ...enrollment.toJSON(), granted: true });
    }

    await notifyUser(studentId, {
      type: 'payment',
      title: isFree ? 'Enrolment received' : 'Payment pending',
      message: isFree
        ? `We have your enrolment for "${course.title}". Access opens once it is approved.`
        : `We have your enrolment for "${course.title}" (${rupees(amount)}). Access opens as soon as your payment is confirmed.`,
      courseId: course._id,
      link: '/my-courses',
    });

    await notifyAdmins(
      {
        type: 'payment',
        title: isFree ? 'Enrolment awaiting approval' : 'Payment pending',
        message: `${req.user.name} enrolled in "${course.title}"${isFree ? '' : ` (${rupees(amount)} by ${resolvedMethod})`}.`,
        courseId: course._id,
        link: '/admin/payments',
      },
      { setting: 'admin.paymentPending' }
    );

    res.status(201).json({ ...enrollment.toJSON(), granted: false });
  } catch (err) {
    next(err);
  }
}

/** GET /api/enrollments/mine */
async function listMine(req, res, next) {
  try {
    const enrollments = await Enrollment.find({ studentId: req.user._id })
      .populate('courseId', 'title slug thumbnail price')
      .sort({ createdAt: -1 });
    res.json(enrollments);
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/enrollments?status=pending — used by the notification composer. */
async function listAll(req, res, next) {
  try {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;

    const enrollments = await Enrollment.find(filter)
      .populate('studentId', 'name email')
      .populate('courseId', 'title price')
      .sort({ createdAt: -1 })
      .limit(500);

    res.json(enrollments);
  } catch (err) {
    next(err);
  }
}

module.exports = { enrol, listMine, listAll };
