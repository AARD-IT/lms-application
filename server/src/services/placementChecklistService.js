const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { google } = require('googleapis');
const driveService = require('./googleDriveService');
const { extractSpreadsheetId } = require('../utils/url');
const { parseCsv } = require('../utils/csvWorkbook');
const { parseXlsxBuffer } = require('../utils/xlsxReader');

const PLACEHOLDER_CHECKLIST_IDS = new Set(['1PlacementPreparationChecklistGuide']);
const SERVER_ROOT = path.join(__dirname, '..', '..');
const CACHE_TTL_MS = 5 * 60 * 1000;
const checklistCache = new Map();

let cachedSheetsClient = null;

function getReadonlySheetsClient() {
  if (cachedSheetsClient) return cachedSheetsClient;

  let credentials = null;
  const keyFilePath =
    process.env.GOOGLE_SERVICE_ACCOUNT_KEY_FILE || process.env.GOOGLE_APPLICATION_CREDENTIALS;

  if (keyFilePath) {
    const resolved = path.isAbsolute(keyFilePath) ? keyFilePath : path.join(SERVER_ROOT, keyFilePath);
    if (fs.existsSync(resolved)) {
      const json = JSON.parse(fs.readFileSync(resolved, 'utf8'));
      if (json.client_email && json.private_key) {
        credentials = { clientEmail: json.client_email, privateKey: json.private_key };
      }
    }
  }

  if (!credentials && process.env.GOOGLE_CLIENT_EMAIL && process.env.GOOGLE_PRIVATE_KEY) {
    credentials = {
      clientEmail: process.env.GOOGLE_CLIENT_EMAIL,
      privateKey: process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n'),
    };
  }

  if (!credentials) return null;

  const auth = new google.auth.JWT({
    email: credentials.clientEmail,
    key: credentials.privateKey,
    scopes: [
      'https://www.googleapis.com/auth/spreadsheets.readonly',
      'https://www.googleapis.com/auth/drive.readonly',
    ],
  });

  cachedSheetsClient = google.sheets({ version: 'v4', auth });
  return cachedSheetsClient;
}

function isPlaceholderChecklistResource(resource) {
  const url = String(resource?.url || '').trim();
  if (!url) return true;
  for (const placeholder of PLACEHOLDER_CHECKLIST_IDS) {
    if (url.includes(placeholder)) return true;
  }
  return false;
}

function streamToBuffer(stream, maxBytes = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    stream.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        stream.destroy();
        return reject(new Error('Placement checklist spreadsheet exceeds 25 MB limit.'));
      }
      chunks.push(chunk);
    });
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

function findHeaderRowIndex(matrix) {
  let bestIdx = 0;
  for (let i = 0; i < Math.min(matrix.length, 6); i += 1) {
    const nonEmpty = (matrix[i] || []).filter((c) => String(c || '').trim() !== '').length;
    if (nonEmpty >= 2) {
      bestIdx = i;
      break;
    }
  }
  return bestIdx;
}

/**
 * Structures a 2D cell matrix from an Excel / Google Sheet tab without inventing
 * or removing any columns or rows.
 */
function structureSheetMatrix(sheetName, matrix = []) {
  const cleanRows = (matrix || [])
    .map((row) => (Array.isArray(row) ? row.map((c) => String(c ?? '').trim()) : []))
    .filter((row) => row.some((c) => c !== ''));

  if (cleanRows.length === 0) {
    return null;
  }

  const headerIdx = findHeaderRowIndex(cleanRows);
  const rawHeaderRow = cleanRows[headerIdx] || [];
  const colCount = Math.max(
    rawHeaderRow.length,
    ...cleanRows.slice(headerIdx).map((r) => r.length)
  );

  // Drop columns that are completely empty across header and every row
  const activeColIndices = [];
  for (let c = 0; c < colCount; c += 1) {
    const hasHeader = Boolean(rawHeaderRow[c]);
    const hasAnyValue = cleanRows.slice(headerIdx + 1).some((r) => Boolean(r[c]));
    if (hasHeader || hasAnyValue) activeColIndices.push(c);
  }

  const headers = activeColIndices.map((colIdx, pos) => rawHeaderRow[colIdx] || `Column ${pos + 1}`);
  const categoryColPos = headers.findIndex((h) =>
    /^(category|section|module|topic|phase|stage|area|domain)$/i.test(h.trim()) ||
    /\b(category|section|phase|module)\b/i.test(h.trim())
  );
  const titleColPos = headers.findIndex((h) =>
    /\b(task|item|topic|skill|checklist|milestone|activity|step|requirement|title|name)\b/i.test(
      h.trim()
    )
  );
  const statusColPos = headers.findIndex((h) => /\b(status|done|completed|state)\b/i.test(h.trim()));

  let currentSection = sheetName;
  const items = [];

  for (let r = headerIdx + 1; r < cleanRows.length; r += 1) {
    const row = cleanRows[r];
    const projected = activeColIndices.map((colIdx) => String(row[colIdx] ?? '').trim());
    const nonEmptyCount = projected.filter(Boolean).length;
    if (nonEmptyCount === 0) continue;

    // Preserve section-header rows present inside Excel sheets (1 non-empty cell when table has >= 3 cols)
    if (nonEmptyCount === 1 && headers.length >= 3 && projected[0]) {
      currentSection = projected[0];
      continue;
    }

    const rowCategory =
      categoryColPos >= 0 && projected[categoryColPos] ? projected[categoryColPos] : currentSection;
    const primaryCol = titleColPos >= 0 && projected[titleColPos] ? titleColPos : projected.findIndex(Boolean);
    const primaryText = primaryCol >= 0 ? projected[primaryCol] : '';
    const sourceStatus = statusColPos >= 0 ? projected[statusColPos] : '';

    const values = {};
    headers.forEach((h, idx) => {
      values[h] = projected[idx] || '';
    });

    const fingerprint = crypto
      .createHash('sha1')
      .update(`${sheetName}|${rowCategory}|${primaryText}|${r}`)
      .digest('hex')
      .slice(0, 12);

    items.push({
      itemKey: `${sheetName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24) || 'sheet'}-${r}-${fingerprint}`,
      rowIndex: r + 1,
      category: rowCategory || sheetName,
      title: primaryText,
      sourceStatus,
      cells: projected,
      values,
    });
  }

  return {
    name: sheetName,
    headers,
    categoryColumnIndex: categoryColPos,
    primaryColumnIndex: titleColPos >= 0 ? titleColPos : 0,
    statusColumnIndex: statusColPos,
    items,
  };
}

