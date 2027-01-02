const User = require('../models/User');
const Event = require('../models/Event');
const { sanitizeHtml } = require('../utils/sanitizeHtml');
const { appUrl } = require('../utils/url');
const { notifyUsers } = require('../services/notificationService');
const activity = require('../services/activityService');
const settingsService = require('../services/settingsService');
const {
  resolveEventRecipients,
  evaluateUserEventsAccess,
  listEventAudiences,
  listManualSelectionLearners,
  getActiveManualApprovalMap,
  extractManualApprovedStudentIds,
} = require('../services/eventAudienceService');
const {
  UPGRADE_EMAIL_SUBJECT,
  UPGRADE_EMAIL_PARAGRAPHS,
  UPGRADE_EMAIL_SIGNOFF,
  buildEventEmail,
  buildEventUpgradeEmail,
  countValidDispatchEmails,
  sendEventAnnouncementEmails,
  sendEventUpgradeEmails,
} = require('../services/eventEmailService');
const {
  ensurePlacementWorkshopEvent,
  evaluatePlacementTaskProgress,
  getBookedEventIdSetForUser,
  getWorkshopSlotStatus,
  bookWorkshopSlot,
} = require('../services/placementWorkshopService');

const APP_TIMEZONE = process.env.APP_TIMEZONE || 'Asia/Kolkata';
const ALLOWED_EVENT_TYPES = ['webinar', 'workshop', 'program', 'placement', 'other'];

/**
 * Authoritative timestamp-based event lifecycle calculation.
 * Never trusts stale manual status strings when event timing dictates status.
 *
 * - UPCOMING: now < startsAt
 * - ONGOING:  now >= startsAt && endsAt && now < endsAt
 * - PAST:     (endsAt && now >= endsAt) || (!endsAt && now >= startsAt)
 */
function computeEventLifecycle(event, now = new Date()) {
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const startsMs = event?.startsAt ? new Date(event.startsAt).getTime() : NaN;
  const endsMs = event?.endsAt ? new Date(event.endsAt).getTime() : NaN;

  if (!Number.isFinite(startsMs)) return 'past';
  if (nowMs < startsMs) return 'upcoming';
  if (Number.isFinite(endsMs) && endsMs > startsMs) {
    return nowMs < endsMs ? 'ongoing' : 'past';
  }
  return 'past';
}

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Fields the admin dashboard may set on an event. */
function buildFields(body = {}) {
  const fields = {};

  for (const key of ['title', 'summary', 'location', 'joinUrl', 'host', 'thumbnailUrl']) {
    if (body[key] !== undefined) fields[key] = String(body[key]).trim();
  }

  if (body.type !== undefined) fields.type = String(body.type);
  if (body.published !== undefined) fields.published = Boolean(body.published);

  if (body.mode !== undefined) {
    const cleanMode = String(body.mode).toLowerCase().trim();
    if (['online', 'offline', 'hybrid'].includes(cleanMode)) {
      fields.mode = cleanMode;
    }
  } else if (body.location !== undefined) {
    const loc = String(body.location).toLowerCase();
    if (loc.includes('hybrid')) fields.mode = 'hybrid';
    else if (loc.includes('offline') || loc.includes('campus') || loc.includes('hall') || loc.includes('office') || loc.includes('room')) {
      fields.mode = 'offline';
    } else {
      fields.mode = 'online';
    }
  }

  if (body.descriptionHtml !== undefined) {
    fields.descriptionHtml = sanitizeHtml(String(body.descriptionHtml));
  }

  for (const key of ['startsAt', 'endsAt']) {
    if (body[key] === undefined) continue;
    if (!body[key]) {
      fields[key] = null;
      continue;
    }
    const date = new Date(body[key]);
    if (!Number.isNaN(date.getTime())) fields[key] = date;
  }

  // Explicit Section A audience mode: 'all' | 'batches' | 'none'
  if (body.audienceMode !== undefined) {
    const cleanAudienceMode = String(body.audienceMode || '').trim().toLowerCase();
    if (['all', 'batches', 'none'].includes(cleanAudienceMode)) {
      fields.audienceMode = cleanAudienceMode;
    }
  }

  // Empty string means "not tied to a course"; undefined means "leave alone".
  if (body.courseId !== undefined) fields.courseId = body.courseId || null;

  // Empty values mean "all batches"; undefined means "preserve existing batch selection".
  if (body.packageId !== undefined) fields.packageId = body.packageId || null;
  if (body.targetBatch !== undefined) fields.targetBatch = String(body.targetBatch || '').trim();
  if (body.packageIds !== undefined) {
    fields.packageIds = Array.isArray(body.packageIds) ? body.packageIds.filter(Boolean) : [];
  }
  if (body.targetBatches !== undefined) {
    fields.targetBatches = Array.isArray(body.targetBatches)
      ? body.targetBatches.map((v) => String(v || '').trim()).filter(Boolean)
      : [];
  }
  if (body.promoPackageIds !== undefined) {
    fields.promoPackageIds = Array.isArray(body.promoPackageIds) ? body.promoPackageIds.filter(Boolean) : [];
  }
  if (body.promoBatches !== undefined) {
    fields.promoBatches = Array.isArray(body.promoBatches)
      ? body.promoBatches.map((v) => String(v || '').trim()).filter(Boolean)
      : [];
  }

  return fields;
}

/**
 * The joining link is withheld until the event is near, so a link posted
 * weeks ahead cannot circulate before it is meant to, and is NEVER returned
 * to unauthorized or unauthenticated callers on restricted events.
 */
const JOIN_WINDOW_MS = 24 * 60 * 60 * 1000;

function isPlacementSlotRequired(event) {
  return Boolean(
    event?.requiresSlotBooking ||
      event?.isPlacementWorkshop ||
      String(event?.type || '').toLowerCase() === 'placement'
  );
}

function forStudent(event, now = new Date(), accessState = null, slotState = null) {
  const json = event.toJSON ? event.toJSON() : { ...event };
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const startsAt = new Date(json.startsAt).getTime();
  const lifecycleStatus = computeEventLifecycle(json, nowMs);
  const withinWindow = startsAt - nowMs <= JOIN_WINDOW_MS;

  json.status = lifecycleStatus;
  json.lifecycleStatus = lifecycleStatus;
  json.isUpcoming = lifecycleStatus === 'upcoming';
  json.isOngoing = lifecycleStatus === 'ongoing';
  json.isPast = lifecycleStatus === 'past';

  const requiresSlot = isPlacementSlotRequired(json);
  json.requiresSlotBooking = requiresSlot;
  json.isPlacementWorkshop = Boolean(json.isPlacementWorkshop);
  json.showInPlacementTab = Boolean(json.showInPlacementTab);
  json.slotBooked = Boolean(slotState?.booked);
  json.slotBookedAt = slotState?.bookedAt || null;

  const hasEventAccess = accessState ? Boolean(accessState.hasAccess) : true;
  json.isRestricted = Boolean(accessState?.isRestricted);
  json.hasAccess = hasEventAccess;
  json.isManuallyApproved = Boolean(accessState?.isManuallyApproved);
  json.requiresUpgrade = Boolean(accessState?.requiresUpgrade && !hasEventAccess);
  json.isPromoTarget = Boolean(accessState?.isPromoTarget && !hasEventAccess);
  if (accessState?.currentPackageName) {
    json.currentPackageName = accessState.currentPackageName;
  }

  const slotGatePassed =
    !requiresSlot ||
    Boolean(accessState?.isManuallyApproved) ||
    Boolean(slotState?.booked && slotState?.eligible !== false);

  if (!hasEventAccess || !slotGatePassed) {
    // Hard privacy guarantee: never expose private join link to unauthorized or unbooked learners.
    delete json.joinUrl;
    delete json.joinUrlAvailableAt;
    json.joinAvailable = false;
    json.joinExpired = false;
  } else if (lifecycleStatus === 'past') {
    delete json.joinUrl;
    delete json.joinUrlAvailableAt;
    json.joinAvailable = false;
    json.joinExpired = true;
  } else if (!withinWindow) {
    delete json.joinUrl;
    json.joinUrlAvailableAt = new Date(startsAt - JOIN_WINDOW_MS);
    json.joinAvailable = false;
    json.joinExpired = false;
  } else {
    json.joinAvailable = lifecycleStatus === 'ongoing' && Boolean(json.joinUrl);
    json.joinExpired = false;
  }

  if (!json.mode) {
    const loc = String(json.location || '').toLowerCase();
    if (loc.includes('hybrid')) json.mode = 'hybrid';
    else if (loc.includes('offline') || loc.includes('campus') || loc.includes('hall') || loc.includes('office')) {
      json.mode = 'offline';
    } else {
      json.mode = 'online';
    }
  }

  return json;
}

