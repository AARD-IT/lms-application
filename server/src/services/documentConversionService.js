const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const StoredFile = require('../models/StoredFile');
const { normalizeExt } = require('../utils/fileFormats');

const CONVERSION_TIMEOUT_MS = Number(process.env.LIBREOFFICE_TIMEOUT_MS || 60000);

let cachedBinaryPath;

function findLibreOfficeBinary() {
  if (cachedBinaryPath !== undefined) return cachedBinaryPath;

  const candidates = [
    process.env.LIBREOFFICE_PATH,
    process.env.SOFFICE_PATH,
    'soffice',
    'libreoffice',
    'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
    'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
    '/usr/bin/soffice',
    '/usr/bin/libreoffice',
    '/usr/local/bin/soffice',
    '/Applications/LibreOffice.app/Contents/MacOS/soffice',
  ].filter(Boolean);

  for (const candidate of candidates) {
    // Absolute path check
    if (path.isAbsolute(candidate) || candidate.includes('\\') || candidate.includes('/')) {
      if (fs.existsSync(candidate)) {
        cachedBinaryPath = candidate;
        return cachedBinaryPath;
      }
      continue;
    }
    // Check PATH directories
    const envPath = process.env.PATH || '';
    const pathExt = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
    for (const dir of envPath.split(path.delimiter)) {
      if (!dir) continue;
      for (const ext of pathExt) {
        const full = path.join(dir, `${candidate}${ext}`);
        if (fs.existsSync(full)) {
          cachedBinaryPath = full;
          return cachedBinaryPath;
        }
      }
    }
  }

  cachedBinaryPath = null;
  return null;
}

function isLibreOfficeAvailable() {
  return Boolean(findLibreOfficeBinary());
}

/**
 * Converts DOC, DOCX, PPT, or PPTX Buffer to PDF using LibreOffice headless mode.
 * Uses an isolated temp directory and isolated LibreOffice user profile so concurrent
 * requests never collide. Always cleans up temporary files.
 */
async function convertOfficeBufferToPdf(inputBuffer, { extension = '.docx', filename = 'document' } = {}) {
  const binary = findLibreOfficeBinary();
  if (!binary) {
    const err = new Error(
      'Document preview conversion requires LibreOffice (soffice) on the server, which is currently not installed. Install LibreOffice or set LIBREOFFICE_PATH in server/.env.'
    );
    err.status = 503;
    err.code = 'CONVERTER_UNAVAILABLE';
    throw err;
  }

  const ext = normalizeExt(extension) || '.docx';
  const safeBase = String(filename || 'document')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/\.[^.]+$/, '')
    .slice(0, 60) || 'document';

  const workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'lms-doc-conv-'));
  const profileDir = path.join(workDir, 'lo-profile');
  const inputPath = path.join(workDir, `${safeBase}${ext}`);
  const expectedOutputPath = path.join(workDir, `${safeBase}.pdf`);

  try {
    await fs.promises.mkdir(profileDir, { recursive: true });
    await fs.promises.writeFile(inputPath, inputBuffer);

    const profileUrl = `file:///${profileDir.replace(/\\/g, '/').replace(/^\/+/, '')}`;
    const args = [
      '--headless',
      '--nologo',
      '--nofirststartwizard',
      '--norestore',
      `-env:UserInstallation=${profileUrl}`,
      '--convert-to',
      'pdf',
      '--outdir',
      workDir,
      inputPath,
    ];

    await new Promise((resolve, reject) => {
      execFile(
        binary,
        args,
        { timeout: CONVERSION_TIMEOUT_MS, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
        (err, _stdout, stderr) => {
          if (err) {
            const detail = String(stderr || err.message || 'LibreOffice conversion failed').trim();
            const convErr = new Error(`Failed to convert document to PDF: ${detail}`);
            convErr.status = 502;
            convErr.code = 'DOCUMENT_CONVERSION_FAILED';
            return reject(convErr);
          }
          resolve();
        }
      );
    });

    if (!fs.existsSync(expectedOutputPath)) {
      const files = await fs.promises.readdir(workDir);
      const pdfFile = files.find((f) => f.toLowerCase().endsWith('.pdf'));
      if (!pdfFile) {
        const err = new Error('LibreOffice finished without producing a PDF file.');
        err.status = 502;
        err.code = 'DOCUMENT_CONVERSION_FAILED';
        throw err;
      }
      return await fs.promises.readFile(path.join(workDir, pdfFile));
    }

    return await fs.promises.readFile(expectedOutputPath);
  } finally {
    await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Returns a cached converted PDF Buffer for a `Resource` document (stored in MongoDB `StoredFile`).
 * Converts via LibreOffice on first request and saves `resource.convertedPdfFileId`.
 */
async function getOrCreateConvertedPdfForResource(resource, sourceBuffer, { extension, originalName, uploadedBy } = {}) {
  if (resource?.convertedPdfFileId) {
    const cached = await StoredFile.findById(resource.convertedPdfFileId);
    if (cached?.data?.length) {
      return cached.data;
    }
  }

  const pdfBuffer = await convertOfficeBufferToPdf(sourceBuffer, {
    extension: extension || resource?.fileExtension || '.docx',
    filename: originalName || resource?.originalFilename || resource?.title || 'document',
  });

  const pdfFilename = `conv-${Date.now()}-${crypto.randomBytes(8).toString('hex')}.pdf`;
  const pdfDoc = await StoredFile.create({
    filename: pdfFilename,
    originalName: `${String(originalName || resource?.title || 'document').replace(/\.[^.]+$/, '')}.pdf`,
    contentType: 'application/pdf',
    size: pdfBuffer.length,
    data: pdfBuffer,
    uploadedBy: uploadedBy || resource?.createdBy || undefined,
    isConvertedCache: true,
    sourceResourceId: resource?._id || undefined,
  });

  if (resource && typeof resource.save === 'function') {
    resource.convertedPdfFileId = pdfDoc._id;
    await resource.save();
  }

  return pdfBuffer;
}

module.exports = {
  findLibreOfficeBinary,
  isLibreOfficeAvailable,
  convertOfficeBufferToPdf,
  getOrCreateConvertedPdfForResource,
};
