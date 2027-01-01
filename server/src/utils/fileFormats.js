const path = require('path');
const zlib = require('zlib');

/**
 * Single source of truth for supported LMS course resource file formats,
 * MIME mappings, extension preservation, magic-byte sniffing, and validation.
 */

const CODE_EXTENSION_LANGUAGES = {
  '.py': 'python',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.sql': 'sql',
  '.json': 'json',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.md': 'markdown',
  '.markdown': 'markdown',
  '.txt': 'text',
  '.log': 'text',
  '.ini': 'ini',
  '.cfg': 'ini',
  '.conf': 'ini',
  '.r': 'r',
  '.java': 'java',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.cxx': 'cpp',
  '.hpp': 'cpp',
  '.cs': 'csharp',
  '.go': 'go',
  '.rs': 'rust',
  '.php': 'php',
  '.rb': 'ruby',
  '.sh': 'bash',
  '.bash': 'bash',
  '.bat': 'batch',
  '.ps1': 'powershell',
  '.html': 'html',
  '.htm': 'html',
  '.css': 'css',
  '.scss': 'css',
  '.xml': 'xml',
};

const FORMAT_SPECS = [
  // PDF
  {
    ext: '.pdf',
    mime: 'application/pdf',
    altMimes: ['application/x-pdf'],
    viewMode: 'pdf',
    kind: 'pdf',
    label: 'PDF Document',
    resourceType: 'pdf',
    needsConversion: false,
  },
  // Office Documents & Presentations (server-side LibreOffice -> PDF)
  {
    ext: '.doc',
    mime: 'application/msword',
    altMimes: ['application/vnd.ms-word', 'application/x-msword'],
    viewMode: 'pdf',
    kind: 'doc',
    label: 'Word Document',
    resourceType: 'doc',
    needsConversion: true,
  },
  {
    ext: '.docx',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    altMimes: [],
    viewMode: 'pdf',
    kind: 'doc',
    label: 'Word Document',
    resourceType: 'doc',
    needsConversion: true,
  },
  {
    ext: '.ppt',
    mime: 'application/vnd.ms-powerpoint',
    altMimes: ['application/powerpoint', 'application/mspowerpoint', 'application/x-mspowerpoint'],
    viewMode: 'pdf',
    kind: 'slides',
    label: 'Presentation',
    resourceType: 'slides',
    needsConversion: true,
  },
  {
    ext: '.pptx',
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    altMimes: [],
    viewMode: 'pdf',
    kind: 'slides',
    label: 'Presentation',
    resourceType: 'slides',
    needsConversion: true,
  },
  // Spreadsheets (read-only table with sheet tabs)
  {
    ext: '.xls',
    mime: 'application/vnd.ms-excel',
    altMimes: ['application/msexcel', 'application/x-msexcel', 'application/x-excel'],
    viewMode: 'spreadsheet',
    kind: 'sheets',
    label: 'Excel Spreadsheet',
    resourceType: 'doc',
    needsConversion: false,
  },
  {
    ext: '.xlsx',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    altMimes: [],
    viewMode: 'spreadsheet',
    kind: 'sheets',
    label: 'Excel Spreadsheet',
    resourceType: 'doc',
    needsConversion: false,
  },
  {
    ext: '.csv',
    mime: 'text/csv',
    altMimes: ['application/csv', 'application/x-csv', 'text/x-csv', 'text/comma-separated-values'],
    viewMode: 'spreadsheet',
    kind: 'csv',
    label: 'CSV Dataset',
    resourceType: 'doc',
    needsConversion: false,
  },
  {
    ext: '.tsv',
    mime: 'text/tab-separated-values',
    altMimes: ['text/tsv'],
    viewMode: 'spreadsheet',
    kind: 'csv',
    label: 'TSV Dataset',
    resourceType: 'doc',
    needsConversion: false,
  },
  // Jupyter Notebooks
  {
    ext: '.ipynb',
    mime: 'application/x-ipynb+json',
    altMimes: ['application/vnd.google.colaboratory'],
    viewMode: 'notebook',
    kind: 'notebook',
    label: 'Jupyter Notebook',
    resourceType: 'doc',
    needsConversion: false,
  },
  // Images
  {
    ext: '.png',
    mime: 'image/png',
    altMimes: [],
    viewMode: 'image',
    kind: 'image',
    label: 'PNG Image',
    resourceType: 'doc',
    needsConversion: false,
  },
  {
    ext: '.jpg',
    mime: 'image/jpeg',
    altMimes: ['image/pjpeg'],
    viewMode: 'image',
    kind: 'image',
    label: 'JPEG Image',
    resourceType: 'doc',
    needsConversion: false,
  },
  {
    ext: '.jpeg',
    mime: 'image/jpeg',
    altMimes: ['image/pjpeg'],
    viewMode: 'image',
    kind: 'image',
    label: 'JPEG Image',
    resourceType: 'doc',
    needsConversion: false,
  },
  {
    ext: '.gif',
    mime: 'image/gif',
    altMimes: [],
    viewMode: 'image',
    kind: 'image',
    label: 'GIF Image',
    resourceType: 'doc',
    needsConversion: false,
  },
  {
    ext: '.webp',
    mime: 'image/webp',
    altMimes: [],
    viewMode: 'image',
    kind: 'image',
    label: 'WebP Image',
    resourceType: 'doc',
    needsConversion: false,
  },
  {
    ext: '.bmp',
    mime: 'image/bmp',
    altMimes: ['image/x-ms-bmp'],
    viewMode: 'image',
    kind: 'image',
    label: 'BMP Image',
    resourceType: 'doc',
    needsConversion: false,
  },
  {
    ext: '.svg',
    mime: 'image/svg+xml',
    altMimes: [],
    viewMode: 'image',
    kind: 'image',
    label: 'SVG Image',
    resourceType: 'doc',
    needsConversion: false,
  },
  // Text & Source Code
  ...Object.entries(CODE_EXTENSION_LANGUAGES).map(([ext, language]) => ({
    ext,
    mime:
      ext === '.json'
        ? 'application/json'
        : ext === '.md' || ext === '.markdown'
        ? 'text/markdown'
        : ext === '.html' || ext === '.htm'
        ? 'text/html'
        : ext === '.css' || ext === '.scss'
        ? 'text/css'
        : ext === '.xml'
        ? 'application/xml'
        : ext === '.yaml' || ext === '.yml'
        ? 'text/yaml'
        : ext === '.js' || ext === '.jsx' || ext === '.mjs' || ext === '.cjs'
        ? 'text/javascript'
        : 'text/plain',
    altMimes:
      ext === '.py'
        ? ['text/x-python', 'application/x-python-code']
        : ext === '.sql'
        ? ['application/sql', 'text/x-sql']
        : ext === '.json'
        ? ['text/json']
        : ext === '.yaml'
        ? ['application/x-yaml', 'text/x-yaml', 'application/yaml']
        : ext === '.js'
        ? ['application/javascript', 'application/x-javascript']
        : ext === '.xml'
        ? ['text/xml']
        : [],
    viewMode: 'text',
    kind: 'text',
    label:
      ext === '.txt'
        ? 'Text Document'
        : ext === '.md' || ext === '.markdown'
        ? 'Markdown Document'
        : `${language.charAt(0).toUpperCase() + language.slice(1)} (${ext})`,
    language,
    resourceType: 'doc',
    needsConversion: false,
  })),
];

