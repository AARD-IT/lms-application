const zlib = require('zlib');

/**
 * Lightweight, zero-dependency .xlsx (OOXML ZIP) workbook reader built on Node's zlib.
 * Extracts worksheet names, headers, and cell rows safely without executing macros.
 */

function readZipEntries(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) {
    throw new Error('Invalid XLSX archive buffer.');
  }

  // Locate End of Central Directory record (0x06054b50) from the end of the file
  let eocdOffset = -1;
  const searchStart = Math.max(0, buffer.length - 65558);
  for (let i = buffer.length - 22; i >= searchStart; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Unsupported or corrupted XLSX file (missing ZIP directory).');
  }

  const entryCount = buffer.readUInt16LE(eocdOffset + 10);
  const centralDirOffset = buffer.readUInt32LE(eocdOffset + 16);
  const entries = new Map();

  let cursor = centralDirOffset;
  for (let idx = 0; idx < entryCount && cursor + 46 <= buffer.length; idx += 1) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) break;

    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);

    const name = buffer.slice(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    if (localHeaderOffset + 30 > buffer.length || buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      continue;
    }

    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = Math.min(buffer.length, dataStart + compressedSize);
    const rawSlice = buffer.slice(dataStart, dataEnd);

    let content;
    if (method === 0) {
      content = rawSlice;
    } else if (method === 8) {
      content = zlib.inflateRawSync(rawSlice);
    } else {
      continue;
    }

    if (uncompressedSize && content.length > 50 * 1024 * 1024) {
      throw new Error('Spreadsheet XML entry exceeds safe size limit.');
    }

    entries.set(name.replace(/\\/g, '/'), content);
  }

  return entries;
}

function decodeXmlEntities(text) {
  return String(text || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function parseAttributes(attrStr) {
  const attrs = {};
  const re = /([A-Za-z0-9_:-]+)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    attrs[m[1]] = decodeXmlEntities(m[2]);
  }
  return attrs;
}

function extractTextRuns(xmlFragment) {
  const parts = [];
  const tRegex = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
  let match;
  while ((match = tRegex.exec(xmlFragment)) !== null) {
    parts.push(decodeXmlEntities(match[1]));
  }
  return parts.join('');
}

function parseSharedStrings(xml) {
  if (!xml) return [];
  const strings = [];
  const siRegex = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g;
  let match;
  while ((match = siRegex.exec(xml)) !== null) {
    strings.push(extractTextRuns(match[1]));
  }
  return strings;
}

function columnLettersToZeroIndex(letters) {
  let idx = 0;
  const upper = String(letters || '').toUpperCase();
  for (let i = 0; i < upper.length; i += 1) {
    idx = idx * 26 + (upper.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

function parseWorksheetRows(sheetXml, sharedStrings = []) {
  const rowsByNumber = new Map();
  const rowRegex = /<row\b([^>]*)>([\s\S]*?)<\/row>/g;
  let rowMatch;
  let fallbackRowNum = 0;

  while ((rowMatch = rowRegex.exec(sheetXml)) !== null) {
    fallbackRowNum += 1;
    const rowAttrs = parseAttributes(rowMatch[1]);
    const rowNumber = Number(rowAttrs.r) || fallbackRowNum;
    const rowBody = rowMatch[2];
    const rowCells = new Map();

    const cellRegex = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cellMatch;
    let fallbackColIdx = 0;

    while ((cellMatch = cellRegex.exec(rowBody)) !== null) {
      const attrs = parseAttributes(cellMatch[1]);
      const body = cellMatch[2] || '';
      const refMatch = /^([A-Z]+)\d+$/i.exec(attrs.r || '');
      const colIdx = refMatch ? columnLettersToZeroIndex(refMatch[1]) : fallbackColIdx;
      fallbackColIdx = colIdx + 1;

      const cellType = attrs.t || 'n';
      let value = '';

      if (cellType === 'inlineStr') {
        value = extractTextRuns(body);
      } else {
        const vMatch = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(body);
        const rawV = vMatch ? decodeXmlEntities(vMatch[1]) : '';
        if (cellType === 's') {
          const strIdx = Number(rawV);
          value = Number.isInteger(strIdx) && sharedStrings[strIdx] !== undefined ? sharedStrings[strIdx] : '';
        } else if (cellType === 'b') {
          value = rawV === '1' ? 'TRUE' : 'FALSE';
        } else {
          value = rawV;
        }
      }

      rowCells.set(colIdx, String(value ?? '').trim());
    }

    rowsByNumber.set(rowNumber, rowCells);
  }

  const sortedRowNums = Array.from(rowsByNumber.keys()).sort((a, b) => a - b);
  let maxCols = 0;
  for (const rNum of sortedRowNums) {
    for (const colIdx of rowsByNumber.get(rNum).keys()) {
      if (colIdx + 1 > maxCols) maxCols = colIdx + 1;
    }
  }

  const matrix = [];
  for (const rNum of sortedRowNums) {
    const cellMap = rowsByNumber.get(rNum);
    const arr = Array.from({ length: maxCols }, (_, colIdx) => cellMap.get(colIdx) || '');
    if (arr.some((cell) => cell !== '')) {
      matrix.push(arr);
    }
  }

  return matrix;
}

/**
 * Parses a `.xlsx` Buffer into `{ sheets: [{ name, matrix }] }`.
 */
function parseXlsxBuffer(buffer) {
  const entries = readZipEntries(buffer);
  const sharedStringsXml = entries.get('xl/sharedStrings.xml')?.toString('utf8') || '';
  const sharedStrings = parseSharedStrings(sharedStringsXml);

  const relsXml = entries.get('xl/_rels/workbook.xml.rels')?.toString('utf8') || '';
  const relTargets = new Map();
  const relRegex = /<Relationship\b([^>]*?)\/?>/g;
  let relMatch;
  while ((relMatch = relRegex.exec(relsXml)) !== null) {
    const attrs = parseAttributes(relMatch[1]);
    if (attrs.Id && attrs.Target) {
      const target = attrs.Target.replace(/^\/+/, '');
      relTargets.set(attrs.Id, target.startsWith('xl/') ? target : `xl/${target}`);
    }
  }

  const workbookXml = entries.get('xl/workbook.xml')?.toString('utf8') || '';
  const sheetsMeta = [];
  const sheetRegex = /<sheet\b([^>]*?)\/?>/g;
  let sheetMatch;
  while ((sheetMatch = sheetRegex.exec(workbookXml)) !== null) {
    const attrs = parseAttributes(sheetMatch[1]);
    if (attrs.state === 'hidden' || attrs.state === 'veryHidden') continue;
    const relId = attrs['r:id'] || attrs.id;
    const targetPath = relTargets.get(relId) || `xl/worksheets/sheet${sheetsMeta.length + 1}.xml`;
    sheetsMeta.push({
      name: attrs.name || `Sheet ${sheetsMeta.length + 1}`,
      targetPath,
    });
  }

  if (sheetsMeta.length === 0) {
    for (const key of Array.from(entries.keys()).sort()) {
      if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(key)) {
        sheetsMeta.push({ name: `Sheet ${sheetsMeta.length + 1}`, targetPath: key });
      }
    }
  }

  const sheets = [];
  for (const meta of sheetsMeta) {
    const sheetBuf = entries.get(meta.targetPath);
    if (!sheetBuf) continue;
    const matrix = parseWorksheetRows(sheetBuf.toString('utf8'), sharedStrings);
    sheets.push({
      name: meta.name,
      matrix,
    });
  }

  return { sheets };
}

module.exports = {
  parseXlsxBuffer,
};
