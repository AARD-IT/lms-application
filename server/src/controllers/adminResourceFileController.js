const crypto = require('crypto');
const mongoose = require('mongoose');
const Course = require('../models/Course');
const Resource = require('../models/Resource');
const ResourceAccess = require('../models/ResourceAccess');
const StoredFile = require('../models/StoredFile');
const activity = require('../services/activityService');
const { notifyUsers } = require('../services/notificationService');
const { learnerIdsWithAccess } = require('../services/enrolmentService');
const driveService = require('../services/googleDriveService');
const {
  MENTOR_LIVE_SESSION_FOLDER_TITLE,
  MENTOR_LIVE_SESSION_TOPIC_ORDER,
  isMentorLiveSessionTitle,
  isDataScienceCourse,
  detectFileFormatFromBuffer,
  ensureFilenameExtension,
  generateStoredFilename,
  needsPdfConversion,
} = require('../utils/fileFormats');
const {
  isLibreOfficeAvailable,
  getOrCreateConvertedPdfForResource,
} = require('../services/documentConversionService');

const VISIBILITY_OPTIONS = ['all_learners', 'enrolled_only', 'restricted', 'admin_only'];

function streamToBuffer(stream, maxBytes = 50 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    stream.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        stream.destroy();
        const err = new Error('File exceeds safe inspection size limit.');
        err.status = 413;
        return reject(err);
      }
      chunks.push(chunk);
    });
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

function serializeAdminResource(resource) {
  const json = resource.toJSON ? resource.toJSON() : { ...resource };
  return {
    ...json,
    _id: String(resource._id),
    id: String(resource._id),
    uuid: resource.uuid,
    courseId: resource.courseId ? String(resource.courseId) : null,
    storageType: resource.storageType || (resource.storedFileId ? 'upload' : 'drive'),
    originalFilename: resource.originalFilename || '',
    fileExtension: resource.fileExtension || '',
    mimeType: resource.mimeType || '',
    fileSize: Number(resource.fileSize || 0),
    isMentorLiveSession: Boolean(
      resource.isMentorLiveSession || isMentorLiveSessionTitle(resource.topicTitle)
    ),
    needsConversion: needsPdfConversion(resource.fileExtension || resource.mimeType),
    hasConvertedPdf: Boolean(resource.convertedPdfFileId),
    resourcePath: resource.uuid ? `/resources/${resource.uuid}` : null,
  };
}

/**
 * Resolves the canonical topic metadata for an upload.
 * If uploading into "Mentor Live Session Contents", pins topicOrder = -100 so it
 * always appears ABOVE Linear Regression, Logistic Regression and Ensemble Learning,
 * and defaults visibility to 'enrolled_only' so only enrolled students can view it.
 */
async function resolveTargetTopic(courseId, { topicId, topicTitle, visibility }) {
  const cleanTitle = String(topicTitle || '').trim();
  const isMentor = isMentorLiveSessionTitle(cleanTitle);

  if (isMentor) {
    const existing = await Resource.findOne({
      courseId,
      isGlobal: { $ne: true },
      $or: [
        { isMentorLiveSession: true },
        { topicTitle: new RegExp(`^${MENTOR_LIVE_SESSION_FOLDER_TITLE}$`, 'i') },
      ],
    })
      .select('topicId topicTitle topicOrder')
      .lean();

    return {
      topicId: existing?.topicId || String(topicId || '').trim() || 'mentor-live-session-contents',
      topicTitle: MENTOR_LIVE_SESSION_FOLDER_TITLE,
      topicOrder: MENTOR_LIVE_SESSION_TOPIC_ORDER,
      isMentorLiveSession: true,
      visibility: VISIBILITY_OPTIONS.includes(visibility) ? visibility : 'enrolled_only',
    };
  }

  if (cleanTitle) {
    const escaped = cleanTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const existing = await Resource.findOne({
      courseId,
      isGlobal: { $ne: true },
      ...(topicId ? { $or: [{ topicId }, { topicTitle: new RegExp(`^${escaped}$`, 'i') }] } : { topicTitle: new RegExp(`^${escaped}$`, 'i') }),
    })
      .select('topicId topicTitle topicOrder')
      .lean();

    let nextOrder = 0;
    if (existing) {
      nextOrder = Number(existing.topicOrder || 0);
    } else {
      const last = await Resource.findOne({
        courseId,
        isGlobal: { $ne: true },
        topicOrder: { $gte: 0 },
      })
        .sort({ topicOrder: -1 })
        .select('topicOrder')
        .lean();
      nextOrder = last ? Number(last.topicOrder || 0) + 1 : 0;
    }

    return {
      topicId: existing?.topicId || String(topicId || '').trim() || crypto.randomUUID(),
      topicTitle: cleanTitle,
      topicOrder: nextOrder,
      isMentorLiveSession: false,
      visibility: VISIBILITY_OPTIONS.includes(visibility) ? visibility : 'enrolled_only',
    };
  }

  // General Materials (no topic)
  return {
    topicId: '',
    topicTitle: '',
    topicOrder: 0,
    isMentorLiveSession: false,
    visibility: VISIBILITY_OPTIONS.includes(visibility) ? visibility : 'enrolled_only',
  };
}

