const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const Course = require('../models/Course');
const Lesson = require('../models/Lesson');
const Resource = require('../models/Resource');
const ResourceAccess = require('../models/ResourceAccess');
const User = require('../models/User');
const PlacementChecklistProgress = require('../models/PlacementChecklistProgress');
const activityService = require('../services/activityService');
const { courseAccessFor, grantedCourseIds } = require('../services/enrolmentService');
const driveService = require('../services/googleDriveService');
const { fetchPlacementChecklistContent } = require('../services/placementChecklistService');
const { parseCsv, buildXlsxWorkbookBuffer, sanitizeDownloadFilename } = require('../utils/csvWorkbook');
const {
  normalizeStudyMaterialCount,
  resolveCourseStudyMaterialSummary,
} = require('../utils/studyMaterialCount');

const CSV_PARSE_MAX_BYTES = 100 * 1024 * 1024;
const CSV_CACHE_TTL_MS = 5 * 60 * 1000;
const CSV_CACHE_MAX_ENTRIES = 8;
const parsedCsvCache = new Map();

function getCachedCsvDataset(cacheKey) {
  const entry = parsedCsvCache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > CSV_CACHE_TTL_MS) {
    parsedCsvCache.delete(cacheKey);
    return null;
  }
  return entry.parsed;
}

function setCachedCsvDataset(cacheKey, parsed) {
  if (parsedCsvCache.size >= CSV_CACHE_MAX_ENTRIES) {
    const oldestKey = parsedCsvCache.keys().next().value;
    if (oldestKey) parsedCsvCache.delete(oldestKey);
  }
  parsedCsvCache.set(cacheKey, { cachedAt: Date.now(), parsed });
}

async function loadParsedCsvDataset(driveId, itemMeta) {
  const cacheKey = `${driveId}:${itemMeta?.modifiedTime || ''}:${itemMeta?.size || ''}`;
  const cached = getCachedCsvDataset(cacheKey);
  if (cached) return cached;

  const result = await driveService.getDriveResourceContent(driveId);
  const rawBuffer = await streamToBuffer(result.stream, CSV_PARSE_MAX_BYTES);
  const parsed = parseCsv(rawBuffer.toString('utf8'));
  setCachedCsvDataset(cacheKey, parsed);
  return parsed;
}

const JWT_SECRET = process.env.JWT_SECRET || 'fallback-dev-secret-key-change-in-prod';
const TOKEN_CIPHER_KEY = crypto.createHash('sha256').update(JWT_SECRET).digest();

const STREAM_COOKIE_NAME = 'lms_stream_auth';
const RESOURCE_TOKEN_TTL_SECONDS = 15 * 60;
const PLAYBACK_TOKEN_TTL_SECONDS = 15 * 60;
const DRIVE_ID_PATTERN = /^[a-zA-Z0-9_-]{8,128}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Sliding-window abuse tracker for repeated invalid/unauthorized resource probes
const FAILED_ATTEMPT_WINDOW_MS = 5 * 60 * 1000;
const FAILED_ATTEMPT_THRESHOLD = 6;
const failedResourceAttempts = new Map();

function getClientIp(req) {
  const fwd = req.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function getActiveSessionId(req) {
  if (!req?.user) return null;
  return req.sessionId || req.user.currentSessionId || null;
}

function encryptPayload(payloadObj) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', TOKEN_CIPHER_KEY, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(payloadObj), 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

function decryptPayload(token) {
  if (!token || typeof token !== 'string' || token.length > 4096) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const iv = Buffer.from(parts[0], 'base64url');
  const tag = Buffer.from(parts[1], 'base64url');
  const encrypted = Buffer.from(parts[2], 'base64url');
  const decipher = crypto.createDecipheriv('aes-256-gcm', TOKEN_CIPHER_KEY, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  return JSON.parse(decrypted);
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

async function findResourceByIdentifier(identifier) {
  const clean = String(identifier || '').trim();
  if (!clean) return null;

  if (UUID_PATTERN.test(clean)) {
    return Resource.findOne({ uuid: clean.toLowerCase() }).populate('courseId', 'title slug published');
  }

  if (mongoose.isValidObjectId(clean)) {
    return Resource.findById(clean).populate('courseId', 'title slug published');
  }

  return null;
}

/**
 * Parses clean UUID folder/file hierarchy paths:
 *   "" -> root
 *   "folders/<uuid>" -> depth 1 folder
 *   "folders/<u1>/folders/<u2>" -> nested folder
 *   "folders/<u1>/files/<f1>" or "files/<f1>" -> file item
 */
function parseHierarchyPath(rawSubpath) {
  const trimmed = String(rawSubpath || '').replace(/^\/+|\/+$/g, '');
  if (!trimmed) {
    return { ok: true, folderUuids: [], fileUuid: null };
  }

  const parts = trimmed.split('/').filter(Boolean);
  if (parts.length % 2 !== 0 || parts.length > 24) {
    return { ok: false, status: 404, code: 'RESOURCE_ITEM_NOT_FOUND', error: 'Folder or item path not found.' };
  }

  const folderUuids = [];
  let fileUuid = null;

  for (let i = 0; i < parts.length; i += 2) {
    const kind = parts[i];
    const segmentUuid = parts[i + 1];
    if (!UUID_PATTERN.test(segmentUuid)) {
      return { ok: false, status: 404, code: 'RESOURCE_ITEM_NOT_FOUND', error: 'Invalid resource item path.' };
    }
    if (kind === 'folders') {
      if (fileUuid) {
        return { ok: false, status: 404, code: 'RESOURCE_ITEM_NOT_FOUND', error: 'Invalid folder path.' };
      }
      folderUuids.push(segmentUuid.toLowerCase());
    } else if (kind === 'files' && i + 2 === parts.length) {
      fileUuid = segmentUuid.toLowerCase();
    } else {
      return { ok: false, status: 404, code: 'RESOURCE_ITEM_NOT_FOUND', error: 'Invalid resource path segment.' };
    }
  }

  return { ok: true, folderUuids, fileUuid };
}

/**
 * Authenticates Resource stream/content requests via EITHER:
 *   1. Standard `Authorization: Bearer <JWT>` header
 *   2. Short-lived HttpOnly encrypted `lms_stream_auth` cookie bound to userId,
 *      currentSessionId, resourceId, and target fileUuid.
 * Explicitly ignores query-string `?token=` so copied URLs never carry reusable auth.
 */
async function requireResourceStreamAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const rawJwt = authHeader.slice(7).trim();
      let decoded;
      try {
        decoded = jwt.verify(rawJwt, JWT_SECRET);
      } catch {
        return res.status(401).json({ error: 'Invalid or expired token' });
      }

      const user = await User.findById(decoded.id);
      if (!user || user.status !== 'active') {
        return res.status(401).json({ error: 'Account unavailable or inactive' });
      }
      if (user.currentSessionId && decoded.sessionId !== user.currentSessionId) {
        return res.status(401).json({ error: 'Session terminated or expired', code: 'SESSION_EXPIRED' });
      }
      if (user.sessionExpiresAt && new Date(user.sessionExpiresAt).getTime() <= Date.now()) {
        return res.status(401).json({ error: 'Session expired', code: 'SESSION_EXPIRED' });
      }

      req.user = user;
      req.sessionId = decoded.sessionId || user.currentSessionId || null;
      return next();
    }

    const cookies = parseCookies(req.headers.cookie);
    const streamCookie = cookies[STREAM_COOKIE_NAME];
    if (!streamCookie) {
      return res.status(401).json({ error: 'Authentication required to stream resource.' });
    }

    let parsed;
    try {
      parsed = decryptPayload(streamCookie);
    } catch {
      return res.status(401).json({ error: 'Invalid playback session.' });
    }

    if (!parsed || !parsed.u || !parsed.exp || Number(parsed.exp) <= Date.now()) {
      return res.status(401).json({ error: 'Playback session expired. Refresh the page.' });
    }

    const user = await User.findById(parsed.u);
    if (!user || user.status !== 'active') {
      return res.status(401).json({ error: 'Account unavailable or inactive.' });
    }

    const liveSession = user.currentSessionId || null;
    if (
      (parsed.s && !liveSession) ||
      (!parsed.s && liveSession) ||
      (parsed.s && liveSession && String(parsed.s) !== String(liveSession))
    ) {
      return res.status(401).json({
        error: 'Session terminated or changed. Sign in again to stream.',
        code: 'SESSION_TERMINATED',
      });
    }

    if (user.sessionExpiresAt && new Date(user.sessionExpiresAt).getTime() <= Date.now()) {
      return res.status(401).json({ error: 'Session expired.', code: 'SESSION_EXPIRED' });
    }

    req.user = user;
    req.sessionId = parsed.s || liveSession || null;
    req.streamCookie = parsed;
    return next();
  } catch (err) {
    next(err);
  }
}