const BY_EXT = new Map();
const BY_MIME = new Map();

for (const spec of FORMAT_SPECS) {
  if (!BY_EXT.has(spec.ext)) BY_EXT.set(spec.ext, spec);
  if (!BY_MIME.has(spec.mime)) BY_MIME.set(spec.mime, spec);
  for (const alt of spec.altMimes || []) {
    if (!BY_MIME.has(alt)) BY_MIME.set(alt, spec);
  }
}

const ALLOWED_UPLOAD_EXTENSIONS = new Set(BY_EXT.keys());
const SUPPORTED_FORMAT_SUMMARY =
  'PDF, DOC, DOCX, PPT, PPTX, XLS, XLSX, CSV, TSV, IPYNB, TXT, MD, code files (.py, .sql, .js, .ts, .json, .yaml, .r, .java, .c, .cpp, .sh, .html, .css, .xml), and images (.png, .jpg, .jpeg, .gif, .webp, .bmp, .svg)';

const OFFICE_CONVERSION_EXTENSIONS = new Set(['.doc', '.docx', '.ppt', '.pptx']);
const GENERIC_MIMES = new Set(['', 'application/octet-stream', 'binary/octet-stream', 'application/x-download']);

const MENTOR_LIVE_SESSION_FOLDER_TITLE = 'Mentor Live Session Contents';
const MENTOR_LIVE_SESSION_TOPIC_ORDER = -100;

