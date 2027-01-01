const test = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');

const {
  detectFileFormatFromBuffer,
  isMentorLiveSessionTitle,
  isDataScienceCourse,
  MENTOR_LIVE_SESSION_FOLDER_TITLE,
  MENTOR_LIVE_SESSION_TOPIC_ORDER,
} = require('../src/utils/fileFormats');

const {
  parseSpreadsheetBuffer,
  buildSpreadsheetTableResponse,
} = require('../src/utils/spreadsheetReader');

test('detectFileFormatFromBuffer repairs extensionless & octet-stream uploads (e.g. Sales_Revenue_Linear_Regression)', () => {
  // Extensionless PDF
  const pdfBuf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n');
  const pdfDetected = detectFileFormatFromBuffer(pdfBuf, {
    originalName: 'Sales_Revenue_Linear_Regression',
    mimeType: 'application/octet-stream',
  });
  assert.equal(pdfDetected.supported, true);
  assert.equal(pdfDetected.ext, '.pdf');
  assert.equal(pdfDetected.mime, 'application/pdf');
  assert.equal(pdfDetected.viewMode, 'pdf');
  assert.equal(pdfDetected.repairedFilename, 'Sales_Revenue_Linear_Regression.pdf');
  assert.equal(pdfDetected.wasRepaired, true);

  // Extensionless real XLSX built via SheetJS
  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.aoa_to_sheet([
    ['Month', 'Revenue'],
    ['Jan', 12000],
    ['Feb', 15500],
  ]);
  const ws2 = XLSX.utils.aoa_to_sheet([
    ['Region', 'Target'],
    ['North', 50000],
  ]);
  XLSX.utils.book_append_sheet(wb, ws1, 'Sales');
  XLSX.utils.book_append_sheet(wb, ws2, 'Targets');
  const xlsxBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

  const xlsxDetected = detectFileFormatFromBuffer(xlsxBuf, {
    originalName: 'Sales_Revenue_Linear_Regression',
    mimeType: 'application/octet-stream',
  });
  assert.equal(xlsxDetected.supported, true);
  assert.equal(xlsxDetected.ext, '.xlsx');
  assert.equal(xlsxDetected.viewMode, 'spreadsheet');
  assert.equal(xlsxDetected.repairedFilename, 'Sales_Revenue_Linear_Regression.xlsx');
  assert.equal(xlsxDetected.wasRepaired, true);

  // Extensionless CSV
  const csvBuf = Buffer.from('Month,Spend,Revenue\nJan,1000,5000\nFeb,1500,7200\nMar,2000,9800\n');
  const csvDetected = detectFileFormatFromBuffer(csvBuf, {
    originalName: 'Sales_Revenue_Linear_Regression',
    mimeType: 'application/octet-stream',
  });
  assert.equal(csvDetected.supported, true);
  assert.equal(csvDetected.ext, '.csv');
  assert.equal(csvDetected.viewMode, 'spreadsheet');
  assert.equal(csvDetected.repairedFilename, 'Sales_Revenue_Linear_Regression.csv');

  // Extensionless IPYNB
  const nbBuf = Buffer.from(
    JSON.stringify({ nbformat: 4, nbformat_minor: 5, cells: [{ cell_type: 'code', source: ['print(1)'] }] })
  );
  const nbDetected = detectFileFormatFromBuffer(nbBuf, {
    originalName: 'Sales_Revenue_Linear_Regression',
    mimeType: 'application/octet-stream',
  });
  assert.equal(nbDetected.supported, true);
  assert.equal(nbDetected.ext, '.ipynb');
  assert.equal(nbDetected.viewMode, 'notebook');
  assert.equal(nbDetected.repairedFilename, 'Sales_Revenue_Linear_Regression.ipynb');

  // Extensionless PNG
  const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const pngDetected = detectFileFormatFromBuffer(pngBuf, {
    originalName: 'chart',
    mimeType: 'application/octet-stream',
  });
  assert.equal(pngDetected.supported, true);
  assert.equal(pngDetected.ext, '.png');
  assert.equal(pngDetected.viewMode, 'image');
  assert.equal(pngDetected.repairedFilename, 'chart.png');
});

test('detectFileFormatFromBuffer classifies DOC, DOCX, PPT, PPTX, XLS, code, TXT, and images', () => {
  // DOCX (Office -> PDF conversion flagged)
  const docxBuf = Buffer.concat([
    Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x00, 0x00]),
    Buffer.from('[Content_Types].xml word/document.xml'),
  ]);
  // Force central dir fallback scan using substring
  const docxDetected = detectFileFormatFromBuffer(docxBuf, { originalName: 'notes.docx', mimeType: '' });
  assert.equal(docxDetected.supported, true);
  assert.equal(docxDetected.ext, '.docx');
  assert.equal(docxDetected.viewMode, 'pdf');
  assert.equal(docxDetected.needsConversion, true);

  // PPTX
  const pptxBuf = Buffer.concat([
    Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x00, 0x00]),
    Buffer.from('[Content_Types].xml ppt/presentation.xml'),
  ]);
  const pptxDetected = detectFileFormatFromBuffer(pptxBuf, { originalName: 'deck.pptx', mimeType: '' });
  assert.equal(pptxDetected.supported, true);
  assert.equal(pptxDetected.ext, '.pptx');
  assert.equal(pptxDetected.viewMode, 'pdf');
  assert.equal(pptxDetected.needsConversion, true);

  // Python code file
  const pyDetected = detectFileFormatFromBuffer(Buffer.from('def train():\n    return 42\n'), {
    originalName: 'model.py',
    mimeType: 'application/octet-stream',
  });
  assert.equal(pyDetected.supported, true);
  assert.equal(pyDetected.ext, '.py');
  assert.equal(pyDetected.viewMode, 'text');
  assert.equal(pyDetected.language, 'python');

  // Plain TXT
  const txtDetected = detectFileFormatFromBuffer(Buffer.from('Hello LMS learners!\n'), {
    originalName: 'readme.txt',
    mimeType: 'application/octet-stream',
  });
  assert.equal(txtDetected.supported, true);
  assert.equal(txtDetected.ext, '.txt');
  assert.equal(txtDetected.viewMode, 'text');

  // Legacy XLS built via SheetJS
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['A', 'B'], ['1', '2']]), 'Sheet1');
  const xlsBuf = XLSX.write(wb, { type: 'buffer', bookType: 'biff8' });
  const xlsDetected = detectFileFormatFromBuffer(xlsBuf, { originalName: 'legacy.xls', mimeType: '' });
  assert.equal(xlsDetected.supported, true);
  assert.equal(xlsDetected.ext, '.xls');
  assert.equal(xlsDetected.viewMode, 'spreadsheet');
});

