const { parseCsv } = require('./csvWorkbook');
const { parseXlsxBuffer } = require('./xlsxReader');

let xlsxLib = null;
try {
  // Optional SheetJS (`xlsx`) for full multi-sheet .xls (BIFF) & .xlsx fidelity
  // eslint-disable-next-line global-require
  xlsxLib = require('xlsx');
} catch {
  xlsxLib = null;
}

/**
 * Parses a TSV (tab-separated values) string into headers + rows.
 */
function parseTsv(rawText) {
  let text = String(rawText ?? '');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (!text.trim()) {
    return { headers: [], rows: [], totalRows: 0, totalColumns: 0, hasHeader: false };
  }
  const lines = text
    .split(/\r?\n/)
    .filter((line, idx, arr) => !(idx === arr.length - 1 && line === ''));
  const records = lines.map((line) => line.split('\t'));
  const totalColumns = Math.max(1, records.reduce((m, r) => Math.max(m, r.length), 0));
  const normalize = (r) => {
    const out = [...r];
    while (out.length < totalColumns) out.push('');
    return out;
  };
  const headers = normalize(records[0]).map((v, i) => String(v || '').trim() || `Column ${i + 1}`);
  const rows = records.slice(1).map(normalize);
  return { headers, rows, totalRows: rows.length, totalColumns, hasHeader: true };
}

function matrixToSheet(name, matrix = []) {
  const cleanRows = (matrix || []).map((row) =>
    Array.isArray(row) ? row.map((cell) => (cell === null || cell === undefined ? '' : String(cell))) : []
  );
  // Drop completely empty trailing rows
  while (cleanRows.length > 0 && cleanRows[cleanRows.length - 1].every((c) => c === '')) {
    cleanRows.pop();
  }
  if (cleanRows.length === 0) {
    return {
      name: name || 'Sheet1',
      headers: [],
      rows: [],
      totalRows: 0,
      totalColumns: 0,
    };
  }
  const totalColumns = Math.max(1, cleanRows.reduce((m, r) => Math.max(m, r.length), 0));
  const pad = (r) => {
    const out = [...r];
    while (out.length < totalColumns) out.push('');
    return out;
  };
  const headers = pad(cleanRows[0]).map((val, idx) => String(val).trim() || `Column ${idx + 1}`);
  const rows = cleanRows.slice(1).map(pad);
  return {
    name: name || 'Sheet1',
    headers,
    rows,
    totalRows: rows.length,
    totalColumns,
  };
}

/**
 * Parses `.csv`, `.tsv`, `.xlsx`, or `.xls` into a unified multi-sheet workbook object:
 *   { sheets: [{ name, headers, rows, totalRows, totalColumns }] }
 */
function parseSpreadsheetBuffer(buffer, { extension = '.csv', title = 'Sheet1' } = {}) {
  const ext = String(extension || '').toLowerCase();

  if (ext === '.csv') {
    const parsed = parseCsv(buffer.toString('utf8'));
    return {
      sheets: [
        {
          name: String(title || 'Data').replace(/\.csv$/i, '').slice(0, 31) || 'Data',
          headers: parsed.headers,
          rows: parsed.rows,
          totalRows: parsed.totalRows,
          totalColumns: parsed.totalColumns,
        },
      ],
    };
  }

  if (ext === '.tsv') {
    const parsed = parseTsv(buffer.toString('utf8'));
    return {
      sheets: [
        {
          name: String(title || 'Data').replace(/\.tsv$/i, '').slice(0, 31) || 'Data',
          headers: parsed.headers,
          rows: parsed.rows,
          totalRows: parsed.totalRows,
          totalColumns: parsed.totalColumns,
        },
      ],
    };
  }

  if (xlsxLib) {
    const workbook = xlsxLib.read(buffer, {
      type: 'buffer',
      cellDates: true,
      raw: false,
    });
    const sheets = (workbook.SheetNames || []).map((sheetName) => {
      const ws = workbook.Sheets[sheetName];
      const matrix = xlsxLib.utils.sheet_to_json(ws, { header: 1, defval: '', blankrows: false });
      return matrixToSheet(sheetName, matrix);
    });
    return {
      sheets: sheets.length > 0 ? sheets : [{ name: 'Sheet1', headers: [], rows: [], totalRows: 0, totalColumns: 0 }],
    };
  }

  if (ext === '.xlsx') {
    const parsed = parseXlsxBuffer(buffer);
    const sheets = (parsed.sheets || []).map((s) => matrixToSheet(s.name, s.matrix));
    return {
      sheets: sheets.length > 0 ? sheets : [{ name: 'Sheet1', headers: [], rows: [], totalRows: 0, totalColumns: 0 }],
    };
  }

  const err = new Error(
    'Legacy .xls spreadsheet preview requires the "xlsx" package on the server. Run "npm install xlsx" inside server/.'
  );
  err.status = 503;
  err.code = 'XLS_PARSER_UNAVAILABLE';
  throw err;
}

/**
 * Slices a parsed multi-sheet workbook into a read-only paginated JSON payload with sheet tab metadata.
 */
function buildSpreadsheetTableResponse(workbook, { title = 'Spreadsheet', sheetIndex = 0, q = '', page = 1, pageSize = 100 } = {}) {
  const sheets = Array.isArray(workbook?.sheets) ? workbook.sheets : [];
  const safeSheetIdx = Math.min(Math.max(0, Number(sheetIndex) || 0), Math.max(0, sheets.length - 1));
  const active = sheets[safeSheetIdx] || { name: 'Sheet1', headers: [], rows: [], totalRows: 0, totalColumns: 0 };

  const needle = String(q || '').trim().toLowerCase();
  const safePageSize = Number.isFinite(Number(pageSize)) ? Math.min(500, Math.max(25, Number(pageSize))) : 100;

  const indexedRows = [];
  for (let i = 0; i < active.rows.length; i += 1) {
    const rowCells = active.rows[i];
    if (needle) {
      const matched = rowCells.some((cell) => String(cell ?? '').toLowerCase().includes(needle));
      if (!matched) continue;
    }
    indexedRows.push({ rowNumber: i + 1, cells: rowCells });
  }

  const totalPages = Math.max(1, Math.ceil(indexedRows.length / safePageSize));
  const safePage = Number.isFinite(Number(page)) ? Math.min(totalPages, Math.max(1, Number(page))) : 1;
  const startIdx = (safePage - 1) * safePageSize;

  return {
    title,
    sheetCount: sheets.length,
    activeSheetIndex: safeSheetIdx,
    activeSheetName: active.name,
    sheets: sheets.map((s, idx) => ({
      index: idx,
      name: s.name,
      totalRows: s.totalRows,
      totalColumns: s.totalColumns,
    })),
    headers: active.headers,
    totalRows: active.totalRows,
    filteredRows: indexedRows.length,
    totalColumns: active.totalColumns,
    page: safePage,
    pageSize: safePageSize,
    totalPages,
    rows: indexedRows.slice(startIdx, startIdx + safePageSize),
    downloadable: false,
  };
}

module.exports = {
  isXlsxLibraryAvailable: () => Boolean(xlsxLib),
  parseSpreadsheetBuffer,
  buildSpreadsheetTableResponse,
};