function isMentorLiveSessionTitle(title) {
  return String(title || '').trim().toLowerCase() === MENTOR_LIVE_SESSION_FOLDER_TITLE.toLowerCase();
}

function isDataScienceCourse(course) {
  const title = String(course?.title || '').toLowerCase();
  const slug = String(course?.slug || '').toLowerCase();
  if (/^data-science-and-machine-learning$/i.test(slug)) return true;
  if (/data\s*science/i.test(title) && /machine\s*learning/i.test(title)) return true;
  return false;
}

function normalizeExt(rawNameOrExt) {
  const str = String(rawNameOrExt || '').trim().toLowerCase();
  if (!str) return '';
  if (str.startsWith('.') && !str.includes('/') && !str.includes('\\') && str.length <= 12) {
    return str;
  }
  const ext = path.extname(str).toLowerCase();
  return ext && ext.length <= 12 ? ext : '';
}

function isMostlyPrintableText(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return false;
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
  // Reject NUL bytes (binary)
  for (let i = 0; i < sample.length; i += 1) {
    if (sample[i] === 0) return false;
  }
  const text = sample.toString('utf8');
  if (!text) return false;
  let weird = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 0xfffd) {
      weird += 1;
    } else if (code < 0x09 || (code > 0x0d && code < 0x20)) {
      weird += 1;
    }
  }
  return weird / text.length < 0.03;
}

/**
 * Inspects a ZIP/OOXML archive buffer's filenames (central directory or raw bytes)
 * to distinguish .docx, .pptx, and .xlsx accurately even when extension is missing.
 */
function sniffOoxmlExtension(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 30) return null;

  const entryNames = [];
  // Read ZIP central directory entries when available
  const searchStart = Math.max(0, buffer.length - 65558);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= searchStart; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset >= 0) {
    const entryCount = buffer.readUInt16LE(eocdOffset + 10);
    let cursor = buffer.readUInt32LE(eocdOffset + 16);
    for (let idx = 0; idx < entryCount && cursor + 46 <= buffer.length; idx += 1) {
      if (buffer.readUInt32LE(cursor) !== 0x02014b50) break;
      const nameLen = buffer.readUInt16LE(cursor + 28);
      const extraLen = buffer.readUInt16LE(cursor + 30);
      const commentLen = buffer.readUInt16LE(cursor + 32);
      const name = buffer.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8').toLowerCase();
      entryNames.push(name);
      cursor += 46 + nameLen + extraLen + commentLen;
    }
  }

  // Fallback: inspect local file headers in first 64KB
  if (entryNames.length === 0) {
    let offset = 0;
    const limit = Math.min(buffer.length, 65536);
    while (offset + 30 <= limit && buffer.readUInt32LE(offset) === 0x04034b50) {
      const nameLen = buffer.readUInt16LE(offset + 26);
      const extraLen = buffer.readUInt16LE(offset + 28);
      const compSize = buffer.readUInt32LE(offset + 18);
      const name = buffer.subarray(offset + 30, offset + 30 + nameLen).toString('utf8').toLowerCase();
      entryNames.push(name);
      if (!compSize) break;
      offset += 30 + nameLen + extraLen + compSize;
    }
  }

  if (entryNames.some((n) => n.startsWith('word/'))) return '.docx';
  if (entryNames.some((n) => n.startsWith('ppt/'))) return '.pptx';
  if (entryNames.some((n) => n.startsWith('xl/'))) return '.xlsx';

  // Fallback substring scan for partial headers
  const headLatin = buffer.subarray(0, Math.min(buffer.length, 131072)).toString('latin1');
  if (headLatin.includes('word/document.xml') || headLatin.includes('word/')) return '.docx';
  if (headLatin.includes('ppt/presentation.xml') || headLatin.includes('ppt/')) return '.pptx';
  if (headLatin.includes('xl/workbook.xml') || headLatin.includes('xl/')) return '.xlsx';

  return null;
}