async function loadFromGoogleSheetsApi(spreadsheetId) {
  const sheetsApi = getReadonlySheetsClient();
  if (!sheetsApi) return null;

  const { data: meta } = await sheetsApi.spreadsheets.get({
    spreadsheetId,
    fields: 'properties.title,sheets(properties(title,hidden))',
  });

  const visibleTitles = (meta.sheets || [])
    .filter((s) => !s.properties?.hidden && s.properties?.title)
    .map((s) => s.properties.title);

  if (visibleTitles.length === 0) return [];

  const { data: batch } = await sheetsApi.spreadsheets.values.batchGet({
    spreadsheetId,
    ranges: visibleTitles.map((t) => `'${t.replace(/'/g, "''")}'`),
    valueRenderOption: 'FORMATTED_VALUE',
  });

  return (batch.valueRanges || []).map((vr, idx) => ({
    name: visibleTitles[idx] || `Sheet ${idx + 1}`,
    matrix: Array.isArray(vr.values) ? vr.values : [],
  }));
}

async function fetchPlacementChecklistContent(resource) {
  if (!resource || isPlaceholderChecklistResource(resource)) {
    return {
      configured: false,
      sheets: [],
      message:
        'The Placement Checklist spreadsheet link has not been configured yet. An administrator can link the official Excel or Google Sheet in Admin → Resource Library.',
    };
  }

  const cacheKey = `${String(resource._id)}:${String(resource.url || '')}:${String(resource.updatedAt || '')}`;
  const cached = checklistCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  let rawSheets = null;
  const spreadsheetId = extractSpreadsheetId(resource.url);

  if (spreadsheetId) {
    try {
      rawSheets = await loadFromGoogleSheetsApi(spreadsheetId);
    } catch {
      rawSheets = null;
    }
  }

  if (!rawSheets) {
    const driveInfo = driveService.extractDriveInfo(resource.url);
    const driveId = driveInfo.driveId || spreadsheetId;

    if (!driveId) {
      return {
        configured: false,
        sheets: [],
        message:
          'The configured Placement Checklist link is not a recognized Google Sheets or Google Drive spreadsheet file.',
      };
    }

    const itemMeta = await driveService.getDriveItemMetadata(driveId);
    const mime = String(itemMeta?.mimeType || '').toLowerCase();
    const nameLower = String(itemMeta?.name || '').toLowerCase();

    if (mime === 'application/vnd.google-apps.spreadsheet') {
      const exported = await driveService.getDriveResourceContent(driveId, {
        exportMime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const buf = await streamToBuffer(exported.stream);
      rawSheets = parseXlsxBuffer(buf).sheets;
    } else if (
      mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
      nameLower.endsWith('.xlsx')
    ) {
      const downloaded = await driveService.getDriveResourceContent(driveId);
      const buf = await streamToBuffer(downloaded.stream);
      rawSheets = parseXlsxBuffer(buf).sheets;
    } else if (mime.includes('csv') || nameLower.endsWith('.csv')) {
      const downloaded = await driveService.getDriveResourceContent(driveId);
      const buf = await streamToBuffer(downloaded.stream);
      const parsedCsv = parseCsv(buf.toString('utf8'));
      rawSheets = [
        {
          name: itemMeta.name ? itemMeta.name.replace(/\.csv$/i, '') : 'Placement Checklist',
          matrix: parsedCsv.hasHeader ? [parsedCsv.headers, ...parsedCsv.rows] : parsedCsv.rows,
        },
      ];
    } else {
      return {
        configured: false,
        sheets: [],
        message:
          'Unsupported Placement Checklist file format. Please link a Google Sheet or .xlsx Excel workbook.',
      };
    }
  }

  const structuredSheets = (rawSheets || [])
    .map((s) => structureSheetMatrix(s.name, s.matrix))
    .filter(Boolean);

  const payload = {
    configured: structuredSheets.length > 0,
    sheets: structuredSheets,
    totalItems: structuredSheets.reduce((sum, s) => sum + s.items.length, 0),
    message:
      structuredSheets.length === 0
        ? 'The linked Placement Checklist spreadsheet currently contains no checklist rows.'
        : '',
  };

  checklistCache.set(cacheKey, {
    expiresAt: Date.now() + CACHE_TTL_MS,
    data: payload,
  });

  return payload;
}

module.exports = {
  isPlaceholderChecklistResource,
  fetchPlacementChecklistContent,
  structureSheetMatrix,
};
