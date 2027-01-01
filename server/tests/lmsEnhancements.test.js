const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');

const {
  WORK_STATUS_OPTIONS,
  validateRegistrationInput,
  deriveOnboardingDefaultsFromWorkStatus,
} = require('../src/utils/authValidation');
const { extractDriveInfo, normaliseFolderId, isColabUrl } = require('../src/services/googleDriveService');
const { COURSE_CONTENT_UPDATES } = require('../src/services/courseCatalogMigrationService');
const { structureSheetMatrix } = require('../src/services/placementChecklistService');
const { parseXlsxBuffer } = require('../src/utils/xlsxReader');
const { buildXlsxWorkbookBuffer } = require('../src/utils/csvWorkbook');

test('validateRegistrationInput handles Student, Working, Professional, Unemployed, and Career Gap cleanly', () => {
  assert.deepEqual(WORK_STATUS_OPTIONS, [
    'Student',
    'Working',
    'Professional',
    'Unemployed',
    'Career Gap',
  ]);

  // 1. Student requires collegeName, department, yearOfStudy
  const badStudent = validateRegistrationInput({
    firstName: 'Asha',
    lastName: 'Rao',
    email: 'asha@example.com',
    password: 'Password123',
    confirmPassword: 'Password123',
    workStatus: 'Student',
    collegeName: '',
  });
  assert.equal(badStudent.valid, false);
  assert.ok(badStudent.errors.collegeName);
  assert.ok(badStudent.errors.department);
  assert.ok(badStudent.errors.yearOfStudy);

  const okStudent = validateRegistrationInput({
    firstName: 'Asha',
    lastName: 'Rao',
    email: 'asha@example.com',
    password: 'Password123',
    confirmPassword: 'Password123',
    workStatus: 'Student',
    collegeName: 'Anna University',
    department: 'Computer Science',
    yearOfStudy: '3rd Year',
    organizationName: 'Should Be Cleared',
    designation: 'Should Be Cleared',
  });
  assert.equal(okStudent.valid, true);
  assert.equal(okStudent.sanitized.collegeName, 'Anna University');
  assert.equal(okStudent.sanitized.department, 'Computer Science');
  assert.equal(okStudent.sanitized.yearOfStudy, '3rd Year');
  assert.equal(okStudent.sanitized.organizationName, '');
  assert.equal(okStudent.sanitized.designation, '');

  // 2. Working requires organizationName and designation
  const okWorking = validateRegistrationInput({
    firstName: 'Vikram',
    lastName: 'Nair',
    email: 'vikram@example.com',
    password: 'Password123',
    confirmPassword: 'Password123',
    workStatus: 'Working',
    organizationName: 'Infosys',
    designation: 'Data Analyst',
    collegeName: 'Should Be Cleared',
  });
  assert.equal(okWorking.valid, true);
  assert.equal(okWorking.sanitized.organizationName, 'Infosys');
  assert.equal(okWorking.sanitized.designation, 'Data Analyst');
  assert.equal(okWorking.sanitized.collegeName, '');

  const workingDefaults = deriveOnboardingDefaultsFromWorkStatus(okWorking.sanitized);
  assert.equal(workingDefaults.employmentStatus, 'Currently Employed');
  assert.equal(workingDefaults.currentCompany, 'Infosys');
  assert.equal(workingDefaults.currentDesignation, 'Data Analyst');

  // 3. Unemployed & 4. Career Gap do not require college/organization fields
  for (const status of ['Unemployed', 'Career Gap']) {
    const res = validateRegistrationInput({
      firstName: 'Meera',
      lastName: 'Sen',
      email: 'meera@example.com',
      password: 'Password123',
      confirmPassword: 'Password123',
      workStatus: status,
    });
    assert.equal(res.valid, true);
    assert.equal(res.sanitized.workStatus, status);
    assert.equal(res.sanitized.collegeName, '');
    assert.equal(res.sanitized.organizationName, '');
  }
});

test('extractDriveInfo and normaliseFolderId resolve Colab Drive links and non-Drive Colab links without 404 URLs', () => {
  const driveColab = extractDriveInfo('https://colab.research.google.com/drive/1AbCdEfGhIjKlMnOpQrStUvWx?usp=sharing');
  assert.deepEqual(driveColab, {
    isDrive: true,
    driveId: '1AbCdEfGhIjKlMnOpQrStUvWx',
    isFolderHint: false,
    isColab: true,
  });

  const githubColab = extractDriveInfo('https://colab.research.google.com/github/analytics/repo/blob/main/lab.ipynb');
  assert.deepEqual(githubColab, {
    isDrive: false,
    driveId: null,
    isFolderHint: false,
    isColab: true,
  });

  assert.equal(isColabUrl('https://colab.research.google.com/github/test/nb.ipynb'), true);
  assert.equal(normaliseFolderId('https://colab.research.google.com/drive/u/0/1AbCdEfGhIjKlMn'), '1AbCdEfGhIjKlMn');
  assert.equal(normaliseFolderId('https://example.com/unknown/path'), null);
});

test('COURSE_CONTENT_UPDATES defines all six required Analytics Avenue course titles and descriptions', () => {
  assert.equal(COURSE_CONTENT_UPDATES.length, 6);
  const titles = COURSE_CONTENT_UPDATES.map((c) => c.title);
  assert.deepEqual(titles, [
    'Python for Data Science',
    'SQL for Data Engineering',
    'Power BI for Visualization',
    'GenAI – Agentic AI',
    'Data Science and Machine Learning',
    'Statistics for AI',
  ]);
  for (const spec of COURSE_CONTENT_UPDATES) {
    assert.ok(spec.description.length > 80);
  }
});

test('parseXlsxBuffer and structureSheetMatrix preserve exact worksheet headers, categories, and rows', () => {
  const xlsxBuf = buildXlsxWorkbookBuffer({
    headers: ['Category', 'Task', 'Priority', 'Reference'],
    rows: [
      ['Resume', 'Update ATS keywords for Data Analyst', 'High', 'https://example.com/resume'],
      ['SQL', 'Complete 30 Window Function problems', 'High', 'Practice weekly'],
    ],
    sheetName: 'Placement Checklist',
  });

  const parsed = parseXlsxBuffer(xlsxBuf);
  assert.equal(parsed.sheets.length, 1);
  assert.equal(parsed.sheets[0].name, 'Placement Checklist');

  const structured = structureSheetMatrix(parsed.sheets[0].name, parsed.sheets[0].matrix);
  assert.deepEqual(structured.headers, ['Category', 'Task', 'Priority', 'Reference']);
  assert.equal(structured.items.length, 2);
  assert.equal(structured.items[0].category, 'Resume');
  assert.equal(structured.items[0].title, 'Update ATS keywords for Data Analyst');
  assert.equal(structured.items[1].category, 'SQL');
  assert.equal(structured.items[1].values.Priority, 'High');
});
