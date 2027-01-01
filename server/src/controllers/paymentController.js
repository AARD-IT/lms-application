const PDFDocument = require('pdfkit');
const Course = require('../models/Course');
const CourseAccess = require('../models/CourseAccess');
const Enrollment = require('../models/Enrollment');
const PaymentInstallment = require('../models/PaymentInstallment');
const User = require('../models/User');
const activity = require('../services/activityService');
const razorpay = require('../services/razorpayService');
const settingsService = require('../services/settingsService');
const packageService = require('../services/packageService');
const couponService = require('../services/couponService');
const { notifyUser } = require('../services/notificationService');
const { reconcileVerifiedInstallmentPayment } = require('../services/paymentReminderService');
const {
  grantCourseAccess,
  isGrantLive,
  markPaymentFailed,
  markPaymentSuccessful,
  rupees,
} = require('../services/enrolmentService');
const {
  classifyPaymentSource,
  computeSourceSeparatedRevenue,
  executePackageUpgrade,
  getLearnerDashboardPaymentSummary,
  getPackageLearnerPaymentSummaries,
  getSourceLabel,
} = require('../services/packagePaymentService');

/**
 * Payments: the admin transaction list, its PDF report and the actions on a
 * transaction, plus the Razorpay checkout endpoints and webhook.
 *
 * A "transaction" is an Enrollment row with a price. Status vocabulary:
 * completed = successful, pending, failed, cancelled.
 */

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const STATUS_LABEL = { completed: 'Successful', pending: 'Pending', failed: 'Failed', cancelled: 'Cancelled' };

const METHOD_LABEL = {
  upi: 'UPI',
  card: 'Card',
  netbanking: 'Net banking',
  'bank-transfer': 'Bank transfer',
  razorpay: 'Razorpay',
  free: 'Free',
};

// The PDF's built-in Helvetica has no ₹ glyph, so the report spells it out.
const pdfMoney = (amount) => `Rs. ${Number(amount || 0).toLocaleString('en-IN')}`;

/** Parses date query parameters into a range covering both UTC and IST (UTC+05:30) bounds. */
function parseDateBounds(from, to) {
  const range = {};
  if (from) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(from)) {
      const utcStart = new Date(`${from}T00:00:00.000Z`);
      const istStart = new Date(`${from}T00:00:00.000+05:30`);
      const start = new Date(Math.min(utcStart.getTime(), istStart.getTime()));
      if (!Number.isNaN(start.getTime())) range.$gte = start;
    } else {
      const start = new Date(from);
      if (!Number.isNaN(start.getTime())) range.$gte = start;
    }
  }
  if (to) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      const utcEnd = new Date(`${to}T23:59:59.999Z`);
      const istEnd = new Date(`${to}T23:59:59.999+05:30`);
      const end = new Date(Math.max(utcEnd.getTime(), istEnd.getTime()));
      if (!Number.isNaN(end.getTime())) range.$lte = end;
    } else {
      const end = new Date(to);
      if (!Number.isNaN(end.getTime())) {
        end.setHours(23, 59, 59, 999);
        range.$lte = end;
      }
    }
  }
  return range;
}

/** Builds the Mongo filter for the list and the report from the same query string. */
async function filterFrom(query) {
  const { search, status, courseId, studentId, from, to, includeFree } = query;
  const filter = {};
  const all = [];

  // Free enrolments are left out unless asked for — except pending ones,
  // which (with free self-enrolment off) are waiting on an admin here.
  if (includeFree !== 'true') all.push({ $or: [{ amount: { $gt: 0 } }, { status: 'pending' }] });
  if (status && Enrollment.STATUSES.includes(status)) filter.status = status;
  if (courseId) filter.courseId = courseId;
  if (studentId) filter.studentId = studentId;

  // Enforce LMS Razorpay checkout filter across Admin Payments list and PDF report
  all.push({
    externalPaymentId: null,
    method: { $ne: 'free' },
    $or: [
      { paymentSource: 'lms_razorpay' },
      {
        paymentSource: { $in: ['', null] },
        gateway: 'razorpay',
        $or: [{ reference: { $regex: /^pay_/i } }, { gatewayOrderId: { $gt: '' }, confirmedBy: null }],
      },
    ],
  });

  const range = parseDateBounds(from, to);
  if (Object.keys(range).length) {
    all.push({
      $or: [
        { confirmedAt: range },
        { createdAt: range },
      ],
    });
  }

  if (search) {
    const pattern = new RegExp(escapeRegex(String(search).trim()), 'i');
    const users = await User.find({ $or: [{ name: pattern }, { email: pattern }, { phone: pattern }] }).select('_id');
    all.push({
      $or: [{ studentId: { $in: users.map((u) => u._id) } }, { transactionId: pattern }, { reference: pattern }],
    });
  }

  if (all.length) filter.$and = all;
  return filter;
}