/**
 * Inspects OLE2 compound document binary signatures (.doc / .ppt / .xls).
 */
function sniffOle2Extension(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 512) return null;
  const utf16 = buffer.toString('utf16le');
  const latin = buffer.toString('latin1');

  if (utf16.includes('WordDocument') || latin.includes('MSWordDoc')) return '.doc';
  if (utf16.includes('PowerPoint Document') || latin.includes('PowerPoint')) return '.ppt';
  if (utf16.includes('Workbook') || utf16.includes('Book') || latin.includes('Excel.Sheet')) return '.xls';
  return null;
}

function looksLikeCsv(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 12);
  if (lines.length < 2) return false;
  const commaCounts = lines.map((line) => (line.match(/,/g) || []).length);
  if (commaCounts[0] < 1) return false;
  const consistent = commaCounts.filter((c) => c === commaCounts[0]).length;
  return consistent >= Math.min(lines.length, 3);
}

function looksLikeNotebook(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed.startsWith('{')) return false;
  try {
    const parsed = JSON.parse(trimmed);
    return Boolean(
      parsed &&
        typeof parsed === 'object' &&
        (Number.isFinite(Number(parsed.nbformat)) || Array.isArray(parsed.cells))
    );
  } catch {
    return false;
  }
}

function looksLikeJson(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return false;
  try {
    JSON.parse(trimmed);
    return true;
  } catch {
    return false;
  }
}

function looksLikeSvg(text) {
  const head = String(text || '').trim().slice(0, 512).toLowerCase();
  return head.includes('<svg') && (head.startsWith('<svg') || head.startsWith('<?xml'));
}

function sniffMagicExtension(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return null;

  // PDF: %PDF-
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return '.pdf';
  }
  // PNG
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return '.png';
  }
  // JPEG
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return '.jpg';
  }
  // GIF
  if (buffer.length >= 6) {
    const sig = buffer.subarray(0, 6).toString('ascii');
    if (sig === 'GIF87a' || sig === 'GIF89a') return '.gif';
  }
  // WebP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return '.webp';
  }
  // BMP
  if (buffer.length >= 2 && buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return '.bmp';
  }
  // ZIP / OOXML (.docx, .pptx, .xlsx)
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07) &&
    (buffer[3] === 0x04 || buffer[3] === 0x06 || buffer[3] === 0x08)
  ) {
    return sniffOoxmlExtension(buffer);
  }
  // OLE2 Compound Binary (.doc, .ppt, .xls)
  if (
    buffer.length >= 8 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0 &&
    buffer[4] === 0xa1 &&
    buffer[5] === 0xb1 &&
    buffer[6] === 0x1a &&
    buffer[7] === 0xe1
  ) {
    return sniffOle2Extension(buffer);
  }

  // Executable / archive rejection signals — do NOT misclassify as text
  if (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) return '.exe'; // PE/MZ
  if (buffer.length >= 4 && buffer[0] === 0x7f && buffer.subarray(1, 4).toString('ascii') === 'ELF') {
    return '.elf';
  }
  if (buffer.length >= 6 && buffer.subarray(0, 6).equals(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]))) {
    return '.7z';
  }
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'Rar!') {
    return '.rar';
  }

  // Text-based content inspection
  if (isMostlyPrintableText(buffer)) {
    const sampleText = buffer.subarray(0, Math.min(buffer.length, 256 * 1024)).toString('utf8');
    if (looksLikeSvg(sampleText)) return '.svg';
    if (buffer.length <= 25 * 1024 * 1024 && looksLikeNotebook(buffer.toString('utf8'))) return '.ipynb';
    if (looksLikeCsv(sampleText)) return '.csv';
    if (buffer.length <= 5 * 1024 * 1024 && looksLikeJson(buffer.toString('utf8'))) return '.json';
    return '.txt';
  }

  return null;
}

/**
 * Classifies a file by extension + MIME type without needing raw bytes.
 */
