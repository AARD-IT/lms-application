const crypto = require('crypto');
const mongoose = require('mongoose');
const CourseModel = require('../models/Course');
const ResourceModel = require('../models/Resource');
const ResourceAccessModel = require('../models/ResourceAccess');
const { checkUrl, normaliseDriveLink } = require('../utils/url');
const {
  MENTOR_LIVE_SESSION_FOLDER_TITLE,
  MENTOR_LIVE_SESSION_TOPIC_ORDER,
  isMentorLiveSessionTitle,
  isDataScienceCourse,
} = require('../utils/fileFormats');

const RESOURCE_TYPES = ['pdf', 'doc', 'slides', 'link', 'video'];
const VISIBILITY_OPTIONS = ['all_learners', 'enrolled_only', 'restricted', 'admin_only'];
const RESOURCE_GROUPS = ['notes', 'materials'];
const MIXED_VALUE = '__mixed__';

const VISIBILITY_RANK = {
  all_learners: 0,
  enrolled_only: 1,
  restricted: 2,
  admin_only: 3,
};

function createHttpError(status, message, extra = {}) {
  const err = new Error(message);
  err.status = status;
  Object.assign(err, extra);
  return err;
}

function isLegacyHttpUrl(url) {
  return /^http:\/\//i.test(String(url || '').trim());
}

function hasDriveFolderReference(doc) {
  if (!doc) return false;
  if (Array.isArray(doc.nodes) && doc.nodes.some((n) => n && n.isFolder)) {
    return true;
  }
  const url = String(doc.url || '').trim();
  return /\/drive\/(?:u\/\d+\/)?folders\//i.test(url) || /drive\.google\.com\/folderview/i.test(url);
}

/**
 * Deterministic optimistic-concurrency signature for all Course-Specific
 * resources in a course so concurrent modifications are detected before write.
 */