async function findTransactions(query, limit = 500) {
  const filter = await filterFrom(query);
  const rows = await Enrollment.find(filter)
    .populate('studentId', 'name email phone')
    .populate('courseId', 'title price')
    .sort({ createdAt: -1 })
    .limit(limit);

  rows.sort((a, b) => {
    const dateA = new Date(a.confirmedAt || a.createdAt || 0).getTime();
    const dateB = new Date(b.confirmedAt || b.createdAt || 0).getTime();
    return dateB - dateA;
  });

  return rows;
}

function summarise(rows) {
  const summary = {
    count: rows.length,
    byStatus: { completed: 0, pending: 0, failed: 0, cancelled: 0, refunded: 0 },
    bySource: { lms_razorpay: 0, external_razorpay: 0, manual_admin: 0, other: 0 },
    successfulAmount: 0,
    pendingAmount: 0,
    refundedAmount: 0,
  };
  for (const row of rows) {
    summary.byStatus[row.status] = (summary.byStatus[row.status] || 0) + 1;
    const src = classifyPaymentSource(row, 'enrollment');
    if (row.status === 'completed' && Number(row.amount || 0) > 0) {
      summary.successfulAmount += row.amount;
      if (src in summary.bySource) summary.bySource[src] += row.amount;
    }
    if (row.status === 'pending') summary.pendingAmount += Math.max(0, Number(row.amount || 0) - Number(row.paidAmount || 0));
    if (row.status === 'refunded') summary.refundedAmount += Number(row.refundAmount || row.amount || 0);
  }
  return summary;
}

