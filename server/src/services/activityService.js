const ActivityLog = require('../models/ActivityLog');

const SENSITIVE_META_KEYS = new Set([
  'password',
  'newPassword',
  'currentPassword',
  'token',
  'accessToken',
  'refreshToken',
  'resetPasswordTokenHash',
  'pin',
  'pinHash',
  'secret',
]);

const LEARNER_ACTIONS = new Set([
  'activation.device_activated',
  'learner.registered',
  'auth.learner_login',
  'auth.password_changed',
  'auth.password_reset',
  'task.submitted',
  'ticket.created',
  'ticket.replied',
  'coupon.redeemed',
  'lesson.opened',
  'lesson.completed',
  'certificate.issued',
]);

const SECURITY_ACTION_REGEX =
  /^(auth\.(admin_login|login_failed|login_blocked_suspended|locked|password_changed|password_reset|password_reset_requested|temporary_password)|activation\.(device_activated|pin_generated|pin_regenerated|package_pin_generated|category_authorized|revoked|reset)|unauthorized_resource_access|invalid_folder_navigation|learner\.suspended|enrolment\.revoked|course\.suspended)/;

function sanitizeMeta(meta) {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return meta;
  const clean = {};
  for (const [k, v] of Object.entries(meta)) {
    if (SENSITIVE_META_KEYS.has(k) || /password|token|secret|pinhash/i.test(k)) continue;
    clean[k] = v;
  }
  return clean;
}

/**
 * Classifies an activity record cleanly into `actorType` and `activityGroup`.
 * Used both when new activities are recorded and when auditing/backfilling
 * existing database records without inventing fake actors.
 */
function classifyActivity({
  actor,
  userRole,
  actorType,
  activityGroup,
  category = '',
  action = '',
  summary = '',
  actorId,
  actorName = '',
  actorEmail = '',
} = {}) {
  const role = actor?.role || userRole || '';
  const cleanName = String(actorName || actor?.name || '').trim();
  const cleanEmail = String(actorEmail || actor?.email || '').trim();
  const act = String(action || '').trim();
  const cat = String(category || '').trim();
  const sum = String(summary || '').trim();

  let resolvedActorType = ActivityLog.ACTOR_TYPES.includes(actorType) ? actorType : '';
  if (!resolvedActorType) {
    if (role === 'admin') resolvedActorType = 'admin';
    else if (role === 'student' || role === 'learner') resolvedActorType = 'learner';
    else if (!actorId && !cleanEmail && (!cleanName || cleanName === 'System')) {
      resolvedActorType = 'system';
    } else if (LEARNER_ACTIONS.has(act) || sum.startsWith('Learner ')) {
      resolvedActorType = 'learner';
    } else if (act === 'unauthorized_resource_access' || act === 'invalid_folder_navigation') {
      resolvedActorType = 'unknown';
    } else if (
      (cleanEmail || (cleanName && cleanName !== 'System')) &&
      /^(auth\.admin_login|auth\.temporary_password|activation\.(package_pin_generated|pin_generated|pin_regenerated|category_authorized|payment_verified|courses_authorized|revoked|reset)|learner\.(deleted|suspended|activated|profile_updated|sheets_)|course\.|lesson\.|resource\.|event\.|coupon\.|payment\.|external_payment\.|enrolment\.|settings\.|team\.|task\.|review\.)/.test(
        act
      )
    ) {
      resolvedActorType = 'admin';
    } else if (cleanName === 'System') {
      resolvedActorType = 'system';
    } else {
      resolvedActorType = 'unknown';
    }
  }

  let resolvedGroup = ActivityLog.ACTIVITY_GROUPS.includes(activityGroup) ? activityGroup : '';
  if (!resolvedGroup) {
    if (cat === 'security' || SECURITY_ACTION_REGEX.test(act)) {
      resolvedGroup = 'security';
    } else if (resolvedActorType === 'learner') {
      resolvedGroup = 'learner';
    } else {
      resolvedGroup = 'admin';
    }
  }

  return { actorType: resolvedActorType, activityGroup: resolvedGroup };
}

/**
 * Records a key change in the activity log.
 *
 * Never throws: an audit write that fails must not undo or fail the change
 * it describes. Failures are logged to the console instead.
 *
 *   log(req, { category, action, summary, entityType?, entityId?, meta?, actorType?, activityGroup? })
 *
 * `req` supplies the actor (req.user) and IP; pass null for system events.
 */
async function log(
  req,
  {
    category,
    action,
    summary,
    entityType = '',
    entityId = '',
    meta,
    actorType,
    activityGroup,
    actorName,
    actorEmail,
  }
) {
  try {
    const actor = req?.user;
    const classification = classifyActivity({
      actor,
      actorType,
      activityGroup,
      category,
      action,
      summary,
      actorId: actor?._id,
      actorName: actorName || actor?.name,
      actorEmail: actorEmail || actor?.email,
    });

    const fallbackName =
      classification.actorType === 'system'
        ? 'System'
        : classification.actorType === 'unknown'
          ? 'Unknown'
          : 'System';

    await ActivityLog.create({
      actorId: actor?._id,
      actorName: actor?.name || actorName || fallbackName,
      actorEmail: actor?.email || actorEmail || '',
      actorType: classification.actorType,
      activityGroup: classification.activityGroup,
      category,
      action,
      summary,
      entityType,
      entityId: entityId ? String(entityId) : '',
      meta: sanitizeMeta(meta),
      ip: req?.ip || '',
    });
  } catch (err) {
    console.error('[activity] could not record', action, '-', err.message);
  }
}

module.exports = { log, classifyActivity, sanitizeMeta };