async function recordResourceSecurityEvent(
  req,
  { action, summary, resourceId = null, courseId = null, code = '', statusCode = 403 }
) {
  const ip = getClientIp(req);
  const actorKey = `${req.user?._id ? String(req.user._id) : 'anon'}:${ip}`;
  const now = Date.now();
  const prev = failedResourceAttempts.get(actorKey) || [];
  const recent = prev.filter((ts) => now - ts < FAILED_ATTEMPT_WINDOW_MS);
  recent.push(now);
  failedResourceAttempts.set(actorKey, recent);

  if (failedResourceAttempts.size > 2000) {
    for (const [k, list] of failedResourceAttempts.entries()) {
      if (!list.some((ts) => now - ts < FAILED_ATTEMPT_WINDOW_MS)) {
        failedResourceAttempts.delete(k);
      }
    }
  }

  await activityService.log(req, {
    category: 'security',
    action,
    summary,
    entityType: 'resource',
    entityId: resourceId ? String(resourceId) : '',
    meta: {
      code,
      statusCode,
      resourceId: resourceId ? String(resourceId) : null,
      courseId: courseId ? String(courseId) : null,
      ip,
      attemptCount: recent.length,
    },
  });

  if (recent.length >= FAILED_ATTEMPT_THRESHOLD) {
    await activityService.log(req, {
      category: 'security',
      action: 'repeated_failed_resource_requests',
      summary: `Repeated unauthorized/invalid resource access attempts blocked (${recent.length} in 5m).`,
      entityType: 'resource',
      entityId: resourceId ? String(resourceId) : '',
      meta: {
        code: 'TOO_MANY_FAILED_RESOURCE_REQUESTS',
        statusCode: 429,
        ip,
        attemptCount: recent.length,
      },
    });
    return { rateLimited: true, attemptCount: recent.length };
  }

  return { rateLimited: false, attemptCount: recent.length };
}

function mintResourceAccessToken(
  userId,
  resourceId,
  {
    sessionId = null,
    courseId = null,
    driveId = null,
    breadcrumbs = null,
    expSeconds = RESOURCE_TOKEN_TTL_SECONDS,
  } = {}
) {
  const cleanCrumbs = Array.isArray(breadcrumbs)
    ? breadcrumbs
        .slice(0, 8)
        .filter((b) => b && typeof b.title === 'string')
        .map((b) => ({
          t: String(b.title).slice(0, 120),
          d: b.d ? String(b.d) : null,
        }))
    : undefined;

  return encryptPayload({
    u: String(userId),
    s: sessionId ? String(sessionId) : null,
    r: String(resourceId),
    c: courseId ? String(courseId) : null,
    d: driveId ? String(driveId) : null,
    ...(cleanCrumbs ? { b: cleanCrumbs } : {}),
    exp: Date.now() + expSeconds * 1000,
  });
}

function verifyResourceAccessToken(token, req) {
  if (!token || typeof token !== 'string' || token.length > 4096) {
    return {
      ok: false,
      status: 403,
      code: 'INVALID_RESOURCE_TOKEN',
      action: 'invalid_resource_token',
      error: 'Invalid resource token.',
    };
  }
  try {
    const parsed = decryptPayload(token);

    if (!parsed || !parsed.u || !parsed.r) {
      return {
        ok: false,
        status: 403,
        code: 'INVALID_RESOURCE_TOKEN',
        action: 'invalid_resource_token',
        error: 'Invalid resource token.',
      };
    }

    if (parsed.d && !DRIVE_ID_PATTERN.test(String(parsed.d))) {
      return {
        ok: false,
        status: 403,
        code: 'INVALID_RESOURCE_TOKEN',
        action: 'invalid_resource_token',
        error: 'Invalid resource token reference.',
      };
    }

    if (String(parsed.u) !== String(req.user._id)) {
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN_RESOURCE_TOKEN',
        action: 'invalid_resource_token',
        error: 'This resource link does not belong to your account.',
      };
    }

    const activeSessionId = getActiveSessionId(req);
    if (
      (parsed.s && !activeSessionId) ||
      (!parsed.s && activeSessionId) ||
      (parsed.s && activeSessionId && String(parsed.s) !== String(activeSessionId))
    ) {
      return {
        ok: false,
        status: 403,
        code: 'SESSION_TOKEN_MISMATCH',
        action: 'invalid_resource_token',
        error: 'Your session changed or logged out. Reopen this material from Course Resources.',
      };
    }

    if (!parsed.exp || Number(parsed.exp) <= Date.now()) {
      return {
        ok: false,
        status: 403,
        code: 'EXPIRED_RESOURCE_TOKEN',
        action: 'invalid_resource_token',
        error: 'This resource link has expired. Reopen it from Course Resources.',
      };
    }

    return { ok: true, data: parsed };
  } catch {
    return {
      ok: false,
      status: 403,
      code: 'INVALID_RESOURCE_TOKEN',
      action: 'invalid_resource_token',
      error: 'Invalid or tampered resource token.',
    };
  }
}

function isPlacementChecklistResource(resource) {
  if (!resource) return false;
  return Boolean(
    resource.isPlacementChecklist ||
      resource.category === 'Placement Preparation Checklist' ||
      /Placement Preparation Checklist/i.test(resource.title || '')
  );
}

function isColabResource(resource) {
  if (!resource) return false;
  if (driveService.isColabUrl(resource.url)) return true;
  const titleLower = String(resource.title || '').toLowerCase();
  if (titleLower.endsWith('.ipynb') || /\bcolab\b/i.test(titleLower)) return true;
  if (Array.isArray(resource.nodes) && resource.nodes.length === 1) {
    const first = resource.nodes[0];
    if (
      first &&
      !first.isFolder &&
      (String(first.mimeType || '').toLowerCase() === 'application/vnd.google.colaboratory' ||
        String(first.title || '').toLowerCase().endsWith('.ipynb'))
    ) {
      return true;
    }
  }
  return false;
}

function cleanDisplayName(rawName, { isRoot = false, fallbackTitle = 'Study Material' } = {}) {
  if (isRoot) {
    return String(fallbackTitle || 'Study Material').trim();
  }
  const raw = String(rawName || '').trim();
  if (!raw) return String(fallbackTitle || 'Study Material').trim();

  const cleaned = raw
    .replace(/^\[(Batch|Cohort|Internal|Private)[^\]]*\]\s*[-_:]?\s*/i, '')
    .replace(/^\((Batch|Cohort|Internal|Private)[^)]*\)\s*[-_:]?\s*/i, '')
    .replace(/_?(Internal|Private)_Copy/gi, '')
    .trim();

  return cleaned || raw;
}

const CSV_MIME_TYPES = new Set([
  'text/csv',
  'application/csv',
  'application/x-csv',
  'text/x-csv',
  'text/comma-separated-values',
]);

function isCsvResourceItem(mime, nameLower) {
  return (
    nameLower.endsWith('.csv') ||
    CSV_MIME_TYPES.has(mime) ||
    (mime === 'application/vnd.ms-excel' && nameLower.endsWith('.csv'))
  );
}

function classifyDriveItem(itemMeta, resource) {
  const mime = String(itemMeta?.mimeType || '').toLowerCase();
  const nameLower = String(itemMeta?.name || '').toLowerCase();
  let storedHost = '';
  try {
    storedHost = new URL(String(resource?.url || '')).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    storedHost = '';
  }

  if (mime === 'application/vnd.google-apps.folder') {
    return { viewMode: 'folder', kind: 'folder', label: 'Folder' };
  }
  if (
    mime === 'application/vnd.google.colaboratory' ||
    nameLower.endsWith('.ipynb') ||
    storedHost === 'colab.research.google.com'
  ) {
    return { viewMode: 'notebook', kind: 'notebook', label: 'Notebook (.ipynb)' };
  }
  if (mime === 'application/vnd.google-apps.document') {
    return { viewMode: 'pdf', kind: 'doc', exportMime: 'application/pdf', label: 'Document' };
  }
  if (mime === 'application/vnd.google-apps.spreadsheet') {
    return { viewMode: 'pdf', kind: 'sheets', exportMime: 'application/pdf', label: 'Spreadsheet' };
  }
  if (mime === 'application/vnd.google-apps.presentation') {
    return { viewMode: 'pdf', kind: 'slides', exportMime: 'application/pdf', label: 'Slides' };
  }
  if (mime === 'application/pdf' || nameLower.endsWith('.pdf')) {
    return { viewMode: 'pdf', kind: 'pdf', label: 'PDF Document' };
  }
  if (/^image\/(png|jpeg|jpg|gif|webp)$/i.test(mime)) {
    return { viewMode: 'image', kind: 'image', label: 'Image' };
  }
  if (mime.startsWith('video/') || /\.(mp4|webm|mov|m4v|mkv)$/i.test(nameLower)) {
    return { viewMode: 'video', kind: 'video', label: 'Video' };
  }
  if (isCsvResourceItem(mime, nameLower)) {
    return { viewMode: 'csv', kind: 'csv', label: 'CSV Dataset' };
  }
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    /\.(txt|md|py|sql|json|yaml|yml)$/i.test(nameLower)
  ) {
    return { viewMode: 'text', kind: 'text', label: 'Text / Code' };
  }

  return { viewMode: 'unsupported', kind: 'file', label: 'File' };
}

function classifyFolderChildKind(child) {
  const mime = String(child?.mimeType || '').toLowerCase();
  const nameLower = String(child?.title || child?.name || '').toLowerCase();
  if (child?.isFolder || mime === 'application/vnd.google-apps.folder') return 'folder';
  if (mime === 'application/vnd.google.colaboratory' || nameLower.endsWith('.ipynb')) return 'notebook';
  if (mime === 'application/vnd.google-apps.document') return 'doc';
  if (mime === 'application/vnd.google-apps.spreadsheet') return 'sheets';
  if (mime === 'application/vnd.google-apps.presentation') return 'slides';
  if (mime === 'application/pdf' || nameLower.endsWith('.pdf')) return 'pdf';
  if (/^image\/(png|jpeg|jpg|gif|webp)$/i.test(mime)) return 'image';
  if (mime.startsWith('video/') || /\.(mp4|webm|mov|m4v|mkv)$/i.test(nameLower)) return 'video';
  if (isCsvResourceItem(mime, nameLower)) return 'csv';
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    /\.(txt|md|py|sql|json)$/i.test(nameLower)
  ) {
    return 'text';
  }
  return 'file';
}

function isGoogleHostedUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    const host = parsed.hostname.toLowerCase();
    return host === 'google.com' || host.endsWith('.google.com') || host.endsWith('.googleusercontent.com');
  } catch {
    return false;
  }
}

async function authorizeResourceAccess(user, resource, { expectedCourseId } = {}) {
  if (!user || user.status === 'suspended' || user.status === 'deleted') {
    return {
      allowed: false,
      status: 403,
      code: 'ACCOUNT_INACTIVE',
      action: 'unauthorized_resource_access',
      error: 'Your account is not active. Please contact support.',
    };
  }

  if (user.role === 'admin') {
    return { allowed: true, isStaff: true };
  }

  if (resource.isActive === false) {
    return {
      allowed: false,
      status: 404,
      code: 'RESOURCE_INACTIVE',
      action: 'unauthorized_resource_access',
      error: 'This resource is currently inactive or unavailable.',
    };
  }

  if (isPlacementChecklistResource(resource)) {
    return { allowed: true, isStaff: false };
  }

  if (resource.visibility === 'admin_only') {
    return {
      allowed: false,
      status: 403,
      code: 'ADMIN_ACCESS_REQUIRED',
      action: 'unauthorized_resource_access',
      error: 'This resource is restricted to administrators.',
    };
  }

  if (resource.isGlobal || !resource.courseId) {
    const directGrant = await ResourceAccess.exists({
      studentId: user._id,
      resourceId: resource._id,
    });
    if (resource.visibility === 'enrolled_only') {
      const authorizedIds = await grantedCourseIds(user._id);
      if (!user.fullAccess && authorizedIds.length === 0 && !directGrant) {
        return {
          allowed: false,
          status: 403,
          code: 'ENROLLMENT_REQUIRED',
          action: 'unauthorized_resource_access',
          error: 'Enrollment in at least one course is required to access this resource.',
        };
      }
    } else if (resource.visibility === 'restricted' && !user.fullAccess && !directGrant) {
      return {
        allowed: false,
        status: 403,
        code: 'RESTRICTED_RESOURCE',
        action: 'unauthorized_resource_access',
        error: 'Special authorization required to open this global resource.',
      };
    }
    return { allowed: true, isStaff: false };
  }

  const courseObj =
    resource.courseId && typeof resource.courseId === 'object' && 'published' in resource.courseId
      ? resource.courseId
      : await Course.findById(resource.courseId).select('published');

  if (!courseObj || courseObj.published === false) {
    return {
      allowed: false,
      status: 404,
      code: 'COURSE_NOT_FOUND',
      action: 'unauthorized_resource_access',
      error: 'The course associated with this resource is not available.',
    };
  }

  const courseId = courseObj._id || resource.courseId;
  if (expectedCourseId && String(courseId) !== String(expectedCourseId)) {
    return {
      allowed: false,
      status: 403,
      code: 'RESOURCE_COURSE_MISMATCH',
      action: 'cross_course_resource_access',
      error: 'The requested resource does not belong to the specified course.',
    };
  }

  const access = await courseAccessFor(user, courseId);
  if (!access.allowed) {
    if (access.reason !== 'suspended') {
      const directResourceGrant = await ResourceAccess.exists({
        studentId: user._id,
        resourceId: resource._id,
      });
      if (directResourceGrant) {
        return { allowed: true, isStaff: false };
      }
    }

    return {
      allowed: false,
      status: 403,
      code: 'COURSE_ACCESS_REQUIRED',
      action: 'unauthorized_resource_access',
      error:
        access.reason === 'suspended'
          ? 'Your access to this course is suspended'
          : access.reason === 'expired'
          ? 'Your access to this course has expired'
          : 'You do not have access to this course resource.',
    };
  }

  return { allowed: true, isStaff: false };
}

function serializeResource(resource, { isStaff = false, isAuthorized = false } = {}) {
  const idStr = String(resource._id || resource.id);
  const courseIdObj = resource.courseId;
  const courseIdStr = courseIdObj?._id
    ? String(courseIdObj._id)
    : courseIdObj
    ? String(courseIdObj)
    : null;

  const resourcePath = isAuthorized && resource.uuid ? `/resources/${resource.uuid}` : null;
  const isChecklist = isPlacementChecklistResource(resource);
  const openInColab = !isChecklist && isColabResource(resource);
  const colabLaunchPath =
    isAuthorized && openInColab && resource.uuid ? `/resources/${resource.uuid}/colab` : null;

  const base = {
    _id: idStr,
    id: idStr,
    uuid: resource.uuid,
    courseId: courseIdStr,
    ...(courseIdObj && typeof courseIdObj === 'object' && courseIdObj.title
      ? { courseTitle: courseIdObj.title, courseSlug: courseIdObj.slug || null }
      : {}),
    title: resource.title,
    description: resource.description || '',
    type: resource.type,
    category: resource.category || 'General',
    topicId: resource.topicId || '',
    topicTitle: resource.topicTitle || '',
    topicOrder: Number(resource.topicOrder || 0),
    resourceGroup: resource.resourceGroup === 'notes' ? 'notes' : 'materials',
    itemOrder: Number(resource.itemOrder || 0),
    isGlobal: Boolean(resource.isGlobal || !courseIdStr),
    isPlacementChecklist: isChecklist,
    isColab: openInColab,
    openInColab,
    isActive: resource.isActive !== false,
    restricted: !isAuthorized,
    ...(isAuthorized && resourcePath ? { resourcePath } : {}),
    ...(isAuthorized && colabLaunchPath ? { colabLaunchPath } : {}),
    createdAt: resource.createdAt,
    updatedAt: resource.updatedAt,
  };

  if (isStaff) {
    base.url = resource.url;
    base.driveFolderId = resource.driveFolderId || null;
    base.visibility = resource.visibility || 'all_learners';
  }

  return base;
}

function extractDriveRootForResource(resource) {
  if (resource?.driveFolderId && DRIVE_ID_PATTERN.test(resource.driveFolderId)) {
    return { isDrive: true, driveId: resource.driveFolderId };
  }
  return driveService.extractDriveInfo(resource?.url);
}

/**
 * Resolves a Resource by UUID/ID plus an optional clean UUID folder/file chain:
 *   `/resources/:id/tree/folders/:f1/folders/:f2/files/:fileUuid`
 * or single `/resources/:id/files/:fileUuid/...`.
 */