/** GET /api/admin/payments?search=&status=&courseId=&studentId=&from=&to=&includeFree= */
async function listPayments(req, res, next) {
  try {
    const [rows, revenueBreakdown] = await Promise.all([
      findTransactions(req.query),
      computeSourceSeparatedRevenue({ lmsCheckoutOnly: true }),
    ]);

    const studentIds = rows.map((r) => r.studentId?._id).filter(Boolean);
    const grants = await CourseAccess.find({
      studentId: { $in: studentIds },
    }).select('studentId courseId active suspended expiresAt source');
    const liveGrants = grants.filter(isGrantLive);
    const live = new Set(liveGrants.map((g) => `${g.studentId}:${g.courseId}`));
    const liveStudents = new Set(liveGrants.map((g) => String(g.studentId)));

    res.json({
      summary: summarise(rows),
      revenueBreakdown,
      payments: rows.map((row) => {
        const sId = String(row.studentId?._id || '');
        const cId = row.courseId?._id ? String(row.courseId._id) : '';
        const accessActive = cId
          ? live.has(`${sId}:${cId}`)
          : Boolean(row.packageIdentifier) && liveStudents.has(sId);
        const src = classifyPaymentSource(row, 'enrollment');
        return {
          ...row.toJSON(),
          paymentSource: src,
          paymentSourceLabel: getSourceLabel(src),
          accessActive,
        };
      }),
    });
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/payments/report.pdf — the filtered list as a PDF file. */
async function downloadReport(req, res, next) {
  try {
    const rows = await findTransactions(req.query, 2000);
    const summary = summarise(rows);
    const { branding } = await settingsService.get();

    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36 });
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="payments-report-${stamp}.pdf"`);
    doc.pipe(res);

    const blue = '#1d3ed8';
    const ink = '#0f1b33';
    const muted = '#547096';
    const pageWidth = doc.page.width - 72;

    // --- header band ---
    doc.rect(0, 0, doc.page.width, 70).fill(blue);
    doc.fill('#ffffff').font('Helvetica-Bold').fontSize(18).text(`${branding.platformName} — Payments report`, 36, 22);
    doc.font('Helvetica').fontSize(9).text(`Generated ${new Date().toLocaleString('en-GB')}`, 36, 46);

    // --- filters + summary ---
    const filters = [];
    if (req.query.status) filters.push(`Status: ${STATUS_LABEL[req.query.status] || req.query.status}`);
    if (req.query.courseId) {
      const course = await Course.findById(req.query.courseId).select('title');
      filters.push(`Course: ${course?.title || '—'}`);
    }
    if (req.query.from || req.query.to) filters.push(`Dates: ${req.query.from || '…'} to ${req.query.to || '…'}`);
    if (req.query.search) filters.push(`Search: "${req.query.search}"`);

    doc.fill(ink).font('Helvetica').fontSize(9);
    doc.text(filters.length ? filters.join('   ·   ') : 'LMS Razorpay checkout transactions', 36, 86, { width: pageWidth });

    const tiles = [
      ['Transactions', String(summary.count)],
      ['Successful', `${summary.byStatus.completed}  ·  ${pdfMoney(summary.successfulAmount)}`],
      ['Pending', `${summary.byStatus.pending}  ·  ${pdfMoney(summary.pendingAmount)}`],
      ['Failed', String(summary.byStatus.failed)],
    ];
    const tileWidth = (pageWidth - 30) / 4;
    tiles.forEach(([label, value], i) => {
      const x = 36 + i * (tileWidth + 10);
      doc.roundedRect(x, 104, tileWidth, 44, 6).fill('#eff5ff');
      doc.fill(muted).fontSize(8).text(label.toUpperCase(), x + 10, 112);
      doc.fill(ink).font('Helvetica-Bold').fontSize(12).text(value, x + 10, 125, { width: tileWidth - 20 });
      doc.font('Helvetica');
    });

    // --- table ---
    const columns = [
      ['Date', 62],
      ['Transaction ID', 118],
      ['Learner', 150],
      ['Course', 170],
      ['Amount', 62],
      ['Method', 62],
      ['Reference', 90],
      ['Status', 56],
    ];
    let y = 166;

    const drawHeader = () => {
      doc.rect(36, y, pageWidth, 20).fill(blue);
      let x = 40;
      doc.fill('#ffffff').font('Helvetica-Bold').fontSize(8);
      for (const [label, width] of columns) {
        doc.text(label, x, y + 6, { width: width - 6 });
        x += width;
      }
      doc.font('Helvetica');
      y += 20;
    };
    drawHeader();

    rows.forEach((row, index) => {
      if (y > doc.page.height - 50) {
        doc.addPage();
        y = 36;
        drawHeader();
      }
      if (index % 2 === 0) doc.rect(36, y, pageWidth, 22).fill('#f7f9fc');
      const cells = [
        new Date(row.confirmedAt || row.createdAt).toLocaleDateString('en-GB'),
        row.transactionId || `TXN-${String(row._id).slice(-8).toUpperCase()}`,
        `${row.studentId?.name || 'Deleted account'}\n${row.studentId?.email || ''}`,
        row.courseId?.title || row.packageName || 'Full LMS Package',
        pdfMoney(row.amount),
        METHOD_LABEL[row.method] || row.method || '—',
        row.reference || '—',
        STATUS_LABEL[row.status] || row.status,
      ];
      let x = 40;
      doc.fill(ink).fontSize(7.5);
      cells.forEach((cell, i) => {
        const [, width] = columns[i];
        doc.text(cell, x, y + 4, { width: width - 6, height: 18, ellipsis: true });
        x += width;
      });
      y += 22;
    });

    if (!rows.length) {
      doc.fill(muted).fontSize(10).text('No transactions match these filters.', 36, y + 14);
    }

    doc.end();

    await activity.log(req, {
      category: 'payment',
      action: 'payment.report_downloaded',
      summary: `Downloaded a payments report (${rows.length} transactions)`,
      meta: { filters: req.query },
    });
  } catch (err) {
    next(err);
  }
}

async function loadTransaction(id) {
  return Enrollment.findById(id).populate('studentId', 'name email').populate('courseId', 'title price');
}

/** POST /api/admin/payments/:id/confirm  body: { reference? } — mark paid and enrol. */
async function confirmPayment(req, res, next) {
  try {
    const enrollment = await loadTransaction(req.params.id);
    if (!enrollment) return res.status(404).json({ error: 'Transaction not found' });
    if (enrollment.status === 'completed') {
      return res.status(400).json({ error: 'This payment is already marked successful' });
    }

    const previous = enrollment.status;
    await markPaymentSuccessful(enrollment, { reference: req.body?.reference, by: req.user._id });

    await activity.log(req, {
      category: 'payment',
      action: 'payment.confirmed',
      summary: `Marked ${enrollment.transactionId} (${rupees(enrollment.amount)}, ${enrollment.studentId?.name}) as paid and enrolled the learner — was ${STATUS_LABEL[previous]}`,
      entityType: 'enrollment',
      entityId: enrollment._id,
      meta: { reference: enrollment.reference },
    });

    res.json(enrollment);
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/payments/:id/fail  body: { reason? } */
async function failPayment(req, res, next) {
  try {
    const enrollment = await loadTransaction(req.params.id);
    if (!enrollment) return res.status(404).json({ error: 'Transaction not found' });
    if (enrollment.status !== 'pending') {
      return res.status(400).json({ error: 'Only a pending payment can be marked failed' });
    }

    await markPaymentFailed(enrollment, { reason: req.body?.reason, by: req.user._id });

    await activity.log(req, {
      category: 'payment',
      action: 'payment.failed',
      summary: `Marked ${enrollment.transactionId} (${enrollment.studentId?.name}) as failed${
        enrollment.failureReason ? `: ${enrollment.failureReason}` : ''
      }`,
      entityType: 'enrollment',
      entityId: enrollment._id,
    });

    res.json(enrollment);
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/payments/:id/cancel */
async function cancelPayment(req, res, next) {
  try {
    const enrollment = await loadTransaction(req.params.id);
    if (!enrollment) return res.status(404).json({ error: 'Transaction not found' });
    if (enrollment.status === 'completed') {
      return res.status(400).json({ error: 'A successful payment cannot be cancelled here' });
    }

    enrollment.status = 'cancelled';
    enrollment.history.push({ status: 'cancelled', note: 'Cancelled by admin', by: req.user._id });
    await enrollment.save();

    await notifyUser(enrollment.studentId._id, {
      type: 'payment',
      title: 'Enrolment cancelled',
      message: `Your enrolment for "${enrollment.courseId?.title}" was cancelled. Get in touch if this looks wrong.`,
      courseId: enrollment.courseId?._id,
      link: '/my-courses',
    });

    await activity.log(req, {
      category: 'payment',
      action: 'payment.cancelled',
      summary: `Cancelled ${enrollment.transactionId} (${enrollment.studentId?.name}, "${enrollment.courseId?.title}")`,
      entityType: 'enrollment',
      entityId: enrollment._id,
    });

    res.json(enrollment);
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/admin/payments/:id/retry — for a payment that "has not reflected".
 *
 *   successful but no access → run the enrolment again
 *   Razorpay order not yet successful → ask Razorpay whether it was paid
 */
async function retryPayment(req, res, next) {
  try {
    const enrollment = await loadTransaction(req.params.id);
    if (!enrollment) return res.status(404).json({ error: 'Transaction not found' });
    if (enrollment.packageIdentifier && !enrollment.courseId) {
      if (enrollment.status === 'completed') {
        await markPaymentSuccessful(enrollment, { by: req.user._id, note: 'Retried package activation' });
        return res.json({ success: true, message: 'Package access verified.' });
      }
    }
    const course = await Course.findById(enrollment.courseId?._id);
    if (!course) return res.status(404).json({ error: 'The course for this payment no longer exists' });

    if (enrollment.status === 'completed') {
      const { alreadyActive } = await grantCourseAccess(enrollment.studentId._id, course, {
        by: req.user._id,
        source: 'payment',
        learnerNotice: {
          title: 'Enrolment confirmed',
          message: `Your payment is confirmed and "${course.title}" is now unlocked.`,
          setting: 'learner.paymentConfirmed',
        },
      });
      if (alreadyActive) return res.json({ success: true, message: 'The learner already has access — nothing to fix.' });

      await activity.log(req, {
        category: 'enrolment',
        action: 'payment.retry_enrolment',
        summary: `Re-ran enrolment for ${enrollment.transactionId} — ${enrollment.studentId?.name} now has "${course.title}"`,
        entityType: 'enrollment',
        entityId: enrollment._id,
      });
      return res.json({ success: true, message: 'Enrolment completed — the learner now has access.' });
    }

    const { payments } = await settingsService.get();
    if (enrollment.gateway === 'razorpay' && enrollment.gatewayOrderId && razorpay.isReady(payments)) {
      const attempts = await razorpay.fetchOrderPayments(payments, enrollment.gatewayOrderId);
      const captured = attempts.find((p) => p.status === 'captured');
      if (captured) {
        await markPaymentSuccessful(enrollment, {
          reference: captured.id,
          by: req.user._id,
          note: 'Recovered from Razorpay by admin retry',
        });
        await activity.log(req, {
          category: 'payment',
          action: 'payment.retry_recovered',
          summary: `Retry found a captured Razorpay payment for ${enrollment.transactionId}; learner enrolled`,
          entityType: 'enrollment',
          entityId: enrollment._id,
        });
        return res.json({ success: true, message: 'Razorpay confirms the payment. The learner is now enrolled.' });
      }
      if (attempts.some((p) => p.status === 'authorized')) {
        return res.status(409).json({
          error: 'The payment is authorised but not captured yet. Capture it in the Razorpay dashboard, then retry.',
        });
      }
      return res.status(409).json({ error: 'Razorpay has no successful payment for this order yet.' });
    }

    return res.status(400).json({
      error: 'This is a manual payment, so there is nothing to re-check. Mark it as paid once the money has arrived.',
    });
  } catch (err) {
    next(err);
  }
}

/** PATCH /api/admin/payments/:id  body: { reference } — correct a payment reference. */
async function updatePayment(req, res, next) {
  try {
    const enrollment = await loadTransaction(req.params.id);
    if (!enrollment) return res.status(404).json({ error: 'Transaction not found' });

    const reference = String(req.body?.reference ?? '').trim().slice(0, 120);
    const previous = enrollment.reference;
    if (reference === previous) return res.json(enrollment);

    enrollment.reference = reference;
    enrollment.history.push({ status: enrollment.status, note: `Reference changed to "${reference || '—'}"`, by: req.user._id });
    await enrollment.save();

    await activity.log(req, {
      category: 'payment',
      action: 'payment.reference_edited',
      summary: `Changed the reference on ${enrollment.transactionId} from "${previous || '—'}" to "${reference || '—'}"`,
      entityType: 'enrollment',
      entityId: enrollment._id,
    });

    res.json(enrollment);
  } catch (err) {
    next(err);
  }
}

/* ------------------------------------------------------------ Razorpay */

/**
 * POST /api/payments/razorpay/order  body: { courseId?, packageIdentifier?, couponCode? }
 * Creates (or reuses) the learner's transaction and a Razorpay order for it.
 */
async function createRazorpayOrder(req, res, next) {
  try {
    const { payments, branding } = await settingsService.get();
    if (!razorpay.isReady(payments)) return res.status(400).json({ error: 'Online payment is not available right now' });

    const { courseId, packageIdentifier, couponCode, installmentId, paymentAmount } = req.body || {};
    const studentId = req.user._id;

    // --- Installment / Partial Payment Razorpay Order ---
    if (installmentId) {
      const inst = await PaymentInstallment.findOne({ _id: installmentId, studentId }).populate('courseId', 'title');
      if (!inst) return res.status(404).json({ error: 'Installment not found' });
      if (inst.status === 'completed' || inst.status === 'cancelled') {
        return res.status(400).json({ error: `This installment is already ${inst.status}.` });
      }
      const remaining = Math.max(0, Number(inst.amount || 0) - Number(inst.paidAmount || 0));
      if (remaining <= 0) return res.status(400).json({ error: 'No outstanding balance on this installment.' });

      const requested = paymentAmount !== undefined && paymentAmount !== null ? Number(paymentAmount) : remaining;
      if (!Number.isFinite(requested) || requested <= 0 || requested > remaining) {
        return res.status(400).json({ error: `Payment amount must be between ₹1 and ₹${remaining}.` });
      }

      const order = await razorpay.createOrder(payments, {
        amount: requested,
        currency: inst.currency || payments.currency || 'INR',
        receipt: `INST-${String(inst._id).slice(-8).toUpperCase()}-${Date.now().toString().slice(-4)}`,
        notes: {
          installmentId: String(inst._id),
          enrollmentId: String(inst.enrollmentId),
          studentId: String(studentId),
          paymentAmount: String(requested),
        },
      });
      inst.gateway = 'razorpay';
      inst.gatewayOrderId = order.id;
      inst.pendingOrderAmount = requested;
      inst.failureReason = '';
      await inst.save();

      return res.json({
        keyId: payments.razorpayKeyId,
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
        installmentId: String(inst._id),
        name: branding.platformName,
        description: `${inst.courseId?.title || inst.packageName || 'Course'} (${inst.label})`,
        prefill: { name: req.user.name, email: req.user.email, contact: req.user.phone || '' },
      });
    }

    // --- Package / Full LMS Razorpay Order ---
    if (!courseId && packageIdentifier) {
      const pkg = await packageService.getPackageByIdOrIdentifier(packageIdentifier);
      if (!pkg) return res.status(404).json({ error: 'Package not found' });

      if (pkg.isFullAccess && req.user.fullAccess) {
        return res.status(400).json({ error: 'You already have Full LMS access' });
      }

      let enrollment = await Enrollment.findOne({ studentId, courseId: null, packageIdentifier: pkg.identifier });
      if (enrollment?.status === 'completed') {
        return res.status(400).json({ error: 'This package is already paid for. Contact support if it is not unlocked.' });
      }

      let originalAmount = Number(pkg.price) || 0;
      let amount = originalAmount;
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
          amount = disc.finalAmount;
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
            temporarilyReserved: Boolean(couponErr.temporarilyReserved),
            reasonKind: couponErr.reasonKind || null,
          });
        }
      }

      if (amount <= 0) {
        return res.status(400).json({ error: 'Total is ₹0 after discount — use free checkout to activate immediately.' });
      }

      if (!enrollment) {
        enrollment = new Enrollment({
          studentId,
          courseId: null,
          packageId: pkg._id,
          packageIdentifier: pkg.identifier,
          packageName: resolvedPackageName,
          transactionId: Enrollment.generateTransactionId(),
          history: [{ status: 'pending', note: 'Online package checkout started' }],
        });
      } else {
        enrollment.attempts = (enrollment.attempts || 1) + 1;
        enrollment.transactionId = Enrollment.generateTransactionId();
        enrollment.history.push({ status: 'pending', note: `Online package checkout started (attempt ${enrollment.attempts})` });
      }

      const checkoutDate = new Date();
      Object.assign(enrollment, {
        packageId: pkg._id,
        packageIdentifier: pkg.identifier,
        packageName: resolvedPackageName,
        status: 'pending',
        originalAmount,
        discountAmount,
        couponCode: appliedCoupon,
        couponId: null,
        couponRedeemed: false,
        adminReviewRequired: false,
        adminReviewStatus: '',
        adminReviewReason: '',
        programSnapshot: programSnapshot || undefined,
        amount,
        currency: payments.currency || 'INR',
        method: 'razorpay',
        gateway: 'razorpay',
        failureReason: '',
        createdAt: checkoutDate,
      });

      // Ensure enrollment._id exists, then atomically reserve a coupon spot BEFORE creating the Razorpay order.
      await enrollment.save();

      let reservation = null;
      if (appliedCoupon) {
        try {
          reservation = await couponService.reserveCouponSpot({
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
            temporarilyReserved: Boolean(reserveErr.temporarilyReserved),
            reasonKind: reserveErr.reasonKind || null,
          });
        }
      }

      let order;
      try {
        order = await razorpay.createOrder(payments, {
          amount,
          currency: enrollment.currency,
          receipt: enrollment.transactionId,
          notes: {
            transactionId: enrollment.transactionId,
            packageIdentifier: pkg.identifier,
            studentId: String(studentId),
            ...(appliedCoupon ? { couponCode: appliedCoupon } : {}),
          },
        });
      } catch (rzpErr) {
        if (appliedCoupon) {
          await couponService
            .releaseCouponReservation({
              code: appliedCoupon,
              enrollmentId: enrollment._id,
            })
            .catch(() => {});
        }
        throw rzpErr;
      }

      enrollment.gatewayOrderId = order.id;
      await enrollment.save();

      if (appliedCoupon) {
        await couponService
          .attachOrderIdToReservation({
            code: appliedCoupon,
            enrollmentId: enrollment._id,
            orderId: order.id,
          })
          .catch(() => {});
      }

      await Enrollment.collection.updateOne(
        { _id: enrollment._id },
        { $set: { createdAt: checkoutDate } }
      );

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
            finalAmount: amount,
            paymentReference: enrollment.transactionId,
            enrollmentId: enrollment._id,
            reason: 'Razorpay checkout started — coupon spot reserved awaiting payment completion',
          })
          .catch(() => {});
      }

      return res.json({
        keyId: payments.razorpayKeyId,
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
        transactionId: enrollment.transactionId,
        reservationExpiresAt: reservation?.expiresAt ? new Date(reservation.expiresAt).toISOString() : null,
        name: branding.platformName,
        description: resolvedPackageName,
        prefill: { name: req.user.name, email: req.user.email, contact: req.user.phone || '' },
      });
    }

    // --- Single Course Razorpay Order ---
    const course = await Course.findById(courseId);
    if (!course || course.published === false) return res.status(404).json({ error: 'Course not found' });

    const originalAmount = Number(course.price) || 0;
    if (originalAmount <= 0) return res.status(400).json({ error: 'This course is free — no payment needed' });

    let amount = originalAmount;
    let discountAmount = 0;
    let appliedCoupon = '';

    if (couponCode && String(couponCode).trim()) {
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

    if (amount <= 0) {
      return res.status(400).json({ error: 'Total is ₹0 after discount — use free checkout to enrol immediately.' });
    }

    const grant = await CourseAccess.findOne({ studentId, courseId: course._id });
    if ((req.user.fullAccess && !grant?.suspended) || isGrantLive(grant)) {
      return res.status(400).json({ error: 'You already have access to this course' });
    }

    let enrollment = await Enrollment.findOne({ studentId, courseId: course._id });
    if (enrollment?.status === 'completed') {
      return res.status(400).json({ error: 'This course is already paid for. Contact support if it is not unlocked.' });
    }

    if (!enrollment) {
      enrollment = new Enrollment({
        studentId,
        courseId: course._id,
        transactionId: Enrollment.generateTransactionId(),
        history: [{ status: 'pending', note: 'Online checkout started' }],
      });
    } else {
      enrollment.attempts = (enrollment.attempts || 1) + 1;
      enrollment.transactionId = Enrollment.generateTransactionId();
      enrollment.history.push({ status: 'pending', note: `Online checkout started (attempt ${enrollment.attempts})` });
    }
    const checkoutDate = new Date();
    Object.assign(enrollment, {
      status: 'pending',
      originalAmount,
      discountAmount,
      couponCode: appliedCoupon,
      couponId: null,
      couponRedeemed: false,
      amount,
      currency: payments.currency || 'INR',
      method: 'razorpay',
      gateway: 'razorpay',
      failureReason: '',
      createdAt: checkoutDate,
    });

    const order = await razorpay.createOrder(payments, {
      amount,
      currency: enrollment.currency,
      receipt: enrollment.transactionId,
      notes: {
        transactionId: enrollment.transactionId,
        courseId: String(course._id),
        studentId: String(studentId),
        ...(appliedCoupon ? { couponCode: appliedCoupon } : {}),
      },
    });
    enrollment.gatewayOrderId = order.id;
    await enrollment.save();

    // Ensure MongoDB collection createdAt reflects checkoutDate even on reused document
    await Enrollment.collection.updateOne(
      { _id: enrollment._id },
      { $set: { createdAt: checkoutDate } }
    );

    res.json({
      keyId: payments.razorpayKeyId,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      transactionId: enrollment.transactionId,
      name: branding.platformName,
      description: course.title,
      prefill: { name: req.user.name, email: req.user.email, contact: req.user.phone || '' },
    });
  } catch (err) {
    next(err);
  }
}

/** POST /api/payments/razorpay/verify  body: { orderId, paymentId, signature } */
async function verifyRazorpayPayment(req, res, next) {
  try {
    const { orderId, paymentId, signature } = req.body || {};
    const { payments } = await settingsService.get();
    if (!razorpay.isReady(payments)) return res.status(400).json({ error: 'Online payment is not available right now' });

    const enrollment = await Enrollment.findOne({ gatewayOrderId: orderId, studentId: req.user._id });
    const installment = !enrollment
      ? await PaymentInstallment.findOne({ gatewayOrderId: orderId, studentId: req.user._id })
      : null;

    if (!enrollment && !installment) return res.status(404).json({ error: 'Payment not found' });

    if (!razorpay.verifyPaymentSignature(payments.razorpayKeySecret, orderId, paymentId, signature)) {
      if (enrollment) {
        await markPaymentFailed(enrollment, { reason: 'Payment signature could not be verified' });
      } else if (installment) {
        installment.failureReason = 'Payment signature could not be verified';
        installment.history.push({ status: installment.status, amountPaid: 0, note: installment.failureReason });
        await installment.save();
      }
      return res.status(400).json({ error: 'We could not verify this payment. If money was deducted, contact support.' });
    }

    if (installment) {
      const remaining = Math.max(0, Number(installment.amount || 0) - Number(installment.paidAmount || 0));
      let verifiedDelta = installment.pendingOrderAmount > 0 ? Math.min(remaining, installment.pendingOrderAmount) : remaining;
      try {
        const attempts = await razorpay.fetchOrderPayments(payments, orderId);
        const captured = attempts.find((p) => p.id === paymentId && p.status === 'captured') || attempts.find((p) => p.status === 'captured');
        if (captured?.amount) verifiedDelta = Math.min(remaining, Number(captured.amount) / 100);
      } catch {
        // Fallback to pendingOrderAmount stored at order creation when offline/sandboxed
      }
      const result = await reconcileVerifiedInstallmentPayment(installment._id, {
        paidAmountDelta: verifiedDelta,
        reference: paymentId,
        gateway: 'razorpay',
        gatewayOrderId: orderId,
        note: 'Verified via Razorpay checkout',
      });
      await PaymentInstallment.updateOne({ _id: installment._id }, { $set: { pendingOrderAmount: 0 } });
      return res.json({
        status: result.installment.status,
        enrollmentStatus: result.enrollment?.status || 'pending',
        paidAmount: result.installment.paidAmount,
        settled: result.settled,
      });
    }

    const result = await markPaymentSuccessful(enrollment, {
      reference: paymentId,
      paymentId,
      paymentSource: 'lms_razorpay',
    });

    if (result.reservationLost) {
      return res.json({
        status: result.enrollment?.status || 'refunded',
        granted: false,
        reservationLost: true,
        refundInitiated: Boolean(result.refundInitiated),
        refundReference: result.refundReference || '',
        flaggedForAdmin: Boolean(result.flaggedForAdmin),
        adminReviewStatus: result.adminReviewStatus || '',
        alreadyProcessed: Boolean(result.alreadyProcessed),
        transactionId: enrollment.transactionId,
        paymentSource: 'lms_razorpay',
        message: result.message,
      });
    }

    res.json({
      status: 'completed',
      granted: Boolean(result.granted),
      alreadyProcessed: Boolean(result.alreadyProcessed),
      transactionId: enrollment.transactionId,
      paymentSource: 'lms_razorpay',
    });
  } catch (err) {
    next(err);
  }
}

/** POST /api/payments/razorpay/failed  body: { orderId, paymentId?, reason? } — checkout reported a failure. */
async function reportRazorpayFailure(req, res, next) {
  try {
    const { orderId, reason } = req.body || {};
    const enrollment = await Enrollment.findOne({ gatewayOrderId: orderId, studentId: req.user._id });
    if (!enrollment) return res.status(404).json({ error: 'Payment not found' });

    // A later success on the same order (the learner retried in the same
    // checkout window) wins; never downgrade a successful payment.
    if (enrollment.status === 'pending') {
      await markPaymentFailed(enrollment, { reason: String(reason || 'Payment was declined').slice(0, 300) });
    }
    res.json({ status: enrollment.status, transactionId: enrollment.transactionId });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/payments/razorpay/abandon  body: { orderId }
 * Releases any active coupon reservation immediately when a learner dismisses/abandons checkout.
 */
async function abandonRazorpayOrder(req, res, next) {
  try {
    const { orderId } = req.body || {};
    if (!orderId) return res.json({ released: false });
    const enrollment = await Enrollment.findOne({ gatewayOrderId: orderId, studentId: req.user._id });
    if (!enrollment) return res.json({ released: false });

    if (enrollment.status === 'pending' && enrollment.couponCode && !enrollment.couponRedeemed) {
      await couponService
        .releaseCouponReservation({
          code: enrollment.couponCode,
          enrollmentId: enrollment._id,
          orderId,
        })
        .catch(() => {});
      enrollment.history.push({
        status: 'pending',
        note: 'Checkout closed before payment — coupon reservation released',
      });
      await enrollment.save().catch(() => {});
      return res.json({ released: true, transactionId: enrollment.transactionId });
    }

    res.json({ released: false, transactionId: enrollment.transactionId });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/payments/webhook/razorpay — public; authenticated by signature.
 * The safety net for a learner who paid and closed the tab before the
 * checkout callback reached us.
 */
async function razorpayWebhook(req, res, next) {
  try {
    const { payments } = await settingsService.get();
    const signature = req.get('x-razorpay-signature');
    if (!razorpay.verifyWebhookSignature(payments.razorpayWebhookSecret, req.rawBody, signature)) {
      return res.status(400).json({ error: 'Invalid signature' });
    }

    const event = req.body?.event;
    const payment = req.body?.payload?.payment?.entity;
    const orderId = payment?.order_id || req.body?.payload?.order?.entity?.id;
    if (!orderId) return res.json({ ok: true });

    const enrollment = await Enrollment.findOne({ gatewayOrderId: orderId });
    if (!enrollment) {
      const installment = await PaymentInstallment.findOne({ gatewayOrderId: orderId });
      if (!installment) return res.json({ ok: true });

      if ((event === 'payment.captured' || event === 'order.paid') && installment.status !== 'completed') {
        const remaining = Math.max(0, Number(installment.amount || 0) - Number(installment.paidAmount || 0));
        const capturedRupees = payment?.amount
          ? Math.min(remaining, Number(payment.amount) / 100)
          : installment.pendingOrderAmount > 0
          ? Math.min(remaining, installment.pendingOrderAmount)
          : remaining;
        await reconcileVerifiedInstallmentPayment(installment._id, {
          paidAmountDelta: capturedRupees,
          reference: payment?.id || '',
          gateway: 'razorpay',
          gatewayOrderId: orderId,
          note: 'Confirmed by Razorpay webhook',
        });
        await PaymentInstallment.updateOne({ _id: installment._id }, { $set: { pendingOrderAmount: 0 } });
      } else if (event === 'payment.failed' && ['pending', 'partial'].includes(installment.status)) {
        installment.failureReason = payment?.error_description || 'Payment failed';
        installment.history.push({ status: installment.status, amountPaid: 0, note: installment.failureReason });
        await installment.save();
      }
      return res.json({ ok: true });
    }

    // Also prevent 1-time webhook duplicate warning when webhook arrives after late-payment settlement
    const effectiveAlreadySettled =
      enrollment.status === 'completed' ||
      ['auto_refunded', 'pending_refund'].includes(enrollment.adminReviewStatus) ||
      (payment?.id && Array.isArray(enrollment.settledPaymentIds) && enrollment.settledPaymentIds.includes(String(payment.id)));

    if ((event === 'payment.captured' || event === 'order.paid') && !effectiveAlreadySettled) {
      await markPaymentSuccessful(enrollment, {
        reference: payment?.id,
        paymentId: payment?.id,
        note: 'Confirmed by Razorpay webhook',
        paymentSource: 'lms_razorpay',
      });
    } else if (event === 'payment.failed' && enrollment.status === 'pending') {
      await markPaymentFailed(enrollment, { reason: payment?.error_description || 'Payment failed' });
    }

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/payments/package-management?packageFilter=&paymentFilter=&search= */
async function getPackageManagement(req, res, next) {
  try {
    const { packageFilter = 'all', paymentFilter = 'all', search = '' } = req.query;
    const [revenue, pkgData] = await Promise.all([
      computeSourceSeparatedRevenue({ lmsCheckoutOnly: true }),
      getPackageLearnerPaymentSummaries({ packageFilter, paymentFilter, search, lmsCheckoutOnly: true }),
    ]);
    res.json({ revenue, ...pkgData });
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/payments/revenue-report */
async function getRevenueReport(_req, res, next) {
  try {
    const [revenue, pkgData] = await Promise.all([
      computeSourceSeparatedRevenue({ lmsCheckoutOnly: true }),
      getPackageLearnerPaymentSummaries({ lmsCheckoutOnly: true }),
    ]);
    res.json({ revenue, packageCounts: pkgData.packageCounts });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/admin/payments/upgrade
 * body: { studentId, paymentSource?, verifiedAmount?, paymentReference?, externalPaymentId?, enrollmentId?, note?, allowAdminManualGrant? }
 */
async function upgradeLearnerPackage(req, res, next) {
  try {
    const result = await executePackageUpgrade({
      ...(req.body || {}),
      adminId: req.user._id,
    });
    await activity.log(req, {
      category: 'payment',
      action: 'package.upgraded_to_full_lms',
      summary: `Upgraded learner ${req.body?.studentId} from ${result.upgradedFrom} to Full LMS via ${getSourceLabel(result.paymentSource)}`,
      entityType: 'user',
      entityId: req.body?.studentId,
    });
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

/** GET /api/payments/my-summary — learner-safe dashboard package & payment info. */
async function getMyPaymentSummary(req, res, next) {
  try {
    const summary = await getLearnerDashboardPaymentSummary(req.user);
    res.json(summary);
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listPayments,
  downloadReport,
  confirmPayment,
  failPayment,
  cancelPayment,
  retryPayment,
  updatePayment,
  createRazorpayOrder,
  verifyRazorpayPayment,
  reportRazorpayFailure,
  abandonRazorpayOrder,
  razorpayWebhook,
  getPackageManagement,
  getRevenueReport,
  upgradeLearnerPackage,
  getMyPaymentSummary,
};