/**
 * POST /api/admin/courses/:courseId/resources/upload
 * Multipart upload for PDFs, DOC/DOCX/PPT/PPTX, XLS/XLSX/CSV/TSV, IPYNB, code, TXT, images.
 * Stored privately in MongoDB `StoredFile` — NEVER exposed as a public `/uploads/` URL.
 */
async function uploadCourseResourceFile(req, res, next) {
  try {
    const { courseId } = req.params;
    if (!mongoose.isValidObjectId(courseId)) {
      return res.status(404).json({ error: 'Course not found.' });
    }

    const course = await Course.findById(courseId).select('_id title slug');
    if (!course) {
      return res.status(404).json({ error: 'Course not found.' });
    }

    const detected = req.detectedFileFormat;
    if (!detected || !detected.supported) {
      return res.status(400).json({
        error: detected?.reason || 'Unsupported file format.',
        code: 'UNSUPPORTED_FILE_FORMAT',
      });
    }

    const rawBodyTitle = String(req.body?.title || '').trim();
    const baseNameNoExt = String(detected.repairedFilename || req.file.originalname || 'Document')
      .replace(/\.[^.]+$/, '')
      .trim();
    const finalTitle = (rawBodyTitle || baseNameNoExt || 'Study Material').slice(0, 160);
    const description = String(req.body?.description || '').trim().slice(0, 1000);
    const category = String(req.body?.category || '').trim().slice(0, 80) || (
      isMentorLiveSessionTitle(req.body?.topicTitle) ? MENTOR_LIVE_SESSION_FOLDER_TITLE : 'General'
    );
    const resourceGroup = req.body?.resourceGroup === 'notes' ? 'notes' : 'materials';

    const topicMeta = await resolveTargetTopic(course._id, {
      topicId: req.body?.topicId,
      topicTitle: req.body?.topicTitle,
      visibility: req.body?.visibility,
    });

    const storedFilename = generateStoredFilename(detected.ext);
    const storedFile = await StoredFile.create({
      filename: storedFilename,
      originalName: detected.repairedFilename,
      fileExtension: detected.ext,
      contentType: detected.mime,
      size: req.file.buffer.length,
      data: req.file.buffer,
      uploadedBy: req.user._id,
    });

    const lastInGroup = await Resource.findOne({
      courseId: course._id,
      topicId: topicMeta.topicId,
      resourceGroup,
    })
      .sort({ itemOrder: -1 })
      .select('itemOrder')
      .lean();
    const itemOrder = lastInGroup ? Number(lastInGroup.itemOrder || 0) + 1 : 0;

    const resource = await Resource.create({
      courseId: course._id,
      isGlobal: false,
      isPlacementChecklist: false,
      storageType: 'upload',
      storedFileId: storedFile._id,
      url: '',
      originalFilename: detected.repairedFilename,
      fileExtension: detected.ext,
      mimeType: detected.mime,
      fileSize: req.file.buffer.length,
      type: detected.resourceType || 'doc',
      title: finalTitle,
      description,
      category,
      topicId: topicMeta.topicId,
      topicTitle: topicMeta.topicTitle,
      topicOrder: topicMeta.topicOrder,
      isMentorLiveSession: topicMeta.isMentorLiveSession,
      resourceGroup,
      itemOrder,
      visibility: topicMeta.visibility,
      isActive: true,
      createdBy: req.user._id,
    });

    // Best-effort eager PDF conversion for DOC/DOCX/PPT/PPTX if LibreOffice is available
    let conversionWarning = '';
    if (detected.needsConversion) {
      if (isLibreOfficeAvailable()) {
        try {
          await getOrCreateConvertedPdfForResource(resource, req.file.buffer, {
            extension: detected.ext,
            originalName: detected.repairedFilename,
            uploadedBy: req.user._id,
          });
        } catch (convErr) {
          conversionWarning = convErr.message;
        }
      } else {
        conversionWarning =
          'Uploaded successfully, but LibreOffice is not installed on the server so Office-to-PDF preview conversion will run once LibreOffice is available.';
      }
    }

    await notifyUsers(await learnerIdsWithAccess(course._id), {
      type: 'course_update',
      title: topicMeta.isMentorLiveSession ? 'New Mentor Live Session material' : 'New study material',
      message: `"${resource.title}" was added to ${topicMeta.topicTitle || course.title}.`,
      courseId: course._id,
      link: '/resources',
    });

    await activity.log(req, {
      category: 'course',
      action: 'resource.file_uploaded',
      summary: `Uploaded "${resource.title}" (${detected.ext}, ${detected.mime}) to "${topicMeta.topicTitle || 'General Materials'}" in "${course.title}"`,
      entityType: 'resource',
      entityId: resource._id,
      meta: {
        courseId: String(course._id),
        fileExtension: detected.ext,
        mimeType: detected.mime,
        fileSize: req.file.buffer.length,
        isMentorLiveSession: topicMeta.isMentorLiveSession,
      },
    });

    res.status(201).json({
      resource: serializeAdminResource(resource),
      repairedMetadata: Boolean(detected.wasRepaired),
      ...(conversionWarning ? { warning: conversionWarning } : {}),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * PUT/PATCH /api/admin/resources/:id/rename
 * Renames a course resource (title/description/visibility/group/topic) without losing its file or UUID.
 */
async function renameCourseResource(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(404).json({ error: 'Resource not found.' });
    }

    const resource = await Resource.findById(id);
    if (!resource) {
      return res.status(404).json({ error: 'Resource not found.' });
    }

    if (req.body?.title !== undefined) {
      const cleanTitle = String(req.body.title).trim();
      if (!cleanTitle) {
        return res.status(400).json({ error: 'Please enter a valid resource title.' });
      }
      if (cleanTitle.length > 160) {
        return res.status(400).json({ error: 'Keep the title under 160 characters.' });
      }
      resource.title = cleanTitle;
    }

    if (req.body?.description !== undefined) {
      resource.description = String(req.body.description || '').trim().slice(0, 1000);
    }

    if (req.body?.visibility !== undefined) {
      const vis = String(req.body.visibility).trim();
      if (!VISIBILITY_OPTIONS.includes(vis)) {
        return res.status(400).json({ error: 'Invalid visibility option.' });
      }
      resource.visibility = vis;
    }

    if (req.body?.resourceGroup !== undefined) {
      resource.resourceGroup = req.body.resourceGroup === 'notes' ? 'notes' : 'materials';
    }

    if (req.body?.isActive !== undefined) {
      resource.isActive = Boolean(req.body.isActive);
    }

    await resource.save();

    await activity.log(req, {
      category: 'course',
      action: 'resource.renamed',
      summary: `Renamed resource to "${resource.title}"`,
      entityType: 'resource',
      entityId: resource._id,
    });

    res.json({ resource: serializeAdminResource(resource) });
  } catch (err) {
    next(err);
  }
}

/**
 * PUT /api/admin/resources/:id/replace
 * Replaces the underlying file for an existing course resource while keeping its UUID,
 * folder placement, and student history intact. Cleans up old StoredFile + converted PDF cache.
 */
async function replaceCourseResourceFile(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(404).json({ error: 'Resource not found.' });
    }

    const resource = await Resource.findById(id);
    if (!resource) {
      return res.status(404).json({ error: 'Resource not found.' });
    }

    const detected = req.detectedFileFormat;
    if (!detected || !detected.supported) {
      return res.status(400).json({
        error: detected?.reason || 'Unsupported file format.',
        code: 'UNSUPPORTED_FILE_FORMAT',
      });
    }

    const oldStoredFileId = resource.storedFileId;
    const oldConvertedPdfId = resource.convertedPdfFileId;

    const newStoredFile = await StoredFile.create({
      filename: generateStoredFilename(detected.ext),
      originalName: detected.repairedFilename,
      fileExtension: detected.ext,
      contentType: detected.mime,
      size: req.file.buffer.length,
      data: req.file.buffer,
      uploadedBy: req.user._id,
    });

    resource.storageType = 'upload';
    resource.storedFileId = newStoredFile._id;
    resource.convertedPdfFileId = null;
    resource.driveFolderId = null;
    resource.url = '';
    resource.originalFilename = detected.repairedFilename;
    resource.fileExtension = detected.ext;
    resource.mimeType = detected.mime;
    resource.fileSize = req.file.buffer.length;
    resource.type = detected.resourceType || resource.type;
    if (req.body?.title && String(req.body.title).trim()) {
      resource.title = String(req.body.title).trim().slice(0, 160);
    }

    await resource.save();

    // Remove superseded binary & cached PDF conversion
    const obsoleteIds = [oldStoredFileId, oldConvertedPdfId].filter(Boolean);
    if (obsoleteIds.length > 0) {
      await StoredFile.deleteMany({ _id: { $in: obsoleteIds } }).catch(() => {});
    }

    let conversionWarning = '';
    if (detected.needsConversion) {
      if (isLibreOfficeAvailable()) {
        try {
          await getOrCreateConvertedPdfForResource(resource, req.file.buffer, {
            extension: detected.ext,
            originalName: detected.repairedFilename,
            uploadedBy: req.user._id,
          });
        } catch (convErr) {
          conversionWarning = convErr.message;
        }
      } else {
        conversionWarning =
          'File replaced successfully, but LibreOffice is not installed on the server so Office-to-PDF conversion will run once LibreOffice is available.';
      }
    }

    await activity.log(req, {
      category: 'course',
      action: 'resource.file_replaced',
      summary: `Replaced file for "${resource.title}" with "${detected.repairedFilename}" (${detected.mime})`,
      entityType: 'resource',
      entityId: resource._id,
      meta: {
        fileExtension: detected.ext,
        mimeType: detected.mime,
        fileSize: req.file.buffer.length,
      },
    });

    res.json({
      resource: serializeAdminResource(resource),
      ...(conversionWarning ? { warning: conversionWarning } : {}),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Deletes a Resource and cleans up its private StoredFile + converted PDF cache + ResourceAccess grants.
 */
async function deleteResourceAndFiles(resourceId) {
  const resource = await Resource.findByIdAndDelete(resourceId);
  if (!resource) return null;

  const fileIds = [resource.storedFileId, resource.convertedPdfFileId].filter(Boolean);
  await Promise.all([
    ResourceAccess.deleteMany({ resourceId: resource._id }),
    fileIds.length > 0 ? StoredFile.deleteMany({ _id: { $in: fileIds } }) : Promise.resolve(),
    StoredFile.deleteMany({ sourceResourceId: resource._id }),
  ]);

  return resource;
}

/**
 * Scans all existing Resource + StoredFile records (and optionally Drive-backed items)
 * to detect true file format via magic bytes and repair missing extensions / generic MIME types.
 */
async function repairExistingResourceMetadata({ inspectDrive = false, dryRun = false } = {}) {
  const report = {
    scannedUploads: 0,
    repairedUploads: [],
    scannedDrive: 0,
    repairedDrive: [],
    skipped: [],
    errors: [],
  };

  // 1. Repair StoredFile-backed Resource records
  const uploadedResources = await Resource.find({
    $or: [{ storedFileId: { $ne: null } }, { storageType: 'upload' }],
  });

  for (const resDoc of uploadedResources) {
    report.scannedUploads += 1;
    try {
      if (!resDoc.storedFileId) {
        report.skipped.push({ id: String(resDoc._id), title: resDoc.title, reason: 'No storedFileId attached' });
        continue;
      }
      const stored = await StoredFile.findById(resDoc.storedFileId);
      if (!stored?.data?.length) {
        report.skipped.push({ id: String(resDoc._id), title: resDoc.title, reason: 'StoredFile binary missing' });
        continue;
      }

      const detected = detectFileFormatFromBuffer(stored.data, {
        originalName: stored.originalName || resDoc.originalFilename || resDoc.title,
        mimeType: stored.contentType || resDoc.mimeType,
      });

      if (!detected.supported) {
        report.skipped.push({ id: String(resDoc._id), title: resDoc.title, reason: detected.reason });
        continue;
      }

      const needsRepair =
        resDoc.fileExtension !== detected.ext ||
        resDoc.mimeType !== detected.mime ||
        resDoc.originalFilename !== detected.repairedFilename ||
        stored.contentType !== detected.mime ||
        stored.fileExtension !== detected.ext ||
        stored.originalName !== detected.repairedFilename;

      if (!needsRepair) continue;

      const change = {
        id: String(resDoc._id),
        title: resDoc.title,
        before: {
          originalFilename: resDoc.originalFilename || stored.originalName,
          fileExtension: resDoc.fileExtension || stored.fileExtension || '',
          mimeType: resDoc.mimeType || stored.contentType || '',
        },
        after: {
          originalFilename: detected.repairedFilename,
          fileExtension: detected.ext,
          mimeType: detected.mime,
          type: detected.resourceType,
        },
      };

      if (!dryRun) {
        stored.originalName = detected.repairedFilename;
        stored.fileExtension = detected.ext;
        stored.contentType = detected.mime;
        await stored.save();

        resDoc.originalFilename = detected.repairedFilename;
        resDoc.fileExtension = detected.ext;
        resDoc.mimeType = detected.mime;
        resDoc.fileSize = stored.data.length;
        resDoc.type = detected.resourceType || resDoc.type;
        await resDoc.save();
      }
      report.repairedUploads.push(change);
    } catch (err) {
      report.errors.push({ id: String(resDoc._id), title: resDoc.title, error: err.message });
    }
  }

  // 2. Also repair standalone StoredFile documents missing extension/MIME
  const looseFiles = await StoredFile.find({
    isConvertedCache: { $ne: true },
    $or: [
      { contentType: { $in: ['', 'application/octet-stream', 'binary/octet-stream'] } },
      { fileExtension: { $in: ['', null] } },
    ],
  });
  for (const sf of looseFiles) {
    if (!sf.data?.length) continue;
    try {
      const detected = detectFileFormatFromBuffer(sf.data, {
        originalName: sf.originalName,
        mimeType: sf.contentType,
      });
      if (!detected.supported) continue;
      if (sf.contentType !== detected.mime || sf.fileExtension !== detected.ext || sf.originalName !== detected.repairedFilename) {
        if (!dryRun) {
          sf.originalName = detected.repairedFilename;
          sf.fileExtension = detected.ext;
          sf.contentType = detected.mime;
          await sf.save();
        }
        report.repairedUploads.push({
          storedFileId: String(sf._id),
          originalName: sf.originalName,
          after: { ext: detected.ext, mime: detected.mime },
        });
      }
    } catch (err) {
      report.errors.push({ storedFileId: String(sf._id), error: err.message });
    }
  }

  // 3. Optionally inspect Google Drive-backed resources missing extension/MIME
  if (inspectDrive && driveService.isConfigured()) {
    const driveResources = await Resource.find({
      storageType: { $ne: 'upload' },
      driveFolderId: { $ne: null },
    });

    for (const resDoc of driveResources) {
      report.scannedDrive += 1;
      try {
        const meta = await driveService.getDriveItemMetadata(resDoc.driveFolderId);
        if (meta.mimeType === 'application/vnd.google-apps.folder') continue;
        if (meta.mimeType.startsWith('application/vnd.google-apps.')) continue;

        const mimeLower = String(meta.mimeType || '').toLowerCase();
        const hasExt = /\.[a-z0-9]{1,8}$/i.test(meta.name || '');
        if (hasExt && mimeLower && mimeLower !== 'application/octet-stream') continue;

        const streamRes = await driveService.getDriveResourceContent(resDoc.driveFolderId);
        const buf = await streamToBuffer(streamRes.stream, 30 * 1024 * 1024);
        const detected = detectFileFormatFromBuffer(buf, {
          originalName: meta.name || resDoc.title,
          mimeType: meta.mimeType,
        });
        if (!detected.supported) {
          report.skipped.push({ id: String(resDoc._id), title: resDoc.title, reason: detected.reason });
          continue;
        }

        const repairedName = ensureFilenameExtension(meta.name || resDoc.title, detected.ext);
        if (!dryRun) {
          resDoc.originalFilename = repairedName;
          resDoc.fileExtension = detected.ext;
          resDoc.mimeType = detected.mime;
          resDoc.fileSize = meta.size || buf.length;
          resDoc.type = detected.resourceType || resDoc.type;
          await resDoc.save();
        }
        report.repairedDrive.push({
          id: String(resDoc._id),
          title: resDoc.title,
          before: { name: meta.name, mimeType: meta.mimeType },
          after: { originalFilename: repairedName, fileExtension: detected.ext, mimeType: detected.mime },
        });
      } catch (err) {
        report.errors.push({ id: String(resDoc._id), title: resDoc.title, error: err.message });
      }
    }
  }

  return report;
}

/** POST /api/admin/resources/repair-metadata */
async function repairMetadataEndpoint(req, res, next) {
  try {
    const inspectDrive = Boolean(req.body?.inspectDrive);
    const dryRun = Boolean(req.body?.dryRun);
    const report = await repairExistingResourceMetadata({ inspectDrive, dryRun });
    await activity.log(req, {
      category: 'course',
      action: 'resource.metadata_repaired',
      summary: `Repaired resource metadata (${report.repairedUploads.length} uploaded, ${report.repairedDrive.length} Drive items${dryRun ? ', dry run' : ''})`,
      entityType: 'resource',
    });
    res.json(report);
  } catch (err) {
    next(err);
  }
}

/**
 * Ensures the "Data Science and Machine Learning" course has a clean folder definition
 * reference returned to clients even when the folder is empty.
 */
function getPinnedFoldersForCourse(course) {
  if (!isDataScienceCourse(course)) return [];
  return [
    {
      topicId: 'mentor-live-session-contents',
      topicTitle: MENTOR_LIVE_SESSION_FOLDER_TITLE,
      topicOrder: MENTOR_LIVE_SESSION_TOPIC_ORDER,
      isMentorLiveSession: true,
      defaultVisibility: 'enrolled_only',
    },
  ];
}

module.exports = {
  uploadCourseResourceFile,
  renameCourseResource,
  replaceCourseResourceFile,
  deleteResourceAndFiles,
  repairExistingResourceMetadata,
  repairMetadataEndpoint,
  getPinnedFoldersForCourse,
  serializeAdminResource,
};