async function resolveResourceHierarchyContext(
  req,
  identifier,
  { hierarchySubpath = '', fileUuidOverride = null } = {}
) {
  const resource = await findResourceByIdentifier(identifier);
  if (!resource) {
    return { ok: false, status: 404, code: 'RESOURCE_NOT_FOUND', error: 'Resource not found.' };
  }

  const authz = await authorizeResourceAccess(req.user, resource);
  if (!authz.allowed) {
    const rate = await recordResourceSecurityEvent(req, {
      action: authz.action || 'unauthorized_resource_access',
      summary: `Blocked unauthorized resource access (${authz.code}).`,
      resourceId: resource._id,
      courseId: resource.courseId?._id || resource.courseId || null,
      code: authz.code,
      statusCode: authz.status || 403,
    });
    if (rate.rateLimited) {
      return {
        ok: false,
        status: 429,
        code: 'TOO_MANY_FAILED_RESOURCE_REQUESTS',
        error: 'Too many unauthorized resource requests. Please wait a few minutes.',
      };
    }
    return {
      ok: false,
      status: authz.status || 403,
      code: authz.code || 'COURSE_ACCESS_REQUIRED',
      error: authz.error,
    };
  }

  const driveInfo = extractDriveRootForResource(resource);
  if (!driveInfo.isDrive || !driveInfo.driveId) {
    if (hierarchySubpath || fileUuidOverride) {
      return { ok: false, status: 404, code: 'RESOURCE_ITEM_NOT_FOUND', error: 'Nested path not found.' };
    }
    return {
      ok: true,
      resource,
      isDrive: false,
      folderChain: [],
      fileNode: null,
      currentUuid: resource.uuid,
    };
  }

  // Legacy ?item= compatibility fallback if accessed directly during migration
  const legacyItemToken = typeof req.query?.item === 'string' ? req.query.item.trim() : '';
  if (legacyItemToken && !hierarchySubpath && !fileUuidOverride) {
    const verified = verifyResourceAccessToken(legacyItemToken, req);
    if (!verified.ok || String(verified.data.r) !== String(resource._id)) {
      await recordResourceSecurityEvent(req, {
        action: 'invalid_folder_navigation',
        summary: 'Blocked invalid or mismatched legacy item token.',
        resourceId: resource._id,
        code: 'FORBIDDEN_RESOURCE_ITEM',
        statusCode: 403,
      });
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN_RESOURCE_ITEM',
        error: 'Requested item does not belong to this authorized resource.',
      };
    }
    const nestedDriveId = verified.data.d || driveInfo.driveId;
    const isInside = await driveService.isDriveDescendantOrSelf(driveInfo.driveId, nestedDriveId);
    if (!isInside) {
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN_RESOURCE_ITEM',
        error: 'Requested item does not belong to this authorized resource.',
      };
    }
    const existingNode = (resource.nodes || []).find((n) => n.driveId === nestedDriveId);
    return {
      ok: true,
      resource,
      isDrive: true,
      rootDriveId: driveInfo.driveId,
      targetDriveId: nestedDriveId,
      folderChain: [],
      fileNode: existingNode || null,
      currentUuid: existingNode?.uuid || resource.uuid,
    };
  }

  const nodeMap = new Map(
    (resource.nodes || []).map((n) => [String(n.uuid).toLowerCase(), n])
  );

  // Direct file lookup (`/resources/:id/files/:fileUuid/content` or `/colab` or `/playback-session`)
  if (fileUuidOverride) {
    const cleanFileUuid = String(fileUuidOverride).trim().toLowerCase();
    if (!UUID_PATTERN.test(cleanFileUuid)) {
      return { ok: false, status: 404, code: 'RESOURCE_ITEM_NOT_FOUND', error: 'Invalid file identifier.' };
    }
    const fileNode = nodeMap.get(cleanFileUuid);
    if (!fileNode) {
      await recordResourceSecurityEvent(req, {
        action: 'invalid_folder_navigation',
        summary: 'Blocked access to unknown file UUID under resource.',
        resourceId: resource._id,
        code: 'RESOURCE_ITEM_NOT_FOUND',
        statusCode: 404,
      });
      return { ok: false, status: 404, code: 'RESOURCE_ITEM_NOT_FOUND', error: 'Requested file not found.' };
    }

    // Reconstruct parent folder chain from stored parentUuid links up to root resource.uuid
    const folderChain = [];
    let cursorParent = String(fileNode.parentUuid).toLowerCase();
    const rootUuidLower = String(resource.uuid).toLowerCase();
    let safety = 0;
    while (cursorParent && cursorParent !== rootUuidLower && safety < 16) {
      const parentNode = nodeMap.get(cursorParent);
      if (!parentNode || !parentNode.isFolder) {
        return {
          ok: false,
          status: 403,
          code: 'FORBIDDEN_RESOURCE_ITEM',
          error: 'Requested item hierarchy is invalid.',
        };
      }
      folderChain.unshift(parentNode);
      cursorParent = String(parentNode.parentUuid).toLowerCase();
      safety++;
    }
    if (cursorParent !== rootUuidLower) {
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN_RESOURCE_ITEM',
        error: 'Requested file does not belong to this resource folder.',
      };
    }

    const isInside = await driveService.isDriveDescendantOrSelf(driveInfo.driveId, fileNode.driveId);
    if (!isInside) {
      await recordResourceSecurityEvent(req, {
        action: 'invalid_folder_navigation',
        summary: 'Blocked file access failing Drive containment verification.',
        resourceId: resource._id,
        code: 'FORBIDDEN_RESOURCE_ITEM',
        statusCode: 403,
      });
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN_RESOURCE_ITEM',
        error: 'Requested item does not belong to this authorized resource.',
      };
    }

    return {
      ok: true,
      resource,
      isDrive: true,
      rootDriveId: driveInfo.driveId,
      targetDriveId: fileNode.driveId,
      folderChain,
      fileNode,
      currentUuid: fileNode.uuid,
    };
  }

  // Full hierarchy path validation (`/folders/<u1>/folders/<u2>/files/<f1>`)
  const parsed = parseHierarchyPath(hierarchySubpath);
  if (!parsed.ok) {
    return parsed;
  }

  let expectedParentUuid = String(resource.uuid).toLowerCase();
  const folderChain = [];

  for (const folderUuid of parsed.folderUuids) {
    const folderNode = nodeMap.get(folderUuid);
    if (
      !folderNode ||
      !folderNode.isFolder ||
      String(folderNode.parentUuid).toLowerCase() !== expectedParentUuid
    ) {
      await recordResourceSecurityEvent(req, {
        action: 'invalid_folder_navigation',
        summary: 'Blocked mismatched or forged subfolder UUID chain.',
        resourceId: resource._id,
        code: 'FORBIDDEN_RESOURCE_ITEM',
        statusCode: 403,
      });
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN_RESOURCE_ITEM',
        error: 'Requested folder does not belong to this parent resource.',
      };
    }
    folderChain.push(folderNode);
    expectedParentUuid = String(folderNode.uuid).toLowerCase();
  }

  let fileNode = null;
  if (parsed.fileUuid) {
    const candidate = nodeMap.get(parsed.fileUuid);
    if (
      !candidate ||
      String(candidate.parentUuid).toLowerCase() !== expectedParentUuid
    ) {
      await recordResourceSecurityEvent(req, {
        action: 'invalid_folder_navigation',
        summary: 'Blocked mismatched file UUID under requested folder chain.',
        resourceId: resource._id,
        code: 'FORBIDDEN_RESOURCE_ITEM',
        statusCode: 403,
      });
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN_RESOURCE_ITEM',
        error: 'Requested file does not belong to this folder.',
      };
    }
    fileNode = candidate;
  }

  const targetNode = fileNode || folderChain[folderChain.length - 1] || null;
  const targetDriveId = targetNode ? targetNode.driveId : driveInfo.driveId;

  if (targetDriveId !== driveInfo.driveId) {
    const isInside = await driveService.isDriveDescendantOrSelf(driveInfo.driveId, targetDriveId);
    if (!isInside) {
      await recordResourceSecurityEvent(req, {
        action: 'invalid_folder_navigation',
        summary: 'Blocked nested Drive escape attempt outside root resource folder.',
        resourceId: resource._id,
        code: 'FORBIDDEN_RESOURCE_ITEM',
        statusCode: 403,
      });
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN_RESOURCE_ITEM',
        error: 'Requested item does not belong to this authorized resource.',
      };
    }
  }

  return {
    ok: true,
    resource,
    isDrive: true,
    rootDriveId: driveInfo.driveId,
    targetDriveId,
    folderChain,
    fileNode,
    currentUuid: targetNode?.uuid || resource.uuid,
  };
}

function streamToBuffer(stream, maxBytes = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    stream.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        stream.destroy();
        const err = new Error('Resource exceeds safe preview size limit.');
        err.status = 413;
        return reject(err);
      }
      chunks.push(chunk);
    });
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