/**
 * Computes exact deduplicated and mutually disjoint recipient lists for Group A
 * (eligible + manually approved event announcement) and Group B (non-eligible access upgrade notice),
 * shared by both preview and actual notification dispatch.
 *
 * Guarantees:
 * - At most one email per learner/email address across all sections.
 * - Manually approved learners NEVER receive the "Access Required" upgrade email.
 * - When editing an existing published event (`isUpdate: true` without `forceResend`),
 *   ONLY newly added learners are emailed.
 */
function computeEventDispatchPlan(
  audience,
  {
    isUpdate = false,
    existingNotifiedIds = [],
    existingNotifiedEmails = [],
    existingPromoNotifiedIds = [],
    existingPromoNotifiedEmails = [],
    forceResend = false,
  } = {}
) {
  const rawLearners = Array.isArray(audience?.learners) ? audience.learners : [];
  const seen = new Set();
  const seenEligibleEmails = new Set();
  const dedupedLearners = [];
  for (const u of rawLearners) {
    const sid = String(u?._id || u?.studentId || '');
    const em = String(u?.email || '').trim().toLowerCase();
    if (!sid || seen.has(sid) || (em && seenEligibleEmails.has(em))) continue;
    seen.add(sid);
    if (em) seenEligibleEmails.add(em);
    dedupedLearners.push(u);
  }

  const alreadyNotifiedSet = new Set((existingNotifiedIds || []).map(String));
  const alreadyNotifiedEmailSet = new Set(
    (existingNotifiedEmails || []).map((e) => String(e || '').trim().toLowerCase()).filter(Boolean)
  );
  const targetLearners =
    isUpdate && !forceResend
      ? dedupedLearners.filter((u) => {
          const sid = String(u._id || u.studentId || '');
          const em = String(u?.email || '').trim().toLowerCase();
          return !alreadyNotifiedSet.has(sid) && !(em && alreadyNotifiedEmailSet.has(em));
        })
      : dedupedLearners;

  const allEligibleIdSet = new Set(dedupedLearners.map((u) => String(u._id || u.studentId || '')));
  const allEligibleEmailSet = new Set(
    dedupedLearners.map((u) => String(u?.email || '').trim().toLowerCase()).filter(Boolean)
  );

  const alreadyPromoNotifiedSet = new Set((existingPromoNotifiedIds || []).map(String));
  const alreadyPromoNotifiedEmailSet = new Set(
    (existingPromoNotifiedEmails || []).map((e) => String(e || '').trim().toLowerCase()).filter(Boolean)
  );
  const rawPromoLearners = Array.isArray(audience?.promoLearners) ? audience.promoLearners : [];
  const seenPromo = new Set();
  const seenPromoEmails = new Set();
  const targetPromoLearners = [];

  for (const u of rawPromoLearners) {
    const sid = String(u?._id || u?.studentId || '');
    const em = String(u?.email || '').trim().toLowerCase();
    if (!sid || seenPromo.has(sid) || allEligibleIdSet.has(sid) || alreadyNotifiedSet.has(sid)) continue;
    if (em && (allEligibleEmailSet.has(em) || alreadyNotifiedEmailSet.has(em) || seenPromoEmails.has(em))) continue;
    seenPromo.add(sid);
    if (em) seenPromoEmails.add(em);
    if (isUpdate && !forceResend && (alreadyPromoNotifiedSet.has(sid) || (em && alreadyPromoNotifiedEmailSet.has(em)))) {
      continue;
    }
    targetPromoLearners.push(u);
  }

  const promoEmailRecipients = targetPromoLearners.filter((u) => {
    const em = String(u?.email || '').trim().toLowerCase();
    return em && !allEligibleEmailSet.has(em) && !alreadyNotifiedEmailSet.has(em);
  });

  return {
    dedupedLearners,
    targetLearners,
    targetPromoLearners,
    promoEmailRecipients,
    alreadyNotifiedSet,
    alreadyNotifiedEmailSet,
    alreadyPromoNotifiedSet,
    alreadyPromoNotifiedEmailSet,
    allEligibleIdSet,
    allEligibleEmailSet,
  };
}

/**
 * Merges incoming manual approval studentIds with an event's existing approvals.
 * Preserves original approver/timestamp for unchanged approvals and records
 * server-side approver metadata + audit history for newly approved / revoked learners.
 */
function mergeManualApprovals({
  incomingList = [],
  existingList = [],
  actorUser,
  eligibilityMap = new Map(),
  now = new Date(),
}) {
  const existingMap = getActiveManualApprovalMap(existingList);
  const incomingIds = extractManualApprovedStudentIds(incomingList);
  const incomingSet = new Set(incomingIds);

  const actorId = actorUser?._id;
  const actorName = String(actorUser?.name || '');
  const actorEmail = String(actorUser?.email || '');

  const nextList = [];
  const historyEntries = [];
  const newlyApprovedIds = [];
  const revokedIds = [];

  for (const sid of incomingIds) {
    const prev = existingMap.get(sid);
    if (prev && prev.approvedBy) {
      nextList.push({
        studentId: prev.studentId,
        approvedBy: prev.approvedBy,
        approvedByName: prev.approvedByName || '',
        approvedByEmail: prev.approvedByEmail || '',
        approvedAt: prev.approvedAt || now,
        wasEligibleAtApproval: Boolean(prev.wasEligibleAtApproval),
      });
    } else {
      const wasEligible = Boolean(eligibilityMap.get(sid));
      nextList.push({
        studentId: sid,
        approvedBy: actorId,
        approvedByName: actorName,
        approvedByEmail: actorEmail,
        approvedAt: now,
        wasEligibleAtApproval: wasEligible,
      });
      newlyApprovedIds.push(sid);
      historyEntries.push({
        studentId: sid,
        action: 'approved',
        actorId,
        actorName,
        actorEmail,
        wasEligible,
        actedAt: now,
      });
    }
  }

  for (const [sid, prev] of existingMap.entries()) {
    if (!incomingSet.has(sid)) {
      revokedIds.push(sid);
      historyEntries.push({
        studentId: sid,
        action: 'revoked',
        actorId,
        actorName,
        actorEmail,
        wasEligible: Boolean(prev.wasEligibleAtApproval),
        actedAt: now,
      });
    }
  }

  return {
    nextList,
    historyEntries,
    newlyApprovedIds,
    revokedIds,
  };
}

/**
 * Sends two completely separate notifications & emails:
 * - Group A (eligible event audience): actual event notification + announcement email.
 * - Group B (admin-selected non-eligible batches): Access Required upgrade notice + email,
 *   never exposing the private meeting link and never sent to any Group A eligible learner.
 */