function classifyByNameAndMime(name = '', mimeType = '') {
  const ext = normalizeExt(name);
  const mime = String(mimeType || '').split(';')[0].trim().toLowerCase();

  // Prioritize known extension first (browsers often send application/octet-stream or wrong MIME)
  if (ext && BY_EXT.has(ext)) {
    return BY_EXT.get(ext);
  }
  // Then non-generic MIME type
  if (mime && !GENERIC_MIMES.has(mime) && BY_MIME.has(mime)) {
    return BY_MIME.get(mime);
  }
  // Generic text/* fallback
  if (mime.startsWith('text/')) {
    return {
      ext: ext || '.txt',
      mime,
      viewMode: 'text',
      kind: 'text',
      label: 'Text Document',
      language: 'text',
      resourceType: 'doc',
      needsConversion: false,
    };
  }
  // Generic image/* fallback for supported web image types
  if (/^image\/(png|jpeg|jpg|gif|webp|bmp|svg\+xml)$/i.test(mime)) {
    const mappedExt = mime.includes('png')
      ? '.png'
      : mime.includes('gif')
      ? '.gif'
      : mime.includes('webp')
      ? '.webp'
      : mime.includes('bmp')
      ? '.bmp'
      : mime.includes('svg')
      ? '.svg'
      : '.jpg';
    return BY_EXT.get(mappedExt);
  }

  return null;
}

/**
 * Detects exact supported format from a file Buffer + optional original filename / MIME type.
 * Always validates actual magic bytes for dangerous/disguised binaries and repairs missing
 * extensions or generic `application/octet-stream` MIME types!
 */
function detectFileFormatFromBuffer(buffer, { originalName = '', mimeType = '' } = {}) {
  const rawName = String(originalName || '').trim();
  const extFromName = normalizeExt(rawName);
  const cleanMime = String(mimeType || '').split(';')[0].trim().toLowerCase();
  const magicExt = sniffMagicExtension(buffer);

  // Immediately block executables & unsupported archives even if renamed
  if (magicExt && ['.exe', '.elf', '.7z', '.rar'].includes(magicExt)) {
    return {
      supported: false,
      detectedExt: magicExt,
      reason: `Executable or compressed archive files (${magicExt}) are not allowed. Supported formats: ${SUPPORTED_FORMAT_SUMMARY}.`,
    };
  }

  // Prefer specific magic-byte detection when unambiguous binary signature matched
  if (magicExt && ['.pdf', '.png', '.jpg', '.gif', '.webp', '.bmp', '.docx', '.pptx', '.xlsx', '.doc', '.ppt', '.xls'].includes(magicExt)) {
    // Allow .jpeg extension to stay .jpeg for JPEG magic bytes
    const resolvedExt = magicExt === '.jpg' && extFromName === '.jpeg' ? '.jpeg' : magicExt;
    const spec = BY_EXT.get(resolvedExt);
    return {
      supported: true,
      ...spec,
      repairedFilename: ensureFilenameExtension(rawName, spec.ext),
      wasRepaired: extFromName !== spec.ext || GENERIC_MIMES.has(cleanMime) || cleanMime !== spec.mime,
    };
  }

  // If the file has a ZIP header but isn't DOCX/PPTX/XLSX, reject plain ZIP archives
  if (
    Buffer.isBuffer(buffer) &&
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  ) {
    return {
      supported: false,
      detectedExt: extFromName || '.zip',
      reason: `ZIP archives and unknown container files cannot be previewed safely in view-only mode. Supported formats: ${SUPPORTED_FORMAT_SUMMARY}.`,
    };
  }

  // For OLE2 headers where stream name didn't match, trust known Office extension if valid
  if (
    Buffer.isBuffer(buffer) &&
    buffer.length >= 8 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0
  ) {
    if (['.doc', '.ppt', '.xls'].includes(extFromName)) {
      const spec = BY_EXT.get(extFromName);
      return {
        supported: true,
        ...spec,
        repairedFilename: ensureFilenameExtension(rawName, spec.ext),
        wasRepaired: GENERIC_MIMES.has(cleanMime) || cleanMime !== spec.mime,
      };
    }
    return {
      supported: false,
      detectedExt: extFromName || '.ole',
      reason: `Unrecognized legacy binary document. Supported formats: ${SUPPORTED_FORMAT_SUMMARY}.`,
    };
  }

  // Explicit supported extension on text/code/notebook/csv/svg
  if (extFromName && BY_EXT.has(extFromName)) {
    const spec = BY_EXT.get(extFromName);
    // Reject obvious binary bytes masquerading as text/code/csv/notebook
    if (['text', 'notebook', 'spreadsheet'].includes(spec.viewMode) && !isMostlyPrintableText(buffer)) {
      return {
        supported: false,
        detectedExt: extFromName,
        reason: `The file "${rawName || 'upload'}" claims to be ${spec.label} (${extFromName}) but contains invalid or binary data.`,
      };
    }
    // Special guard: if a .txt or .json file actually contains a Jupyter notebook, upgrade to notebook!
    if ((extFromName === '.json' || extFromName === '.txt') && magicExt === '.ipynb') {
      const nbSpec = BY_EXT.get('.ipynb');
      return {
        supported: true,
        ...nbSpec,
        repairedFilename: ensureFilenameExtension(rawName, '.ipynb'),
        wasRepaired: true,
      };
    }
    return {
      supported: true,
      ...spec,
      repairedFilename: ensureFilenameExtension(rawName, spec.ext),
      wasRepaired: GENERIC_MIMES.has(cleanMime) || cleanMime !== spec.mime,
    };
  }

  // No recognized extension — rely on MIME or text sniffing (repairs extensionless uploads!)
  if (cleanMime && !GENERIC_MIMES.has(cleanMime) && BY_MIME.has(cleanMime)) {
    const spec = BY_MIME.get(cleanMime);
    return {
      supported: true,
      ...spec,
      repairedFilename: ensureFilenameExtension(rawName, spec.ext),
      wasRepaired: extFromName !== spec.ext,
    };
  }

  if (magicExt && BY_EXT.has(magicExt)) {
    // Only allow extensionless fallback for safe, unambiguous text/notebook/csv/svg formats
    const spec = BY_EXT.get(magicExt);
    return {
      supported: true,
      ...spec,
      repairedFilename: ensureFilenameExtension(rawName, spec.ext),
      wasRepaired: extFromName !== spec.ext || GENERIC_MIMES.has(cleanMime),
    };
  }

  const label = extFromName || cleanMime || 'unknown';
  return {
    supported: false,
    detectedExt: label,
    reason: `File format "${label}" is not supported for in-portal view-only rendering. Supported formats: ${SUPPORTED_FORMAT_SUMMARY}.`,
  };
}