function stripAnsi(text) {
  return String(text || '').replace(/\x1B\[[0-9;]*[A-Za-z]/g, '');
}

function sanitizeNotebookHtml(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe[\s\S]*?>[\s\S]*?<\/iframe>/gi, '')
    .replace(/<(object|embed|meta|link|base)[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, 'blocked:');
}

function normalizeTextLines(source) {
  if (Array.isArray(source)) return source.map((s) => String(s)).join('');
  if (typeof source === 'string') return source;
  return '';
}

function normalizeNotebookPayload(rawNb) {
  const rawCells = Array.isArray(rawNb?.cells)
    ? rawNb.cells
    : Array.isArray(rawNb?.worksheets?.[0]?.cells)
    ? rawNb.worksheets[0].cells
    : [];

  const language =
    rawNb?.metadata?.kernelspec?.language ||
    rawNb?.metadata?.language_info?.name ||
    'python';

  const cells = rawCells.map((cell, index) => {
    const cellType = cell.cell_type || 'code';
    const source = normalizeTextLines(cell.source ?? cell.input ?? '');

    const attachments = {};
    if (cell.attachments && typeof cell.attachments === 'object') {
      for (const [attName, mimeMap] of Object.entries(cell.attachments)) {
        if (!mimeMap || typeof mimeMap !== 'object') continue;
        for (const [mimeType, b64Data] of Object.entries(mimeMap)) {
          if (/^image\/(png|jpeg|jpg|gif|webp|svg\+xml)$/i.test(mimeType) && b64Data) {
            attachments[attName] = {
              mimeType,
              data: Array.isArray(b64Data) ? b64Data.join('') : String(b64Data),
            };
            break;
          }
        }
      }
    }

    const outputs = [];
    if (Array.isArray(cell.outputs)) {
      for (const out of cell.outputs) {
        const outType = out.output_type;
        if (outType === 'stream') {
          outputs.push({
            output_type: 'stream',
            name: out.name || 'stdout',
            text: stripAnsi(normalizeTextLines(out.text)),
          });
        } else if (outType === 'error') {
          outputs.push({
            output_type: 'error',
            ename: String(out.ename || 'Error'),
            evalue: stripAnsi(String(out.evalue || '')),
            traceback: Array.isArray(out.traceback)
              ? out.traceback.map((line) => stripAnsi(line))
              : [],
          });
        } else if (outType === 'execute_result' || outType === 'display_data') {
          const data = out.data || {};
          const cleanData = {};
          if (data['image/png']) {
            cleanData['image/png'] = Array.isArray(data['image/png'])
              ? data['image/png'].join('')
              : String(data['image/png']);
          }
          if (data['image/jpeg']) {
            cleanData['image/jpeg'] = Array.isArray(data['image/jpeg'])
              ? data['image/jpeg'].join('')
              : String(data['image/jpeg']);
          }
          if (data['image/svg+xml']) {
            cleanData['image/svg+xml'] = sanitizeNotebookHtml(normalizeTextLines(data['image/svg+xml']));
          }
          if (data['text/html']) {
            cleanData['text/html'] = sanitizeNotebookHtml(normalizeTextLines(data['text/html']));
          }
          if (data['text/plain']) {
            cleanData['text/plain'] = normalizeTextLines(data['text/plain']);
          }
          if (data['application/json']) {
            cleanData['application/json'] = data['application/json'];
          }
          outputs.push({
            output_type: outType,
            execution_count: out.execution_count ?? null,
            data: cleanData,
          });
        }
      }
    }

    return {
      id: cell.id || `cell-${index}`,
      cell_type: cellType,
      execution_count: cell.execution_count ?? null,
      source,
      ...(Object.keys(attachments).length > 0 ? { attachments } : {}),
      outputs,
    };
  });

  return {
    nbformat: rawNb?.nbformat || 4,
    language,
    cells,
  };
}

function buildFolderPrefix(rootUuid, folderChain) {
  let pathStr = `/resources/${rootUuid}`;
  for (const folderNode of folderChain || []) {
    pathStr += `/folders/${folderNode.uuid}`;
  }
  return pathStr;
}

async function buildViewerMetadataResponse(req, ctx) {
  const { resource } = ctx;
  const courseTitle =
    resource.courseId?.title || (resource.isGlobal ? 'Platform Resources' : 'Course Material');
  const rootUuid = resource.uuid;
  const canonicalRootPath = `/resources/${rootUuid}`;

  // Placement Checklist: inspect linked Excel/Google Sheet server-side without exposing source URL
  if (isPlacementChecklistResource(resource)) {
    const [checklistData, progressDoc] = await Promise.all([
      fetchPlacementChecklistContent(resource),
      PlacementChecklistProgress.findOne({
        studentId: req.user._id,
        resourceId: resource._id,
      })
        .select('completedKeys')
        .lean(),
    ]);

    return {
      status: 200,
      body: {
        uuid: rootUuid,
        canonicalPath: canonicalRootPath,
        viewMode: 'placement_checklist',
        kind: 'checklist',
        docLabel: 'Placement Checklist',
        isPlacementChecklist: true,
        title: resource.title || 'Placement Preparation Checklist',
        description: resource.description || '',
        courseTitle,
        configured: Boolean(checklistData?.configured),
        message: checklistData?.message || '',
        sheets: checklistData?.sheets || [],
        totalItems: checklistData?.totalItems || 0,
        completedKeys: Array.isArray(progressDoc?.completedKeys) ? progressDoc.completedKeys : [],
        progressSavePath: `/resources/${rootUuid}/checklist-progress`,
        downloadable: false,
      },
    };
  }

  if (!ctx.isDrive) {
    if (driveService.isColabUrl(resource.url)) {
      return {
        status: 200,
        body: {
          uuid: rootUuid,
          canonicalPath: canonicalRootPath,
          viewMode: 'colab',
          kind: 'notebook',
          docLabel: 'Google Colab Notebook',
          title: resource.title,
          description: resource.description || '',
          courseTitle,
          colabSupported: true,
          openDirectlyInColab: true,
          colabLaunchPath: `/resources/${rootUuid}/colab`,
          downloadable: false,
        },
      };
    }

    if (isGoogleHostedUrl(resource.url)) {
      return {
        status: 400,
        body: { error: 'Unsupported Google URL configuration.', code: 'INVALID_RESOURCE_URL' },
      };
    }

    let safeExternalUrl = null;
    try {
      const parsed = new URL(String(resource.url || '').trim());
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        safeExternalUrl = parsed.toString();
      }
    } catch {
      safeExternalUrl = null;
    }
    if (!safeExternalUrl) {
      return {
        status: 400,
        body: { error: 'Resource link is unavailable.', code: 'INVALID_RESOURCE_URL' },
      };
    }

    return {
      status: 200,
      body: {
        uuid: rootUuid,
        canonicalPath: canonicalRootPath,
        viewMode: 'external',
        title: resource.title,
        courseTitle,
        externalUrl: safeExternalUrl,
        downloadable: false,
      },
    };
  }

  const itemMeta = await driveService.getDriveItemMetadata(ctx.targetDriveId);
  const isRootItem = String(ctx.targetDriveId) === String(ctx.rootDriveId);
  const displayTitle = cleanDisplayName(itemMeta.name, {
    isRoot: isRootItem,
    fallbackTitle: resource.title,
  });
  const classified = classifyDriveItem(itemMeta, resource);

  const folderChain = ctx.folderChain || [];
  const currentFolderPath = buildFolderPrefix(rootUuid, folderChain);
  const currentCanonicalPath = ctx.fileNode
    ? `${currentFolderPath}/files/${ctx.fileNode.uuid}`
    : currentFolderPath;

  const breadcrumbs = [{ title: resource.title, path: canonicalRootPath }];
  let crumbPath = canonicalRootPath;
  for (const folderNode of folderChain) {
    crumbPath += `/folders/${folderNode.uuid}`;
    breadcrumbs.push({
      title: cleanDisplayName(folderNode.title, { fallbackTitle: 'Folder' }),
      path: crumbPath,
    });
  }
  if (ctx.fileNode && !ctx.fileNode.isFolder) {
    breadcrumbs.push({
      title: displayTitle,
      path: currentCanonicalPath,
    });
  }

  if (classified.viewMode === 'folder') {
    const rawItems = await driveService.listDriveFolderItems(ctx.targetDriveId);
    const parentUuid = ctx.currentUuid || rootUuid;
    const syncedNodes = await Resource.syncFolderNodes(resource._id, parentUuid, rawItems);

    const items = syncedNodes.map((node) => {
      const childTitle = cleanDisplayName(node.title, { fallbackTitle: 'Study Item' });
      const childKind = classifyFolderChildKind(node);
      const childPath = node.isFolder
        ? `${currentFolderPath}/folders/${node.uuid}`
        : `${currentFolderPath}/files/${node.uuid}`;
      const colabLaunchPath =
        childKind === 'notebook' ? `/resources/${rootUuid}/files/${node.uuid}/colab` : null;

      return {
        uuid: node.uuid,
        path: childPath,
        title: childTitle,
        kind: childKind,
        openInColab: childKind === 'notebook',
        colabSupported: childKind === 'notebook',
        ...(colabLaunchPath ? { colabLaunchPath } : {}),
        size: node.size,
        isFolder: Boolean(node.isFolder),
      };
    });

    return {
      status: 200,
      body: {
        uuid: parentUuid,
        rootUuid,
        canonicalPath: currentCanonicalPath,
        viewMode: 'folder',
        kind: 'folder',
        title: displayTitle,
        description: isRootItem ? resource.description || '' : '',
        courseTitle,
        breadcrumbs,
        items,
        downloadable: false,
      },
    };
  }

  const fileUuid = ctx.fileNode?.uuid || null;
  const apiBase = fileUuid
    ? `/resources/${rootUuid}/files/${fileUuid}`
    : `/resources/${rootUuid}`;

  const isNotebookColab = classified.viewMode === 'notebook';
  const contentPath = isNotebookColab
    ? null
    : classified.viewMode === 'csv'
    ? `${apiBase}/content?format=csv_table`
    : `${apiBase}/content`;

  return {
    status: 200,
    body: {
      uuid: fileUuid || rootUuid,
      rootUuid,
      canonicalPath: currentCanonicalPath,
      viewMode: isNotebookColab ? 'colab' : classified.viewMode,
      kind: classified.kind,
      docLabel: classified.label,
      title: displayTitle,
      description: isRootItem ? resource.description || '' : '',
      courseTitle,
      breadcrumbs,
      ...(contentPath ? { contentPath } : {}),
      ...(classified.viewMode === 'csv'
        ? {
            downloadCsvPath: `${apiBase}/content?download=csv`,
            downloadExcelPath: `${apiBase}/content?download=xlsx`,
          }
        : {}),
      ...(classified.viewMode === 'video'
        ? { playbackSessionPath: `${apiBase}/playback-session` }
        : {}),
      ...(isNotebookColab
        ? {
            colabSupported: true,
            openDirectlyInColab: true,
            colabLaunchPath: `${apiBase}/colab`,
          }
        : {}),
      size: itemMeta.size || null,
      downloadable: classified.viewMode === 'csv',
    },
  };
}

/**
 * POST /api/resources/:id/playback-session & /api/resources/:id/files/:fileUuid/playback-session
 * Sets a short-lived (15 min) HttpOnly AES-256-GCM cookie bound to user, session, resource, and fileUuid,
 * returning a clean UUID stream URL (`/api/resources/:uuid/files/:fileUuid/content`) with zero token in URL.
 */
async function createResourcePlaybackSession(req, res, next) {
  try {
    const fileUuid = req.params.fileUuid || null;
    const ctx = await resolveResourceHierarchyContext(req, req.params.id, {
      fileUuidOverride: fileUuid,
    });
    if (!ctx.ok) {
      return res.status(ctx.status).json({ error: ctx.error, code: ctx.code });
    }

    const activeSessionId = getActiveSessionId(req);
    const expiresAt = Date.now() + PLAYBACK_TOKEN_TTL_SECONDS * 1000;
    const cookieValue = encryptPayload({
      u: String(req.user._id),
      s: activeSessionId ? String(activeSessionId) : null,
      r: String(ctx.resource._id),
      f: ctx.fileNode?.uuid ? String(ctx.fileNode.uuid).toLowerCase() : null,
      exp: expiresAt,
    });

    const isSecureOrigin =
      req.secure ||
      req.headers['x-forwarded-proto'] === 'https' ||
      process.env.NODE_ENV === 'production';

    res.cookie(STREAM_COOKIE_NAME, cookieValue, {
      httpOnly: true,
      sameSite: isSecureOrigin ? 'none' : 'lax',
      secure: isSecureOrigin,
      path: '/api/resources',
      maxAge: PLAYBACK_TOKEN_TTL_SECONDS * 1000,
    });

    const rootUuid = ctx.resource.uuid || String(ctx.resource._id);
    const streamPath = ctx.fileNode?.uuid
      ? `/resources/${rootUuid}/files/${ctx.fileNode.uuid}/content`
      : `/resources/${rootUuid}/content`;

    res.setHeader('Cache-Control', 'private, no-store');
    return res.json({
      streamUrl: `/api${streamPath}`,
      streamPath,
      expiresAt,
    });
  } catch (err) {
    next(err);
  }
}