function computeCourseResourcesVersion(docs = []) {
  const canonical = [...docs]
    .map((doc) => ({
      id: String(doc._id || doc.id || ''),
      topicId: String(doc.topicId || ''),
      topicTitle: String(doc.topicTitle || ''),
      topicOrder: Number(doc.topicOrder || 0),
      resourceGroup: String(doc.resourceGroup || 'materials'),
      itemOrder: Number(doc.itemOrder || 0),
      title: String(doc.title || ''),
      url: String(doc.url || ''),
      type: String(doc.type || 'pdf'),
      category: String(doc.category || 'General'),
      visibility: String(doc.visibility || 'all_learners'),
      description: String(doc.description || ''),
      isActive: doc.isActive !== false,
      updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : '',
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

function collapseTopicField(values, fallback) {
  const clean = values.map((v) => String(v ?? '').trim() || fallback);
  const unique = Array.from(new Set(clean));
  if (unique.length === 0) return fallback;
  if (unique.length === 1) return unique[0];
  return MIXED_VALUE;
}

/**
 * Chooses the safest default visibility for newly created rows under a Mixed topic
 * so adding an item never accidentally widens access beyond existing items.
 */
function resolveSafeNewItemVisibilityForMixedTopic(existingItemsInTopic = []) {
  if (!existingItemsInTopic.length) return 'all_learners';
  let strictest = 'all_learners';
  let maxRank = -1;
  for (const item of existingItemsInTopic) {
    const vis = VISIBILITY_OPTIONS.includes(item.visibility) ? item.visibility : 'all_learners';
    // Never default a newly created learner material to admin_only unless all are admin_only;
    // cap to restricted/enrolled_only when mixed so learners don't unexpectedly lose or gain access.
    const effectiveVis = vis === 'admin_only' ? 'restricted' : vis;
    const rank = VISIBILITY_RANK[effectiveVis] ?? 1;
    if (rank > maxRank) {
      maxRank = rank;
      strictest = effectiveVis;
    }
  }
  return strictest;
}

function isUnsupportedTransactionError(err) {
  if (!err) return false;
  if (err.code === 20 || err.codeName === 'IllegalOperation') return true;
  const msg = String(err.message || '');
  return (
    /transaction numbers are only allowed on a replica set member or mongos/i.test(msg) ||
    /does not support transactions/i.test(msg) ||
    /replica set/i.test(msg)
  );
}

/**
 * Runs DB writes inside a MongoDB transaction when supported (replica set / Atlas),
 * cleanly falling back to non-transactional writes only on standalone MongoDB servers.
 */
async function runWithOptionalTransaction(workFn, mongooseLib = mongoose) {
  let session = null;
  try {
    session = await mongooseLib.startSession();
  } catch {
    await workFn(null);
    return { usedTransaction: false };
  }

  try {
    let txResult;
    await session.withTransaction(async () => {
      txResult = await workFn(session);
    });
    return { usedTransaction: true, result: txResult };
  } catch (err) {
    if (isUnsupportedTransactionError(err)) {
      await session.endSession().catch(() => {});
      session = null;
      const result = await workFn(null);
      return { usedTransaction: false, result };
    }
    throw err;
  } finally {
    if (session) {
      await session.endSession().catch(() => {});
    }
  }
}

function serializeCourseTopicItem(doc, grantCountMap = new Map()) {
  const id = String(doc._id || doc.id);
  const grantCount = Number(grantCountMap.get(id) || 0);
  return {
    id,
    uuid: doc.uuid || '',
    resourceGroup: doc.resourceGroup === 'notes' ? 'notes' : 'materials',
    itemOrder: Number(doc.itemOrder || 0),
    type: RESOURCE_TYPES.includes(doc.type) ? doc.type : 'pdf',
    title: doc.title || '',
    url: doc.url || '',
    originalUrl: doc.url || '',
    category: doc.category || 'General',
    visibility: VISIBILITY_OPTIONS.includes(doc.visibility) ? doc.visibility : 'all_learners',
    description: doc.description || '',
    isActive: doc.isActive !== false,
    storageType: doc.storageType || (doc.storedFileId ? 'upload' : 'drive'),
    originalFilename: doc.originalFilename || '',
    fileExtension: doc.fileExtension || '',
    mimeType: doc.mimeType || '',
    fileSize: Number(doc.fileSize || 0),
    isMentorLiveSession: Boolean(doc.isMentorLiveSession || isMentorLiveSessionTitle(doc.topicTitle)),
    isLegacyHttp: isLegacyHttpUrl(doc.url),
    hasDriveFolder: hasDriveFolderReference(doc),
    nodeCount: Array.isArray(doc.nodes) ? doc.nodes.length : 0,
    grantCount,
    hasAccessGrants: grantCount > 0,
    updatedAt: doc.updatedAt || null,
  };
}

/**
 * Loads all Course-Specific resources for `courseId` grouped into ordered topics
 * with Notes and Materials arrays, Mixed detection, grant/folder flags, and version hash.
 */
async function getCourseTopicsPayload(
  courseId,
  {
    Course = CourseModel,
    Resource = ResourceModel,
    ResourceAccess = ResourceAccessModel,
  } = {}
) {
  if (!mongoose.isValidObjectId(courseId)) {
    throw createHttpError(404, 'Course not found.');
  }

  const course = await Course.findById(courseId).select('_id title slug').lean();
  if (!course) {
    throw createHttpError(404, 'Course not found.');
  }

  const docs = await Resource.find({
    courseId: course._id,
    isGlobal: { $ne: true },
    isPlacementChecklist: { $ne: true },
  })
    .sort({ topicOrder: 1, itemOrder: 1, createdAt: 1 })
    .lean();

  const resourceIds = docs.map((d) => d._id);
  const grantRows = resourceIds.length
    ? await ResourceAccess.aggregate([
        { $match: { resourceId: { $in: resourceIds } } },
        { $group: { _id: '$resourceId', count: { $sum: 1 } } },
      ])
    : [];
  const grantCountMap = new Map(grantRows.map((g) => [String(g._id), Number(g.count || 0)]));

  const version = computeCourseResourcesVersion(docs);

  const topicMap = new Map();
  for (const doc of docs) {
    const rawTopicTitle = String(doc.topicTitle || '').trim();
    const rawTopicId = String(doc.topicId || '').trim();
    const fallbackTitle = String(doc.category || '').trim() || 'General Resources';
    const resolvedTitle = rawTopicTitle || fallbackTitle;
    const key = rawTopicId
      ? `id:${rawTopicId}`
      : rawTopicTitle
      ? `title:${rawTopicTitle.toLowerCase()}`
      : `legacy:${fallbackTitle.toLowerCase()}`;

    if (!topicMap.has(key)) {
      const generatedTopicId = rawTopicId || crypto.createHash('sha1').update(`${course._id}:${key}`).digest('hex').slice(0, 24);
      topicMap.set(key, {
        topicId: generatedTopicId,
        topicTitle: resolvedTitle,
        topicOrder: Number.isFinite(Number(doc.topicOrder)) ? Number(doc.topicOrder) : topicMap.size,
        rawDocs: [],
      });
    }
    const bucket = topicMap.get(key);
    bucket.rawDocs.push(doc);
    if (Number.isFinite(Number(doc.topicOrder)) && Number(doc.topicOrder) < bucket.topicOrder) {
      bucket.topicOrder = Number(doc.topicOrder);
    }
  }

  const orderedTopics = Array.from(topicMap.values()).sort((a, b) => a.topicOrder - b.topicOrder);

  const topics = orderedTopics.map((group, idx) => {
    const items = group.rawDocs.map((d) => serializeCourseTopicItem(d, grantCountMap));
    const notes = items
      .filter((item) => item.resourceGroup === 'notes')
      .sort((a, b) => a.itemOrder - b.itemOrder);
    const materials = items
      .filter((item) => item.resourceGroup !== 'notes')
      .sort((a, b) => a.itemOrder - b.itemOrder);

    return {
      topicId: group.topicId,
      topicTitle: group.topicTitle,
      topicOrder: idx,
      category: collapseTopicField(
        group.rawDocs.map((d) => d.category),
        'General'
      ),
      visibility: collapseTopicField(
        group.rawDocs.map((d) => d.visibility),
        'all_learners'
      ),
      notes,
      materials,
      isMentorLiveSession: isMentorLiveSessionTitle(group.topicTitle),
    };
  });

  // Always include "Mentor Live Session Contents" above other topics in Data Science and Machine Learning
  if (
    isDataScienceCourse(course) &&
    !topics.some((t) => isMentorLiveSessionTitle(t.topicTitle))
  ) {
    topics.unshift({
      topicId: 'mentor-live-session-contents',
      topicTitle: MENTOR_LIVE_SESSION_FOLDER_TITLE,
      topicOrder: MENTOR_LIVE_SESSION_TOPIC_ORDER,
      category: MENTOR_LIVE_SESSION_FOLDER_TITLE,
      visibility: 'enrolled_only',
      isMentorLiveSession: true,
      notes: [],
      materials: [],
    });
  }

  return {
    course: {
      id: String(course._id),
      title: course.title,
      slug: course.slug || '',
    },
    version,
    topics,
  };
}

function validateHttpsOrUnchangedLegacyUrl(submittedUrl, existingDoc, itemTitleLabel = 'Resource URL') {
  const raw = String(submittedUrl ?? '').trim();
  if (!raw) {
    return { error: `${itemTitleLabel} is required.` };
  }

  const existingUrl = existingDoc ? String(existingDoc.url || '').trim() : null;
  const isUnchangedExisting = Boolean(existingDoc && raw === existingUrl);

  const basic = checkUrl(raw, { allowEmpty: false, label: itemTitleLabel });
  if (basic.error) {
    return { error: basic.error };
  }

  const parsed = new URL(basic.value);
  if (parsed.protocol === 'http:') {
    if (isUnchangedExisting) {
      return { value: existingUrl, isUnchangedLegacyHttp: true };
    }
    return { error: 'New or updated links must start with https://' };
  }

  if (parsed.protocol !== 'https:') {
    return { error: 'The resource link must start with https://' };
  }

  return { value: normaliseDriveLink(basic.value), isUnchangedLegacyHttp: false };
}

/**
 * Validates and persists all Course-Specific topics, Notes, Materials, reorders,
 * and explicit deletions for `courseId` with optimistic concurrency and transaction support.
 */
async function saveCourseTopics(
  courseId,
  payload = {},
  {
    userId = null,
    Course = CourseModel,
    Resource = ResourceModel,
    ResourceAccess = ResourceAccessModel,
    mongooseLib = mongoose,
  } = {}
) {
  if (!mongoose.isValidObjectId(courseId)) {
    throw createHttpError(404, 'Course not found.');
  }

  const course = await Course.findById(courseId).select('_id title slug').lean();
  if (!course) {
    throw createHttpError(404, 'Course not found.');
  }

  const existingDocs = await Resource.find({
    courseId: course._id,
    isGlobal: { $ne: true },
    isPlacementChecklist: { $ne: true },
  });

  const currentVersion = computeCourseResourcesVersion(existingDocs);
  const expectedVersion = String(payload?.expectedVersion || '').trim();
  if (!expectedVersion || expectedVersion !== currentVersion) {
    throw createHttpError(
      409,
      'This course’s resources changed since you opened the editor. Reload the latest topics before saving.',
      { code: 'STALE_COURSE_RESOURCES', currentVersion }
    );
  }

  const incomingTopics = payload?.topics;
  if (!Array.isArray(incomingTopics)) {
    throw createHttpError(400, 'Topics list is required.');
  }

  const rawDeletedIds = Array.isArray(payload?.deletedResourceIds) ? payload.deletedResourceIds : [];
  const existingById = new Map(existingDocs.map((d) => [String(d._id), d]));
  const explicitDeleteIds = new Set();

  for (const rawId of rawDeletedIds) {
    const cleanId = String(rawId || '').trim();
    if (!cleanId) continue;
    if (!existingById.has(cleanId)) {
      throw createHttpError(
        400,
        'One or more deleted resource IDs do not belong to this course or no longer exist.',
        { code: 'INVALID_DELETE_TARGET' }
      );
    }
    explicitDeleteIds.add(cleanId);
  }

  // Validate everything strictly before writing a single record
  const fieldErrors = { topics: {} };
  let hasErrors = false;

  const submittedIds = new Set();
  const operations = [];

  for (let tIdx = 0; tIdx < incomingTopics.length; tIdx++) {
    const topic = incomingTopics[tIdx] || {};
    const topicKey = String(topic.topicId || topic.clientKey || `topic_${tIdx}`);
    const topicErr = { items: {} };

    const topicTitle = String(topic.topicTitle ?? '').trim();
    if (!topicTitle) {
      topicErr.topicTitle = 'Topic title is required.';
      hasErrors = true;
    } else if (topicTitle.length > 160) {
      topicErr.topicTitle = 'Keep the topic title under 160 characters.';
      hasErrors = true;
    }

    const topicId = String(topic.topicId || '').trim() || crypto.randomUUID();
    const notesList = Array.isArray(topic.notes) ? topic.notes : [];
    const materialsList = Array.isArray(topic.materials) ? topic.materials : [];

    // Allow the pinned "Mentor Live Session Contents" folder to stay empty in the editor
    if (notesList.length + materialsList.length === 0 && isMentorLiveSessionTitle(topicTitle)) {
      continue;
    }

    if (notesList.length + materialsList.length === 0) {
      topicErr.empty = 'Add at least one Note or Material to this topic before saving.';
      hasErrors = true;
    }

    const topicCategory = String(topic.category ?? '').trim();
    const topicVisibility = String(topic.visibility ?? '').trim();

    const isMixedCategory = !topicCategory || topicCategory === MIXED_VALUE;
    const isMixedVisibility = !topicVisibility || topicVisibility === MIXED_VALUE;

    if (!isMixedVisibility && !VISIBILITY_OPTIONS.includes(topicVisibility)) {
      topicErr.visibility = 'Visibility must be all_learners, enrolled_only, restricted, or admin_only.';
      hasErrors = true;
    }
    if (!isMixedCategory && topicCategory.length > 80) {
      topicErr.category = 'Keep the category under 80 characters.';
      hasErrors = true;
    }

    // Collect existing items inside this topic for safe new-row defaults under Mixed mode
    const existingDocsInTopic = [...notesList, ...materialsList]
      .map((item) => (item?.id ? existingById.get(String(item.id)) : null))
      .filter(Boolean);

    const safeNewVisibility = isMixedVisibility
      ? resolveSafeNewItemVisibilityForMixedTopic(existingDocsInTopic)
      : topicVisibility;
    const safeNewCategory = isMixedCategory
      ? String(existingDocsInTopic[0]?.category || 'General').trim() || 'General'
      : topicCategory || 'General';

    const processGroup = (list, groupName) => {
      for (let iIdx = 0; iIdx < list.length; iIdx++) {
        const item = list[iIdx] || {};
        const itemKey = String(item.id || item.clientKey || `${groupName}_${iIdx}`);
        const itemErr = {};

        const existingId = item.id ? String(item.id).trim() : '';
        let existingDoc = null;
        if (existingId) {
          existingDoc = existingById.get(existingId);
          if (!existingDoc) {
            itemErr.title = 'Existing resource not found in this course.';
            hasErrors = true;
          } else if (explicitDeleteIds.has(existingId)) {
            itemErr.title = 'Resource cannot be both kept and deleted.';
            hasErrors = true;
          } else if (submittedIds.has(existingId)) {
            itemErr.title = 'Duplicate existing resource reference.';
            hasErrors = true;
          } else {
            submittedIds.add(existingId);
          }
        }

        const itemTitle = String(item.title ?? '').trim();
        if (!itemTitle) {
          itemErr.title = 'Resource title is required.';
          hasErrors = true;
        } else if (itemTitle.length > 160) {
          itemErr.title = 'Keep the title under 160 characters.';
          hasErrors = true;
        }

        const itemType = String(item.type || 'pdf').trim();
        if (!RESOURCE_TYPES.includes(itemType)) {
          itemErr.type = 'Invalid resource type.';
          hasErrors = true;
        }

        // Directly uploaded files (storageType === 'upload') do not require an external https:// URL
        const isUploadedFile = Boolean(existingDoc && (existingDoc.storageType === 'upload' || existingDoc.storedFileId));
        let resolvedUrl = existingDoc ? existingDoc.url || '' : '';
        if (!isUploadedFile) {
          const linkCheck = validateHttpsOrUnchangedLegacyUrl(item.url, existingDoc, 'URL');
          if (linkCheck.error) {
            itemErr.url = linkCheck.error;
            hasErrors = true;
          } else {
            resolvedUrl = linkCheck.value;
          }
        }

        if (Object.keys(itemErr).length > 0) {
          topicErr.items[itemKey] = itemErr;
        } else {
          // Preserve item-level category/visibility when topic is in Mixed mode;
          // also always preserve fields not edited per row (`description`, `isActive`, `uuid`, `nodes`, etc.)
          const resolvedCategory = isMixedCategory
            ? existingDoc
              ? existingDoc.category || 'General'
              : String(item.category || safeNewCategory).trim() || 'General'
            : topicCategory;

          const resolvedVisibility = isMixedVisibility
            ? existingDoc
              ? existingDoc.visibility || 'all_learners'
              : VISIBILITY_OPTIONS.includes(item.visibility)
              ? item.visibility
              : safeNewVisibility
            : topicVisibility;

          operations.push({
            existingDoc,
            data: {
              courseId: course._id,
              isGlobal: false,
              isPlacementChecklist: false,
              topicId,
              topicTitle,
              topicOrder: isMentorLiveSessionTitle(topicTitle) ? MENTOR_LIVE_SESSION_TOPIC_ORDER : tIdx,
              isMentorLiveSession: isMentorLiveSessionTitle(topicTitle),
              resourceGroup: RESOURCE_GROUPS.includes(groupName) ? groupName : 'materials',
              itemOrder: iIdx,
              type: itemType,
              title: itemTitle,
              url: resolvedUrl,
              category: resolvedCategory,
              visibility: resolvedVisibility,
              // Preserved fields
              description: existingDoc ? existingDoc.description || '' : String(item.description || '').trim(),
              isActive: existingDoc ? existingDoc.isActive !== false : item.isActive !== false,
            },
          });
        }
      }
    };

    processGroup(notesList, 'notes');
    processGroup(materialsList, 'materials');

    if (
      topicErr.topicTitle ||
      topicErr.empty ||
      topicErr.visibility ||
      topicErr.category ||
      Object.keys(topicErr.items).length > 0
    ) {
      fieldErrors.topics[topicKey] = topicErr;
    }
  }

  if (hasErrors) {
    throw createHttpError(400, 'Please fix the highlighted validation errors before saving.', {
      code: 'VALIDATION_ERROR',
      fieldErrors,
    });
  }

  // Delete ONLY explicitly removed IDs; refuse to silently drop existing DB items missing from payload
  const unaccountedExisting = [];
  for (const existingDoc of existingDocs) {
    const idStr = String(existingDoc._id);
    if (!submittedIds.has(idStr) && !explicitDeleteIds.has(idStr)) {
      unaccountedExisting.push({ id: idStr, title: existingDoc.title });
    }
  }
  if (unaccountedExisting.length > 0) {
    throw createHttpError(
      400,
      `Save aborted because ${unaccountedExisting.length} existing course resource(s) were omitted without being marked for deletion. Reload the course and try again.`,
      {
        code: 'UNACCOUNTED_EXISTING_RESOURCES',
        missingIds: unaccountedExisting.map((x) => x.id),
      }
    );
  }

  let createdCount = 0;
  let updatedCount = 0;
  const deleteIdList = Array.from(explicitDeleteIds);

  const { usedTransaction } = await runWithOptionalTransaction(async (session) => {
    for (const op of operations) {
      if (op.existingDoc) {
        const doc = op.existingDoc;
        const existingUuid = doc.uuid;
        doc.set(op.data);
        if (existingUuid) doc.uuid = existingUuid;
        if (session) {
          await doc.save({ session });
        } else {
          await doc.save();
        }
        updatedCount += 1;
      } else {
        const createPayload = {
          ...op.data,
          createdBy: userId || undefined,
        };
        if (session) {
          await Resource.create([createPayload], { session });
        } else {
          await Resource.create(createPayload);
        }
        createdCount += 1;
      }
    }

    if (deleteIdList.length > 0) {
      const delQuery = Resource.deleteMany({ _id: { $in: deleteIdList }, courseId: course._id });
      const accessQuery = ResourceAccess.deleteMany({ resourceId: { $in: deleteIdList } });
      if (session) {
        await delQuery.session(session);
        await accessQuery.session(session);
      } else {
        await delQuery;
        await accessQuery;
      }
    }
  }, mongooseLib);

  const updatedTopicsPayload = await getCourseTopicsPayload(course._id, {
    Course,
    Resource,
    ResourceAccess,
  });

  return {
    ...updatedTopicsPayload,
    summary: {
      createdCount,
      updatedCount,
      deletedCount: deleteIdList.length,
      usedTransaction,
    },
  };
}

module.exports = {
  MIXED_VALUE,
  RESOURCE_TYPES,
  VISIBILITY_OPTIONS,
  computeCourseResourcesVersion,
  isLegacyHttpUrl,
  hasDriveFolderReference,
  validateHttpsOrUnchangedLegacyUrl,
  runWithOptionalTransaction,
  getCourseTopicsPayload,
  saveCourseTopics,
};