async function sendEventNotification(
  event,
  audience,
  {
    isUpdate = false,
    existingNotifiedIds = [],
    existingNotifiedEmails = [],
    existingPromoNotifiedIds = [],
    existingPromoNotifiedEmails = [],
    forceResend = false,
    detailsChanged = true,
  } = {}
) {
  try {
    const plan = computeEventDispatchPlan(audience, {
      isUpdate,
      existingNotifiedIds,
      existingNotifiedEmails,
      existingPromoNotifiedIds,
      existingPromoNotifiedEmails,
      forceResend,
    });

    const {
      targetLearners,
      targetPromoLearners,
      promoEmailRecipients,
      alreadyNotifiedSet,
      alreadyPromoNotifiedSet,
      allEligibleIdSet,
      allEligibleEmailSet,
    } = plan;

    if (!targetLearners.length && !targetPromoLearners.length) {
      return {
        skippedDuplicate: true,
        audienceLabel: audience?.audienceLabel || 'All eligible learners',
        promoAudienceLabel: audience?.promoAudienceLabel || '',
        targetedCount: 0,
        inAppSent: 0,
        emailSent: 0,
        emailFailed: 0,
        promoTargetedCount: 0,
        promoInAppSent: 0,
        promoEmailSent: 0,
        promoEmailFailed: 0,
      };
    }

    const recipients = targetLearners.map((u) => u._id);
    const promoRecipients = targetPromoLearners.map((u) => u._id);

    const starts = new Date(event.startsAt);
    const dateStr = starts.toLocaleDateString('en-IN', {
      timeZone: APP_TIMEZONE,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    const startTimeStr = starts.toLocaleTimeString('en-IN', {
      timeZone: APP_TIMEZONE,
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
    const endTimeStr = event.endsAt
      ? new Date(event.endsAt).toLocaleTimeString('en-IN', {
          timeZone: APP_TIMEZONE,
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        })
      : '';
    const timeSpan = endTimeStr ? `${startTimeStr} – ${endTimeStr}` : startTimeStr;
    const modeLabel = event.mode ? `[${event.mode.toUpperCase()}]` : '';
    const locInfo = event.location ? ` · ${event.location}` : '';
    const batchTag = event.targetBatchName ? ` (${event.targetBatchName})` : '';

    const promoMessage = [...UPGRADE_EMAIL_PARAGRAPHS, '', ...UPGRADE_EMAIL_SIGNOFF].join('\n');

    const [inAppDocs, emailSummary, promoInAppDocs, promoEmailSummary] = await Promise.all([
      recipients.length
        ? notifyUsers(
            recipients,
            {
              type: 'event',
              title: `${isUpdate && detailsChanged ? 'Updated Event' : 'New Event'}: ${event.title}${batchTag}`,
              message: `${modeLabel} ${dateStr} at ${timeSpan}${locInfo}. ${event.summary || 'Click to view event details.'}`,
              courseId: event.courseId?._id || event.courseId || undefined,
              link: `/events?id=${event._id}`,
              meta: {
                eventId: event._id,
                actionLabel: 'Join Event',
                actionTo: `/events?id=${event._id}`,
              },
            },
            { setting: 'learner.newEvent', emailCopy: false }
          )
        : Promise.resolve([]),
      recipients.length
        ? sendEventAnnouncementEmails(event, targetLearners, {
            audienceLabel: audience?.audienceLabel || '',
          })
        : Promise.resolve({ sent: 0, failed: 0, error: '' }),
      promoRecipients.length
        ? notifyUsers(
            promoRecipients,
            {
              type: 'package_upgrade',
              title: UPGRADE_EMAIL_SUBJECT,
              message: promoMessage,
              link: '/courses?tab=packages',
              meta: {
                isEventPromo: true,
                eventId: event._id,
                actionLabel: 'View Packages',
                actionTo: '/courses?tab=packages',
                courseOrPackageName: audience?.promoAudienceLabel || '',
              },
            },
            { setting: 'learner.newEvent', emailCopy: false }
          )
        : Promise.resolve([]),
      promoEmailRecipients.length
        ? sendEventUpgradeEmails(promoEmailRecipients, { excludedEmails: allEligibleEmailSet })
        : Promise.resolve({ sent: 0, failed: 0, error: '' }),
    ]);

    const mergedNotified = Array.from(
      new Set([...alreadyNotifiedSet, ...recipients.map((id) => String(id))])
    );
    const mergedPromoNotified = Array.from(
      new Set([...alreadyPromoNotifiedSet, ...promoRecipients.map((id) => String(id))].filter((id) => !allEligibleIdSet.has(id)))
    );

    const existingEvent = isUpdate ? await Event.findById(event._id).select('notificationDelivery').lean() : null;
    const prevAnnouncementLogs = Array.isArray(existingEvent?.notificationDelivery?.announcementLogs)
      ? existingEvent.notificationDelivery.announcementLogs
      : [];
    const prevUpgradeLogs = Array.isArray(existingEvent?.notificationDelivery?.upgradeLogs)
      ? existingEvent.notificationDelivery.upgradeLogs
      : [];

    const mergeLogs = (prevLogs, nextLogs) => {
      const byKey = new Map();
      for (const row of prevLogs) {
        const key = String(row.studentId || row.email || '');
        if (key) byKey.set(key, row);
      }
      for (const row of nextLogs) {
        const key = String(row.studentId || row.email || '');
        if (key) byKey.set(key, row);
      }
      return Array.from(byKey.values());
    };

    const deliveryRecord = {
      lastSentAt: new Date(),
      audienceLabel: audience?.audienceLabel || 'All eligible learners',
      targetedCount: recipients.length,
      inAppSent: Array.isArray(inAppDocs) ? inAppDocs.length : 0,
      emailSent: Number(emailSummary?.sent || 0),
      emailFailed: Number(emailSummary?.failed || 0),
      emailError: emailSummary?.error || '',
      notifiedUserIds: mergedNotified,
      announcementLogs: mergeLogs(prevAnnouncementLogs, emailSummary?.deliveryLogs || []),
      promoAudienceLabel: audience?.promoAudienceLabel || '',
      promoTargetedCount: promoRecipients.length,
      promoInAppSent: Array.isArray(promoInAppDocs) ? promoInAppDocs.length : 0,
      promoEmailSent: Number(promoEmailSummary?.sent || 0),
      promoEmailFailed: Number(promoEmailSummary?.failed || 0),
      promoEmailError: promoEmailSummary?.error || '',
      promoNotifiedUserIds: mergedPromoNotified,
      upgradeLogs: mergeLogs(prevUpgradeLogs, promoEmailSummary?.deliveryLogs || []),
    };

    await Event.updateOne({ _id: event._id }, { $set: { notificationDelivery: deliveryRecord } });
    event.notificationDelivery = deliveryRecord;

    return {
      skippedDuplicate: false,
      audienceLabel: deliveryRecord.audienceLabel,
      targetedCount: deliveryRecord.targetedCount,
      inAppSent: deliveryRecord.inAppSent,
      emailSent: deliveryRecord.emailSent,
      emailFailed: deliveryRecord.emailFailed,
      emailError: deliveryRecord.emailError,
      notConfigured: Boolean(emailSummary?.notConfigured || promoEmailSummary?.notConfigured),
      promoAudienceLabel: deliveryRecord.promoAudienceLabel,
      promoTargetedCount: deliveryRecord.promoTargetedCount,
      promoInAppSent: deliveryRecord.promoInAppSent,
      promoEmailSent: deliveryRecord.promoEmailSent,
      promoEmailFailed: deliveryRecord.promoEmailFailed,
      promoEmailError: deliveryRecord.promoEmailError,
    };
  } catch (err) {
    console.error('[EventNotification] Error notifying learners:', err.message);
    return {
      skippedDuplicate: false,
      targetedCount: 0,
      inAppSent: 0,
      emailSent: 0,
      emailFailed: 0,
      promoTargetedCount: 0,
      promoInAppSent: 0,
      promoEmailSent: 0,
      promoEmailFailed: 0,
      error: err.message,
    };
  }
}

/**
 * GET /api/events?scope=upcoming|ongoing|past|placement|all&type=&search=
 * Public: the events list is part of the marketing surface.
 */
async function listEvents(req, res, next) {
  try {
    await ensurePlacementWorkshopEvent();
    const scope = String(req.query.scope || 'upcoming').toLowerCase();
    const typeFilter = req.query.type ? String(req.query.type).toLowerCase() : '';
    const search = req.query.search ? String(req.query.search).trim() : '';
    const now = new Date();

    const filter = { published: true };
    let sort = { startsAt: 1 };

    if (scope === 'upcoming') {
      filter.startsAt = { $gt: now };
    } else if (scope === 'ongoing') {
      filter.startsAt = { $lte: now };
      filter.endsAt = { $gt: now };
    } else if (scope === 'past') {
      filter.$or = [
        { endsAt: { $lte: now } },
        { endsAt: null, startsAt: { $lte: now } },
        { endsAt: { $exists: false }, startsAt: { $lte: now } },
      ];
      sort = { startsAt: -1 };
    } else if (scope === 'placement') {
      filter.$or = [{ type: 'placement' }, { isPlacementWorkshop: true }, { showInPlacementTab: true }];
      sort = { startsAt: 1 };
    } else if (scope === 'all') {
      sort = { startsAt: 1 };
    }

    if (typeFilter && ALLOWED_EVENT_TYPES.includes(typeFilter)) {
      filter.type = typeFilter;
    }

    if (search) {
      const pattern = new RegExp(escapeRegex(search), 'i');
      filter.$and = (filter.$and || []).concat([
        { $or: [{ title: pattern }, { summary: pattern }, { host: pattern }, { location: pattern }] },
      ]);
    }

    const events = await Event.find(filter)
      .populate('courseId', 'title slug')
      .populate('packageId', 'name identifier tier')
      .populate('packageIds', 'name identifier tier')
      .populate('promoPackageIds', 'name identifier tier')
      .sort(sort)
      .limit(100);

    const slotEventIds = events
      .filter((e) => isPlacementSlotRequired(e))
      .map((e) => e._id);

    const [accessMap, bookedSet] = await Promise.all([
      evaluateUserEventsAccess(req.user, events),
      req.user && req.user.role !== 'admin' && slotEventIds.length > 0
        ? getBookedEventIdSetForUser(req.user._id, slotEventIds)
        : Promise.resolve(new Set()),
    ]);

    let taskProgress = null;
    if (req.user && req.user.role !== 'admin' && bookedSet.size > 0) {
      taskProgress = await evaluatePlacementTaskProgress(req.user._id);
    }

    res.json(
      events.map((event) => {
        const eid = String(event._id);
        const slotState =
          req.user?.role === 'admin'
            ? { booked: true, eligible: true }
            : bookedSet.has(eid)
              ? { booked: true, eligible: Boolean(taskProgress?.allTasksSubmitted) }
              : null;
        return forStudent(event, now, accessMap.get(eid), slotState);
      })
    );
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/events/announcement
 * Returns the newest published upcoming or ongoing event visible to this learner
 * (either eligible for event access or targeted for informational upgrade prompt),
 * stripping meeting links for non-eligible learners.
 */
async function getLatestAnnouncement(req, res, next) {
  try {
    const now = new Date();
    const candidates = await Event.find({
      published: true,
      $or: [
        { startsAt: { $gt: now } },
        { startsAt: { $lte: now }, endsAt: { $gt: now } },
      ],
    })
      .populate('courseId', 'title slug')
      .populate('packageId', 'name identifier tier')
      .populate('packageIds', 'name identifier tier')
      .populate('promoPackageIds', 'name identifier tier')
      .sort({ createdAt: -1, startsAt: 1 })
      .limit(15);

    if (!candidates.length) return res.json({ event: null });

    const accessMap = await evaluateUserEventsAccess(req.user, candidates);
    const picked = candidates.find((ev) => {
      const acc = accessMap.get(String(ev._id));
      return acc?.hasAccess || acc?.isPromoTarget;
    });

    if (!picked) return res.json({ event: null });
    res.json({ event: forStudent(picked, now, accessMap.get(String(picked._id))) });
  } catch (err) {
    next(err);
  }
}

/** GET /api/events/:id */
async function getEvent(req, res, next) {
  try {
    const event = await Event.findById(req.params.id)
      .populate('courseId', 'title slug')
      .populate('packageId', 'name identifier tier')
      .populate('packageIds', 'name identifier tier')
      .populate('promoPackageIds', 'name identifier tier');
    if (!event || !event.published) return res.status(404).json({ error: 'Event not found' });

    const [accessMap, slotState] = await Promise.all([
      evaluateUserEventsAccess(req.user, [event]),
      isPlacementSlotRequired(event) && req.user && req.user.role !== 'admin'
        ? getWorkshopSlotStatus(event._id, req.user._id).then((st) => ({
            booked: st.booked,
            bookedAt: st.bookedAt,
            eligible: Boolean(st.taskProgress?.allTasksSubmitted),
          }))
        : Promise.resolve(req.user?.role === 'admin' ? { booked: true, eligible: true } : null),
    ]);

    res.json(forStudent(event, new Date(), accessMap.get(String(event._id)), slotState));
  } catch (err) {
    next(err);
  }
}

/**
 * POST / GET /api/events/:id/join (authenticated)
 * Validates actual backend package/course entitlement AND confirmed placement slot + task completion
 * (for placement workshops) before returning the private join link.
 */
async function joinEvent(req, res, next) {
  try {
    const event = await Event.findById(req.params.id)
      .populate('courseId', 'title slug')
      .populate('packageId', 'name identifier tier')
      .populate('packageIds', 'name identifier tier')
      .populate('promoPackageIds', 'name identifier tier');
    if (!event || !event.published) return res.status(404).json({ error: 'Event not found' });

    const accessMap = await evaluateUserEventsAccess(req.user, [event]);
    const accessState = accessMap.get(String(event._id));
    if (!accessState?.hasAccess) {
      return res.status(403).json({
        error: 'You do not have access to this live event. Please contact our team on Monday to upgrade your plan and get access to upcoming events.',
        code: 'EVENT_ACCESS_DENIED',
        requiresUpgrade: true,
      });
    }

    if (isPlacementSlotRequired(event) && req.user?.role !== 'admin' && !accessState?.isManuallyApproved) {
      const slotStatus = await getWorkshopSlotStatus(event._id, req.user._id);
      if (!slotStatus.taskProgress.hasAllocatedTasks) {
        return res.status(403).json({
          error: 'No mentor tasks have been allocated yet. Contact your mentor.',
          code: 'NO_TASKS_ALLOCATED',
        });
      }
      if (!slotStatus.taskProgress.allTasksSubmitted) {
        return res.status(403).json({
          error: 'Complete all allocated SQL, Python, and Data Science tasks in LMS Tasks before attending this placement drive.',
          code: 'TASKS_PENDING',
        });
      }
      if (!slotStatus.booked) {
        return res.status(403).json({
          error: 'Please book your placement slot before joining the drive.',
          code: 'SLOT_BOOKING_REQUIRED',
        });
      }
    }

    const now = new Date();
    const lifecycleStatus = computeEventLifecycle(event, now);
    if (lifecycleStatus === 'past') {
      return res.status(400).json({ error: 'This session has already ended.', code: 'EVENT_ENDED' });
    }
    const withinWindow = new Date(event.startsAt).getTime() - now.getTime() <= JOIN_WINDOW_MS;
    if (lifecycleStatus !== 'ongoing' && !withinWindow) {
      return res.status(400).json({
        error: 'The joining link is not open yet.',
        code: 'EVENT_NOT_LIVE',
      });
    }
    if (!event.joinUrl) {
      return res.status(404).json({ error: 'Joining link is not configured for this event.' });
    }

    res.json({
      joinUrl: event.joinUrl,
      title: event.title,
      lifecycleStatus,
    });
  } catch (err) {
    next(err);
  }
}

/** GET /api/events/:id/placement-slot (authenticated) */
async function getPlacementSlot(req, res, next) {
  try {
    const event = await Event.findById(req.params.id).lean();
    if (!event || !event.published) return res.status(404).json({ error: 'Event not found' });

    const accessMap = await evaluateUserEventsAccess(req.user, [event]);
    const accessState = accessMap.get(String(event._id));
    if (!accessState?.hasAccess) {
      return res.status(403).json({
        error: 'Your current package does not include access to this placement drive.',
        code: 'EVENT_ACCESS_DENIED',
        requiresUpgrade: true,
      });
    }

    const status = await getWorkshopSlotStatus(event._id, req.user._id);
    res.json(status);
  } catch (err) {
    next(err);
  }
}

/** POST /api/events/:id/placement-slot (authenticated) */
async function bookPlacementSlot(req, res, next) {
  try {
    const event = await Event.findById(req.params.id).lean();
    if (!event || !event.published) return res.status(404).json({ error: 'Event not found' });
    if (!isPlacementSlotRequired(event)) {
      return res.status(400).json({ error: 'This event does not require placement slot booking.' });
    }

    const accessMap = await evaluateUserEventsAccess(req.user, [event]);
    const accessState = accessMap.get(String(event._id));
    if (!accessState?.hasAccess) {
      return res.status(403).json({
        error: 'Your current package does not include access to this placement drive.',
        code: 'EVENT_ACCESS_DENIED',
        requiresUpgrade: true,
      });
    }

    const booking = await bookWorkshopSlot(event._id, req.user._id);
    res.json(booking);
  } catch (err) {
    if (err.status === 403 && err.code) {
      return res.status(403).json({
        error: err.message,
        code: err.code,
        taskProgress: err.taskProgress || null,
      });
    }
    next(err);
  }
}

/* ---------------------------------------------------------------- admin */

/**
 * POST /api/admin/events/preview-notifications
 * Dry-run preview of recipient counts and exact rendered email templates for
 * both Group A (eligible event announcement) and Group B (access upgrade notice).
 */
async function previewEventNotifications(req, res, next) {
  try {
    const body = req.body || {};
    const fields = buildFields(body);
    const existingId = body.eventId ? String(body.eventId).trim() : '';
    const existing = existingId ? await Event.findById(existingId).lean() : null;

    const batchExplicitlyProvided =
      fields.packageIds !== undefined ||
      fields.targetBatches !== undefined ||
      fields.packageId !== undefined ||
      fields.targetBatch !== undefined;

    const promoBatchExplicitlyProvided =
      fields.promoPackageIds !== undefined || fields.promoBatches !== undefined;

    const manualExplicitlyProvided = body.manuallyApprovedLearners !== undefined;
    const effectiveAudienceMode =
      fields.audienceMode !== undefined
        ? fields.audienceMode
        : existing?.audienceMode || undefined;
    const effectiveManualApprovals = manualExplicitlyProvided
      ? body.manuallyApprovedLearners
      : existing?.manuallyApprovedLearners || [];

    const audience = await resolveEventRecipients({
      audienceMode: effectiveAudienceMode,
      packageIds: batchExplicitlyProvided ? fields.packageIds || [] : existing?.packageIds || [],
      targetBatches: batchExplicitlyProvided ? fields.targetBatches || [] : existing?.targetBatches || [],
      packageId: batchExplicitlyProvided ? fields.packageId || null : existing?.packageId || null,
      targetBatch: batchExplicitlyProvided ? fields.targetBatch || '' : existing?.targetBatch || '',
      courseId: fields.courseId !== undefined ? fields.courseId : existing?.courseId || null,
      promoPackageIds: promoBatchExplicitlyProvided ? fields.promoPackageIds || [] : existing?.promoPackageIds || [],
      promoBatches: promoBatchExplicitlyProvided ? fields.promoBatches || [] : existing?.promoBatches || [],
      manuallyApprovedLearners: effectiveManualApprovals,
    });

    const willPublish = fields.published !== undefined ? Boolean(fields.published) : existing ? existing.published !== false : true;
    const willNotify =
      willPublish &&
      (existing
        ? body.notifyStudents === true || (!existing.published && body.notifyStudents !== false)
        : body.notifyStudents !== false);

    const isUpdate = Boolean(existing && existing.published);
    const existingNotifiedEmails = Array.isArray(existing?.notificationDelivery?.announcementLogs)
      ? existing.notificationDelivery.announcementLogs.map((l) => l?.email).filter(Boolean)
      : [];
    const existingPromoNotifiedEmails = Array.isArray(existing?.notificationDelivery?.upgradeLogs)
      ? existing.notificationDelivery.upgradeLogs.map((l) => l?.email).filter(Boolean)
      : [];

    const plan = computeEventDispatchPlan(audience, {
      isUpdate,
      existingNotifiedIds: existing?.notificationDelivery?.notifiedUserIds || [],
      existingNotifiedEmails,
      existingPromoNotifiedIds: existing?.notificationDelivery?.promoNotifiedUserIds || [],
      existingPromoNotifiedEmails,
      forceResend: Boolean(body.forceResend),
    });

    const [notificationsEnabled, settings] = await Promise.all([
      settingsService.isNotificationEnabled('learner', 'newEvent'),
      settingsService.get(),
    ]);

    const platformName = settings.general?.platformName || 'Analytics Avenue LMS';
    const previewEvent = {
      _id: existing?._id || 'preview',
      title: fields.title || existing?.title || 'Upcoming LMS Event',
      type: fields.type || existing?.type || 'webinar',
      mode: fields.mode || existing?.mode || 'online',
      startsAt: fields.startsAt || existing?.startsAt || new Date(Date.now() + 48 * 3600 * 1000),
      endsAt: fields.endsAt !== undefined ? fields.endsAt : existing?.endsAt || null,
      location: fields.location !== undefined ? fields.location : existing?.location || 'Online',
      joinUrl: fields.joinUrl !== undefined ? fields.joinUrl : existing?.joinUrl || '',
      host: fields.host !== undefined ? fields.host : existing?.host || '',
      summary: fields.summary !== undefined ? fields.summary : existing?.summary || '',
      descriptionHtml:
        fields.descriptionHtml !== undefined ? fields.descriptionHtml : existing?.descriptionHtml || '',
    };

    const eligibleEmailPreview = buildEventEmail({
      to: 'eligible-student@example.com',
      name: 'Eligible Student',
      platformName,
      event: previewEvent,
      audienceLabel: audience.audienceLabel,
      link: `${appUrl()}/events${existing?._id ? `?id=${existing._id}` : ''}`,
    });

    const upgradeEmailPreview = buildEventUpgradeEmail({
      to: 'student@example.com',
    });

    const plannedAnnouncementEmailCount =
      willNotify && notificationsEnabled ? countValidDispatchEmails(plan.targetLearners) : 0;
    const plannedUpgradeEmailCount =
      willNotify && notificationsEnabled
        ? countValidDispatchEmails(plan.promoEmailRecipients, { excludedEmails: plan.allEligibleEmailSet })
        : 0;

    const existingDelivery = existing?.notificationDelivery || null;
    const hasSentBefore = Boolean(existingDelivery?.lastSentAt);
    const sentAnnouncementEmailCount = Number(existingDelivery?.emailSent || 0);
    const sentUpgradeEmailCount = Number(existingDelivery?.promoEmailSent || 0);

    // Card display counts: for existing sent events not currently queuing a resend, show actual sent counts.
    const eventAnnouncementEmailCount =
      willNotify || !hasSentBefore ? plannedAnnouncementEmailCount : sentAnnouncementEmailCount;
    const upgradeNotificationEmailCount =
      willNotify || !hasSentBefore ? plannedUpgradeEmailCount : sentUpgradeEmailCount;

    const includeDetails = Boolean(body.includeDetails);
    let eligibleStudents;
    let nonEligibleStudents;
    let announcementDeliveryRecords;
    let upgradeDeliveryRecords;

    if (includeDetails) {
      const serializeStudent = (u) => ({
        studentId: String(u._id || u.studentId || ''),
        name: u.name || '—',
        email: u.email || '',
        packageName: u.packageName || 'No Package Assigned',
        enrollmentStatus: u.enrollmentStatus || 'Not Enrolled',
        paymentStatus: u.paymentStatus || 'Not Paid',
        accessStatus: u.accessStatus || '',
        ineligibilityReason: u.ineligibilityReason || '',
        isManuallyApproved: Boolean(u.isManuallyApproved),
        approvedByName: u.approvedByName || '',
        approvedAt: u.approvedAt || null,
        selectionSource: u.selectionSource || 'batch',
      });

      eligibleStudents = (audience.learners || []).map(serializeStudent);
      nonEligibleStudents = (audience.promoLearners || []).map(serializeStudent);

      const buildDeliveryRecords = async ({ storedLogs = [], notifiedIds = [], queuedLearners = [], sentAt = null, sentCount = 0 }) => {
        if (storedLogs.length > 0 && !willNotify) {
          return storedLogs.map((log) => ({
            studentId: String(log.studentId || ''),
            name: log.name || '—',
            email: log.email || '',
            status: log.status || 'sent',
            sentAt: log.sentAt || sentAt || null,
            error: log.error || '',
          }));
        }

        if (!willNotify && hasSentBefore && notifiedIds.length > 0) {
          const idStrings = notifiedIds.map(String);
          const users = await User.find({ _id: { $in: idStrings } }).select('_id name email').lean();
          const userMap = new Map(users.map((u) => [String(u._id), u]));
          const defaultStatus = sentCount > 0 ? 'sent' : 'logged';
          return idStrings.map((sid) => {
            const u = userMap.get(sid);
            return {
              studentId: sid,
              name: u?.name || '—',
              email: u?.email || '',
              status: defaultStatus,
              sentAt: sentAt || null,
              error: '',
            };
          });
        }

        // Deduplicate valid email addresses in exact dispatch order
        const seenEmails = new Set();
        const queuedRecords = [];
        for (const u of queuedLearners) {
          const email = String(u?.email || '').trim().toLowerCase();
          if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || seenEmails.has(email)) continue;
          seenEmails.add(email);
          queuedRecords.push({
            studentId: String(u._id),
            name: u.name || '—',
            email: u.email || email,
            status: notificationsEnabled && willNotify ? 'queued' : 'skipped',
            sentAt: null,
            error: !notificationsEnabled ? 'Email notifications disabled in settings' : '',
          });
        }
        return queuedRecords;
      };

      [announcementDeliveryRecords, upgradeDeliveryRecords] = await Promise.all([
        buildDeliveryRecords({
          storedLogs: existingDelivery?.announcementLogs || [],
          notifiedIds: existingDelivery?.notifiedUserIds || [],
          queuedLearners: plan.targetLearners,
          sentAt: existingDelivery?.lastSentAt || null,
          sentCount: sentAnnouncementEmailCount,
        }),
        buildDeliveryRecords({
          storedLogs: existingDelivery?.upgradeLogs || [],
          notifiedIds: existingDelivery?.promoNotifiedUserIds || [],
          queuedLearners: plan.promoEmailRecipients,
          sentAt: existingDelivery?.lastSentAt || null,
          sentCount: sentUpgradeEmailCount,
        }),
      ]);
    }

    res.json({
      audienceMode: audience.audienceMode || effectiveAudienceMode || 'all',
      eligibleCount: audience.recipientIds.length,
      eligibleByBatchCount: audience.eligibleByBatchCount ?? audience.recipientIds.length,
      manuallyApprovedCount: audience.manuallyApprovedCount ?? 0,
      manuallyApprovedOnlyCount: audience.manuallyApprovedOnlyCount ?? 0,
      upgradeNoticeCount: audience.upgradeNoticeCount ?? audience.promoRecipientIds.length,
      nonEligibleCount: audience.promoRecipientIds.length,
      totalUniqueRecipients:
        audience.totalUniqueRecipients ??
        audience.recipientIds.length + audience.promoRecipientIds.length,
      eventAnnouncementEmailCount,
      upgradeNotificationEmailCount,
      sentAnnouncementEmailCount,
      sentUpgradeEmailCount,
      plannedAnnouncementEmailCount,
      plannedUpgradeEmailCount,
      hasSentBefore,
      lastSentAt: existingDelivery?.lastSentAt || null,
      overlapExcludedCount: audience.overlapExcludedCount || 0,
      audienceLabel: audience.audienceLabel,
      promoAudienceLabel: audience.promoAudienceLabel,
      notificationsEnabled,
      willNotify,
      isUpdate,
      ...(includeDetails
        ? {
            eligibleStudents,
            nonEligibleStudents,
            announcementDeliveryRecords,
            upgradeDeliveryRecords,
          }
        : {}),
      previews: {
        eligibleEmail: {
          subject: eligibleEmailPreview.subject,
          text: eligibleEmailPreview.text,
          html: eligibleEmailPreview.html,
          includesJoinUrl: eligibleEmailPreview.includesJoinUrl,
          joinStatusNote: eligibleEmailPreview.joinStatusNote,
        },
        upgradeEmail: {
          subject: upgradeEmailPreview.subject,
          text: upgradeEmailPreview.text,
          html: upgradeEmailPreview.html,
        },
      },
    });
  } catch (err) {
    next(err);
  }
}

function hasEventDetailsChanged(existing, fields) {
  const prevBatchesKey = (
    Array.isArray(existing.targetBatches) && existing.targetBatches.length > 0
      ? existing.targetBatches
      : existing.targetBatch
        ? [existing.targetBatch]
        : []
  )
    .slice()
    .sort()
    .join(',');
  const nextBatchesKey = (
    fields.targetBatches !== undefined
      ? fields.targetBatches
      : Array.isArray(existing.targetBatches) && existing.targetBatches.length > 0
        ? existing.targetBatches
        : existing.targetBatch
          ? [existing.targetBatch]
          : []
  )
    .slice()
    .sort()
    .join(',');

  return (
    (fields.title !== undefined && fields.title !== existing.title) ||
    (fields.startsAt !== undefined && new Date(fields.startsAt).getTime() !== new Date(existing.startsAt).getTime()) ||
    (fields.endsAt !== undefined &&
      (fields.endsAt ? new Date(fields.endsAt).getTime() : null) !==
        (existing.endsAt ? new Date(existing.endsAt).getTime() : null)) ||
    (fields.location !== undefined && fields.location !== existing.location) ||
    (fields.joinUrl !== undefined && fields.joinUrl !== existing.joinUrl) ||
    (fields.mode !== undefined && fields.mode !== existing.mode) ||
    (fields.summary !== undefined && fields.summary !== existing.summary) ||
    (fields.descriptionHtml !== undefined && fields.descriptionHtml !== existing.descriptionHtml) ||
    (fields.audienceMode !== undefined && fields.audienceMode !== (existing.audienceMode || 'all')) ||
    prevBatchesKey !== nextBatchesKey ||
    (fields.courseId !== undefined && String(fields.courseId || '') !== String(existing.courseId || ''))
  );
}

/** POST/GET /api/admin/events/learners — searchable, filterable learner list for Section C manual selection. */
async function listEventSelectionLearners(req, res, next) {
  try {
    const source = req.method === 'GET' ? req.query || {} : req.body || {};
    const fields = buildFields(source);
    const existingId = source.eventId ? String(source.eventId).trim() : '';
    const existing = existingId ? await Event.findById(existingId).lean() : null;

    const batchExplicitlyProvided =
      fields.packageIds !== undefined ||
      fields.targetBatches !== undefined ||
      fields.packageId !== undefined ||
      fields.targetBatch !== undefined;

    const promoBatchExplicitlyProvided =
      fields.promoPackageIds !== undefined || fields.promoBatches !== undefined;

    const manualExplicitlyProvided = source.manuallyApprovedLearners !== undefined;

    const effectiveAudienceMode =
      fields.audienceMode !== undefined
        ? fields.audienceMode
        : existing?.audienceMode || undefined;

    const result = await listManualSelectionLearners({
      audienceMode: effectiveAudienceMode,
      packageIds: batchExplicitlyProvided ? fields.packageIds || [] : existing?.packageIds || [],
      targetBatches: batchExplicitlyProvided ? fields.targetBatches || [] : existing?.targetBatches || [],
      packageId: batchExplicitlyProvided ? fields.packageId || null : existing?.packageId || null,
      targetBatch: batchExplicitlyProvided ? fields.targetBatch || '' : existing?.targetBatch || '',
      courseId: fields.courseId !== undefined ? fields.courseId : existing?.courseId || null,
      promoPackageIds: promoBatchExplicitlyProvided ? fields.promoPackageIds || [] : existing?.promoPackageIds || [],
      promoBatches: promoBatchExplicitlyProvided ? fields.promoBatches || [] : existing?.promoBatches || [],
      manuallyApprovedLearners: manualExplicitlyProvided
        ? source.manuallyApprovedLearners
        : existing?.manuallyApprovedLearners || [],
      eligibilityTab: source.eligibilityTab || 'all',
      search: source.search || '',
      batchFilter: source.batchFilter || '',
      courseFilter: source.courseFilter || '',
      page: source.page || 1,
      pageSize: source.pageSize || 20,
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/admin/events/:id/approvals
 * Approves selected learners for THIS event only (without changing package, payment status, or LMS access).
 * Records who approved them and when, and optionally emails only newly approved learners.
 */
async function approveEventLearners(req, res, next) {
  try {
    const existing = await Event.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Event not found' });

    const studentIds = extractManualApprovedStudentIds(
      req.body?.studentIds || req.body?.manuallyApprovedLearners || []
    );
    if (studentIds.length === 0) {
      return res.status(400).json({ error: 'Select at least one learner to approve.' });
    }

    // Evaluate natural eligibility before merging so we record wasEligibleAtApproval accurately.
    const naturalAudience = await resolveEventRecipients({
      audienceMode: existing.audienceMode || undefined,
      packageIds: existing.packageIds || [],
      targetBatches: existing.targetBatches || [],
      packageId: existing.packageId || null,
      targetBatch: existing.targetBatch || '',
      courseId: existing.courseId || null,
      promoPackageIds: existing.promoPackageIds || [],
      promoBatches: existing.promoBatches || [],
      manuallyApprovedLearners: [],
    });
    const eligibilityMap = new Map(
      (naturalAudience.learners || []).map((u) => [String(u._id || u.studentId), true])
    );

    const existingIds = extractManualApprovedStudentIds(existing.manuallyApprovedLearners || []);
    const mergedIncoming = Array.from(new Set([...existingIds, ...studentIds]));
    const { nextList, historyEntries, newlyApprovedIds } = mergeManualApprovals({
      incomingList: mergedIncoming,
      existingList: existing.manuallyApprovedLearners || [],
      actorUser: req.user,
      eligibilityMap,
    });

    existing.manuallyApprovedLearners = nextList;
    existing.manualApprovalHistory = [...(existing.manualApprovalHistory || []), ...historyEntries];
    await existing.save();

    let notificationResult = null;
    const shouldNotify = Boolean(req.body?.notifyLearners) && existing.published !== false && newlyApprovedIds.length > 0;
    if (shouldNotify) {
      const updatedAudience = await resolveEventRecipients({
        audienceMode: existing.audienceMode || undefined,
        packageIds: existing.packageIds || [],
        targetBatches: existing.targetBatches || [],
        packageId: existing.packageId || null,
        targetBatch: existing.targetBatch || '',
        courseId: existing.courseId || null,
        promoPackageIds: existing.promoPackageIds || [],
        promoBatches: existing.promoBatches || [],
        manuallyApprovedLearners: existing.manuallyApprovedLearners,
      });

      const newlyApprovedSet = new Set(newlyApprovedIds.map(String));
      const onlyNewAudience = {
        ...updatedAudience,
        learners: (updatedAudience.learners || []).filter((u) =>
          newlyApprovedSet.has(String(u._id || u.studentId))
        ),
        recipientIds: (updatedAudience.learners || [])
          .filter((u) => newlyApprovedSet.has(String(u._id || u.studentId)))
          .map((u) => u._id),
        promoLearners: [],
        promoRecipientIds: [],
      };

      const existingNotifiedEmails = Array.isArray(existing.notificationDelivery?.announcementLogs)
        ? existing.notificationDelivery.announcementLogs.map((l) => l?.email).filter(Boolean)
        : [];
      notificationResult = await sendEventNotification(existing, onlyNewAudience, {
        isUpdate: true,
        existingNotifiedIds: existing.notificationDelivery?.notifiedUserIds || [],
        existingNotifiedEmails,
        existingPromoNotifiedIds: existing.notificationDelivery?.promoNotifiedUserIds || [],
        forceResend: false,
      });
    }

    await activity.log(req, {
      category: 'course',
      action: 'event.learners_approved',
      summary: `Manually approved ${newlyApprovedIds.length} learner(s) for event "${existing.title}"`,
      entityType: 'event',
      entityId: existing._id,
    });

    const populated = await Event.findById(existing._id)
      .populate('courseId', 'title slug')
      .populate('packageId', 'name identifier tier')
      .populate('packageIds', 'name identifier tier')
      .populate('promoPackageIds', 'name identifier tier');

    const json = populated.toJSON();
    json.lifecycleStatus = computeEventLifecycle(json);
    json.newlyApprovedIds = newlyApprovedIds;
    if (notificationResult) json.notificationResult = notificationResult;
    res.json(json);
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /api/admin/events/:id/approvals/:studentId
 * Revokes manual approval for THIS event only, removing joining link access immediately.
 * Does NOT alter the learner's package, payment status, or other LMS access.
 */
async function revokeEventLearnerApproval(req, res, next) {
  try {
    const existing = await Event.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Event not found' });

    const targetStudentId = String(req.params.studentId || '').trim();
    if (!targetStudentId) return res.status(400).json({ error: 'studentId is required' });

    const existingIds = extractManualApprovedStudentIds(existing.manuallyApprovedLearners || []);
    if (!existingIds.includes(targetStudentId)) {
      return res.status(404).json({ error: 'Manual approval record not found for this learner.' });
    }

    const remainingIds = existingIds.filter((sid) => sid !== targetStudentId);
    const { nextList, historyEntries } = mergeManualApprovals({
      incomingList: remainingIds,
      existingList: existing.manuallyApprovedLearners || [],
      actorUser: req.user,
    });

    existing.manuallyApprovedLearners = nextList;
    existing.manualApprovalHistory = [...(existing.manualApprovalHistory || []), ...historyEntries];
    await existing.save();

    await activity.log(req, {
      category: 'course',
      action: 'event.learner_approval_revoked',
      summary: `Revoked manual event approval for learner ${targetStudentId} on "${existing.title}"`,
      entityType: 'event',
      entityId: existing._id,
    });

    const populated = await Event.findById(existing._id)
      .populate('courseId', 'title slug')
      .populate('packageId', 'name identifier tier')
      .populate('packageIds', 'name identifier tier')
      .populate('promoPackageIds', 'name identifier tier');

    const json = populated.toJSON();
    json.lifecycleStatus = computeEventLifecycle(json);
    json.revokedStudentId = targetStudentId;
    res.json(json);
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/events/audiences — existing DB batches/packages for event targeting. */
async function getAudienceOptions(_req, res, next) {
  try {
    const result = await listEventAudiences();
    res.json(result);
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/events — includes drafts, full join links, target audience & lifecycle status. */
async function listAllEvents(_req, res, next) {
  try {
    const now = new Date();
    const events = await Event.find()
      .populate('courseId', 'title slug')
      .populate('packageId', 'name identifier tier')
      .populate('packageIds', 'name identifier tier')
      .populate('promoPackageIds', 'name identifier tier')
      .sort({ startsAt: -1 })
      .limit(200);
    res.json(
      events.map((event) => {
        const json = event.toJSON();
        json.lifecycleStatus = computeEventLifecycle(json, now);
        return json;
      })
    );
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/events */
async function createEvent(req, res, next) {
  try {
    const fields = buildFields(req.body);
    if (!fields.title) return res.status(400).json({ error: 'title is required' });
    if (!fields.startsAt) return res.status(400).json({ error: 'A valid start date/time is required' });
    if (fields.endsAt && fields.endsAt.getTime() <= fields.startsAt.getTime()) {
      return res.status(400).json({ error: 'End date/time must be after start date/time' });
    }

    const willPublish = fields.published !== false;
    const willNotify = willPublish && req.body?.notifyStudents !== false;

    const incomingManualApprovals = req.body?.manuallyApprovedLearners;
    const requestedAudienceMode = fields.audienceMode;

    const naturalAudience = await resolveEventRecipients({
      audienceMode: requestedAudienceMode,
      packageIds: fields.packageIds,
      targetBatches: fields.targetBatches,
      packageId: fields.packageId,
      targetBatch: fields.targetBatch,
      courseId: fields.courseId,
      promoPackageIds: fields.promoPackageIds,
      promoBatches: fields.promoBatches,
      manuallyApprovedLearners: [],
    });

    const eligibilityMap = new Map(
      (naturalAudience.learners || []).map((u) => [String(u._id || u.studentId), true])
    );
    const { nextList: stampedApprovals, historyEntries } = mergeManualApprovals({
      incomingList: incomingManualApprovals || [],
      existingList: [],
      actorUser: req.user,
      eligibilityMap,
    });

    const audience =
      stampedApprovals.length > 0
        ? await resolveEventRecipients({
            audienceMode: requestedAudienceMode,
            packageIds: fields.packageIds,
            targetBatches: fields.targetBatches,
            packageId: fields.packageId,
            targetBatch: fields.targetBatch,
            courseId: fields.courseId,
            promoPackageIds: fields.promoPackageIds,
            promoBatches: fields.promoBatches,
            manuallyApprovedLearners: stampedApprovals,
          })
        : naturalAudience;

    if (willNotify && audience.recipientIds.length === 0 && audience.promoRecipientIds.length === 0) {
      return res.status(400).json({
        error: `No eligible or manually approved learners found for "${audience.audienceLabel}". Adjust the audience target, approve learners in Section C, or uncheck "Notify students" before publishing.`,
        code: 'NO_ELIGIBLE_LEARNERS',
      });
    }

    fields.audienceMode = audience.audienceMode || requestedAudienceMode || 'all';
    const batchInfos = audience.batchInfos || [];
    fields.packageIds = batchInfos.map((b) => b.packageId);
    fields.targetBatches = batchInfos.map((b) => b.identifier);
    fields.targetBatchNames = batchInfos.map((b) => b.name);
    fields.packageId = batchInfos.length === 1 ? batchInfos[0].packageId : null;
    fields.targetBatch = batchInfos.length === 1 ? batchInfos[0].identifier : '';
    fields.targetBatchName = batchInfos.map((b) => b.name).join(', ');
    fields.courseId = audience.courseInfo ? audience.courseInfo._id : null;
    fields.manuallyApprovedLearners = stampedApprovals;
    fields.manualApprovalHistory = historyEntries;

    const promoBatchInfos = audience.promoBatchInfos || [];
    fields.promoPackageIds = promoBatchInfos.map((b) => b.packageId);
    fields.promoBatches = promoBatchInfos.map((b) => b.identifier);
    fields.promoBatchNames = promoBatchInfos.map((b) => b.name);

    const created = await Event.create({ ...fields, createdBy: req.user._id });
    const event = await Event.findById(created._id)
      .populate('courseId', 'title slug')
      .populate('packageId', 'name identifier tier')
      .populate('packageIds', 'name identifier tier')
      .populate('promoPackageIds', 'name identifier tier');

    let notificationResult = null;
    if (willNotify) {
      notificationResult = await sendEventNotification(event, audience, {
        isUpdate: false,
      });
    }

    await activity.log(req, {
      category: 'course',
      action: 'event.created',
      summary: `Created event "${event.title}"${event.published ? '' : ' (draft)'}${
        batchInfos.length || audience.courseInfo ? ` [${audience.audienceLabel}]` : ''
      }${promoBatchInfos.length ? ` (Upgrade notice: ${audience.promoAudienceLabel})` : ''}`,
      entityType: 'event',
      entityId: event._id,
    });

    const json = event.toJSON();
    json.lifecycleStatus = computeEventLifecycle(json);
    if (notificationResult) json.notificationResult = notificationResult;
    res.status(201).json(json);
  } catch (err) {
    next(err);
  }
}

/** PUT /api/admin/events/:id */
async function updateEvent(req, res, next) {
  try {
    const existing = await Event.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Event not found' });

    const wasPublished = existing.published;
    const fields = buildFields(req.body);
    const effectiveStartsAt = fields.startsAt || existing.startsAt;
    const effectiveEndsAt = fields.endsAt !== undefined ? fields.endsAt : existing.endsAt;
    if (effectiveEndsAt && effectiveStartsAt && new Date(effectiveEndsAt).getTime() <= new Date(effectiveStartsAt).getTime()) {
      return res.status(400).json({ error: 'End date/time must be after start date/time' });
    }

    const batchExplicitlyProvided =
      fields.packageIds !== undefined ||
      fields.targetBatches !== undefined ||
      fields.packageId !== undefined ||
      fields.targetBatch !== undefined;

    const promoBatchExplicitlyProvided =
      fields.promoPackageIds !== undefined || fields.promoBatches !== undefined;

    const effectiveAudienceMode =
      fields.audienceMode !== undefined ? fields.audienceMode : existing.audienceMode || undefined;
    const isExplicitNone = effectiveAudienceMode === 'none';

    const effectivePackageIds = isExplicitNone
      ? []
      : batchExplicitlyProvided
        ? fields.packageIds || []
        : existing.packageIds || [];
    const effectiveTargetBatches = isExplicitNone
      ? []
      : batchExplicitlyProvided
        ? fields.targetBatches || []
        : existing.targetBatches || [];
    const effectivePackageId = isExplicitNone
      ? null
      : batchExplicitlyProvided
        ? fields.packageId || null
        : existing.packageId;
    const effectiveTargetBatch = isExplicitNone
      ? ''
      : batchExplicitlyProvided
        ? fields.targetBatch || ''
        : existing.targetBatch;
    const effectivePromoPackageIds = promoBatchExplicitlyProvided
      ? fields.promoPackageIds || []
      : existing.promoPackageIds || [];
    const effectivePromoBatches = promoBatchExplicitlyProvided
      ? fields.promoBatches || []
      : existing.promoBatches || [];
    const effectiveCourseId = isExplicitNone
      ? null
      : fields.courseId !== undefined
        ? fields.courseId
        : existing.courseId;

    const manualExplicitlyProvided = req.body?.manuallyApprovedLearners !== undefined;

    const naturalAudience = await resolveEventRecipients({
      audienceMode: effectiveAudienceMode,
      packageIds: effectivePackageIds,
      targetBatches: effectiveTargetBatches,
      packageId: effectivePackageId,
      targetBatch: effectiveTargetBatch,
      courseId: effectiveCourseId,
      promoPackageIds: effectivePromoPackageIds,
      promoBatches: effectivePromoBatches,
      manuallyApprovedLearners: [],
    });

    let effectiveManualApprovals = existing.manuallyApprovedLearners || [];
    let historyAppend = [];
    if (manualExplicitlyProvided) {
      const eligibilityMap = new Map(
        (naturalAudience.learners || []).map((u) => [String(u._id || u.studentId), true])
      );
      const merged = mergeManualApprovals({
        incomingList: req.body.manuallyApprovedLearners,
        existingList: existing.manuallyApprovedLearners || [],
        actorUser: req.user,
        eligibilityMap,
      });
      effectiveManualApprovals = merged.nextList;
      historyAppend = merged.historyEntries;
      fields.manuallyApprovedLearners = effectiveManualApprovals;
      fields.manualApprovalHistory = [...(existing.manualApprovalHistory || []), ...historyAppend];
    }

    const audience =
      effectiveManualApprovals.length > 0
        ? await resolveEventRecipients({
            audienceMode: effectiveAudienceMode,
            packageIds: effectivePackageIds,
            targetBatches: effectiveTargetBatches,
            packageId: effectivePackageId,
            targetBatch: effectiveTargetBatch,
            courseId: effectiveCourseId,
            promoPackageIds: effectivePromoPackageIds,
            promoBatches: effectivePromoBatches,
            manuallyApprovedLearners: effectiveManualApprovals,
          })
        : naturalAudience;

    const nextPublished = fields.published !== undefined ? Boolean(fields.published) : wasPublished;
    const willNotify =
      nextPublished &&
      (req.body?.notifyStudents === true || (!wasPublished && req.body?.notifyStudents !== false));

    if (willNotify && audience.recipientIds.length === 0 && audience.promoRecipientIds.length === 0) {
      return res.status(400).json({
        error: `No eligible or manually approved learners found for "${audience.audienceLabel}". Adjust the audience target, approve learners in Section C, or uncheck "Notify students" before publishing.`,
        code: 'NO_ELIGIBLE_LEARNERS',
      });
    }

    fields.audienceMode = audience.audienceMode || effectiveAudienceMode || 'all';
    const batchInfos = audience.batchInfos || [];
    if (isExplicitNone || batchExplicitlyProvided || batchInfos.length > 0) {
      fields.packageIds = batchInfos.map((b) => b.packageId);
      fields.targetBatches = batchInfos.map((b) => b.identifier);
      fields.targetBatchNames = batchInfos.map((b) => b.name);
      fields.packageId = batchInfos.length === 1 ? batchInfos[0].packageId : null;
      fields.targetBatch = batchInfos.length === 1 ? batchInfos[0].identifier : '';
      fields.targetBatchName = batchInfos.map((b) => b.name).join(', ');
    }

    if (isExplicitNone) {
      fields.courseId = null;
    }

    const promoBatchInfos = audience.promoBatchInfos || [];
    if (promoBatchExplicitlyProvided || promoBatchInfos.length > 0) {
      fields.promoPackageIds = promoBatchInfos.map((b) => b.packageId);
      fields.promoBatches = promoBatchInfos.map((b) => b.identifier);
      fields.promoBatchNames = promoBatchInfos.map((b) => b.name);
    }

    if (!isExplicitNone && fields.courseId !== undefined) {
      fields.courseId = audience.courseInfo ? audience.courseInfo._id : null;
    }

    const detailsChanged = hasEventDetailsChanged(existing, fields);

    const event = await Event.findByIdAndUpdate(req.params.id, fields, {
      new: true,
      runValidators: true,
    })
      .populate('courseId', 'title slug')
      .populate('packageId', 'name identifier tier')
      .populate('packageIds', 'name identifier tier')
      .populate('promoPackageIds', 'name identifier tier');

    let notificationResult = null;
    if (willNotify) {
      const existingNotifiedEmails = Array.isArray(existing.notificationDelivery?.announcementLogs)
        ? existing.notificationDelivery.announcementLogs.map((l) => l?.email).filter(Boolean)
        : [];
      const existingPromoNotifiedEmails = Array.isArray(existing.notificationDelivery?.upgradeLogs)
        ? existing.notificationDelivery.upgradeLogs.map((l) => l?.email).filter(Boolean)
        : [];
      notificationResult = await sendEventNotification(event, audience, {
        isUpdate: wasPublished,
        existingNotifiedIds: existing.notificationDelivery?.notifiedUserIds || [],
        existingNotifiedEmails,
        existingPromoNotifiedIds: existing.notificationDelivery?.promoNotifiedUserIds || [],
        existingPromoNotifiedEmails,
        forceResend: Boolean(req.body?.forceResend),
        detailsChanged,
      });
    }

    await activity.log(req, {
      category: 'course',
      action: 'event.updated',
      summary: `Updated event "${event.title}"${event.published ? '' : ' (draft)'}${
        batchInfos.length || audience.courseInfo ? ` [${audience.audienceLabel}]` : ''
      }`,
      entityType: 'event',
      entityId: event._id,
    });

    const json = event.toJSON();
    json.lifecycleStatus = computeEventLifecycle(json);
    if (notificationResult) json.notificationResult = notificationResult;
    res.json(json);
  } catch (err) {
    next(err);
  }
}

/** DELETE /api/admin/events/:id */
async function deleteEvent(req, res, next) {
  try {
    const event = await Event.findByIdAndDelete(req.params.id);
    if (!event) return res.status(404).json({ error: 'Event not found' });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  computeEventLifecycle,
  computeEventDispatchPlan,
  mergeManualApprovals,
  isPlacementSlotRequired,
  forStudent,
  listEvents,
  getEvent,
  joinEvent,
  getPlacementSlot,
  bookPlacementSlot,
  getLatestAnnouncement,
  getAudienceOptions,
  listEventSelectionLearners,
  approveEventLearners,
  revokeEventLearnerApproval,
  previewEventNotifications,
  listAllEvents,
  createEvent,
  updateEvent,
  deleteEvent,
};
