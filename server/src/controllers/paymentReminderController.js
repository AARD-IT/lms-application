const crypto = require('crypto');
const Enrollment = require('../models/Enrollment');
const PaymentInstallment = require('../models/PaymentInstallment');
const PaymentReminderConfig = require('../models/PaymentReminderConfig');
const PaymentReminderLog = require('../models/PaymentReminderLog');
const User = require('../models/User');
const activity = require('../services/activityService');
const {
  computeAmounts,
  dispatchReminderForTarget,
  getAdminAlertsOverview,
  getOrCreateConfig,
  reconcileVerifiedInstallmentPayment,
  runDueReminderSweep,
  updateConfig,
} = require('../services/paymentReminderService');

const {
  getPackageLearnerPaymentSummaries,
  sendPackageUpgradeCampaign,
} = require('../services/packagePaymentService');

const escapeRegex = (v) => String(v || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Helper to load either an installment or enrollment + its learner and parent enrollment. */
async function loadTarget(targetType, targetId) {
  if (targetType === 'installment') {
    const inst = await PaymentInstallment.findById(targetId)
      .populate('courseId', 'title price')
      .populate('enrollmentId');
    if (!inst) return null;
    const student = await User.findById(inst.studentId);
    return { targetType: 'installment', record: inst, enrollment: inst.enrollmentId, student };
  }
  if (targetType === 'enrollment') {
    const enr = await Enrollment.findById(targetId).populate('courseId', 'title price');
    if (!enr) return null;
    const student = await User.findById(enr.studentId);
    return { targetType: 'enrollment', record: enr, enrollment: enr, student };
  }
  return null;
}

/** GET /api/admin/payment-reminders/overview?filter=&search= */
async function getOverview(req, res, next) {
  try {
    const { filter = 'all', search = '' } = req.query;
    const payload = await getAdminAlertsOverview({ filter, search });
    res.json(payload);
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/payment-reminders/history?deliveryStatus=&studentId=&search=&from=&to=&page=&limit= */
async function getHistory(req, res, next) {
  try {
    const { deliveryStatus, studentId, search, from, to, page = 1, limit = 50 } = req.query;
    const filter = {};
    const andClauses = [];

    if (deliveryStatus && ['sent', 'failed', 'skipped', 'processing'].includes(deliveryStatus)) {
      filter.deliveryStatus = deliveryStatus;
    }
    if (studentId) filter.studentId = studentId;

    if (from || to) {
      const range = {};
      if (from) {
        const start = new Date(`${String(from).slice(0, 10)}T00:00:00.000+05:30`);
        if (!Number.isNaN(start.getTime())) range.$gte = start;
      }
      if (to) {
        const end = new Date(`${String(to).slice(0, 10)}T23:59:59.999+05:30`);
        if (!Number.isNaN(end.getTime())) range.$lte = end;
      }
      if (Object.keys(range).length) {
        andClauses.push({ $or: [{ sentAt: range }, { scheduledFor: range }] });
      }
    }

    if (search && String(search).trim()) {
      const pattern = new RegExp(escapeRegex(String(search).trim()), 'i');
      const [users, matchingEnrollments] = await Promise.all([
        User.find({ $or: [{ name: pattern }, { email: pattern }] }).select('_id').lean(),
        Enrollment.find({ $or: [{ transactionId: pattern }, { reference: pattern }] }).select('_id').lean(),
      ]);
      andClauses.push({
        $or: [
          { studentId: { $in: users.map((u) => u._id) } },
          { enrollmentId: { $in: matchingEnrollments.map((e) => e._id) } },
          { courseOrPackageName: pattern },
          { stageLabel: pattern },
          { title: pattern },
        ],
      });
    }

    if (andClauses.length) filter.$and = andClauses;

    const safeLimit = Math.min(500, Math.max(1, Number(limit) || 50));
    const safePage = Math.max(1, Number(page) || 1);
    const skip = (safePage - 1) * safeLimit;

    const [total, logs] = await Promise.all([
      PaymentReminderLog.countDocuments(filter),
      PaymentReminderLog.find(filter)
        .populate('studentId', 'name email')
        .populate('enrollmentId', 'transactionId reference packageName')
        .populate('installmentId', 'label installmentNumber reference')
        .populate('courseId', 'title')
        .populate('triggeredBy', 'name email')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(safeLimit)
        .lean(),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / safeLimit));

    res.json({
      logs: logs.map((l) => ({
        ...l,
        id: String(l._id),
        student: l.studentId
          ? { id: String(l.studentId._id), name: l.studentId.name, email: l.studentId.email }
          : null,
        paymentReference:
          l.installmentId?.reference ||
          l.enrollmentId?.reference ||
          l.enrollmentId?.transactionId ||
          '',
        transactionId: l.enrollmentId?.transactionId || '',
        installmentLabel: l.installmentId?.label || '',
        installmentNumber: l.installmentId?.installmentNumber || null,
        courseTitle: l.courseId?.title || '',
        triggeredByName: l.triggeredBy?.name || null,
      })),
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages,
        hasMore: safePage < totalPages,
      },
    });
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/payment-reminders/settings */
async function getSettings(_req, res, next) {
  try {
    const config = await getOrCreateConfig();
    res.json({
      config: {
        ...config,
        defaultTemplates: PaymentReminderConfig.DEFAULT_TEMPLATES,
      },
    });
  } catch (err) {
    next(err);
  }
}

/** PUT /api/admin/payment-reminders/settings */
async function saveSettings(req, res, next) {
  try {
    const config = await updateConfig(req.body || {}, req.user._id);
    await activity.log(req, {
      category: 'settings',
      action: 'payment_reminders.settings_updated',
      summary: `Updated automated payment reminder settings (${config.enabled ? 'enabled' : 'disabled'}, daily run at ${config.dailyRunTime} ${config.timezone})`,
    });
    res.json({
      config: {
        ...config,
        defaultTemplates: PaymentReminderConfig.DEFAULT_TEMPLATES,
      },
    });
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/payment-reminders/run */
async function runNow(req, res, next) {
  try {
    const summary = await runDueReminderSweep({
      referenceDate: new Date(),
      triggerSource: 'manual',
      ignoreEnabledFlag: true,
    });
    await activity.log(req, {
      category: 'payment',
      action: 'payment_reminders.sweep_run',
      summary: `Ran payment due reminder sweep: checked ${summary.checked}, sent ${summary.sent}, failed ${summary.failed}`,
    });
    res.json(summary);
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/payment-reminders/:targetType/:targetId/send */
async function sendManualReminder(req, res, next) {
  try {
    const { targetType, targetId } = req.params;
    const loaded = await loadTarget(targetType, targetId);
    if (!loaded || !loaded.student || !loaded.enrollment) {
      return res.status(404).json({ error: 'Payment record not found' });
    }

    const amounts = computeAmounts(loaded.record);
    if (
      loaded.record.status === 'completed' ||
      loaded.record.status === 'cancelled' ||
      loaded.enrollment.status === 'completed' ||
      loaded.enrollment.status === 'cancelled' ||
      amounts.outstandingAmount <= 0
    ) {
      return res.status(400).json({ error: 'Cannot send reminder: payment is already completed or cancelled.' });
    }

    const config = await getOrCreateConfig();
    const { title, message, stageKey, templateKey } = req.body || {};
    const uniqueManualKey = `manual_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

    const result = await dispatchReminderForTarget({
      targetType,
      record: loaded.record,
      enrollment: loaded.enrollment,
      student: loaded.student,
      config,
      stageKey: stageKey || uniqueManualKey,
      templateKey: templateKey || 'overdue',
      stageLabel: 'Manual Reminder',
      scheduledFor: new Date(),
      isManual: true,
      triggerSource: 'manual',
      triggeredBy: req.user._id,
      customTitle: title,
      customMessage: message,
    });

    if (result.failed) {
      return res.status(502).json({ error: result.error || 'Reminder delivery failed', logId: result.logId });
    }

    await activity.log(req, {
      category: 'payment',
      action: 'payment_reminders.manual_sent',
      summary: `Sent manual payment reminder to ${loaded.student.name} for ₹${amounts.outstandingAmount.toLocaleString('en-IN')}`,
      entityType: targetType,
      entityId: loaded.record._id,
    });

    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/payment-reminders/logs/:logId/retry */
async function retryLog(req, res, next) {
  try {
    const log = await PaymentReminderLog.findById(req.params.logId);
    if (!log) return res.status(404).json({ error: 'Reminder log not found' });
    if (log.deliveryStatus !== 'failed') {
      return res.status(400).json({ error: 'Only failed reminders can be retried.' });
    }

    const loaded = await loadTarget(log.targetType, log.targetType === 'installment' ? log.installmentId : log.enrollmentId);
    if (!loaded || !loaded.student || !loaded.enrollment) {
      return res.status(404).json({ error: 'Associated payment record no longer exists' });
    }

    const config = await getOrCreateConfig();
    const result = await dispatchReminderForTarget({
      targetType: log.targetType,
      record: loaded.record,
      enrollment: loaded.enrollment,
      student: loaded.student,
      config,
      stageKey: log.stageKey,
      templateKey: log.templateKey || 'overdue',
      stageLabel: log.stageLabel || 'Retry Reminder',
      scheduledFor: log.scheduledFor,
      isManual: log.isManual,
      triggerSource: 'retry',
      triggeredBy: req.user._id,
      existingFailedLog: log,
    });

    if (result.skippedSettled) {
      return res.json({ success: true, skippedSettled: true, message: 'Payment was already completed — retry skipped.' });
    }
    if (result.failed) {
      return res.status(502).json({ error: result.error || 'Retry failed' });
    }

    await activity.log(req, {
      category: 'payment',
      action: 'payment_reminders.retried',
      summary: `Retried failed payment reminder for ${loaded.student.name}`,
      entityType: 'payment_reminder_log',
      entityId: log._id,
    });

    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

/** PATCH /api/admin/payment-reminders/learners/:studentId/pause */
async function pauseLearnerReminders(req, res, next) {
  try {
    const reason = String(req.body?.reason || '').trim().slice(0, 300);
    const user = await User.findByIdAndUpdate(
      req.params.studentId,
      {
        $set: {
          'paymentReminderControl.paused': true,
          'paymentReminderControl.pausedAt': new Date(),
          'paymentReminderControl.pausedBy': req.user._id,
          'paymentReminderControl.pauseReason': reason,
        },
      },
      { new: true }
    );
    if (!user) return res.status(404).json({ error: 'Learner not found' });

    await activity.log(req, {
      category: 'payment',
      action: 'payment_reminders.learner_paused',
      summary: `Paused payment reminders for ${user.name}${reason ? ` (${reason})` : ''}`,
      entityType: 'user',
      entityId: user._id,
    });

    res.json({ success: true, paused: true });
  } catch (err) {
    next(err);
  }
}

/** PATCH /api/admin/payment-reminders/learners/:studentId/resume */
async function resumeLearnerReminders(req, res, next) {
  try {
    const user = await User.findByIdAndUpdate(
      req.params.studentId,
      {
        $set: {
          'paymentReminderControl.paused': false,
          'paymentReminderControl.resumedAt': new Date(),
          'paymentReminderControl.resumedBy': req.user._id,
          'paymentReminderControl.pauseReason': '',
        },
      },
      { new: true }
    );
    if (!user) return res.status(404).json({ error: 'Learner not found' });

    await activity.log(req, {
      category: 'payment',
      action: 'payment_reminders.learner_resumed',
      summary: `Resumed payment reminders for ${user.name}`,
      entityType: 'user',
      entityId: user._id,
    });

    res.json({ success: true, paused: false });
  } catch (err) {
    next(err);
  }
}

/** PATCH /api/admin/payment-reminders/:targetType/:targetId/due-date */
async function updateTargetDueDate(req, res, next) {
  try {
    const { targetType, targetId } = req.params;
    const { dueDate } = req.body || {};
    const parsed = dueDate ? new Date(dueDate) : null;
    if (dueDate && Number.isNaN(parsed.getTime())) {
      return res.status(400).json({ error: 'Invalid due date' });
    }

    const loaded = await loadTarget(targetType, targetId);
    if (!loaded) return res.status(404).json({ error: 'Payment record not found' });
    if (loaded.record.status === 'completed') {
      return res.status(400).json({ error: 'Cannot modify due date on a completed payment' });
    }

    loaded.record.dueDate = parsed;
    await loaded.record.save();

    await activity.log(req, {
      category: 'payment',
      action: 'payment_reminders.due_date_updated',
      summary: `${parsed ? `Set due date to ${parsed.toISOString().slice(0, 10)}` : 'Cleared due date'} for ${loaded.student?.name || 'learner'}`,
      entityType: targetType,
      entityId: loaded.record._id,
    });

    res.json({ success: true, dueDate: loaded.record.dueDate });
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/payment-reminders/enrollments/:enrollmentId/installments */
async function createInstallmentPlan(req, res, next) {
  try {
    const enrollment = await Enrollment.findById(req.params.enrollmentId);
    if (!enrollment) return res.status(404).json({ error: 'Enrollment not found' });
    if (enrollment.status === 'completed' || enrollment.status === 'cancelled') {
      return res.status(400).json({ error: `Cannot create installments on a ${enrollment.status} payment.` });
    }

    const incoming = Array.isArray(req.body?.installments) ? req.body.installments : [];
    if (!incoming.length) {
      return res.status(400).json({ error: 'Provide at least one installment with amount and dueDate.' });
    }

    const existingCount = await PaymentInstallment.countDocuments({ enrollmentId: enrollment._id });
    const created = [];
    for (let i = 0; i < incoming.length; i += 1) {
      const row = incoming[i];
      const amount = Number(row.amount);
      const dueDate = new Date(row.dueDate);
      if (!Number.isFinite(amount) || amount <= 0) {
        return res.status(400).json({ error: `Installment ${i + 1} requires a positive amount.` });
      }
      if (Number.isNaN(dueDate.getTime())) {
        return res.status(400).json({ error: `Installment ${i + 1} requires a valid dueDate.` });
      }
      const num = existingCount + i + 1;
      const inst = await PaymentInstallment.create({
        enrollmentId: enrollment._id,
        studentId: enrollment.studentId,
        courseId: enrollment.courseId || null,
        packageId: enrollment.packageId || null,
        packageIdentifier: enrollment.packageIdentifier || '',
        packageName: enrollment.packageName || '',
        installmentNumber: num,
        label: String(row.label || `Installment ${num}`).trim(),
        amount,
        paidAmount: 0,
        currency: enrollment.currency || 'INR',
        dueDate,
        status: 'pending',
        gateway: enrollment.gateway || 'manual',
        history: [{ status: 'pending', amountPaid: 0, note: 'Installment scheduled', by: req.user._id }],
      });
      created.push(inst);
    }

    enrollment.hasInstallments = true;
    if (!enrollment.dueDate && created[0]?.dueDate) {
      enrollment.dueDate = created[0].dueDate;
    }
    await enrollment.save();

    res.status(201).json({ success: true, installments: created });
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/payment-reminders/installments/:installmentId/record-payment */
async function recordInstallmentPayment(req, res, next) {
  try {
    const { amount, reference = '', note = '' } = req.body || {};
    const result = await reconcileVerifiedInstallmentPayment(req.params.installmentId, {
      paidAmountDelta: amount !== undefined && amount !== '' ? Number(amount) : undefined,
      reference,
      note: note || 'Verified installment payment recorded by admin',
      by: req.user._id,
      gateway: 'manual',
    });

    await activity.log(req, {
      category: 'payment',
      action: 'payment_reminders.installment_paid',
      summary: `Recorded verified payment for installment ${result.installment.label} (status: ${result.installment.status})`,
      entityType: 'installment',
      entityId: result.installment._id,
    });

    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

/** POST /api/cron/payment-reminders — externally triggered endpoint for serverless/sleeping hosts. */
async function externalCronTrigger(req, res, next) {
  try {
    const config = await getOrCreateConfig();
    const expectedSecret = process.env.CRON_SECRET || config.cronSecret;
    const supplied =
      req.get('x-cron-secret') ||
      (req.get('authorization')?.startsWith('Bearer ') ? req.get('authorization').slice(7).trim() : '');

    if (!expectedSecret || !supplied || supplied !== expectedSecret) {
      return res.status(401).json({ error: 'Unauthorized cron trigger' });
    }

    const summary = await runDueReminderSweep({
      referenceDate: new Date(),
      triggerSource: 'external_cron',
    });
    res.json({ ok: true, ...summary });
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/payment-reminders/upgrade-candidates?packageTier=basic_lms|partial_lms */
async function getUpgradeCandidates(req, res, next) {
  try {
    const { packageTier = 'all', search = '' } = req.query;
    if (packageTier === 'full_lms') {
      return res.status(400).json({ error: 'Full LMS learners are not eligible for upgrade campaigns.' });
    }
    const { packageCounts, learners } = await getPackageLearnerPaymentSummaries({
      packageFilter: packageTier === 'all' ? 'upgrade_eligible' : packageTier,
      search,
    });
    const config = await getOrCreateConfig();
    res.json({
      packageCounts,
      learners,
      templates: config.upgradeTemplates || PaymentReminderConfig.schema.path('upgradeTemplates') || {},
    });
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/payment-reminders/upgrade-campaigns/send */
async function sendUpgradeCampaign(req, res, next) {
  try {
    const { targetPackageTier, studentIds = [], title = '', message = '', forceResend = false } = req.body || {};
    const result = await sendPackageUpgradeCampaign({
      targetPackageTier,
      studentIds,
      title,
      message,
      adminId: req.user._id,
      forceResend: Boolean(forceResend),
    });

    await activity.log(req, {
      category: 'payment',
      action: 'payment_reminders.upgrade_campaign_sent',
      summary: `Sent Full LMS upgrade campaign to ${result.sentCount} ${targetPackageTier} learner(s)`,
    });

    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getOverview,
  getHistory,
  getSettings,
  saveSettings,
  runNow,
  sendManualReminder,
  retryLog,
  pauseLearnerReminders,
  resumeLearnerReminders,
  updateTargetDueDate,
  createInstallmentPlan,
  recordInstallmentPayment,
  externalCronTrigger,
  getUpgradeCandidates,
  sendUpgradeCampaign,
};
