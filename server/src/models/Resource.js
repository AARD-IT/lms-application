const crypto = require('crypto');
const mongoose = require('mongoose');
const { extractDriveInfo } = require('../services/googleDriveService');
const { isMentorLiveSessionTitle } = require('../utils/fileFormats');

const resourceNodeSchema = new mongoose.Schema(
  {
    uuid: { type: String, required: true, trim: true },
    parentUuid: { type: String, required: true, trim: true },
    driveId: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    isFolder: { type: Boolean, default: false },
    mimeType: { type: String, default: 'application/octet-stream' },
  },
  { _id: false }
);

const resourceSchema = new mongoose.Schema(
  {
    // Public, cryptographically random LMS identifier for browser URLs (`/resources/:uuid`)
    uuid: {
      type: String,
      required: true,
      unique: true,
      index: true,
      default: () => crypto.randomUUID(),
    },
    // Private Google Drive folder or file ID derived from `url` (never exposed to learners)
    driveFolderId: { type: String, default: null, trim: true, index: true },
    // Persistent UUID -> Drive ID hierarchy for subfolders & nested files (private, stripped from toJSON)
    nodes: { type: [resourceNodeSchema], default: [] },
    // Optional course association: null for Global Resources, or ObjectId for course-specific
    courseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', default: null, index: true },
    topicId: { type: String, default: '', trim: true, index: true },
    topicTitle: { type: String, default: '', trim: true, index: true },
    topicOrder: { type: Number, default: 0 },
    resourceGroup: {
      type: String,
      enum: ['notes', 'materials'],
      default: 'materials',
    },
    itemOrder: { type: Number, default: 0 },
    isGlobal: { type: Boolean, default: false, index: true },
    isPlacementChecklist: { type: Boolean, default: false, index: true },
    title: { type: String, required: true, trim: true },
    description: { type: String, default: '', trim: true },
    // A shareable or private Drive/resource link managed by Admin (omitted from learner payloads).
    // Optional for directly uploaded files stored privately in MongoDB (`storageType: 'upload'`).
    url: { type: String, default: '', trim: true },
    // Storage backing: 'drive' (Google Drive proxy), 'upload' (private StoredFile), or 'external'
    storageType: {
      type: String,
      enum: ['drive', 'upload', 'external'],
      default: 'drive',
      index: true,
    },
    // Private reference to uploaded binary in StoredFile (never exposed to learners)
    storedFileId: { type: mongoose.Schema.Types.ObjectId, ref: 'StoredFile', default: null, index: true },
    // Cached server-converted PDF (LibreOffice output for DOC/DOCX/PPT/PPTX)
    convertedPdfFileId: { type: mongoose.Schema.Types.ObjectId, ref: 'StoredFile', default: null },
    // Original file metadata preserved on upload and repaired on legacy records
    originalFilename: { type: String, default: '', trim: true },
    fileExtension: { type: String, default: '', trim: true },
    mimeType: { type: String, default: '', trim: true },
    fileSize: { type: Number, default: 0 },
    isMentorLiveSession: { type: Boolean, default: false, index: true },
    type: {
      type: String,
      enum: ['pdf', 'doc', 'slides', 'link', 'video'],
      default: 'pdf',
      index: true,
    },
    category: { type: String, default: 'General', trim: true, index: true },
    visibility: {
      type: String,
      enum: ['all_learners', 'enrolled_only', 'restricted', 'admin_only'],
      default: 'all_learners',
      index: true,
    },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

resourceSchema.index({ courseId: 1, topicOrder: 1, resourceGroup: 1, itemOrder: 1, createdAt: 1 });
resourceSchema.index({ courseId: 1, createdAt: 1 });
resourceSchema.index({ isGlobal: 1, visibility: 1 });
resourceSchema.index({ 'nodes.uuid': 1 });

resourceSchema.pre('validate', function (next) {
  if (!this.uuid || typeof this.uuid !== 'string' || !this.uuid.trim()) {
    this.uuid = crypto.randomUUID();
  }
  if (this.storedFileId) {
    this.storageType = 'upload';
    this.driveFolderId = null;
  } else {
    const info = extractDriveInfo(this.url);
    if (info.isDrive && info.driveId) {
      this.storageType = 'drive';
      this.driveFolderId = info.driveId;
    } else if (this.isModified('url')) {
      this.driveFolderId = null;
      if (this.url) this.storageType = 'external';
    }
    if (!this.url && this.storageType !== 'upload') {
      return next(new Error('Either an uploaded file or a valid resource URL is required.'));
    }
  }
  if (this.isModified('topicTitle') || this.isNew) {
    this.isMentorLiveSession = isMentorLiveSessionTitle(this.topicTitle);
  }
  next();
});

resourceSchema.statics.ensureResourceUuids = async function ensureResourceUuids() {
  const missing = await this.find({
    $or: [
      { uuid: { $exists: false } },
      { uuid: null },
      { uuid: '' },
      { isActive: { $exists: false } },
      { driveFolderId: { $exists: false } },
    ],
  });

  let updated = 0;
  for (const doc of missing) {
    let changed = false;
    if (!doc.uuid || !String(doc.uuid).trim()) {
      doc.uuid = crypto.randomUUID();
      changed = true;
    }
    if (doc.isActive === undefined || doc.isActive === null) {
      doc.isActive = true;
      changed = true;
    }
    const info = extractDriveInfo(doc.url);
    const derivedDriveId = info.isDrive && info.driveId ? info.driveId : null;
    if (doc.driveFolderId !== derivedDriveId) {
      doc.driveFolderId = derivedDriveId;
      changed = true;
    }
    if (changed) {
      await doc.save();
      updated++;
    }
  }
  return updated;
};

/**
 * Registers or updates child Drive items under `parentUuid` on the Resource document,
 * preserving existing valid node UUIDs across refreshes and metadata syncs.
 */
resourceSchema.statics.syncFolderNodes = async function syncFolderNodes(
  resourceId,
  parentUuid,
  driveItems
) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const doc = await this.findById(resourceId);
    if (!doc) return [];

    const existingNodes = Array.isArray(doc.nodes) ? doc.nodes : [];
    const byParentAndDrive = new Map();
    const byDriveFallback = new Map();
    for (const node of existingNodes) {
      byParentAndDrive.set(`${node.parentUuid}:${node.driveId}`, node);
      if (!byDriveFallback.has(node.driveId)) {
        byDriveFallback.set(node.driveId, node);
      }
    }

    let dirty = false;
    const synced = [];

    for (const item of driveItems || []) {
      const driveId = String(item.id);
      const exactKey = `${String(parentUuid)}:${driveId}`;
      let node = byParentAndDrive.get(exactKey);

      if (!node) {
        node = {
          uuid: crypto.randomUUID(),
          parentUuid: String(parentUuid),
          driveId,
          title: String(item.name || 'Untitled Item').trim(),
          isFolder: Boolean(item.isFolder),
          mimeType: String(item.mimeType || 'application/octet-stream'),
        };
        doc.nodes.push(node);
        byParentAndDrive.set(exactKey, node);
        dirty = true;
      } else {
        const nextTitle = String(item.name || 'Untitled Item').trim();
        const nextMime = String(item.mimeType || 'application/octet-stream');
        if (
          node.title !== nextTitle ||
          node.isFolder !== Boolean(item.isFolder) ||
          node.mimeType !== nextMime
        ) {
          node.title = nextTitle;
          node.isFolder = Boolean(item.isFolder);
          node.mimeType = nextMime;
          dirty = true;
        }
      }
      synced.push({
        uuid: node.uuid,
        parentUuid: node.parentUuid,
        driveId: node.driveId,
        title: node.title,
        isFolder: node.isFolder,
        mimeType: node.mimeType,
        size: item.size || null,
      });
    }

    if (!dirty) {
      return synced;
    }

    try {
      await doc.save();
      return synced;
    } catch (err) {
      if (err?.name === 'VersionError' && attempt === 0) {
        continue;
      }
      throw err;
    }
  }
  return [];
};

resourceSchema.set('toJSON', {
  transform(_doc, ret) {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    // Never serialize internal Drive folder/file node tree or private storage references automatically
    delete ret.nodes;
    delete ret.storedFileId;
    delete ret.convertedPdfFileId;
    return ret;
  },
});

module.exports = mongoose.model('Resource', resourceSchema);