async function launchColabForContext(req, res, next, ctx) {
  try {
    if (!ctx.isDrive) {
      if (!driveService.isColabUrl(ctx.resource?.url)) {
        return res.status(400).json({
          error: 'This resource is not a Google Colab notebook.',
          code: 'NOT_A_COLAB_NOTEBOOK',
        });
      }

      let safeColabUrl = null;
      try {
        const parsed = new URL(String(ctx.resource.url || '').trim());
        if (parsed.protocol === 'https:' && driveService.isColabUrl(parsed.toString())) {
          safeColabUrl = parsed.toString();
        }
      } catch {
        safeColabUrl = null;
      }

      if (!safeColabUrl) {
        return res.status(400).json({
          error: 'Invalid Google Colab notebook URL.',
          code: 'INVALID_COLAB_URL',
        });
      }

      const displayTitle = String(ctx.resource?.title || 'Google Colab Notebook').trim();
      await activityService.log(req, {
        category: 'course',
        action: 'resource.colab_opened',
        summary: `Opened notebook resource "${displayTitle}" in Google Colab.`,
        entityType: 'resource',
        entityId: String(ctx.resource._id),
        meta: {
          courseId: ctx.resource?.courseId?._id || ctx.resource?.courseId || null,
        },
      });

      res.setHeader('Cache-Control', 'private, no-store');
      return res.json({
        colabUrl: safeColabUrl,
        title: displayTitle,
        copyInstructions:
          'Inside Google Colab, click File → Save a copy in Drive to run and edit your personal copy.',
      });
    }

    if (!ctx.targetDriveId) {
      return res.status(400).json({
        error: 'This resource is not a Google Colab notebook.',
        code: 'NOT_A_COLAB_NOTEBOOK',
      });
    }

    const itemMeta = await driveService.getDriveItemMetadata(ctx.targetDriveId);
    const classified = classifyDriveItem(itemMeta, ctx.resource);
    if (classified.viewMode !== 'notebook') {
      return res.status(400).json({
        error: 'Only Jupyter Notebook (.ipynb) resources can be opened in Google Colab.',
        code: 'NOT_A_COLAB_NOTEBOOK',
      });
    }

    const isRootItem = String(ctx.targetDriveId) === String(ctx.rootDriveId);
    const displayTitle = cleanDisplayName(itemMeta.name, {
      isRoot: isRootItem,
      fallbackTitle: ctx.resource?.title || 'Notebook',
    });

    await activityService.log(req, {
      category: 'course',
      action: 'resource.colab_opened',
      summary: `Opened notebook resource "${displayTitle}" in Google Colab.`,
      entityType: 'resource',
      entityId: String(ctx.resource._id),
      meta: {
        courseId: ctx.resource?.courseId?._id || ctx.resource?.courseId || null,
      },
    });

    res.setHeader('Cache-Control', 'private, no-store');
    return res.json({
      colabUrl: `https://colab.research.google.com/drive/${ctx.targetDriveId}`,
      title: displayTitle,
      copyInstructions:
        'Inside Google Colab, click File → Save a copy in Drive to run and edit your personal copy.',
    });
  } catch (err) {
    if (driveService.isDownloadBlocked(err)) {
      return res.status(403).json({
        error: 'This notebook cannot be opened because source permissions restrict access.',
        code: 'DRIVE_ACCESS_BLOCKED',
      });
    }
    next(err);
  }
}

async function launchResourceColab(req, res, next) {
  const ctx = await resolveResourceHierarchyContext(req, req.params.id, {
    fileUuidOverride: req.params.fileUuid || null,
  });
  if (!ctx.ok) {
    return res.status(ctx.status).json({ error: ctx.error, code: ctx.code });
  }
  return launchColabForContext(req, res, next, ctx);
}

async function handleContentStream(req, res, next, ctx) {
  try {
    if (req.query?.download === '1' || req.query?.dl === '1') {
      await recordResourceSecurityEvent(req, {
        action: 'unauthorized_resource_access',
        summary: 'Blocked explicit download attempt on view-only resource.',
        resourceId: ctx.resource?._id,
        courseId: ctx.resource?.courseId?._id || ctx.resource?.courseId || null,
        code: 'VIEW_ONLY_DOWNLOAD_DISABLED',
        statusCode: 403,
      });
      return res.status(403).json({
        error: 'Downloading is disabled. Study materials are view-only inside the LMS.',
        code: 'VIEW_ONLY_DOWNLOAD_DISABLED',
      });
    }

    // If authenticated via playback cookie (not Bearer header), verify cookie is scoped to this resource & file
    if (req.streamCookie) {
      if (String(req.streamCookie.r) !== String(ctx.resource._id)) {
        return res.status(403).json({
          error: 'Playback cookie does not match this resource.',
          code: 'FORBIDDEN_PLAYBACK_SCOPE',
        });
      }
      const requestedFileUuid = req.params.fileUuid ? String(req.params.fileUuid).toLowerCase() : null;
      const cookieFileUuid = req.streamCookie.f ? String(req.streamCookie.f).toLowerCase() : null;
      if (requestedFileUuid !== cookieFileUuid) {
        return res.status(403).json({
          error: 'Playback cookie does not match this video item.',
          code: 'FORBIDDEN_PLAYBACK_SCOPE',
        });
      }
    }

    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (!ctx.isDrive) {
      return res.status(415).json({
        error: 'Inline content streaming is only supported for hosted Drive study materials.',
        code: 'PREVIEW_UNSUPPORTED',
      });
    }

    const itemMeta = await driveService.getDriveItemMetadata(ctx.targetDriveId);
    const classified = classifyDriveItem(itemMeta, ctx.resource);

    if (classified.viewMode === 'folder') {
      return res.status(400).json({
        error: 'Folders cannot be streamed as content.',
        code: 'FOLDER_NOT_STREAMABLE',
      });
    }

    if (classified.viewMode === 'unsupported') {
      return res.status(415).json({
        error: 'This file format cannot be previewed in view-only LMS mode.',
        code: 'PREVIEW_UNSUPPORTED',
      });
    }

    if (classified.viewMode === 'notebook' && req.query?.format === 'notebook') {
      const result = await driveService.getDriveResourceContent(ctx.targetDriveId);
      const rawBuffer = await streamToBuffer(result.stream, 25 * 1024 * 1024);
      let parsedNb;
      try {
        parsedNb = JSON.parse(rawBuffer.toString('utf8'));
      } catch {
        return res.status(422).json({
          error: 'This notebook file could not be parsed as valid Jupyter JSON.',
          code: 'INVALID_NOTEBOOK_JSON',
        });
      }
      return res.json(normalizeNotebookPayload(parsedNb));
    }

    if (classified.viewMode === 'csv') {
      const isRootItem = String(ctx.targetDriveId) === String(ctx.rootDriveId);
      const displayTitle = cleanDisplayName(itemMeta.name, {
        isRoot: isRootItem,
        fallbackTitle: ctx.resource?.title || 'dataset',
      });
      const downloadFmt = String(req.query?.download || '').toLowerCase();

      if (downloadFmt === 'csv') {
        const driveRes = await driveService.getDriveResourceContent(ctx.targetDriveId);
        const filename = sanitizeDownloadFilename(itemMeta.name || displayTitle, 'csv');
        const headers = {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'private, no-store',
        };
        if (driveRes.headers?.['content-length']) {
          headers['Content-Length'] = driveRes.headers['content-length'];
        }
        res.writeHead(driveRes.status || 200, headers);
        driveRes.stream.on('error', (streamErr) => res.destroy(streamErr));
        res.on('close', () => {
          if (typeof driveRes.stream.destroy === 'function') driveRes.stream.destroy();
        });
        return driveRes.stream.pipe(res);
      }

      const parsed = await loadParsedCsvDataset(ctx.targetDriveId, itemMeta);

      if (downloadFmt === 'xlsx') {
        const xlsxBuffer = buildXlsxWorkbookBuffer({
          headers: parsed.headers,
          rows: parsed.rows,
          sheetName: displayTitle,
        });
        const filename = sanitizeDownloadFilename(itemMeta.name || displayTitle, 'xlsx');
        res.writeHead(200, {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
          'Content-Length': String(xlsxBuffer.length),
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'private, no-store',
        });
        return res.end(xlsxBuffer);
      }

      if (req.query?.format === 'csv_table') {
        const needle = String(req.query?.q || '').trim().toLowerCase();
        const requestedSize = parseInt(req.query?.pageSize, 10);
        const pageSize = Number.isFinite(requestedSize)
          ? Math.min(500, Math.max(25, requestedSize))
          : 100;

        const indexedRows = [];
        for (let i = 0; i < parsed.rows.length; i += 1) {
          const rowCells = parsed.rows[i];
          if (needle) {
            const matched = rowCells.some((cell) => String(cell ?? '').toLowerCase().includes(needle));
            if (!matched) continue;
          }
          indexedRows.push({ rowNumber: i + 1, cells: rowCells });
        }

        const totalPages = Math.max(1, Math.ceil(indexedRows.length / pageSize));
        const requestedPage = parseInt(req.query?.page, 10);
        const page = Number.isFinite(requestedPage)
          ? Math.min(totalPages, Math.max(1, requestedPage))
          : 1;
        const startIdx = (page - 1) * pageSize;

        return res.json({
          title: displayTitle,
          headers: parsed.headers,
          totalRows: parsed.totalRows,
          filteredRows: indexedRows.length,
          totalColumns: parsed.totalColumns,
          page,
          pageSize,
          totalPages,
          rows: indexedRows.slice(startIdx, startIdx + pageSize),
        });
      }
    }

    const range = classified.viewMode === 'video' ? req.headers.range : undefined;
    const driveRes = await driveService.getDriveResourceContent(ctx.targetDriveId, {
      range,
      exportMime: classified.exportMime,
    });

    const contentType =
      classified.exportMime ||
      (classified.viewMode === 'text' ? 'text/plain; charset=utf-8' : null) ||
      driveRes.headers?.['content-type'] ||
      itemMeta.mimeType ||
      'application/octet-stream';

    const headers = {
      'Content-Type': contentType,
      'Content-Disposition': 'inline; filename="study-material"',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    };

    if (classified.viewMode === 'video') {
      headers['Accept-Ranges'] = 'bytes';
    }
    if (driveRes.headers?.['content-length']) {
      headers['Content-Length'] = driveRes.headers['content-length'];
    }
    if (driveRes.headers?.['content-range']) {
      headers['Content-Range'] = driveRes.headers['content-range'];
    }

    res.writeHead(driveRes.status || 200, headers);
    driveRes.stream.on('error', (streamErr) => {
      res.destroy(streamErr);
    });
    res.on('close', () => {
      if (typeof driveRes.stream.destroy === 'function') {
        driveRes.stream.destroy();
      }
    });
    driveRes.stream.pipe(res);
  } catch (err) {
    if (driveService.isDownloadBlocked(err)) {
      return res.status(403).json({
        error: 'This file cannot be previewed because its source permissions block streaming.',
        code: 'DRIVE_ACCESS_BLOCKED',
      });
    }
    next(err);
  }
}

