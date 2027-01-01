export const MIXED_VALUE = '__mixed__';

export const RESOURCE_TYPES = [
  { value: 'pdf', label: 'PDF Document' },
  { value: 'doc', label: 'Document / Sheet' },
  { value: 'slides', label: 'Presentation / Slides' },
  { value: 'link', label: 'Web Link / Tool' },
  { value: 'video', label: 'Video / Recording' },
];

export const VISIBILITY_OPTIONS = [
  { value: 'all_learners', label: 'All Learners', tone: 'green' },
  { value: 'enrolled_only', label: 'Enrolled Learners Only', tone: 'blue' },
  { value: 'restricted', label: 'Restricted / Locked', tone: 'amber' },
  { value: 'admin_only', label: 'Admin Only', tone: 'red' },
];

export function createClientKey(prefix = 'item') {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.randomUUID) {
    return `${prefix}_${globalThis.crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function createEmptyItem(resourceGroup = 'materials', overrides = {}) {
  return {
    id: null,
    clientKey: createClientKey(resourceGroup === 'notes' ? 'note' : 'mat'),
    resourceGroup,
    type: overrides.type || 'pdf',
    title: overrides.title || '',
    url: overrides.url || '',
    originalUrl: '',
    category: overrides.category || 'General',
    visibility: overrides.visibility || 'all_learners',
    description: overrides.description || '',
    isActive: overrides.isActive !== false,
    isLegacyHttp: false,
    hasDriveFolder: false,
    nodeCount: 0,
    grantCount: 0,
    hasAccessGrants: false,
  };
}

export function createEmptyTopic(topicTitle = '', overrides = {}) {
  return {
    topicId: createClientKey('topic'),
    clientKey: createClientKey('topic'),
    isNewTopic: true,
    topicTitle,
    category: overrides.category || 'General',
    visibility: overrides.visibility || 'all_learners',
    notes: Array.isArray(overrides.notes) ? overrides.notes : [],
    materials: Array.isArray(overrides.materials) ? overrides.materials : [],
  };
}

export function getTopicKey(topic, index = 0) {
  return String(topic?.topicId || topic?.clientKey || `topic_${index}`);
}

export function getItemKey(item, group = 'materials', index = 0) {
  return String(item?.id || item?.clientKey || `${group}_${index}`);
}

export function inferTypeFromUrl(url) {
  const lower = String(url || '').trim().toLowerCase();
  if (!lower) return 'pdf';
  if (lower.includes('/presentation/') || lower.endsWith('.ppt') || lower.endsWith('.pptx')) return 'slides';
  if (lower.includes('/document/') || lower.includes('/spreadsheets/') || lower.endsWith('.csv') || lower.endsWith('.docx') || lower.endsWith('.xlsx')) return 'doc';
  if (lower.endsWith('.mp4') || lower.endsWith('.mov') || lower.includes('youtube.com') || lower.includes('youtu.be')) return 'video';
  if (lower.includes('colab.research.google.com') || lower.includes('/drive/folders/')) return 'link';
  return 'pdf';
}

export function isValidHttpsUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!/^https:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isUnchangedLegacyHttpItem(item) {
  if (!item?.id) return false;
  const trimmed = String(item.url || '').trim();
  const original = String(item.originalUrl || '').trim();
  return Boolean(trimmed && trimmed === original && /^http:\/\//i.test(trimmed));
}

/**
 * Parses multi-line pasted text (one URL per line) into draft resource rows,
 * separating valid https:// lines from invalid lines.
 */
export function parseBulkResourceLinks(rawText, resourceGroup = 'materials', topicDefaults = {}) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const entries = [];
  const invalidLines = [];

  for (const line of lines) {
    if (!isValidHttpsUrl(line)) {
      invalidLines.push(line);
      continue;
    }
    entries.push(
      createEmptyItem(resourceGroup, {
        type: inferTypeFromUrl(line),
        title: '',
        url: line,
        category: topicDefaults.category && topicDefaults.category !== MIXED_VALUE ? topicDefaults.category : 'General',
        visibility:
          topicDefaults.visibility && topicDefaults.visibility !== MIXED_VALUE
            ? topicDefaults.visibility
            : 'enrolled_only',
      })
    );
  }

  return { entries, invalidLines };
}

/**
 * Validates Course-Specific topics and rows locally before calling the API.
 * Enforces required course, topic title, non-empty topic (at least 1 Note or Material),
 * item title, and https:// for new/edited links (allowing unchanged legacy http:// links).
 */
export function validateCourseTopicsDraft({ courseId, topics = [] }) {
  const errors = {
    courseId: '',
    topicsEmpty: '',
    topics: {},
  };

  if (!String(courseId || '').trim()) {
    errors.courseId = 'Please select an associated course.';
  }

  if (!Array.isArray(topics) || topics.length === 0) {
    errors.topicsEmpty = 'Add at least one topic with a note or material.';
  }

  let hasAnyError = Boolean(errors.courseId || errors.topicsEmpty);

  (topics || []).forEach((topic, tIdx) => {
    const tKey = getTopicKey(topic, tIdx);
    const topicErr = { items: {} };

    const cleanTitle = String(topic.topicTitle || '').trim();
    if (!cleanTitle) {
      topicErr.topicTitle = 'Topic title is required.';
      hasAnyError = true;
    } else if (cleanTitle.length > 160) {
      topicErr.topicTitle = 'Keep the topic title under 160 characters.';
      hasAnyError = true;
    }

    const notes = Array.isArray(topic.notes) ? topic.notes : [];
    const materials = Array.isArray(topic.materials) ? topic.materials : [];
    const isMentorLive = String(topic.topicTitle || '').trim().toLowerCase() === 'mentor live session contents';
    if (notes.length + materials.length === 0 && !isMentorLive) {
      topicErr.empty = 'Add at least one Note or Material to this topic.';
      hasAnyError = true;
    }

    const checkList = (list, groupName) => {
      list.forEach((item, iIdx) => {
        const iKey = getItemKey(item, groupName, iIdx);
        const itemErr = {};
        const itemTitle = String(item.title || '').trim();
        const itemUrl = String(item.url || '').trim();
        const isUploaded = item.storageType === 'upload';

        if (!itemTitle) {
          itemErr.title = 'Title is required.';
          hasAnyError = true;
        } else if (itemTitle.length > 160) {
          itemErr.title = 'Keep title under 160 characters.';
          hasAnyError = true;
        }

        if (!isUploaded) {
          if (!itemUrl) {
            itemErr.url = 'URL is required.';
            hasAnyError = true;
          } else if (!isValidHttpsUrl(itemUrl) && !isUnchangedLegacyHttpItem(item)) {
            itemErr.url = 'URL must start with https://';
            hasAnyError = true;
          }
        }

        if (Object.keys(itemErr).length > 0) {
          topicErr.items[iKey] = itemErr;
        }
      });
    };

    checkList(notes, 'notes');
    checkList(materials, 'materials');

    if (topicErr.topicTitle || topicErr.empty || Object.keys(topicErr.items).length > 0) {
      errors.topics[tKey] = topicErr;
    }
  });

  return {
    valid: !hasAnyError,
    errors,
  };
}

export function topicHasValidationError(errors, topicKey) {
  const t = errors?.topics?.[topicKey];
  if (!t) return false;
  return Boolean(t.topicTitle || t.empty || Object.keys(t.items || {}).length > 0);
}

export function collectDeleteImpact(items = []) {
  const existingItems = items.filter((item) => Boolean(item?.id));
  const driveFolderItems = existingItems.filter((item) => Boolean(item.hasDriveFolder));
  const grantItems = existingItems.filter((item) => Number(item.grantCount || 0) > 0);
  const totalGrantCount = grantItems.reduce((sum, item) => sum + Number(item.grantCount || 0), 0);

  return {
    totalItems: items.length,
    existingCount: existingItems.length,
    driveFolderCount: driveFolderItems.length,
    grantItemsCount: grantItems.length,
    totalGrantCount,
    driveFolderItems,
    grantItems,
  };
}

export function buildTopicsDraftSignature({ courseId = '', topics = [], deletedResourceIds = [] }) {
  return JSON.stringify({
    courseId: String(courseId || ''),
    deletedResourceIds: [...deletedResourceIds].map(String).sort(),
    topics: (topics || []).map((t) => ({
      topicId: String(t.topicId || ''),
      topicTitle: String(t.topicTitle || ''),
      category: String(t.category || 'General'),
      visibility: String(t.visibility || 'all_learners'),
      notes: (t.notes || []).map((n) => ({
        id: n.id ? String(n.id) : '',
        clientKey: n.id ? '' : String(n.clientKey || ''),
        type: String(n.type || 'pdf'),
        title: String(n.title || ''),
        url: String(n.url || ''),
      })),
      materials: (t.materials || []).map((m) => ({
        id: m.id ? String(m.id) : '',
        clientKey: m.id ? '' : String(m.clientKey || ''),
        type: String(m.type || 'pdf'),
        title: String(m.title || ''),
        url: String(m.url || ''),
      })),
    })),
  });
}