function ensureFilenameExtension(originalName, ext) {
  const cleanName = String(originalName || '').trim() || 'resource';
  const cleanExt = normalizeExt(ext);
  if (!cleanExt) return cleanName;
  const currentExt = normalizeExt(cleanName);
  if (currentExt === cleanExt) return cleanName;
  if (!currentExt) return `${cleanName}${cleanExt}`;
  return `${cleanName.slice(0, -currentExt.length)}${cleanExt}`;
}

function getSafeLanguageForExt(extOrName) {
  const ext = normalizeExt(extOrName);
  return CODE_EXTENSION_LANGUAGES[ext] || 'text';
}

function needsPdfConversion(extOrMime) {
  const lower = String(extOrMime || '').toLowerCase();
  if (OFFICE_CONVERSION_EXTENSIONS.has(lower)) return true;
  const byMime = BY_MIME.get(lower);
  return Boolean(byMime?.needsConversion);
}

/**
 * Generates a unique MongoDB StoredFile key while strictly preserving the real file extension.
 */
function generateStoredFilename(ext) {
  const crypto = require('crypto');
  const cleanExt = normalizeExt(ext) || '.dat';
  return `${Date.now()}-${crypto.randomBytes(10).toString('hex')}${cleanExt}`;
}

module.exports = {
  CODE_EXTENSION_LANGUAGES,
  FORMAT_SPECS,
  ALLOWED_UPLOAD_EXTENSIONS,
  SUPPORTED_FORMAT_SUMMARY,
  OFFICE_CONVERSION_EXTENSIONS,
  MENTOR_LIVE_SESSION_FOLDER_TITLE,
  MENTOR_LIVE_SESSION_TOPIC_ORDER,
  isMentorLiveSessionTitle,
  isDataScienceCourse,
  normalizeExt,
  isMostlyPrintableText,
  sniffMagicExtension,
  sniffOoxmlExtension,
  sniffOle2Extension,
  classifyByNameAndMime,
  detectFileFormatFromBuffer,
  ensureFilenameExtension,
  getSafeLanguageForExt,
  needsPdfConversion,
  generateStoredFilename,
};
