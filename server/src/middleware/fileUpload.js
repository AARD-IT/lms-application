const crypto = require('crypto');
const path = require('path');
const multer = require('multer');
const {
  ALLOWED_UPLOAD_EXTENSIONS,
  SUPPORTED_FORMAT_SUMMARY,
  detectFileFormatFromBuffer,
  normalizeExt,
} = require('../utils/fileFormats');

/**
 * Handles file uploads for:
 *  - Task Submissions (resumes, documentation, dashboards, certificates, pbix, sql, images)
 *  - Course Resources / Mentor Live Session Contents (PDF, DOC, DOCX, PPT, PPTX,
 *    XLS, XLSX, CSV, TSV, IPYNB, TXT, MD, code files, images)
 */

const SUBMISSION_ALLOWED_EXTENSIONS = new Set([
  ...ALLOWED_UPLOAD_EXTENSIONS,
  '.pbix',
]);

const MIME_MAP = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  '.ipynb': 'application/x-ipynb+json',
  '.pbix': 'application/octet-stream',
  '.sql': 'text/plain',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.py': 'text/plain',
  '.js': 'text/javascript',
  '.jsx': 'text/javascript',
  '.ts': 'text/plain',
  '.tsx': 'text/plain',
  '.json': 'application/json',
  '.yaml': 'text/yaml',
  '.yml': 'text/yaml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
};

const MAX_SUBMISSION_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_RESOURCE_BYTES = 50 * 1024 * 1024; // 50 MB

const submissionUploadHandler = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_SUBMISSION_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = normalizeExt(file.originalname || '');
    if (ext && !SUBMISSION_ALLOWED_EXTENSIONS.has(ext)) {
      const err = new Error(
        `File type "${ext}" is not supported. Supported formats: ${SUPPORTED_FORMAT_SUMMARY}, and .pbix.`
      );
      err.status = 400;
      return cb(err);
    }
    cb(null, true);
  },
}).single('file');

function uploadDocument(req, res, next) {
  submissionUploadHandler(req, res, (err) => {
    if (!err) return next();

    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'File size exceeds the 15 MB limit.' });
    }
    if (err.code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(400).json({ error: 'Send the file under the "file" field name.' });
    }
    return res.status(err.status || 400).json({ error: err.message || 'File upload failed.' });
  });
}

const resourceUploadHandler = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_RESOURCE_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = normalizeExt(file.originalname || '');
    if (ext && !ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
      const err = new Error(
        `File format "${ext}" is not supported for view-only preview in the LMS. Supported formats: ${SUPPORTED_FORMAT_SUMMARY}.`
      );
      err.status = 400;
      err.code = 'UNSUPPORTED_FILE_FORMAT';
      return cb(err);
    }
    // Allow extensionless uploads into memory so magic-byte sniffing can detect or reject them cleanly.
    cb(null, true);
  },
}).single('file');

function uploadCourseResource(req, res, next) {
  resourceUploadHandler(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: 'File size exceeds the 50 MB limit.' });
      }
      if (err.code === 'LIMIT_UNEXPECTED_FILE') {
        return res.status(400).json({ error: 'Send the file under the "file" field name.' });
      }
      return res.status(err.status || 400).json({
        error: err.message || 'File upload failed.',
        ...(err.code ? { code: err.code } : {}),
      });
    }

    if (!req.file?.buffer?.length) {
      return res.status(400).json({ error: 'No file was uploaded.' });
    }

    // Always inspect actual magic bytes to preserve real extension & MIME and block disguised binaries
    const detected = detectFileFormatFromBuffer(req.file.buffer, {
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
    });
    if (!detected.supported) {
      return res.status(400).json({
        error: detected.reason,
        code: 'UNSUPPORTED_FILE_FORMAT',
        detectedFormat: detected.detectedExt || 'unknown',
      });
    }

    req.detectedFileFormat = detected;
    next();
  });
}

function generateDocumentFilename(originalName, fallbackExt = '') {
  const ext = normalizeExt(originalName || '') || normalizeExt(fallbackExt) || '.bin';
  return `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ext}`;
}

module.exports = {
  uploadDocument,
  uploadCourseResource,
  generateDocumentFilename,
  MIME_MAP,
  MAX_RESOURCE_BYTES,
};