/** GET /api/courses/:courseId/resources — strictly course-authorized. */
async function listResourcesForCourse(req, res, next) {
  try {
    const { courseId } = req.params;
    if (!mongoose.isValidObjectId(courseId)) {
      return res.status(404).json({ error: 'Course not found' });
    }

    const course = await Course.findById(courseId);
    if (!course) {
      return res.status(404).json({ error: 'Course not found' });
    }

    const isStaff = req.user.role === 'admin';
    const access = await courseAccessFor(req.user, courseId);
    const activeFilter = isStaff ? {} : { isActive: { $ne: false }, visibility: { $ne: 'admin_only' } };

    if (!access.allowed && !isStaff) {
      const grantedResourceRows = await ResourceAccess.find({
        studentId: req.user._id,
        courseId,
      }).select('resourceId');
      if (grantedResourceRows.length === 0) {
        await recordResourceSecurityEvent(req, {
          action: 'unauthorized_resource_access',
          summary: 'Blocked unauthorized listing of course resources.',
          courseId,
          code: 'COURSE_ACCESS_REQUIRED',
          statusCode: 403,
        });
        return res.status(403).json({
          error:
            access.reason === 'expired'
              ? 'Your access to this course has expired'
              : access.reason === 'suspended'
              ? 'Your access to this course is suspended'
              : 'You do not have access to this course resources',
          code: 'COURSE_ACCESS_REQUIRED',
        });
      }

      const grantedIds = grantedResourceRows.map((g) => g.resourceId);
      const grantedResources = await Resource.find({
        _id: { $in: grantedIds },
        courseId,
        ...activeFilter,
      }).sort({ topicOrder: 1, itemOrder: 1, createdAt: 1 });

      return res.json(
        grantedResources.map((r) => serializeResource(r, { isStaff: false, isAuthorized: true }))
      );
    }

    const resources = await Resource.find({ courseId, ...activeFilter }).sort({
      topicOrder: 1,
      itemOrder: 1,
      createdAt: 1,
    });
    res.json(resources.map((r) => serializeResource(r, { isStaff, isAuthorized: true })));
  } catch (err) {
    next(err);
  }
}

/** GET /api/resources/:id — resolves UUID or ObjectId and returns authorized metadata. */
async function getResourceById(req, res, next) {
  try {
    const resource = await findResourceByIdentifier(req.params.id);
    if (!resource) {
      return res.status(404).json({ error: 'Resource not found' });
    }

    const authz = await authorizeResourceAccess(req.user, resource);
    if (!authz.allowed) {
      await recordResourceSecurityEvent(req, {
        action: authz.action || 'unauthorized_resource_access',
        summary: `Blocked unauthorized resource lookup (${authz.code}).`,
        resourceId: resource._id,
        courseId: resource.courseId?._id || resource.courseId || null,
        code: authz.code,
        statusCode: authz.status || 403,
      });
      return res.status(authz.status || 403).json({
        error: authz.error,
        code: authz.code || 'COURSE_ACCESS_REQUIRED',
      });
    }

    res.json(
      serializeResource(resource, {
        isStaff: authz.isStaff,
        isAuthorized: true,
      })
    );
  } catch (err) {
    next(err);
  }
}

/** GET /api/resources/:id/view — root UUID resource viewer metadata. */
async function getResourceViewer(req, res, next) {
  try {
    const ctx = await resolveResourceHierarchyContext(req, req.params.id);
    if (!ctx.ok) {
      return res.status(ctx.status).json({ error: ctx.error, code: ctx.code });
    }

    res.setHeader('Cache-Control', 'private, no-store');
    const result = await buildViewerMetadataResponse(req, ctx);
    return res.status(result.status).json(result.body);
  } catch (err) {
    if (driveService.isDownloadBlocked(err)) {
      return res.status(403).json({
        error: 'This resource cannot be viewed because access is restricted on the source item.',
        code: 'DRIVE_ACCESS_BLOCKED',
      });
    }
    next(err);
  }
}

/** GET /api/resources/:id/tree/* — nested UUID subfolder / file viewer metadata. */
async function getResourceTreeViewer(req, res, next) {
  try {
    const hierarchySubpath = req.params[0] || '';
    const ctx = await resolveResourceHierarchyContext(req, req.params.id, { hierarchySubpath });
    if (!ctx.ok) {
      return res.status(ctx.status).json({ error: ctx.error, code: ctx.code });
    }

    res.setHeader('Cache-Control', 'private, no-store');
    const result = await buildViewerMetadataResponse(req, ctx);
    return res.status(result.status).json(result.body);
  } catch (err) {
    if (driveService.isDownloadBlocked(err)) {
      return res.status(403).json({
        error: 'This resource cannot be viewed because access is restricted on the source item.',
        code: 'DRIVE_ACCESS_BLOCKED',
      });
    }
    next(err);
  }
}

/** GET /api/resources/:id/content & /api/resources/:id/files/:fileUuid/content */
async function streamResourceContent(req, res, next) {
  const ctx = await resolveResourceHierarchyContext(req, req.params.id, {
    fileUuidOverride: req.params.fileUuid || null,
  });
  if (!ctx.ok) {
    return res.status(ctx.status).json({ error: ctx.error, code: ctx.code });
  }
  return handleContentStream(req, res, next, ctx);
}

/** Legacy `/api/resource/:token` compatibility resolver -> maps to canonical UUID view. */
async function resolveLegacyTokenContext(req) {
  const verified = verifyResourceAccessToken(req.params.token, req);
  if (!verified.ok) {
    await recordResourceSecurityEvent(req, {
      action: verified.action || 'invalid_resource_token',
      summary: `Blocked invalid or tampered legacy token (${verified.code}).`,
      code: verified.code,
      statusCode: verified.status,
    });
    return { ok: false, status: verified.status, code: verified.code, error: verified.error };
  }
  const { r: resourceId, d: nestedDriveId } = verified.data;
  const resource = await Resource.findById(resourceId).populate('courseId', 'title slug published');
  if (!resource) {
    return { ok: false, status: 404, code: 'RESOURCE_NOT_FOUND', error: 'Resource not found.' };
  }
  const driveInfo = extractDriveRootForResource(resource);
  const existingNode =
    nestedDriveId && driveInfo.isDrive && nestedDriveId !== driveInfo.driveId
      ? (resource.nodes || []).find((n) => n.driveId === nestedDriveId)
      : null;

  return resolveResourceHierarchyContext(req, resource.uuid, {
    fileUuidOverride: existingNode?.uuid || null,
  });
}

