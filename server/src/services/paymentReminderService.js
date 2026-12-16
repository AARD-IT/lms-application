const crypto = require('crypto');
const Enrollment = require('../models/Enrollment');
const PaymentInstallment = require('../models/PaymentInstallment');
const PaymentReminderConfig = require('../models/PaymentReminderConfig');
const PaymentReminderLog = require('../models/PaymentReminderLog');
const Course = require('../models/Course');
const User = require('../models/User');
const { notifyUser } = require('./notificationService');
const mailService = require('./mailService');

const DAY_MS = 24 * 60 * 60 * 1000;
const LOCK_TTL_MS = 2 * 60 * 1000;
const INSTANCE_ID = `worker-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;

const ruNumber = (n) => Number(n || 0).toLocaleString('en-IN');
const rupees = (n) => `₹${ruNumber(n)}`;

/** Extracts calendar date and HH:mm in the configured IANA timezone. */
function getZonedParts(date = new Date(), timeZone = 'Asia/Kolkata') {
  const d = new Date(date);
  let tz = timeZone || 'Asia/Kolkata';
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = Object.fromEntries(fmt.formatToParts(d).map((p) => [p.type, p.value]));
    const year = Number(parts.year);
    const month = Number(parts.month);
    const day = Number(parts.day);
    const hour = Number(parts.hour === '24' ? '0' : parts.hour);
    const minute = Number(parts.minute);
    const dateKey = `${parts.year}-${parts.month}-${parts.day}`;
    const timeStr = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    const utcDayMs = Date.UTC(year, month - 1, day);
    return { year, month, day, hour, minute, dateKey, timeStr, utcDayMs };
  } catch {
    tz = 'UTC';
    const year = d.getUTCFullYear();
    const month = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    const hour = d.getUTCHours();
    const minute = d.getUTCMinutes();
    const dateKey = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const timeStr = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    return { year, month, day, hour, minute, dateKey, timeStr, utcDayMs: Date.UTC(year, month - 1, day) };
  }
}

/** Signed whole calendar-day difference: (dueDay - refDay). Negative = overdue. */
function getDayDiffInTimezone(dueDate, referenceDate = new Date(), timeZone = 'Asia/Kolkata') {
  const dueParts = getZonedParts(dueDate, timeZone);
  const refParts = getZonedParts(referenceDate, timeZone);
  return Math.round((dueParts.utcDayMs - refParts.utcDayMs) / DAY_MS);
}

/** Builds a Date at `HH:mm` inside the given timezone for dueDay + offsetDaysFromDue. */
function buildScheduledDateFromDue(dueDate, offsetDaysFromDue, dailyRunTime = '09:00', timeZone = 'Asia/Kolkata') {
  const dueParts = getZonedParts(dueDate, timeZone);
  const targetUtcDayMs = dueParts.utcDayMs + offsetDaysFromDue * DAY_MS;
  const [hh, mm] = String(dailyRunTime || '09:00')
    .split(':')
    .map((v) => Number(v) || 0);
  // Compute zone offset at target day noon to convert local wall-clock to UTC cleanly
  const probe = new Date(targetUtcDayMs + 12 * 3600 * 1000);
  const zonedProbe = getZonedParts(probe, timeZone);
  const approxOffsetMs = zonedProbe.utcDayMs + (zonedProbe.hour * 60 + zonedProbe.minute) * 60000 - probe.getTime();
  return new Date(targetUtcDayMs + (hh * 60 + mm) * 60000 - approxOffsetMs);
}

function formatDueDate(date, timeZone = 'Asia/Kolkata') {
  if (!date) return '—';
  try {
    return new Date(date).toLocaleDateString('en-IN', {
      timeZone: timeZone || 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return new Date(date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  }
}

/** Ensures singleton config exists and returns a lean plain object merged with defaults. */
async function getOrCreateConfig() {
  let doc = await PaymentReminderConfig.findOne({ key: 'default' }).lean();
  if (!doc) {
    const created = await PaymentReminderConfig.findOneAndUpdate(
      { key: 'default' },
      {
        $setOnInsert: {
          key: 'default',
          cronSecret: crypto.randomBytes(24).toString('hex'),
          templates: PaymentReminderConfig.DEFAULT_TEMPLATES,
        },
      },
      { upsert: true, new: true }
    );
    doc = created.toObject();
  }
  if (!doc.cronSecret) {
    const secret = crypto.randomBytes(24).toString('hex');
    await PaymentReminderConfig.updateOne({ key: 'default' }, { $set: { cronSecret: secret } });
    doc.cronSecret = secret;
  }
  const mergedTemplates = { ...PaymentReminderConfig.DEFAULT_TEMPLATES };
  for (const key of Object.keys(PaymentReminderConfig.DEFAULT_TEMPLATES)) {
    if (doc.templates?.[key]?.title || doc.templates?.[key]?.message) {
      mergedTemplates[key] = {
        title: doc.templates[key].title || PaymentReminderConfig.DEFAULT_TEMPLATES[key].title,
        message: doc.templates[key].message || PaymentReminderConfig.DEFAULT_TEMPLATES[key].message,
      };
    }
  }
  return {
    ...doc,
    beforeDueDays: Array.isArray(doc.beforeDueDays) && doc.beforeDueDays.length ? doc.beforeDueDays : [7, 3, 1],
    templates: mergedTemplates,
  };
}

/** Updates reminder schedule, channel flags, and editable templates. */
async function updateConfig(patch = {}, adminId = null) {
  const current = await getOrCreateConfig();
  const update = { updatedBy: adminId || current.updatedBy };

  if (patch.enabled !== undefined) update.enabled = Boolean(patch.enabled);
  if (patch.timezone !== undefined) {
    const tz = String(patch.timezone || 'Asia/Kolkata').trim();
    try {
      new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
      update.timezone = tz;
    } catch {
      const err = new Error('Invalid IANA timezone identifier.');
      err.status = 400;
      throw err;
    }
  }
  if (patch.dailyRunTime !== undefined) {
    const t = String(patch.dailyRunTime || '').trim();
    if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(t)) {
      const err = new Error('Daily run time must be in 24-hour HH:mm format (e.g. 09:00).');
      err.status = 400;
      throw err;
    }
    update.dailyRunTime = t;
  }
  if (patch.beforeDueDays !== undefined) {
    const raw = Array.isArray(patch.beforeDueDays)
      ? patch.beforeDueDays
      : String(patch.beforeDueDays || '')
          .split(',')
          .map((x) => Number(String(x).trim()));
    const cleanDays = Array.from(
      new Set(raw.map((n) => Math.round(Number(n))).filter((n) => Number.isFinite(n) && n >= 1 && n <= 90))
    ).sort((a, b) => b - a);
    update.beforeDueDays = cleanDays;
  }
  if (patch.sendOnDueDate !== undefined) update.sendOnDueDate = Boolean(patch.sendOnDueDate);
  if (patch.firstOverdueDay !== undefined) {
    const val = Math.round(Number(patch.firstOverdueDay));
    update.firstOverdueDay = Number.isFinite(val) ? Math.min(30, Math.max(1, val)) : 1;
  }
  if (patch.overdueRepeatDays !== undefined) {
    const val = Math.round(Number(patch.overdueRepeatDays));
    update.overdueRepeatDays = Number.isFinite(val) ? Math.min(30, Math.max(1, val)) : 3;
  }
  if (patch.maxOverdueReminders !== undefined) {
    const val = Math.round(Number(patch.maxOverdueReminders));
    update.maxOverdueReminders = Number.isFinite(val) ? Math.min(30, Math.max(0, val)) : 5;
  }
  if (patch.inAppEnabled !== undefined) update.inAppEnabled = Boolean(patch.inAppEnabled);
  if (patch.emailEnabled !== undefined) update.emailEnabled = Boolean(patch.emailEnabled);

  if (patch.packageSettings && typeof patch.packageSettings === 'object') {
    const nextPkgSettings = { ...(current.packageSettings || {}) };
    for (const tier of ['basic_lms', 'partial_lms', 'full_lms']) {
      const incoming = patch.packageSettings[tier];
      if (!incoming || typeof incoming !== 'object') continue;
      const cleanBefore = Array.isArray(incoming.beforeDueDays)
        ? Array.from(new Set(incoming.beforeDueDays.map((n) => Math.round(Number(n))).filter((n) => Number.isFinite(n) && n >= 1 && n <= 90))).sort((a, b) => b - a)
        : nextPkgSettings[tier]?.beforeDueDays || [7, 3, 1];
      nextPkgSettings[tier] = {
        enabled: incoming.enabled !== undefined ? Boolean(incoming.enabled) : nextPkgSettings[tier]?.enabled !== false,
        beforeDueDays: cleanBefore,
        maxOverdueReminders:
          incoming.maxOverdueReminders !== undefined
            ? Math.min(30, Math.max(0, Math.round(Number(incoming.maxOverdueReminders) || 0)))
            : nextPkgSettings[tier]?.maxOverdueReminders ?? 5,
      };
    }
    update.packageSettings = nextPkgSettings;
  }

  if (patch.upgradeTemplates && typeof patch.upgradeTemplates === 'object') {
    const nextUp = { ...(current.upgradeTemplates || {}) };
    for (const tier of ['basic_lms', 'partial_lms']) {
      const incoming = patch.upgradeTemplates[tier];
      if (!incoming || typeof incoming !== 'object') continue;
      nextUp[tier] = {
        title: String(incoming.title || nextUp[tier]?.title || '').trim().slice(0, 180),
        message: String(incoming.message || nextUp[tier]?.message || '').trim().slice(0, 2000),
      };
    }
    update.upgradeTemplates = nextUp;
  }

  if (patch.templates && typeof patch.templates === 'object') {
    const nextTemplates = { ...current.templates };
    for (const key of Object.keys(PaymentReminderConfig.DEFAULT_TEMPLATES)) {
      const incoming = patch.templates[key];
      if (!incoming || typeof incoming !== 'object') continue;
      const title = String(incoming.title ?? current.templates[key].title).trim().slice(0, 180);
      const message = String(incoming.message ?? current.templates[key].message).trim().slice(0, 2000);
      if (!title || !message) {
        const err = new Error(`Template "${key}" requires both title and message.`);
        err.status = 400;
        throw err;
      }
      nextTemplates[key] = { title, message };
    }
    update.templates = nextTemplates;
  }

  await PaymentReminderConfig.findOneAndUpdate(
    { key: 'default' },
    { $set: update },
    { upsert: true, new: true }
  );
  return getOrCreateConfig();
}

function renderTemplate(template, vars) {
  const replaceAll = (text) =>
    String(text || '')
      .replace(/\{learnerName\}|\{studentName\}|\{name\}/g, vars.learnerName || 'Learner')
      .replace(/\{formattedAmount\}/g, vars.formattedAmount)
      .replace(/\{amount\}/g, vars.amount)
      .replace(/\{totalAmount\}/g, vars.totalAmount)
      .replace(/\{paidAmount\}/g, vars.paidAmount)
      .replace(/\{courseName\}|\{packageName\}/g, vars.courseName || 'your course')
      .replace(/\{dueDate\}/g, vars.dueDate || '—')
      .replace(/\{daysRemaining\}/g, String(vars.daysRemaining ?? 0))
      .replace(/\{daysOverdue\}/g, String(vars.daysOverdue ?? 0))
      .replace(/\{installmentLabel\}/g, vars.installmentLabel || '')
      .replace(/\{paymentStatus\}/g, vars.paymentStatus || 'Pending');

  return {
    title: replaceAll(template?.title || 'Payment Reminder').trim(),
    message: replaceAll(template?.message || '').trim(),
  };
}

function resolveLearnerPaymentLink(item) {
  if (item.courseId?._id || item.courseId) {
    const cid = item.courseId._id || item.courseId;
    return `/courses/${cid}/enrol`;
  }
  if (item.packageIdentifier === 'full-lms') return '/enrol/full-lms';
  if (item.packageIdentifier) return `/enrol/package/${item.packageIdentifier}`;
  return '/my-courses';
}

function resolveCourseOrPackageName(enrollment, installment = null) {
  const courseTitle =
    installment?.courseId?.title ||
    enrollment?.courseId?.title ||
    '';
  const pkgName =
    installment?.packageName ||
    enrollment?.programSnapshot?.programName ||
    enrollment?.packageName ||
    (enrollment?.packageIdentifier === 'full-lms' ? 'Full LMS Package' : enrollment?.packageIdentifier || '');
  const baseName = courseTitle || pkgName || 'Course Enrolment';
  if (installment?.label) return `${baseName} (${installment.label})`;
  return baseName;
}

/** Computes outstanding amount from verified paid amounts. Never relies on unverified intents. */
function computeAmounts(record) {
  const total = Math.max(0, Number(record.amount || 0));
  const verifiedPaid =
    record.status === 'completed'
      ? Math.max(total, Number(record.paidAmount || 0))
      : Math.max(0, Number(record.paidAmount || 0));
  const outstanding = Math.max(0, total - verifiedPaid);
  return { total, paidAmount: verifiedPaid, outstandingAmount: outstanding };
}

/**
 * Determines which reminder stage is currently due (if any) and when the next
 * reminder will trigger, based strictly on the real dueDate and verified status.
 */
function evaluateScheduleForRecord({
  dueDate,
  status,
  outstandingAmount,
  createdAt,
  isPaused,
  config,
  sentStageKeys = new Set(),
  sentOverdueCount = 0,
  referenceDate = new Date(),
}) {
  if (status === 'completed' || outstandingAmount <= 0) {
    return {
      dueStage: null,
      nextReminderDate: null,
      reminderStatus: 'completed',
      diffDays: null,
    };
  }
  if (status === 'cancelled') {
    return {
      dueStage: null,
      nextReminderDate: null,
      reminderStatus: 'cancelled',
      diffDays: null,
    };
  }
  if (!dueDate) {
    return {
      dueStage: null,
      nextReminderDate: null,
      reminderStatus: isPaused ? 'paused' : 'unscheduled',
      diffDays: null,
    };
  }

  const tz = config.timezone || 'Asia/Kolkata';
  const diffDays = getDayDiffInTimezone(dueDate, referenceDate, tz);
  const beforeDays = [...(config.beforeDueDays || [7, 3, 1])].sort((a, b) => b - a);
  const firstOverdue = Math.max(1, Number(config.firstOverdueDay || 1));
  const repeatEvery = Math.max(1, Number(config.overdueRepeatDays || 3));
  const maxOverdue = Math.max(0, Number(config.maxOverdueReminders ?? 5));

  if (isPaused) {
    return {
      dueStage: null,
      nextReminderDate: null,
      reminderStatus: 'paused',
      diffDays,
    };
  }

  let dueStage = null;

  if (config.enabled) {
    if (diffDays > 0) {
      // Check exact pre-due day match
      if (beforeDays.includes(diffDays)) {
        const key = `before_${diffDays}`;
        if (!sentStageKeys.has(key)) {
          const templateKey = diffDays >= 5 ? 'before_7' : diffDays >= 2 ? 'before_3' : 'before_1';
          dueStage = {
            stageKey: key,
            templateKey,
            stageLabel: `${diffDays} ${diffDays === 1 ? 'Day' : 'Days'} Before Due`,
            scheduledFor: buildScheduledDateFromDue(dueDate, -diffDays, config.dailyRunTime, tz),
          };
        }
      } else if (config.lastRunDateKey) {
        // Missed-run catch-up: if the server was offline between lastRunDateKey and today
        const lastDiff = getDayDiffInTimezone(dueDate, new Date(`${config.lastRunDateKey}T12:00:00Z`), tz);
        const createdDiff = createdAt ? getDayDiffInTimezone(dueDate, createdAt, tz) : 9999;
        const missed = beforeDays.find(
          (d) => d < lastDiff && d >= diffDays && createdDiff >= d && !sentStageKeys.has(`before_${d}`)
        );
        if (missed) {
          const templateKey = missed >= 5 ? 'before_7' : missed >= 2 ? 'before_3' : 'before_1';
          dueStage = {
            stageKey: `before_${missed}`,
            templateKey,
            stageLabel: `${missed} ${missed === 1 ? 'Day' : 'Days'} Before Due`,
            scheduledFor: buildScheduledDateFromDue(dueDate, -missed, config.dailyRunTime, tz),
          };
        }
      }
    } else if (diffDays === 0 && config.sendOnDueDate) {
      if (!sentStageKeys.has('due_0')) {
        dueStage = {
          stageKey: 'due_0',
          templateKey: 'on_due',
          stageLabel: 'Due Today',
          scheduledFor: buildScheduledDateFromDue(dueDate, 0, config.dailyRunTime, tz),
        };
      }
    } else if (diffDays < 0) {
      const overdueDays = -diffDays;
      if (maxOverdue > 0 && overdueDays >= firstOverdue && sentOverdueCount < maxOverdue) {
        const slotIdx = Math.min(maxOverdue - 1, Math.floor((overdueDays - firstOverdue) / repeatEvery));
        const slotDay = firstOverdue + slotIdx * repeatEvery;
        const key = `overdue_${slotDay}`;
        if (!sentStageKeys.has(key)) {
          dueStage = {
            stageKey: key,
            templateKey: 'overdue',
            stageLabel: slotDay === 1 ? 'Overdue (Day 1)' : `Overdue (Day ${slotDay})`,
            scheduledFor: buildScheduledDateFromDue(dueDate, slotDay, config.dailyRunTime, tz),
          };
        }
      }
    }
  }

  // Compute next reminder date strictly for upcoming unsent milestones
  let nextReminderDate = null;
  if (config.enabled) {
    const candidateOffsets = [];
    for (const d of beforeDays) {
      if (!sentStageKeys.has(`before_${d}`)) candidateOffsets.push({ offsetFromDue: -d, key: `before_${d}` });
    }
    if (config.sendOnDueDate && !sentStageKeys.has('due_0')) {
      candidateOffsets.push({ offsetFromDue: 0, key: 'due_0' });
    }
    let projectedOverdueSent = sentOverdueCount;
    for (let k = 0; k < maxOverdue; k += 1) {
      const dayOffset = firstOverdue + k * repeatEvery;
      const key = `overdue_${dayOffset}`;
      if (!sentStageKeys.has(key) && projectedOverdueSent < maxOverdue) {
        candidateOffsets.push({ offsetFromDue: dayOffset, key });
        projectedOverdueSent += 1;
      }
    }

    // Earliest milestone at or after today's offset (-diffDays)
    const todayOffsetFromDue = -diffDays;
    candidateOffsets.sort((a, b) => a.offsetFromDue - b.offsetFromDue);
    const nextCandidate = candidateOffsets.find((c) => {
      if (dueStage && c.key === dueStage.stageKey) return false;
      return c.offsetFromDue > todayOffsetFromDue;
    });
    if (nextCandidate) {
      nextReminderDate = buildScheduledDateFromDue(dueDate, nextCandidate.offsetFromDue, config.dailyRunTime, tz);
    }
  }

  let reminderStatus = 'scheduled';
  if (!config.enabled) reminderStatus = 'disabled';
  else if (diffDays < 0 && maxOverdue > 0 && sentOverdueCount >= maxOverdue) reminderStatus = 'max_reached';
  else if (dueStage) reminderStatus = 'due_now';
  else if (diffDays < 0) reminderStatus = 'overdue';
  else if (diffDays === 0) reminderStatus = 'due_today';
  else if (diffDays <= 7) reminderStatus = 'due_soon';

  return {
    dueStage,
    nextReminderDate,
    reminderStatus,
    diffDays,
  };
}

/** Builds template context and renders title + message dynamically. */
function buildReminderContent({
  student,
  courseOrPackageName,
  totalAmount,
  paidAmount,
  outstandingAmount,
  dueDate,
  diffDays,
  installmentLabel = '',
  paymentStatus = 'pending',
  template,
  timezone = 'Asia/Kolkata',
}) {
  const daysRemaining = diffDays !== null && diffDays > 0 ? diffDays : 0;
  const daysOverdue = diffDays !== null && diffDays < 0 ? -diffDays : 0;
  const statusLabel =
    paymentStatus === 'completed'
      ? 'Paid'
      : daysOverdue > 0
      ? 'Overdue'
      : paymentStatus === 'partial'
      ? 'Partial'
      : 'Pending';

  return renderTemplate(template, {
    learnerName: student?.name || 'Learner',
    amount: ruNumber(outstandingAmount),
    formattedAmount: rupees(outstandingAmount),
    totalAmount: ruNumber(totalAmount),
    paidAmount: ruNumber(paidAmount),
    courseName: courseOrPackageName,
    dueDate: formatDueDate(dueDate, timezone),
    daysRemaining,
    daysOverdue,
    installmentLabel,
    paymentStatus: statusLabel,
  });
}

/**
 * Sends a single reminder notification inside a DB-idempotent log transaction.
 * Supports scheduled automated runs, manual admin reminders, and failed retries.
 */
async function dispatchReminderForTarget({
  targetType,
  record,
  enrollment,
  student,
  config,
  stageKey,
  templateKey,
  stageLabel,
  scheduledFor = new Date(),
  isManual = false,
  triggerSource = 'scheduler',
  triggeredBy = null,
  customTitle = '',
  customMessage = '',
  existingFailedLog = null,
  simulateFailure = false,
}) {
  const targetKey = `${targetType}:${record._id}`;
  const amounts = computeAmounts(record);
  const courseOrPackageName = resolveCourseOrPackageName(
    enrollment,
    targetType === 'installment' ? record : null
  );
  const tz = config.timezone || 'Asia/Kolkata';
  const diffDays = record.dueDate ? getDayDiffInTimezone(record.dueDate, new Date(), tz) : null;

  let rendered;
  if (customTitle || customMessage) {
    rendered = {
      title: String(customTitle || '').trim() || `Payment Reminder: ${courseOrPackageName}`,
      message:
        String(customMessage || '').trim() ||
        buildReminderContent({
          student,
          courseOrPackageName,
          totalAmount: amounts.total,
          paidAmount: amounts.paidAmount,
          outstandingAmount: amounts.outstandingAmount,
          dueDate: record.dueDate,
          diffDays,
          installmentLabel: targetType === 'installment' ? record.label : '',
          paymentStatus: record.status,
          template: config.templates[templateKey] || config.templates.overdue,
          timezone: tz,
        }).message,
    };
  } else {
    rendered = buildReminderContent({
      student,
      courseOrPackageName,
      totalAmount: amounts.total,
      paidAmount: amounts.paidAmount,
      outstandingAmount: amounts.outstandingAmount,
      dueDate: record.dueDate,
      diffDays,
      installmentLabel: targetType === 'installment' ? record.label : '',
      paymentStatus: record.status,
      template: config.templates[templateKey] || config.templates.before_7,
      timezone: tz,
    });
  }

  let logDoc = existingFailedLog;
  if (!logDoc) {
    try {
      const { classifyPaymentSource } = require('./packagePaymentService');
      const resolvedSource = classifyPaymentSource(record, targetType);
      logDoc = await PaymentReminderLog.create({
        targetType,
        targetKey,
        notificationCategory: 'payment_reminder',
        packageTier: record.packageIdentifier === 'core-skills' ? 'basic_lms' : record.packageIdentifier === 'advanced-skills' ? 'partial_lms' : record.packageIdentifier === 'full-lms' ? 'full_lms' : '',
        paymentSource: resolvedSource,
        paymentReference: record.reference || enrollment.reference || enrollment.transactionId || '',
        studentId: student._id,
        enrollmentId: enrollment._id,
        installmentId: targetType === 'installment' ? record._id : null,
        courseId: record.courseId?._id || record.courseId || enrollment.courseId?._id || enrollment.courseId || null,
        packageIdentifier: record.packageIdentifier || enrollment.packageIdentifier || '',
        courseOrPackageName,
        stageKey,
        stageLabel,
        templateKey,
        isManual,
        triggerSource,
        amount: amounts.total,
        outstandingAmount: amounts.outstandingAmount,
        dueDate: record.dueDate || null,
        title: rendered.title,
        message: rendered.message,
        scheduledFor,
        deliveryStatus: 'processing',
        triggeredBy: triggeredBy || null,
      });
    } catch (err) {
      if (err && err.code === 11000) {
        return { skippedDuplicate: true };
      }
      throw err;
    }
  } else {
    // Retry an existing failed log safely using atomic state flip
    const claimed = await PaymentReminderLog.findOneAndUpdate(
      { _id: existingFailedLog._id, deliveryStatus: 'failed' },
      {
        $set: {
          deliveryStatus: 'processing',
          lastRetryAt: new Date(),
          triggerSource: 'retry',
        },
        $inc: { retryCount: 1 },
      },
      { new: true }
    );
    if (!claimed) return { skippedDuplicate: true };
    logDoc = claimed;
  }

  // Re-check fresh payment status right before creating user-facing notification
  // so a payment verified mid-flight never receives a stale reminder.
  const freshModel = targetType === 'installment' ? PaymentInstallment : Enrollment;
  const freshRecord = await freshModel.findById(record._id).lean();
  const freshEnrollment =
    targetType === 'installment' ? await Enrollment.findById(enrollment._id).lean() : freshRecord;
  const freshAmounts = freshRecord ? computeAmounts(freshRecord) : { outstandingAmount: 0 };

  if (
    !freshRecord ||
    freshRecord.status === 'completed' ||
    freshRecord.status === 'cancelled' ||
    freshEnrollment?.status === 'completed' ||
    freshEnrollment?.status === 'cancelled' ||
    freshAmounts.outstandingAmount <= 0
  ) {
    if (existingFailedLog) {
      await PaymentReminderLog.updateOne(
        { _id: logDoc._id },
        {
          $set: {
            deliveryStatus: 'skipped',
            failureReason: 'Payment already completed or cancelled prior to delivery',
            paymentCompletedAfterReminder: freshRecord?.status === 'completed',
            paymentCompletedAt: freshRecord?.status === 'completed' ? new Date() : null,
          },
        }
      );
    } else {
      await PaymentReminderLog.deleteOne({ _id: logDoc._id });
    }
    return { skippedSettled: true };
  }

  try {
    if (simulateFailure) {
      throw new Error('Simulated notification delivery failure');
    }

    let notification = null;
    if (config.inAppEnabled !== false) {
      const link = resolveLearnerPaymentLink(enrollment);
      const displayPaymentStatus =
        diffDays !== null && diffDays < 0
          ? 'overdue'
          : freshRecord.status === 'partial'
          ? 'partial'
          : 'pending';

      notification = await notifyUser(
        student._id,
        {
          type: 'payment_reminder',
          title: rendered.title,
          message: rendered.message,
          courseId: record.courseId?._id || record.courseId || enrollment.courseId?._id || enrollment.courseId || undefined,
          link,
          meta: {
            isAutomated: !isManual,
            reminderStage: stageKey,
            reminderStageLabel: stageLabel,
            paymentAmount: amounts.total,
            outstandingAmount: freshAmounts.outstandingAmount,
            paidAmount: freshAmounts.paidAmount,
            courseOrPackageName,
            dueDate: record.dueDate || null,
            paymentStatus: displayPaymentStatus,
            enrollmentId: enrollment._id,
            installmentId: targetType === 'installment' ? record._id : null,
            reminderLogId: logDoc._id,
          },
        },
        { skipEmailCopy: true }
      );
    }

    let emailStatus = 'not_requested';
    let emailFailureReason = '';
    if (config.emailEnabled === true && student.email) {
      const emailRes = await mailService.sendMail({
        to: student.email,
        subject: rendered.title,
        text: `${rendered.message}\n\nAmount Due: ${rupees(freshAmounts.outstandingAmount)}${
          record.dueDate ? `\nDue Date: ${formatDueDate(record.dueDate, tz)}` : ''
        }\nCourse / Package: ${courseOrPackageName}`,
      });
      if (emailRes?.sent) {
        emailStatus = 'sent';
      } else {
        emailStatus = 'failed';
        emailFailureReason = emailRes?.error || 'Email delivery failed';
      }
    }

    await PaymentReminderLog.updateOne(
      { _id: logDoc._id },
      {
        $set: {
          notificationId: notification?._id || null,
          deliveryStatus: 'sent',
          sentAt: new Date(),
          failureReason: '',
          emailStatus,
          emailFailureReason,
        },
      }
    );

    return {
      sent: true,
      logId: logDoc._id,
      notificationId: notification?._id || null,
      emailStatus,
    };
  } catch (err) {
    await PaymentReminderLog.updateOne(
      { _id: logDoc._id },
      {
        $set: {
          deliveryStatus: 'failed',
          failureReason: String(err?.message || 'Notification delivery failed').slice(0, 500),
        },
      }
    );
    return { failed: true, logId: logDoc._id, error: err?.message || 'Notification delivery failed' };
  }
}

/** Acquires distributed lock inside MongoDB to prevent concurrent cron overlaps. */
async function acquireSchedulerLock() {
  const now = new Date();
  const lockDoc = await PaymentReminderConfig.findOneAndUpdate(
    {
      key: 'default',
      $or: [{ lockedUntil: null }, { lockedUntil: { $lte: now } }, { lockOwner: INSTANCE_ID }],
    },
    {
      $set: {
        lockOwner: INSTANCE_ID,
        lockedUntil: new Date(now.getTime() + LOCK_TTL_MS),
        lastRunStatus: 'running',
      },
    },
    { new: true }
  );
  return Boolean(lockDoc);
}

async function releaseSchedulerLock(status = 'completed', summary = null, dateKey = null) {
  const $set = {
    lockOwner: '',
    lockedUntil: null,
    lastRunStatus: status,
    lastRunAt: new Date(),
    ...(summary ? { lastRunSummary: summary } : {}),
    ...(dateKey ? { lastRunDateKey: dateKey } : {}),
  };
  await PaymentReminderConfig.updateOne({ key: 'default', lockOwner: INSTANCE_ID }, { $set });
}

/**
 * Core backend scheduled sweep:
 * Evaluates pending installments and due-dated pending enrollments, checks
 * schedule rules and pause flags, sends idempotent reminders, and records
 * run history & summary.
 */
async function runDueReminderSweep({
  referenceDate = new Date(),
  triggerSource = 'scheduler',
  ignoreEnabledFlag = false,
  targetFilter = null,
  simulateDeliveryFailure = false,
} = {}) {
  const config = await getOrCreateConfig();
  if (!config.enabled && !ignoreEnabledFlag) {
    return { skippedDisabled: true, checked: 0, sent: 0, failed: 0, skipped: 0 };
  }

  const locked = await acquireSchedulerLock();
  if (!locked) {
    return { skippedLocked: true, checked: 0, sent: 0, failed: 0, skipped: 0 };
  }

  const summary = { checked: 0, sent: 0, failed: 0, skipped: 0, triggerSource, ranAt: new Date().toISOString() };
  try {
    const [installments, standaloneEnrollments] = await Promise.all([
      PaymentInstallment.find({ status: { $in: ['pending', 'partial'] } })
        .populate('courseId', 'title price')
        .populate('enrollmentId')
        .lean(),
      Enrollment.find({
        status: { $in: ['pending', 'failed'] },
        dueDate: { $ne: null },
        hasInstallments: { $ne: true },
      })
        .populate('courseId', 'title price')
        .lean(),
    ]);

    const candidateTargets = [];
    for (const inst of installments) {
      if (!inst.enrollmentId || ['completed', 'cancelled'].includes(inst.enrollmentId.status)) continue;
      if (targetFilter && !targetFilter({ targetType: 'installment', record: inst })) continue;
      candidateTargets.push({ targetType: 'installment', record: inst, enrollment: inst.enrollmentId });
    }
    for (const enr of standaloneEnrollments) {
      if (targetFilter && !targetFilter({ targetType: 'enrollment', record: enr })) continue;
      candidateTargets.push({ targetType: 'enrollment', record: enr, enrollment: enr });
    }

    const studentIds = Array.from(new Set(candidateTargets.map((t) => String(t.record.studentId)).filter(Boolean)));
    const targetKeys = candidateTargets.map((t) => `${t.targetType}:${t.record._id}`);

    const [students, logs] = await Promise.all([
      User.find({ _id: { $in: studentIds }, status: { $nin: ['deleted', 'suspended'] } })
        .select('name email role status paymentReminderControl')
        .lean(),
      PaymentReminderLog.find({ targetKey: { $in: targetKeys } })
        .select('targetKey stageKey deliveryStatus templateKey')
        .lean(),
    ]);

    const studentMap = new Map(students.map((s) => [String(s._id), s]));
    const logsByTarget = new Map();
    for (const l of logs) {
      if (!logsByTarget.has(l.targetKey)) logsByTarget.set(l.targetKey, []);
      logsByTarget.get(l.targetKey).push(l);
    }

    for (const item of candidateTargets) {
      summary.checked += 1;
      const student = studentMap.get(String(item.record.studentId));
      if (!student) {
        summary.skipped += 1;
        continue;
      }

      const targetKey = `${item.targetType}:${item.record._id}`;
      const existingLogs = logsByTarget.get(targetKey) || [];
      const sentStageKeys = new Set(
        existingLogs.filter((l) => ['sent', 'processing'].includes(l.deliveryStatus)).map((l) => l.stageKey)
      );
      const sentOverdueCount = existingLogs.filter(
        (l) => ['sent', 'processing'].includes(l.deliveryStatus) && !l.isManual && String(l.stageKey).startsWith('overdue_')
      ).length;

      const amounts = computeAmounts(item.record);
      const isPaused = Boolean(
        student.paymentReminderControl?.paused ||
          item.record.remindersPaused ||
          item.enrollment?.remindersPaused
      );

      const baseEvalConfig = ignoreEnabledFlag ? { ...config, enabled: true } : config;
      const pkgKey =
        item.record.packageIdentifier === 'core-skills'
          ? 'basic_lms'
          : item.record.packageIdentifier === 'advanced-skills'
          ? 'partial_lms'
          : item.record.packageIdentifier === 'full-lms'
          ? 'full_lms'
          : null;
      const pkgRule = pkgKey && config.packageSettings?.[pkgKey] ? config.packageSettings[pkgKey] : null;
      const evalConfig = pkgRule
        ? {
            ...baseEvalConfig,
            enabled: ignoreEnabledFlag ? true : Boolean(baseEvalConfig.enabled && pkgRule.enabled !== false),
            beforeDueDays: pkgRule.beforeDueDays?.length ? pkgRule.beforeDueDays : baseEvalConfig.beforeDueDays,
            maxOverdueReminders: pkgRule.maxOverdueReminders ?? baseEvalConfig.maxOverdueReminders,
          }
        : baseEvalConfig;
      const schedule = evaluateScheduleForRecord({
        dueDate: item.record.dueDate,
        status: item.record.status,
        outstandingAmount: amounts.outstandingAmount,
        createdAt: item.record.createdAt,
        isPaused,
        config: evalConfig,
        sentStageKeys,
        sentOverdueCount,
        referenceDate,
      });

      if (!schedule.dueStage) {
        summary.skipped += 1;
        continue;
      }

      const result = await dispatchReminderForTarget({
        targetType: item.targetType,
        record: item.record,
        enrollment: item.enrollment,
        student,
        config: evalConfig,
        stageKey: schedule.dueStage.stageKey,
        templateKey: schedule.dueStage.templateKey,
        stageLabel: schedule.dueStage.stageLabel,
        scheduledFor: schedule.dueStage.scheduledFor,
        isManual: false,
        triggerSource,
        simulateFailure: simulateDeliveryFailure,
      });

      if (result.sent) summary.sent += 1;
      else if (result.failed) summary.failed += 1;
      else summary.skipped += 1;
    }

    const todayKey =
      triggerSource === 'scheduler' || triggerSource === 'external_cron'
        ? getZonedParts(referenceDate, config.timezone).dateKey
        : null;
    await releaseSchedulerLock('completed', summary, todayKey);
    return summary;
  } catch (err) {
    await releaseSchedulerLock('failed', { ...summary, error: err.message });
    throw err;
  }
}

/**
 * Reconciles a verified full Enrollment payment completion (from Razorpay verification,
 * webhook, or admin confirm): stops pending reminders & marks reminder outcomes as converted.
 */
async function reconcileVerifiedEnrollmentPayment(enrollment, { reference = '', by = null, note = '' } = {}) {
  if (!enrollment?._id) return;
  const now = new Date();
  const fullPaid = Math.max(Number(enrollment.paidAmount || 0), Number(enrollment.amount || 0));

  if (Number(enrollment.paidAmount || 0) < fullPaid) {
    await Enrollment.updateOne({ _id: enrollment._id }, { $set: { paidAmount: fullPaid } });
    enrollment.paidAmount = fullPaid;
  }

  // Settle any pending or partial installments belonging to this enrollment
  const openInstallments = await PaymentInstallment.find({
    enrollmentId: enrollment._id,
    status: { $in: ['pending', 'partial', 'failed'] },
  });

  for (const inst of openInstallments) {
    const remainingDelta = Math.max(0, Number(inst.amount || 0) - Number(inst.paidAmount || 0));
    inst.paidAmount = inst.amount;
    inst.status = 'completed';
    if (reference) inst.reference = String(reference).slice(0, 120);
    inst.confirmedBy = by || inst.confirmedBy || null;
    inst.confirmedAt = now;
    inst.history.push({
      status: 'completed',
      amountPaid: remainingDelta,
      reference: reference || enrollment.reference || '',
      note: note || 'Settled with parent payment verification',
      by: by || null,
      at: now,
    });
    await inst.save();
  }

  await PaymentReminderLog.updateMany(
    {
      enrollmentId: enrollment._id,
      deliveryStatus: 'sent',
      paymentCompletedAfterReminder: { $ne: true },
    },
    {
      $set: {
        paymentCompletedAfterReminder: true,
        paymentCompletedAt: now,
      },
    }
  );
}

/**
 * Reconciles a verified installment or partial payment. Only marks the parent
 * Enrollment completed when the verified paid total reaches the enrollment total.
 */
async function reconcileVerifiedInstallmentPayment(
  installmentId,
  { paidAmountDelta, reference = '', by = null, note = '', gateway = 'manual', gatewayOrderId = '' } = {}
) {
  const inst = await PaymentInstallment.findById(installmentId);
  if (!inst) {
    const err = new Error('Payment installment not found');
    err.status = 404;
    throw err;
  }
  if (inst.status === 'completed' || inst.status === 'cancelled') {
    const err = new Error(`Installment is already ${inst.status}`);
    err.status = 400;
    throw err;
  }

  const remaining = Math.max(0, Number(inst.amount || 0) - Number(inst.paidAmount || 0));
  const delta =
    paidAmountDelta !== undefined && paidAmountDelta !== null
      ? Math.max(0, Math.min(remaining, Number(paidAmountDelta)))
      : remaining;

  if (delta <= 0) {
    const err = new Error('Verified payment amount must be greater than zero.');
    err.status = 400;
    throw err;
  }

  const now = new Date();
  inst.paidAmount = Number(inst.paidAmount || 0) + delta;
  const settled = inst.paidAmount >= inst.amount;
  inst.status = settled ? 'completed' : 'partial';
  inst.gateway = gateway || inst.gateway;
  if (gatewayOrderId) inst.gatewayOrderId = gatewayOrderId;
  if (reference) inst.reference = String(reference).slice(0, 120);
  if (settled) {
    inst.confirmedAt = now;
    inst.confirmedBy = by || null;
  }
  inst.history.push({
    status: inst.status,
    amountPaid: delta,
    reference: reference || '',
    note: note || (settled ? 'Installment settled' : `Partial payment of ${rupees(delta)} verified`),
    by: by || null,
    at: now,
  });
  await inst.save();

  if (settled) {
    await PaymentReminderLog.updateMany(
      {
        installmentId: inst._id,
        deliveryStatus: 'sent',
        paymentCompletedAfterReminder: { $ne: true },
      },
      { $set: { paymentCompletedAfterReminder: true, paymentCompletedAt: now } }
    );
  }

  const siblingInstallments = await PaymentInstallment.find({
    enrollmentId: inst.enrollmentId,
    status: { $ne: 'cancelled' },
  }).lean();

  const totalPaid = siblingInstallments.reduce(
    (sum, s) => sum + (s.status === 'completed' ? Number(s.amount || 0) : Number(s.paidAmount || 0)),
    0
  );
  const allSettled = siblingInstallments.length > 0 && siblingInstallments.every((s) => s.status === 'completed');

  const enrollment = await Enrollment.findById(inst.enrollmentId);
  if (enrollment) {
    enrollment.paidAmount = totalPaid;
    if (reference && !enrollment.reference) enrollment.reference = String(reference).slice(0, 120);
    await enrollment.save();

    if (allSettled || (Number(enrollment.amount || 0) > 0 && totalPaid >= Number(enrollment.amount || 0))) {
      // Lazy require avoids circular dependency with enrolmentService.js
      const { markPaymentSuccessful } = require('./enrolmentService');
      await markPaymentSuccessful(enrollment, {
        reference: reference || enrollment.reference,
        by,
        note: note || 'All installments verified and completed',
      });
    }
  }

  return { installment: inst, enrollment, settled, totalPaid };
}

/**
 * Builds the unified Admin Payment Due Alerts list, supporting filters:
 * all | due_soon | due_today | overdue | paid | paused
 */
async function getAdminAlertsOverview({ filter = 'all', search = '' } = {}) {
  const config = await getOrCreateConfig();
  const tz = config.timezone || 'Asia/Kolkata';
  const now = new Date();

  const [installments, enrollments, logs] = await Promise.all([
    PaymentInstallment.find()
      .populate('studentId', 'name email phone paymentReminderControl status')
      .populate('courseId', 'title price')
      .populate('enrollmentId')
      .sort({ dueDate: 1, createdAt: -1 })
      .lean(),
    Enrollment.find({ hasInstallments: { $ne: true }, $or: [{ amount: { $gt: 0 } }, { dueDate: { $ne: null } }, { status: 'pending' }] })
      .populate('studentId', 'name email phone paymentReminderControl status')
      .populate('courseId', 'title price')
      .sort({ dueDate: 1, createdAt: -1 })
      .limit(500)
      .lean(),
    PaymentReminderLog.find()
      .sort({ createdAt: -1 })
      .select('targetKey targetType studentId enrollmentId installmentId stageKey stageLabel deliveryStatus sentAt emailStatus paymentCompletedAfterReminder isManual dueDate')
      .lean(),
  ]);

  const logsByTarget = new Map();
  for (const log of logs) {
    if (!logsByTarget.has(log.targetKey)) logsByTarget.set(log.targetKey, []);
    logsByTarget.get(log.targetKey).push(log);
  }

  const installmentCountsByEnrollment = new Map();
  for (const inst of installments) {
    const eid = String(inst.enrollmentId?._id || inst.enrollmentId || '');
    installmentCountsByEnrollment.set(eid, (installmentCountsByEnrollment.get(eid) || 0) + 1);
  }

  const items = [];

  for (const inst of installments) {
    const student = inst.studentId;
    if (!student || student.status === 'deleted') continue;
    const enrollment = inst.enrollmentId || {};
    const targetKey = `installment:${inst._id}`;
    const targetLogs = logsByTarget.get(targetKey) || [];
    const sentLogs = targetLogs.filter((l) => l.deliveryStatus === 'sent');
    const sentStageKeys = new Set(
      targetLogs.filter((l) => ['sent', 'processing'].includes(l.deliveryStatus)).map((l) => l.stageKey)
    );
    const sentOverdueCount = targetLogs.filter(
      (l) => ['sent', 'processing'].includes(l.deliveryStatus) && !l.isManual && String(l.stageKey).startsWith('overdue_')
    ).length;

    const amounts = computeAmounts(inst);
    const isPaused = Boolean(student.paymentReminderControl?.paused || inst.remindersPaused || enrollment.remindersPaused);
    const schedule = evaluateScheduleForRecord({
      dueDate: inst.dueDate,
      status: inst.status,
      outstandingAmount: amounts.outstandingAmount,
      createdAt: inst.createdAt,
      isPaused,
      config,
      sentStageKeys,
      sentOverdueCount,
      referenceDate: now,
    });

    items.push({
      targetType: 'installment',
      targetId: String(inst._id),
      targetKey,
      enrollmentId: String(enrollment._id || inst.enrollmentId),
      installmentId: String(inst._id),
      installmentNumber: inst.installmentNumber,
      totalInstallments: installmentCountsByEnrollment.get(String(enrollment._id || inst.enrollmentId)) || 1,
      installmentLabel: inst.label,
      student: {
        id: String(student._id),
        name: student.name,
        email: student.email,
        remindersPaused: Boolean(student.paymentReminderControl?.paused),
      },
      courseId: inst.courseId?._id ? String(inst.courseId._id) : null,
      packageIdentifier: inst.packageIdentifier || enrollment.packageIdentifier || '',
      courseOrPackageName: resolveCourseOrPackageName(enrollment, inst),
      amount: amounts.total,
      paidAmount: amounts.paidAmount,
      outstandingAmount: amounts.outstandingAmount,
      dueDate: inst.dueDate,
      paymentStatus: inst.status,
      lastReminderSent: sentLogs[0]?.sentAt || null,
      lastReminderStage: sentLogs[0]?.stageLabel || '',
      nextReminderDate: schedule.nextReminderDate,
      reminderStatus: schedule.reminderStatus,
      diffDays: schedule.diffDays,
      isPaused,
      sentCount: sentLogs.length,
      failedCount: targetLogs.filter((l) => l.deliveryStatus === 'failed').length,
      createdAt: inst.createdAt,
    });
  }

  for (const enr of enrollments) {
    const student = enr.studentId;
    if (!student || student.status === 'deleted') continue;
    const targetKey = `enrollment:${enr._id}`;
    const targetLogs = logsByTarget.get(targetKey) || [];
    const sentLogs = targetLogs.filter((l) => l.deliveryStatus === 'sent');
    const sentStageKeys = new Set(
      targetLogs.filter((l) => ['sent', 'processing'].includes(l.deliveryStatus)).map((l) => l.stageKey)
    );
    const sentOverdueCount = targetLogs.filter(
      (l) => ['sent', 'processing'].includes(l.deliveryStatus) && !l.isManual && String(l.stageKey).startsWith('overdue_')
    ).length;

    const amounts = computeAmounts(enr);
    const isPaused = Boolean(student.paymentReminderControl?.paused || enr.remindersPaused);
    const schedule = evaluateScheduleForRecord({
      dueDate: enr.dueDate,
      status: enr.status,
      outstandingAmount: amounts.outstandingAmount,
      createdAt: enr.createdAt,
      isPaused,
      config,
      sentStageKeys,
      sentOverdueCount,
      referenceDate: now,
    });

    items.push({
      targetType: 'enrollment',
      targetId: String(enr._id),
      targetKey,
      enrollmentId: String(enr._id),
      installmentId: null,
      installmentNumber: null,
      totalInstallments: 0,
      installmentLabel: '',
      student: {
        id: String(student._id),
        name: student.name,
        email: student.email,
        remindersPaused: Boolean(student.paymentReminderControl?.paused),
      },
      courseId: enr.courseId?._id ? String(enr.courseId._id) : null,
      packageIdentifier: enr.packageIdentifier || '',
      courseOrPackageName: resolveCourseOrPackageName(enr),
      amount: amounts.total,
      paidAmount: amounts.paidAmount,
      outstandingAmount: amounts.outstandingAmount,
      dueDate: enr.dueDate || null,
      paymentStatus: enr.status,
      lastReminderSent: sentLogs[0]?.sentAt || null,
      lastReminderStage: sentLogs[0]?.stageLabel || '',
      nextReminderDate: schedule.nextReminderDate,
      reminderStatus: schedule.reminderStatus,
      diffDays: schedule.diffDays,
      isPaused,
      sentCount: sentLogs.length,
      failedCount: targetLogs.filter((l) => l.deliveryStatus === 'failed').length,
      createdAt: enr.createdAt,
    });
  }

  // Sort: overdue first, then due today, then due soon, then unscheduled pending, then paid/cancelled
  const rankOf = (it) => {
    if (it.paymentStatus === 'completed') return 5;
    if (it.paymentStatus === 'cancelled') return 6;
    if (it.diffDays !== null && it.diffDays < 0) return 0;
    if (it.diffDays === 0) return 1;
    if (it.diffDays !== null && it.diffDays > 0) return 2;
    return 3;
  };
  items.sort((a, b) => {
    const ra = rankOf(a);
    const rb = rankOf(b);
    if (ra !== rb) return ra - rb;
    if (a.dueDate && b.dueDate) return new Date(a.dueDate) - new Date(b.dueDate);
    return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
  });

  // Compute analytics across ALL records (before filter/search narrows the table)
  const pendingItems = items.filter((it) => ['pending', 'partial', 'failed'].includes(it.paymentStatus) && it.outstandingAmount > 0);
  const dueWithin7Days = pendingItems.filter((it) => it.diffDays !== null && it.diffDays >= 0 && it.diffDays <= 7).length;
  const dueToday = pendingItems.filter((it) => it.diffDays === 0).length;
  const overdueCount = pendingItems.filter((it) => it.diffDays !== null && it.diffDays < 0).length;
  const remindersSent = logs.filter((l) => l.deliveryStatus === 'sent').length;
  const deliverySuccessCount = remindersSent;
  const deliveryFailedCount = logs.filter((l) => l.deliveryStatus === 'failed').length;
  const completedPaymentsSet = new Set(
    logs.filter((l) => l.paymentCompletedAfterReminder).map((l) => String(l.enrollmentId))
  );

  const counts = {
    all: items.length,
    due_soon: dueWithin7Days,
    due_today: dueToday,
    overdue: overdueCount,
    paid: items.filter((it) => it.paymentStatus === 'completed').length,
    paused: items.filter((it) => it.isPaused && it.paymentStatus !== 'completed').length,
  };

  let filtered = items;
  if (filter === 'due_soon') {
    filtered = items.filter((it) => it.paymentStatus !== 'completed' && it.paymentStatus !== 'cancelled' && it.diffDays !== null && it.diffDays >= 0 && it.diffDays <= 7);
  } else if (filter === 'due_today') {
    filtered = items.filter((it) => it.paymentStatus !== 'completed' && it.paymentStatus !== 'cancelled' && it.diffDays === 0);
  } else if (filter === 'overdue') {
    filtered = items.filter((it) => it.paymentStatus !== 'completed' && it.paymentStatus !== 'cancelled' && it.diffDays !== null && it.diffDays < 0);
  } else if (filter === 'paid') {
    filtered = items.filter((it) => it.paymentStatus === 'completed');
  } else if (filter === 'paused') {
    filtered = items.filter((it) => it.isPaused && it.paymentStatus !== 'completed');
  }

  const q = String(search || '').trim().toLowerCase();
  if (q) {
    filtered = filtered.filter(
      (it) =>
        it.student.name.toLowerCase().includes(q) ||
        it.student.email.toLowerCase().includes(q) ||
        it.courseOrPackageName.toLowerCase().includes(q) ||
        (it.installmentLabel || '').toLowerCase().includes(q)
    );
  }

  return {
    analytics: {
      totalPendingPayments: pendingItems.length,
      dueWithin7Days,
      dueToday,
      overdueCount,
      completedPayments: counts.paid,
      remindersSent,
      deliverySuccessCount,
      deliveryFailedCount,
      paymentsCompletedAfterReminder: completedPaymentsSet.size,
      timezone: tz,
    },
    counts,
    alerts: filtered,
    scheduler: {
      enabled: config.enabled,
      dailyRunTime: config.dailyRunTime,
      timezone: tz,
      lastRunAt: config.lastRunAt,
      lastRunDateKey: config.lastRunDateKey,
      lastRunStatus: config.lastRunStatus,
      lastRunSummary: config.lastRunSummary,
    },
  };
}

module.exports = {
  getZonedParts,
  getDayDiffInTimezone,
  buildScheduledDateFromDue,
  formatDueDate,
  getOrCreateConfig,
  updateConfig,
  renderTemplate,
  resolveLearnerPaymentLink,
  resolveCourseOrPackageName,
  computeAmounts,
  evaluateScheduleForRecord,
  buildReminderContent,
  dispatchReminderForTarget,
  runDueReminderSweep,
  reconcileVerifiedEnrollmentPayment,
  reconcileVerifiedInstallmentPayment,
  getAdminAlertsOverview,
};