test('detectFileFormatFromBuffer blocks unsupported formats and disguised executables', () => {
  // Windows PE executable disguised as PDF
  const exeBuf = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
  const exeDetected = detectFileFormatFromBuffer(exeBuf, {
    originalName: 'malware.pdf',
    mimeType: 'application/pdf',
  });
  assert.equal(exeDetected.supported, false);
  assert.match(exeDetected.reason, /not allowed|not supported/i);

  // Plain ZIP archive (not DOCX/PPTX/XLSX)
  const zipBuf = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x66, 0x6f, 0x6f, 0x2e, 0x74, 0x78, 0x74]);
  const zipDetected = detectFileFormatFromBuffer(zipBuf, {
    originalName: 'archive.zip',
    mimeType: 'application/zip',
  });
  assert.equal(zipDetected.supported, false);
  assert.match(zipDetected.reason, /ZIP archives|cannot be previewed/i);

  // Binary data claiming to be .txt
  const binBuf = Buffer.from([0x00, 0x01, 0x02, 0x03, 0x04, 0x00, 0xff, 0xfe]);
  const binDetected = detectFileFormatFromBuffer(binBuf, {
    originalName: 'fake.txt',
    mimeType: 'text/plain',
  });
  assert.equal(binDetected.supported, false);
});

test('parseSpreadsheetBuffer & buildSpreadsheetTableResponse handle multi-sheet XLSX, XLS, and CSV with sheet tabs & downloadable=false', () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['Name', 'Score'],
      ['Alice', '95'],
      ['Bob', '88'],
    ]),
    'Summary'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['Metric', 'Value'],
      ['R2', '0.91'],
    ]),
    'Metrics'
  );

  // Test XLSX
  const xlsxBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const parsedXlsx = parseSpreadsheetBuffer(xlsxBuf, { extension: '.xlsx', title: 'Sales_Revenue' });
  assert.equal(parsedXlsx.sheets.length, 2);

  const tab0 = buildSpreadsheetTableResponse(parsedXlsx, { title: 'Sales_Revenue', sheetIndex: 0 });
  assert.equal(tab0.sheetCount, 2);
  assert.equal(tab0.activeSheetName, 'Summary');
  assert.equal(tab0.totalRows, 2);
  assert.equal(tab0.downloadable, false);
  assert.deepEqual(tab0.headers, ['Name', 'Score']);

  const tab1 = buildSpreadsheetTableResponse(parsedXlsx, { title: 'Sales_Revenue', sheetIndex: 1 });
  assert.equal(tab1.activeSheetName, 'Metrics');
  assert.deepEqual(tab1.rows[0].cells, ['R2', '0.91']);

  // Search filter
  const searched = buildSpreadsheetTableResponse(parsedXlsx, { sheetIndex: 0, q: 'alice' });
  assert.equal(searched.filteredRows, 1);
  assert.equal(searched.rows[0].cells[0], 'Alice');

  // Test legacy XLS
  const xlsBuf = XLSX.write(wb, { type: 'buffer', bookType: 'biff8' });
  const parsedXls = parseSpreadsheetBuffer(xlsBuf, { extension: '.xls', title: 'Legacy_Sales' });
  assert.equal(parsedXls.sheets.length, 2);
  assert.equal(parsedXls.sheets[1].name, 'Metrics');

  // Test CSV
  const csvParsed = parseSpreadsheetBuffer(Buffer.from('X,Y\n1,2\n3,4\n'), {
    extension: '.csv',
    title: 'Sample.csv',
  });
  const csvTable = buildSpreadsheetTableResponse(csvParsed, { title: 'Sample' });
  assert.equal(csvTable.sheets.length, 1);
  assert.equal(csvTable.totalRows, 2);
  assert.equal(csvTable.downloadable, false);
});

test('Mentor Live Session Contents folder identification & course matching work accurately', () => {
  assert.equal(isMentorLiveSessionTitle('Mentor Live Session Contents'), true);
  assert.equal(isMentorLiveSessionTitle('  mentor live session contents  '), true);
  assert.equal(isMentorLiveSessionTitle('Linear Regression'), false);
  assert.equal(MENTOR_LIVE_SESSION_FOLDER_TITLE, 'Mentor Live Session Contents');
  assert.equal(MENTOR_LIVE_SESSION_TOPIC_ORDER, -100);

  assert.equal(isDataScienceCourse({ title: 'Data Science and Machine Learning', slug: 'data-science-and-machine-learning' }), true);
  assert.equal(isDataScienceCourse({ title: 'Python for Data Science', slug: 'python-for-data-science' }), false);
  assert.equal(isDataScienceCourse({ title: 'SQL for Data Engineering', slug: 'sql-for-data-engineering' }), false);
});