async function getMaskedResourceView(req, res, next) {
  try {
    const ctx = await resolveLegacyTokenContext(req);
    if (!ctx.ok) return res.status(ctx.status).json({ error: ctx.error, code: ctx.code });
    res.setHeader('Cache-Control', 'private, no-store');
    const result = await buildViewerMetadataResponse(req, ctx);
    return res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
}

async function streamMaskedResourceContent(req, res, next) {
  const ctx = await resolveLegacyTokenContext(req);
  if (!ctx.ok) return res.status(ctx.status).json({ error: ctx.error, code: ctx.code });
  return handleContentStream(req, res, next, ctx);
}

async function launchMaskedResourceColab(req, res, next) {
  const ctx = await resolveLegacyTokenContext(req);
  if (!ctx.ok) return res.status(ctx.status).json({ error: ctx.error, code: ctx.code });
  return launchColabForContext(req, res, next, ctx);
}

async function listMine(req, res, next) {
  try {
    const user = req.user;
    const isStaff = user.role === 'admin';
    const hasFullAccess = Boolean(user.fullAccess);

    let placementChecklist = await Resource.findOne({
      $or: [
        { isPlacementChecklist: true },
        { category: 'Placement Preparation Checklist' },
        { title: /Placement Preparation Checklist/i },
      ],
      ...(isStaff ? {} : { isActive: { $ne: false } }),
    }).sort({ updatedAt: -1 });

    if (!placementChecklist) {
      try {
        placementChecklist = await Resource.create({
          title: 'Placement Preparation Checklist',
          description:
            'Get job-ready with a structured placement preparation checklist covering resume preparation, technical skills, interview practice, portfolio building, communication skills and career readiness.',
          url: 'https://drive.google.com/file/d/1PlacementPreparationChecklistGuide/view?usp=sharing',
          type: 'link',
          category: 'Placement Preparation Checklist',
          visibility: 'all_learners',
          isGlobal: true,
          isPlacementChecklist: true,
        });
      } catch (_e) {
        placementChecklist = await Resource.findOne({
          $or: [
            { isPlacementChecklist: true },
            { category: 'Placement Preparation Checklist' },
            { title: /Placement Preparation Checklist/i },
          ],
        });
      }
    }

    const placementChecklistData = placementChecklist
      ? serializeResource(placementChecklist, {
          isStaff,
          isAuthorized: true,
        })
      : null;

    const courseFilter = isStaff ? {} : { published: { $ne: false } };
    const courses = await Course.find(courseFilter)
      .select('title slug description thumbnail accent category price level hours lessons published studyMaterialCount')
      .sort({ createdAt: 1 });

    const courseIds = courses.map((c) => c._id);
    const activeResourceFilter = isStaff ? {} : { isActive: { $ne: false }, visibility: { $ne: 'admin_only' } };
    const [resources, courseLessonDocs, directResourceGrants] = await Promise.all([
      Resource.find({
        courseId: { $in: courseIds },
        isGlobal: { $ne: true },
        isPlacementChecklist: { $ne: true },
        ...activeResourceFilter,
      }).sort({ topicOrder: 1, itemOrder: 1, createdAt: 1 }),
      Lesson.find({ courseId: { $in: courseIds } })
        .select('_id courseId title order folderName studyMaterialCount')
        .sort({ order: 1, createdAt: 1 })
        .lean(),
      ResourceAccess.find({ studentId: user._id }).select('resourceId'),
    ]);

    const directResourceIdSet = new Set(directResourceGrants.map((g) => String(g.resourceId)));
    const lessonsByCourse = new Map();
    for (const lesson of courseLessonDocs) {
      const key = String(lesson.courseId);
      if (!lessonsByCourse.has(key)) lessonsByCourse.set(key, []);
      lessonsByCourse.get(key).push(lesson);
    }

    const byCourse = new Map();
    for (const resource of resources) {
      const key = String(resource.courseId);
      if (!byCourse.has(key)) byCourse.set(key, []);
      byCourse.get(key).push(resource);
    }

    const courseGroups = await Promise.all(
      courses.map(async (course) => {
        const key = String(course._id);
        const courseResources = byCourse.get(key) || [];

        const accessCheck = await courseAccessFor(user, course._id);
        const isCourseAuthorized = Boolean(accessCheck.allowed);
        const isNotSuspended = accessCheck.reason !== 'suspended';

        let restriction = null;
        if (!isCourseAuthorized) {
          restriction = {
            reason: accessCheck.reason === 'suspended' ? 'course_suspended' : 'course_unauthorized',
            message:
              accessCheck.reason === 'suspended'
                ? 'Your access to this course is currently suspended.'
                : 'Complete the course enrollment and payment to unlock the interview activities.',
            ctaType: 'enroll_now',
            ctaLabel: 'Enroll Now',
            ctaLink: `/courses/${course.slug || course._id}`,
          };
        }

        const safeResources = courseResources.map((r) => {
          const itemAuthorized =
            isCourseAuthorized ||
            (isNotSuspended && directResourceIdSet.has(String(r._id)));
          return serializeResource(r, {
            isStaff,
            isAuthorized: itemAuthorized,
          });
        });

        const hasAnyAuthorizedItem = isCourseAuthorized || safeResources.some((r) => !r.restricted);
        const rawCourseLessons = lessonsByCourse.get(key) || [];
        const actualResourceCount = courseResources.length;
        const materialSummary = resolveCourseStudyMaterialSummary(course, actualResourceCount);
        const safeLessons = rawCourseLessons.map((lesson) => ({
          _id: lesson._id,
          title: lesson.title,
          order: lesson.order,
          folderName: lesson.folderName || 'General',
          studyMaterialCount: normalizeStudyMaterialCount(lesson.studyMaterialCount),
        }));

        return {
          course: {
            _id: course._id,
            id: course._id,
            title: course.title,
            slug: course.slug,
            description: course.description || '',
            thumbnail: course.thumbnail,
            accent: course.accent,
            category: course.category,
            price: course.price,
            level: course.level || 'All Levels',
            hours: course.hours || 0,
            lessonCount:
              rawCourseLessons.length ||
              (Array.isArray(course.lessons) ? course.lessons.length : 0),
            studyMaterialCount: materialSummary.displayCount,
            manualStudyMaterialCount: materialSummary.manualCount,
            isManualStudyMaterialCount: materialSummary.isManualCount,
            actualResourceCount,
            hasConfiguredStudyMaterialCounts: false,
          },
          lessons: safeLessons,
          access: hasAnyAuthorizedItem ? (isStaff || hasFullAccess ? 'full' : 'course') : 'restricted',
          isAuthorized: isCourseAuthorized,
          restriction,
          resources: safeResources,
          totalCount: materialSummary.displayCount,
        };
      })
    );

    res.json({
      courses: courseGroups,
      placementChecklist: placementChecklistData,
    });
  } catch (err) {
    next(err);
  }
}

async function listAll(_req, res, next) {
  try {
    const resources = await Resource.find()
      .populate('courseId', 'title slug')
      .sort({ createdAt: -1 });
    res.json(
      resources.map((r) => {
        const json = r.toJSON();
        const resId = r._id ? String(r._id) : json.id ? String(json.id) : null;
        return {
          ...json,
          _id: resId,
          id: resId,
          uuid: r.uuid,
          driveFolderId: r.driveFolderId || null,
          nodeCount: Array.isArray(r.nodes) ? r.nodes.length : 0,
          hasDriveFolder: Boolean(
            (Array.isArray(r.nodes) && r.nodes.some((n) => n && n.isFolder)) ||
              /\/drive\/(?:u\/\d+\/)?folders\//i.test(String(r.url || ''))
          ),
          isActive: r.isActive !== false,
          courseId: r.courseId?._id ? String(r.courseId._id) : r.courseId || null,
          courseTitle: r.courseId?.title || (r.isGlobal || !r.courseId ? 'Global Resource (All LMS)' : 'None'),
          courseSlug: r.courseId?.slug || null,
          isGlobal: Boolean(r.isGlobal || !r.courseId),
          visibility: r.visibility || 'all_learners',
          category: r.category || 'General',
          topicId: r.topicId || '',
          topicTitle: r.topicTitle || '',
          topicOrder: Number(r.topicOrder || 0),
          resourceGroup: r.resourceGroup === 'notes' ? 'notes' : 'materials',
          itemOrder: Number(r.itemOrder || 0),
        };
      })
    );
  } catch (err) {
    next(err);
  }
}

/** PATCH /api/resources/:id/checklist-progress — toggles or updates learner checklist completion */
async function togglePlacementChecklistProgress(req, res, next) {
  try {
    const resource = await findResourceByIdentifier(req.params.id);
    if (!resource) {
      return res.status(404).json({ error: 'Placement checklist resource not found.' });
    }
    if (!isPlacementChecklistResource(resource)) {
      return res.status(400).json({ error: 'Checklist progress is only supported for Placement Checklist resources.' });
    }

    const authz = await authorizeResourceAccess(req.user, resource);
    if (!authz.allowed) {
      return res.status(authz.status || 403).json({
        error: authz.error || 'Access denied.',
        code: authz.code || 'COURSE_ACCESS_REQUIRED',
      });
    }

    const itemKey = String(req.body?.itemKey || '').trim().slice(0, 120);
    if (!itemKey) {
      return res.status(400).json({ error: 'itemKey is required.' });
    }

    const existing = await PlacementChecklistProgress.findOne({
      studentId: req.user._id,
      resourceId: resource._id,
    });

    const keySet = new Set(Array.isArray(existing?.completedKeys) ? existing.completedKeys : []);
    const shouldComplete =
      req.body?.completed !== undefined ? Boolean(req.body.completed) : !keySet.has(itemKey);

    if (shouldComplete) {
      keySet.add(itemKey);
    } else {
      keySet.delete(itemKey);
    }

    const updated = await PlacementChecklistProgress.findOneAndUpdate(
      { studentId: req.user._id, resourceId: resource._id },
      { $set: { completedKeys: Array.from(keySet) } },
      { upsert: true, new: true }
    );

    res.json({
      completedKeys: updated.completedKeys || [],
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  requireResourceStreamAuth,
  createResourcePlaybackSession,
  launchResourceColab,
  launchMaskedResourceColab,
  togglePlacementChecklistProgress,
  listResourcesForCourse,
  getResourceById,
  listMine,
  listAll,
  getResourceViewer,
  getResourceTreeViewer,
  streamResourceContent,
  getMaskedResourceView,
  streamMaskedResourceContent,
};
