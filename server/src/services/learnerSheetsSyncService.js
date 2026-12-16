/**
 * Learner Onboarding Google Sheets Synchronization Service
 * --------------------------------------------------------
 * Dynamically synchronizes LMS learner onboarding profiles with the
 * configured Google Sheets workbook (Spreadsheet ID: 1Lk7DjAxcAgfDKZ197vEkcyDXXbSgt1-2BOGDUBpggBM).
 *
 * Requirements:
 * - Uses existing Google Service Account credentials.
 * - Dynamically inspects the existing workbook and its 3 sheets.
 * - Selects the appropriate sheet based on tab names and column headers.
 * - Maps all learner onboarding fields accurately.
 * - Prevents duplicates: updates existing learner row (matched by User ID or Email) or appends new row.
 * - Preserves existing data, sheet names, and unrelated columns.
 * - Non-blocking: database is primary source of truth; sync failures are recorded for retry without failing profile saves.
 */

const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { google } = require('googleapis');
const User = require('../models/User');
const DeviceActivation = require('../models/DeviceActivation');
const Package = require('../models/Package');
const CouponRedemption = require('../models/CouponRedemption');
const settingsService = require('./settingsService');
const {
  FIXED_PIN_CATEGORIES,
  resolveCategoryByInput,
  resolveCouponTierByInput,
} = require('../constants');
const { applyCategoryAuthorization } = require('./packageAuthorizationService');
const { resolveEffectiveStudentAccess } = require('./entitlementService');
const {
  prepareLearnerSpreadsheetRow,
  prepareSignupSpreadsheetRow,
  resolveAssignedPinCategory,
  SPREADSHEET_COLUMNS,
  SIGNUP_SPREADSHEET_COLUMNS,
} = require('./learnerExportService');

const DEFAULT_SPREADSHEET_ID = '1Lk7DjAxcAgfDKZ197vEkcyDXXbSgt1-2BOGDUBpggBM';
const DEFAULT_TAB_NAME = 'LMS Onboarding Profile';
const SIGNUP_SPREADSHEET_ID = DEFAULT_SPREADSHEET_ID;
const SIGNUP_TAB_NAME = 'signup';
const SERVER_ROOT = path.join(__dirname, '..', '..');

let cachedJwtClient = null;

/**
 * Loads service account credentials and returns an authenticated JWT client.
 */
function getAuthClient() {
  if (cachedJwtClient) return cachedJwtClient;

  let credentials = null;
  const keyFilePath =
    process.env.GOOGLE_SERVICE_ACCOUNT_KEY_FILE || process.env.GOOGLE_APPLICATION_CREDENTIALS;

  if (keyFilePath) {
    const resolved = path.isAbsolute(keyFilePath)
      ? keyFilePath
      : path.join(SERVER_ROOT, keyFilePath);

    if (fs.existsSync(resolved)) {
      try {
        const json = JSON.parse(fs.readFileSync(resolved, 'utf8'));
        if (json.client_email && json.private_key) {
          credentials = {
            clientEmail: json.client_email,
            privateKey: json.private_key,
            projectId: json.project_id,
          };
        }
      } catch (err) {
        console.warn('[sheets-sync] Failed to parse key file:', err.message);
      }
    }
  }

  if (!credentials && process.env.GOOGLE_CLIENT_EMAIL && process.env.GOOGLE_PRIVATE_KEY) {
    credentials = {
      clientEmail: process.env.GOOGLE_CLIENT_EMAIL,
      privateKey: process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n'),
      projectId: process.env.GOOGLE_PROJECT_ID,
    };
  }

  if (!credentials) {
    throw new Error(
      'Google service account credentials not configured. Please set GOOGLE_SERVICE_ACCOUNT_KEY_FILE in server/.env.'
    );
  }

  cachedJwtClient = new google.auth.JWT({
    email: credentials.clientEmail,
    key: credentials.privateKey,
    scopes: [
      'https://www.googleapis.com/auth/spreadsheets',
      'https://www.googleapis.com/auth/drive',
    ],
  });

  return cachedJwtClient;
}

/** Returns the active Google service account email. */
function getServiceAccountEmail() {
  try {
    const auth = getAuthClient();
    return auth.email || 'lms-application@canvas-advice-507405-r6.iam.gserviceaccount.com';
  } catch {
    return 'lms-application@canvas-advice-507405-r6.iam.gserviceaccount.com';
  }
}

/**
 * Resolves the target spreadsheet ID from settings, env, or default.
 */
async function getTargetSpreadsheetId() {
  try {
    if (mongoose.connection && mongoose.connection.readyState === 1) {
      const settings = await settingsService.get();
      if (settings?.integrations?.onboardingSheetId) {
        return settings.integrations.onboardingSheetId;
      }
      if (settings?.integrations?.googleSheetId) {
        return settings.integrations.googleSheetId;
      }
    }
  } catch (err) {
    console.warn('[sheets-sync] Could not read settings:', err.message);
  }

  return (
    process.env.GOOGLE_ONBOARDING_SPREADSHEET_ID ||
    process.env.GOOGLE_SPREADSHEET_ID ||
    DEFAULT_SPREADSHEET_ID
  );
}

/**
 * Normalizes header strings for flexible matching (case-insensitive, trims symbols).
 */
function normalizeKey(str) {
  if (!str) return '';
  return String(str)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Maps known field synonyms to canonical learner record fields.
 */
const FIELD_SYNONYMS = {
  userid: 'User ID',
  id: 'User ID',
  studentid: 'User ID',
  uid: 'User ID',

  name: 'Full Name',
  fullname: 'Full Name',
  learnername: 'Full Name',
  studentname: 'Full Name',

  email: 'Email Address',
  emailaddress: 'Email Address',

  phone: 'Primary Phone (Phone 1)',
  phone1: 'Primary Phone (Phone 1)',
  primaryphone: 'Primary Phone (Phone 1)',
  primaryphonephone1: 'Primary Phone (Phone 1)',
  mobilenumber: 'Primary Phone (Phone 1)',
  mobile: 'Primary Phone (Phone 1)',
  contactnumber: 'Primary Phone (Phone 1)',

  phone2: 'Secondary Phone (Phone 2)',
  secondaryphone: 'Secondary Phone (Phone 2)',
  secondaryphonephone2: 'Secondary Phone (Phone 2)',
  alternatephone: 'Secondary Phone (Phone 2)',
  alternatephonenumber: 'Secondary Phone (Phone 2)',

  age: 'Age',
  city: 'City',
  location: 'City',
  country: 'Country',

  education: 'Highest Qualification',
  qualification: 'Highest Qualification',
  highestqualification: 'Highest Qualification',
  degree: 'Highest Qualification',

  currentdesignation: 'Current Designation',
  designation: 'Current Designation',
  role: 'Current Designation',
  jobtitle: 'Current Designation',

  employmentstatus: 'Employment Status',
  status: 'Employment Status',

  careergap: 'Career Gap',
  hascareergap: 'Career Gap',
  careergapduration: 'Career Gap Duration',
  gapduration: 'Career Gap Duration',
  careergapreason: 'Career Gap Reason',
  gapreason: 'Career Gap Reason',

  currentcompany: 'Current Company',
  company: 'Current Company',
  organization: 'Current Company',

  joiningdate: 'Joining Date',
  dateofjoining: 'Joining Date',
  doj: 'Joining Date',

  programjoiningdate: 'Program Joining Date',
  programdate: 'Program Joining Date',
  programstartdate: 'Program Joining Date',
  batchjoiningdate: 'Program Joining Date',
  lmsjoiningdate: 'Program Joining Date',

  currentctc: 'Current CTC (LPA)',
  currentctclpa: 'Current CTC (LPA)',
  ctc: 'Current CTC (LPA)',
  salary: 'Current CTC (LPA)',

  previouscompany: 'Previous Company',
  previousdesignation: 'Previous Designation',

  resumedrivelink: 'Resume Drive Link',
  resumelink: 'Resume Drive Link',
  resume: 'Resume Drive Link',
  cv: 'Resume Drive Link',
  cvdrivelink: 'Resume Drive Link',

  paymentreceiptdrivelink: 'Payment Receipt Drive Link',
  paymentreceiptlink: 'Payment Receipt Drive Link',
  paymentreceipt: 'Payment Receipt Drive Link',
  paymentinvoicedrivelink: 'Payment Receipt Drive Link',
  invoicedrivelink: 'Payment Receipt Drive Link',
  invoice: 'Payment Receipt Drive Link',

  paymentreceiptnotes: 'Payment Receipt Notes',
  paymentnotes: 'Payment Receipt Notes',

  learningobjectives: 'Learning Objectives',
  objectives: 'Learning Objectives',
  careerheadline: 'Career Headline',
  headline: 'Career Headline',

  profilecompleted: 'Profile Completed',
  onboardingsubmittedat: 'Onboarding Submitted At',
  assignedpackage: 'Assigned Package',
  package: 'Assigned Package',
  assignedpincategory: 'Assigned PIN Category',
  pincategory: 'Assigned PIN Category',
  categorypin: 'Assigned PIN Category',
  assignedcategory: 'Assigned PIN Category',
  activationstatus: 'Activation Status',
  paymentstatus: 'Payment Status',
  registeredat: 'Registered At',
  createdat: 'Registered At',
  lastsyncedat: 'Last Synced At',
  syncedat: 'Last Synced At',
  lastsync: 'Last Synced At',
};

const REQUIRED_SHEET_HEADERS = ['Program Joining Date', 'Assigned PIN Category', 'Activation Status', 'Last Synced At'];

function isTransientSheetsError(err) {
  const code = Number(err?.code || err?.response?.status || err?.status || 0);
  if ([429, 500, 502, 503, 504].includes(code)) return true;
  const errCode = String(err?.code || '').toUpperCase();
  if (['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED'].includes(errCode)) return true;
  return /rate limit|quota exceeded|backend error|socket hang up|timed out/i.test(err?.message || '');
}

async function withSheetsRetry(operation, { label = 'sheets-api', retries = 3, baseDelayMs = 500 } = {}) {
  let attempt = 0;
  let lastError = null;
  while (attempt <= retries) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (attempt >= retries || !isTransientSheetsError(err)) {
        throw err;
      }
      const delayMs = baseDelayMs * Math.pow(2, attempt);
      console.warn(`[sheets-sync] Retry ${attempt + 1}/${retries} for ${label} after ${delayMs}ms: ${err.message}`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      attempt += 1;
    }
  }
  throw lastError;
}

/**
 * Resolves header strings into canonical rowDict field keys.
 */
function buildColumnMap(headers) {
  return headers.map((col) => {
    const trimmed = String(col || '').trim();
    const norm = normalizeKey(trimmed);
    return FIELD_SYNONYMS[norm] || trimmed;
  });
}

/**
 * Ensures the target worksheet has Row 1 headers and appends any missing
 * required columns (e.g., 'Program Joining Date', 'Assigned PIN Category')
 * safely without overwriting or reordering existing columns.
 */
async function ensureSheetHeaders(sheets, spreadsheetId, targetSheet) {
  const headerRes = await sheetsApiGetSafe(sheets, spreadsheetId, `'${targetSheet}'!1:1`);
  let headers = headerRes.data.values?.[0] || [];

  if (!headers || headers.length === 0 || !headers.some((h) => String(h).trim() !== '')) {
    headers = [...SPREADSHEET_COLUMNS];
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `'${targetSheet}'!1:1`,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [headers] },
    });
    console.log(`[sheets-sync] Initialized header row in sheet "${targetSheet}".`);
    return headers;
  }

  const addedHeaders = [];
  for (const requiredHeader of REQUIRED_SHEET_HEADERS) {
    const reqNorm = normalizeKey(requiredHeader);
    const exists = headers.some(
      (h) => normalizeKey(h) === reqNorm || FIELD_SYNONYMS[normalizeKey(h)] === requiredHeader
    );
    if (!exists) {
      headers.push(requiredHeader);
      addedHeaders.push(requiredHeader);
    }
  }

  if (addedHeaders.length > 0) {
    try {
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: `'${targetSheet}'!1:1`,
        valueInputOption: 'USER_ENTERED',
        requestBody: { values: [headers] },
      });
      console.log(`[sheets-sync] Appended header(s) [${addedHeaders.join(', ')}] to "${targetSheet}".`);
    } catch (hdrErr) {
      console.warn(`[sheets-sync] Could not append header(s) to "${targetSheet}":`, hdrErr.message);
    }
  }

  return headers;
}

/**
 * Builds a single spreadsheet row aligned to `headers`, preserving any
 * unrelated/manual cells already present in `baseRow`.
 */
function buildAlignedRow(headers, columnMap, rowDict, baseRow = []) {
  const row = [...baseRow];
  while (row.length < headers.length) {
    row.push('');
  }
  columnMap.forEach((fieldKey, idx) => {
    if (fieldKey && rowDict[fieldKey] !== undefined) {
      const val = rowDict[fieldKey];
      row[idx] = val === null || val === undefined ? '' : String(val);
    }
  });
  return row;
}

/**
 * Inspects the workbook metadata and identifies the most suitable sheet
 * for onboarding profiles. If none matches, creates the 'LMS Onboarding Profile' tab.
 */
async function selectAppropriateSheet(sheetsApi, spreadsheetId, preferredTab = '') {
  const meta = await sheetsApi.spreadsheets.get({ spreadsheetId });
  const sheets = meta.data.sheets || [];

  if (sheets.length === 0) {
    throw new Error('Workbook contains no sheets.');
  }

  const requestedTab = (preferredTab || DEFAULT_TAB_NAME).trim();

  // 1. If explicit or default tab exists (case-insensitive), use it
  if (requestedTab) {
    const found = sheets.find(
      (s) => s.properties.title.trim().toLowerCase() === requestedTab.toLowerCase()
    );
    if (found) return found.properties.title;
  }

  // 2. Check if default tab exists in workbook
  const foundDefault = sheets.find(
    (s) => s.properties.title.trim().toLowerCase() === DEFAULT_TAB_NAME.toLowerCase()
  );
  if (foundDefault) return foundDefault.properties.title;

  // 3. Look for sheet title that specifically relates to learners/onboarding/profiles
  const nameRegex = /learner|onboard|profile|student|registration|enrollment/i;
  for (const s of sheets) {
    if (nameRegex.test(s.properties.title)) {
      return s.properties.title;
    }
  }

  // 4. Inspect the header rows of each sheet to check for matching learner fields
  let bestSheet = null;
  let highestScore = 0;

  for (const s of sheets) {
    const title = s.properties.title;
    try {
      const headerRes = await sheetsApi.spreadsheets.values.get({
        spreadsheetId,
        range: `'${title}'!1:1`,
      });
      const row = headerRes.data.values?.[0] || [];
      let score = 0;
      for (const cell of row) {
        const norm = normalizeKey(cell);
        if (FIELD_SYNONYMS[norm]) score += 1;
      }
      if (score > highestScore && score >= 3) {
        highestScore = score;
        bestSheet = title;
      }
    } catch {
      // If a sheet cannot be read, continue
    }
  }

  if (bestSheet) return bestSheet;

  // 5. If no suitable tab exists, create 'LMS Onboarding Profile' tab in the workbook
  try {
    await sheetsApi.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [
          {
            addSheet: {
              properties: {
                title: DEFAULT_TAB_NAME,
              },
            },
          },
        ],
      },
    });
    console.log(`[sheets-sync] Created new sheet tab "${DEFAULT_TAB_NAME}".`);
    return DEFAULT_TAB_NAME;
  } catch (createErr) {
    console.warn(`[sheets-sync] Could not create tab "${DEFAULT_TAB_NAME}":`, createErr.message);
    return sheets[0].properties.title;
  }
}

const PLACEHOLDER_SHEET_VALUES = new Set([
  '',
  '-',
  '--',
  'none',
  'none assigned',
  'n/a',
  'na',
  'pending',
  'pending admin verification',
  'unassigned',
]);

function isMeaningfulSheetCell(value) {
  const clean = String(value || '').trim().toLowerCase();
  return clean.length > 0 && !PLACEHOLDER_SHEET_VALUES.has(clean);
}

/**
 * Extracts explicit Category (A/B/C) or Package assignment from an existing
 * 'LMS Onboarding Profile' row, failing closed on unrecognized non-empty strings.
 */
function extractOnboardingSheetCategory(existingRowData = [], columnMap = []) {
  if (!Array.isArray(existingRowData) || !existingRowData.length) {
    return { categoryConfig: null, invalidValue: null };
  }
  const catColIdx = columnMap.findIndex((k) => k === 'Assigned PIN Category');
  const pkgColIdx = columnMap.findIndex((k) => k === 'Assigned Package');

  const rawCategory = catColIdx !== -1 ? String(existingRowData[catColIdx] || '').trim() : '';
  const rawPackage = pkgColIdx !== -1 ? String(existingRowData[pkgColIdx] || '').trim() : '';

  if (isMeaningfulSheetCell(rawCategory)) {
    const resolved = resolveCategoryByInput(rawCategory);
    if (resolved) return { categoryConfig: resolved, invalidValue: null };
    return { categoryConfig: null, invalidValue: rawCategory };
  }

  if (isMeaningfulSheetCell(rawPackage)) {
    const resolved = resolveCategoryByInput(rawPackage);
    if (resolved) return { categoryConfig: resolved, invalidValue: null };
    return { categoryConfig: null, invalidValue: rawPackage };
  }

  return { categoryConfig: null, invalidValue: null };
}

/**
 * Matches a normalized learner email inside raw spreadsheet rows.
 */
function findEmailMatchInSheetRows(rows = [], normalizedEmail) {
  if (!rows.length || !normalizedEmail) {
    return { matchedRowIndex: null, checkedRows: 0 };
  }

  const headerRow = rows[0] || [];
  const emailColIndexes = [];
  headerRow.forEach((cell, idx) => {
    const norm = normalizeKey(cell);
    if (
      norm === 'email' ||
      norm === 'emailaddress' ||
      norm === 'studentemail' ||
      norm === 'learneremail' ||
      norm === 'emailid' ||
      norm === 'mail' ||
      norm.includes('email')
    ) {
      emailColIndexes.push(idx);
    }
  });

  const hasExplicitEmailHeader = emailColIndexes.length > 0;
  const dataRows = hasExplicitEmailHeader ? rows.slice(1) : rows;
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  let matchedRowIndex = null;
  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i] || [];
    const candidateCols = hasExplicitEmailHeader ? emailColIndexes : row.map((_, idx) => idx);

    for (const colIdx of candidateCols) {
      const rawCell = row[colIdx];
      if (!rawCell) continue;
      const cleanCell = String(rawCell).trim().toLowerCase();
      if (!emailPattern.test(cleanCell)) continue;
      if (cleanCell === normalizedEmail) {
        matchedRowIndex = hasExplicitEmailHeader ? i + 2 : i + 1;
        break;
      }
    }
    if (matchedRowIndex !== null) break;
  }

  return { matchedRowIndex, checkedRows: dataRows.length };
}

/**
 * Loads Class C (optional), Class A, and Class B roster tabs from the roster
 * workbook once so batch syncs can check many learners without repeated API reads.
 */
async function fetchRosterSnapshot({ spreadsheetId, sheetsClient }) {
  if (!spreadsheetId) return null;

  const sheets = sheetsClient || google.sheets({ version: 'v4', auth: getAuthClient() });
  const meta = await sheets.spreadsheets.get({ spreadsheetId });
  const tabs = meta.data?.sheets || [];
  if (!tabs.length) {
    const err = new Error('Student class spreadsheet contains no worksheet tabs.');
    err.status = 503;
    err.code = 'CLASS_ROSTER_UNAVAILABLE';
    throw err;
  }

  const findTab = (names, fallbackIdx = null) => {
    for (const name of names) {
      if (!name) continue;
      const found = tabs.find(
        (t) => String(t.properties?.title || '').trim().toLowerCase() === String(name).trim().toLowerCase()
      );
      if (found) return found;
    }
    if (Number.isInteger(fallbackIdx) && tabs[fallbackIdx]) {
      return tabs[fallbackIdx];
    }
    return null;
  };

  const candidates = [
    {
      catConfig: FIXED_PIN_CATEGORIES.C,
      tab: findTab([process.env.LMS_CLASS_C_TAB, 'Full LMS', 'Class C', 'Category C', 'Tier 3'], null),
    },
    {
      catConfig: FIXED_PIN_CATEGORIES.A,
      tab: findTab([FIXED_PIN_CATEGORIES.A.sheetTabName, 'Class A', 'Category A'], FIXED_PIN_CATEGORIES.A.sheetTabIndex),
    },
    {
      catConfig: FIXED_PIN_CATEGORIES.B,
      tab: findTab([FIXED_PIN_CATEGORIES.B.sheetTabName, 'Class B', 'Category B'], FIXED_PIN_CATEGORIES.B.sheetTabIndex),
    },
  ];

  const entries = [];
  for (const item of candidates) {
    if (!item.tab) continue;
    const tabTitle = item.tab.properties.title;
    const valuesRes = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `'${tabTitle}'!A:Z`,
    });
    entries.push({
      catConfig: item.catConfig,
      tabTitle,
      rows: valuesRes.data?.values || [],
    });
  }

  return { spreadsheetId, entries };
}

async function verifyStudentRosterCategories({ email, spreadsheetId, sheetsClient, snapshot = null }) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail || !spreadsheetId) {
    return { matched: false, categoryConfig: null, tabTitle: '' };
  }

  const resolvedSnapshot = snapshot || (await fetchRosterSnapshot({ spreadsheetId, sheetsClient }));
  if (!resolvedSnapshot) {
    return { matched: false, categoryConfig: null, tabTitle: '' };
  }

  for (const entry of resolvedSnapshot.entries) {
    const match = findEmailMatchInSheetRows(entry.rows, normalizedEmail);
    if (match.matchedRowIndex !== null) {
      return {
        matched: true,
        categoryConfig: entry.catConfig,
        tabTitle: entry.tabTitle,
        matchedRowIndex: match.matchedRowIndex,
      };
    }
  }

  return { matched: false, categoryConfig: null, tabTitle: '' };
}

async function recordSheetsVerificationState(studentId, email, fields) {
  if (!studentId) return null;
  return DeviceActivation.findOneAndUpdate(
    { studentId },
    {
      $set: fields,
      $setOnInsert: {
        studentId,
        email: String(email || '').trim().toLowerCase(),
        status: 'payment_pending',
        paymentStatus: 'pending',
      },
    },
    { upsert: true, new: true }
  );
}

/**
 * Resolves package/category eligibility from Google Sheets ('lms onboarding profile'
 * and the Class A/B/C roster workbook) and automatically authorizes + sends a
 * deduplicated activation PIN notification without overwriting explicit Admin overrides.
 */
async function resolveAndAutoAuthorizeFromSheets({
  user,
  activation,
  existingRowData = null,
  columnMap = [],
  sheets,
  options = {},
  rosterSnapshot = null,
}) {
  if (!user || user.role !== 'student' || user.status === 'deleted' || !user.profileCompleted) {
    return { status: 'skipped', activation };
  }

  if (
    activation &&
    (activation.authorizationSource === 'manual' ||
      activation.sheetsOverrideByAdmin ||
      (activation.paymentStatus === 'verified' && !activation.authorizationSource && activation.paymentVerifiedBy))
  ) {
    return { status: 'manual_preserved', activation };
  }

  const onboardingInfo = extractOnboardingSheetCategory(existingRowData || [], columnMap);
  const onboardingCat = onboardingInfo.categoryConfig;
  const rosterSpreadsheetId =
    options.rosterSpreadsheetId !== undefined
      ? options.rosterSpreadsheetId
      : process.env.LMS_STUDENT_SPREADSHEET_ID || '';

  let rosterMatch = { matched: false, categoryConfig: null, tabTitle: '' };
  if (rosterSpreadsheetId && !options.skipRosterCheck) {
    try {
      rosterMatch = await verifyStudentRosterCategories({
        email: user.email,
        spreadsheetId: rosterSpreadsheetId,
        sheetsClient: options.rosterSheetsClient || sheets,
        snapshot: rosterSnapshot,
      });
    } catch (rosterErr) {
      const formatted = formatSyncError(rosterErr, rosterSpreadsheetId, getServiceAccountEmail());
      const failedAct = await recordSheetsVerificationState(user._id, user.email, {
        sheetsVerificationStatus: 'failed',
        sheetsVerificationError: formatted,
      });
      return { status: 'failed', error: formatted, activation: failedAct };
    }
  }

  let matchedCat = null;
  let matchedTab = '';

  if (rosterMatch.matched && rosterMatch.categoryConfig?.category === 'C') {
    matchedCat = rosterMatch.categoryConfig;
    matchedTab = `Roster: ${rosterMatch.tabTitle}`;
  } else if (onboardingCat?.category === 'C') {
    matchedCat = onboardingCat;
    matchedTab = 'Onboarding Sheet';
  } else if (rosterMatch.matched && rosterMatch.categoryConfig) {
    matchedCat = rosterMatch.categoryConfig;
    matchedTab = `Roster: ${rosterMatch.tabTitle}`;
  } else if (onboardingCat && !onboardingInfo.invalidValue) {
    matchedCat = onboardingCat;
    matchedTab = 'Onboarding Sheet';
  }

  if (!matchedCat) {
    if (onboardingInfo.invalidValue) {
      const errMsg = `Unrecognized package/category in Google Sheets: "${onboardingInfo.invalidValue}"`;
      const failedAct = await recordSheetsVerificationState(user._id, user.email, {
        sheetsVerificationStatus: 'failed',
        sheetsVerificationError: errMsg,
      });
      return { status: 'failed', error: errMsg, activation: failedAct };
    }

    const notMatchedAct = await recordSheetsVerificationState(user._id, user.email, {
      sheetsVerificationStatus: 'not_matched',
      sheetsVerificationError: '',
    });
    return { status: 'not_matched', activation: notMatchedAct };
  }

  try {
    const authResult = await applyCategoryAuthorization({
      student: user,
      catConfig: matchedCat,
      verified: true,
      source: 'google_sheets',
      auditAction: 'sheets_auto_authorized',
      auditNotes: `Automatically verified & authorized via Google Sheets (${matchedTab}).`,
      sheetsTab: matchedTab,
      notify: true,
    });

    return {
      status: 'verified',
      category: matchedCat.category,
      sheetsTab: matchedTab,
      activation: authResult.activation,
      notificationSentNow: authResult.notificationSentNow,
      notification: authResult.notification,
    };
  } catch (authErr) {
    const msg = authErr?.message || 'Failed to auto-authorize verified Google Sheets package.';
    const failedAct = await recordSheetsVerificationState(user._id, user.email, {
      sheetsVerificationStatus: 'failed',
      sheetsVerificationError: msg,
    });
    return { status: 'failed', error: msg, activation: failedAct };
  }
}

/**
 * Synchronizes a single learner's complete onboarding profile to the Google Sheets workbook.
 *
 * @param {Object|string} userOrId Mongoose user document or user ID
 * @param {Object} [options]
 * @returns {Promise<{ success: boolean, action?: string, sheet?: string, rowIndex?: number, error?: string }>}
 */
async function syncLearnerProfileToSheets(userOrId, options = {}) {
  let user = null;
  if (typeof userOrId === 'string' || userOrId instanceof User.base.Types.ObjectId) {
    user = await User.findById(userOrId);
  } else if (userOrId && userOrId._id) {
    user = userOrId;
  }

  if (!user) {
    return { success: false, error: 'User record not found for synchronization' };
  }

  const spreadsheetId = options.spreadsheetId || (await getTargetSpreadsheetId());
  const serviceEmail = getServiceAccountEmail();

  try {
    const sheets =
      options.sheetsClient || google.sheets({ version: 'v4', auth: getAuthClient() });

    // Fetch related activation data if available
    let activation = await DeviceActivation.findOne({ studentId: user._id })
      .populate('packageId', 'name identifier slug tier')
      .lean();

    // Identify the appropriate sheet from the workbook
    let configuredTab = '';
    try {
      if (mongoose.connection && mongoose.connection.readyState === 1) {
        configuredTab = (await settingsService.get())?.integrations?.onboardingSheetTab || '';
      }
    } catch {}

    const targetSheet = await withSheetsRetry(
      () => selectAppropriateSheet(sheets, spreadsheetId, options.tabName || configuredTab || DEFAULT_TAB_NAME),
      { label: 'selectAppropriateSheet' }
    );

    const headers = await withSheetsRetry(
      () => ensureSheetHeaders(sheets, spreadsheetId, targetSheet),
      { label: 'ensureSheetHeaders' }
    );
    const columnMap = buildColumnMap(headers);

    // Fetch all existing rows (from row 2 downwards) to search for existing learner
    const dataRes = await withSheetsRetry(
      () => sheetsApiGetSafe(sheets, spreadsheetId, `'${targetSheet}'!A2:ZZ`),
      { label: 'readExistingRows' }
    );
    const existingRows = dataRes.data.values || [];

    // Identify index of 'User ID' and 'Email Address' in headers
    const userIdColIdx = columnMap.findIndex((k) => k === 'User ID');
    const emailColIdx = columnMap.findIndex((k) => k === 'Email Address');

    const learnerIdStr = String(user._id || user.id || '').trim();
    const learnerEmailStr = String(user.email || '').trim().toLowerCase();

    let targetRowIndex = -1; // 1-based index in sheet

    for (let i = 0; i < existingRows.length; i++) {
      const r = existingRows[i];
      const rowUserId = userIdColIdx !== -1 && r[userIdColIdx] ? String(r[userIdColIdx]).trim() : '';
      const rowEmail = emailColIdx !== -1 && r[emailColIdx] ? String(r[emailColIdx]).trim().toLowerCase() : '';

      if (
        (learnerIdStr && rowUserId && rowUserId === learnerIdStr) ||
        (learnerEmailStr && rowEmail && rowEmail === learnerEmailStr)
      ) {
        targetRowIndex = i + 2; // +2 because 1 is header and 0-indexed array starts at row 2
        break;
      }
    }

    const existingRowData = targetRowIndex > 0 ? existingRows[targetRowIndex - 2] || [] : [];

    // Automatically verify eligibility / assigned package from Google Sheets
    // BEFORE composing the updated row dictionary written back to the sheet.
    const autoAuth = await resolveAndAutoAuthorizeFromSheets({
      user,
      activation,
      existingRowData,
      columnMap,
      sheets,
      options,
    });
    if (autoAuth?.activation) {
      activation =
        typeof autoAuth.activation.toObject === 'function'
          ? autoAuth.activation.toObject()
          : autoAuth.activation;
    }

    const syncedAt = new Date();
    const effectiveAccess = await resolveEffectiveStudentAccess(user).catch(() => null);

    // Prepare standard dictionary of all onboarding fields using resolved activation & access state
    const rowDict = prepareLearnerSpreadsheetRow(user, activation, { syncedAt, effectiveAccess });

    let action = 'appended';

    if (targetRowIndex > 0) {
      // UPDATE EXISTING ROW in-place (preserves any unmapped/manual columns)
      const updatedRow = buildAlignedRow(headers, columnMap, rowDict, existingRowData);

      await withSheetsRetry(
        () =>
          sheets.spreadsheets.values.update({
            spreadsheetId,
            range: `'${targetSheet}'!A${targetRowIndex}`,
            valueInputOption: 'USER_ENTERED',
            requestBody: { values: [updatedRow] },
          }),
        { label: `updateRow:${user.email}` }
      );

      action = 'updated';
      console.log(
        `[sheets-sync] Successfully updated row ${targetRowIndex} for ${user.email} (Activation Status="${rowDict['Activation Status']}") in "${targetSheet}".`
      );
    } else {
      // APPEND NEW ROW
      const newRow = buildAlignedRow(headers, columnMap, rowDict, []);
      const appendRes = await withSheetsRetry(
        () =>
          sheets.spreadsheets.values.append({
            spreadsheetId,
            range: `'${targetSheet}'!A1`,
            valueInputOption: 'USER_ENTERED',
            insertDataOption: 'INSERT_ROWS',
            requestBody: { values: [newRow] },
          }),
        { label: `appendRow:${user.email}` }
      );

      action = 'appended';
      // Extract updated range row if available
      const updatedRange = appendRes.data.updates?.updatedRange || '';
      const rowMatch = updatedRange.match(/!A(\d+)/);
      if (rowMatch) targetRowIndex = parseInt(rowMatch[1], 10);
      console.log(`[sheets-sync] Successfully appended new row for ${user.email} (Activation Status="${rowDict['Activation Status']}") in "${targetSheet}".`);
    }

    // Update user sync state in LMS database
    user.googleSheetsSyncStatus = 'synced';
    user.googleSheetsSyncedAt = syncedAt;
    user.googleSheetsSyncError = '';
    if (targetRowIndex > 0) user.googleSheetsRowIndex = targetRowIndex;
    user.googleSheetsTabName = targetSheet;

    if (typeof user.save === 'function') {
      await user.save();
    } else {
      await User.findByIdAndUpdate(user._id, {
        googleSheetsSyncStatus: 'synced',
        googleSheetsSyncedAt: user.googleSheetsSyncedAt,
        googleSheetsSyncError: '',
        googleSheetsRowIndex: user.googleSheetsRowIndex,
        googleSheetsTabName: targetSheet,
      });
    }

    return {
      success: true,
      action,
      sheet: targetSheet,
      rowIndex: targetRowIndex,
      spreadsheetId,
      autoVerification: {
        status: autoAuth?.status || 'skipped',
        category: autoAuth?.category || '',
        sheetsTab: autoAuth?.sheetsTab || '',
        notificationSent: Boolean(autoAuth?.notificationSentNow),
        error: autoAuth?.error || '',
      },
    };
  } catch (err) {
    const errorMsg = formatSyncError(err, spreadsheetId, serviceEmail);
    console.error(`[sheets-sync] Synchronization failed for learner ${user.email}:`, errorMsg);

    // Record failure in DB without throwing so caller operation succeeds
    try {
      if (typeof user.save === 'function') {
        user.googleSheetsSyncStatus = 'failed';
        user.googleSheetsSyncError = errorMsg;
        await user.save();
      } else {
        await User.findByIdAndUpdate(user._id, {
          googleSheetsSyncStatus: 'failed',
          googleSheetsSyncError: errorMsg,
        });
      }
      if (user.role === 'student' && user.profileCompleted) {
        await recordSheetsVerificationState(user._id, user.email, {
          sheetsVerificationStatus: 'failed',
          sheetsVerificationError: errorMsg,
        });
      }
    } catch (saveErr) {
      console.error('[sheets-sync] Could not record sync status to DB:', saveErr.message);
    }

    return {
      success: false,
      error: errorMsg,
      spreadsheetId,
    };
  }
}

/** Helper to handle reading empty ranges gracefully. */
async function sheetsApiGetSafe(sheets, spreadsheetId, range, extra = {}) {
  try {
    return await sheets.spreadsheets.values.get({ spreadsheetId, range, ...extra });
  } catch (err) {
    if (err.message && /range/i.test(err.message)) {
      return { data: { values: [] } };
    }
    throw err;
  }
}

/**
 * Formats a user-friendly, actionable diagnostic message for synchronization failures.
 */
function formatSyncError(err, spreadsheetId, serviceEmail) {
  const msg = err?.message || String(err);

  if (/The caller does not have permission/i.test(msg)) {
    return `Permission required: Please share Google Sheet "${spreadsheetId}" with Editor access to service account: ${serviceEmail}`;
  }
  if (/File not found/i.test(msg) || /Requested entity was not found/i.test(msg)) {
    return `Spreadsheet not found: Either ID "${spreadsheetId}" is incorrect or it has not been shared with ${serviceEmail}`;
  }
  if (/API key not valid|invalid_grant|unauthorized/i.test(msg)) {
    return `Service account authentication failed: Please verify server/credentials/service-account.json.`;
  }
  return `Google Sheets sync error: ${msg}`;
}

/**
 * Checks connection to the Google Sheets workbook and returns diagnostic info.
 */
async function testWorkbookConnection(customSpreadsheetId = null) {
  const spreadsheetId = customSpreadsheetId || (await getTargetSpreadsheetId());
  const serviceEmail = getServiceAccountEmail();

  try {
    const auth = getAuthClient();
    const sheets = google.sheets({ version: 'v4', auth });
    const meta = await sheets.spreadsheets.get({ spreadsheetId });

    const sheetList = (meta.data.sheets || []).map((s) => ({
      title: s.properties.title,
      sheetId: s.properties.sheetId,
      rowCount: s.properties.gridProperties?.rowCount || 0,
      columnCount: s.properties.gridProperties?.columnCount || 0,
    }));

    return {
      ok: true,
      title: meta.data.properties.title,
      spreadsheetId,
      sheets: sheetList,
      serviceEmail,
    };
  } catch (err) {
    return {
      ok: false,
      error: formatSyncError(err, spreadsheetId, serviceEmail),
      spreadsheetId,
      serviceEmail,
    };
  }
}

/**
 * Migrates and synchronizes all historical registered learners to Google Sheets.
 *
 * @param {Object} [options]
 * @param {boolean} [options.onlyCompleted=false] Only sync learners who completed onboarding
 * @param {boolean} [options.onlyPending=false] Only sync learners with status != 'synced'
 * @param {string} [options.tabName]
 * @param {string} [options.spreadsheetId]
 * @returns {Promise<{
 *   success: boolean,
 *   total: number,
 *   processed: number,
 *   inserted: number,
 *   updated: number,
 *   skipped: number,
 *   failed: number,
 *   errors: Array<{ email: string, error: string }>,
 *   sheet: string,
 *   spreadsheetId: string
 * }>}
 */
async function migrateHistoricalLearners(options = {}) {
  const spreadsheetId = options.spreadsheetId || (await getTargetSpreadsheetId());
  const serviceEmail = getServiceAccountEmail();

  try {
    const sheets =
      options.sheetsClient || google.sheets({ version: 'v4', auth: getAuthClient() });

    // 1. Identify target sheet
    let configuredTab = '';
    try {
      if (mongoose.connection && mongoose.connection.readyState === 1) {
        configuredTab = (await settingsService.get())?.integrations?.onboardingSheetTab || '';
      }
    } catch {}

    const targetSheet = await selectAppropriateSheet(
      sheets,
      spreadsheetId,
      options.tabName || configuredTab || DEFAULT_TAB_NAME
    );

    // 2. Ensure headers & build column-to-data mapping
    const headers = await ensureSheetHeaders(sheets, spreadsheetId, targetSheet);
    const columnMap = buildColumnMap(headers);

    const userIdColIdx = columnMap.findIndex((k) => k === 'User ID');
    const emailColIdx = columnMap.findIndex((k) => k === 'Email Address');

    // 3. Read all existing rows (row 2 downwards) to build existing row index map
    const dataRes = await sheetsApiGetSafe(sheets, spreadsheetId, `'${targetSheet}'!A2:ZZ`);
    const existingRows = dataRes.data.values || [];

    const rowMapByUserId = new Map();
    const rowMapByEmail = new Map();

    for (let i = 0; i < existingRows.length; i++) {
      const r = existingRows[i];
      const sheetRowNumber = i + 2; // Row 1 is header
      const rowUserId = userIdColIdx !== -1 && r[userIdColIdx] ? String(r[userIdColIdx]).trim() : '';
      const rowEmail = emailColIdx !== -1 && r[emailColIdx] ? String(r[emailColIdx]).trim().toLowerCase() : '';

      if (rowUserId) rowMapByUserId.set(rowUserId, sheetRowNumber);
      if (rowEmail) rowMapByEmail.set(rowEmail, sheetRowNumber);
    }

    // 4. Query eligible learners from MongoDB
    const query = {
      role: 'student',
      status: { $ne: 'deleted' },
      email: { $not: /@deleted\.local$/i },
    };

    if (options.onlyCompleted) {
      query.profileCompleted = true;
    }
    if (options.onlyPending) {
      query.googleSheetsSyncStatus = { $ne: 'synced' };
    }

    const learners = await User.find(query).sort({ createdAt: 1 });
    const learnerIds = learners.map((l) => l._id);

    // Fetch activations for all learners
    const activations = await DeviceActivation.find({ studentId: { $in: learnerIds } })
      .populate('packageId', 'name identifier slug tier')
      .lean();
    const activationMap = new Map();
    for (const a of activations) {
      activationMap.set(String(a.studentId), a);
    }

    const batchUpdates = [];
    const newRowsToAppend = [];
    const appendLearnerMeta = [];
    const updateLearnerMeta = [];
    const errors = [];

    // Fetch class roster workbook snapshot once for batch auto-verification
    let rosterSnapshot = null;
    let rosterSnapshotError = null;
    const rosterSpreadsheetId =
      options.rosterSpreadsheetId !== undefined
        ? options.rosterSpreadsheetId
        : process.env.LMS_STUDENT_SPREADSHEET_ID || '';
    if (rosterSpreadsheetId && !options.skipRosterCheck) {
      try {
        rosterSnapshot = await fetchRosterSnapshot({
          spreadsheetId: rosterSpreadsheetId,
          sheetsClient: options.rosterSheetsClient || sheets,
        });
      } catch (snapErr) {
        rosterSnapshotError = formatSyncError(snapErr, rosterSpreadsheetId, serviceEmail);
      }
    }

    const now = new Date();

    for (const learner of learners) {
      const learnerIdStr = String(learner._id).trim();
      const learnerEmailStr = String(learner.email || '').trim().toLowerCase();

      const existingRowIdx =
        (learnerIdStr && rowMapByUserId.get(learnerIdStr)) ||
        (learnerEmailStr && rowMapByEmail.get(learnerEmailStr)) ||
        null;

      const existingRowData = existingRowIdx ? existingRows[existingRowIdx - 2] || [] : [];
      let activation = activationMap.get(learnerIdStr) || null;

      if (learner.profileCompleted && !options.skipAutoAuthorization) {
        if (rosterSnapshotError) {
          await recordSheetsVerificationState(learner._id, learner.email, {
            sheetsVerificationStatus: 'failed',
            sheetsVerificationError: rosterSnapshotError,
          });
        } else {
          const autoAuth = await resolveAndAutoAuthorizeFromSheets({
            user: learner,
            activation,
            existingRowData,
            columnMap,
            sheets,
            options: { ...options, skipRosterCheck: Boolean(!rosterSpreadsheetId || options.skipRosterCheck) },
            rosterSnapshot,
          });
          if (autoAuth?.activation) {
            activation =
              typeof autoAuth.activation.toObject === 'function'
                ? autoAuth.activation.toObject()
                : autoAuth.activation;
          }
        }
      }

      const effectiveAccess = await resolveEffectiveStudentAccess(learner).catch(() => null);
      const rowDict = prepareLearnerSpreadsheetRow(learner, activation, { syncedAt: now, effectiveAccess });

      if (existingRowIdx) {
        // UPDATE existing row
        const updatedRow = buildAlignedRow(headers, columnMap, rowDict, existingRowData);

        batchUpdates.push({
          range: `'${targetSheet}'!A${existingRowIdx}`,
          values: [updatedRow],
        });
        updateLearnerMeta.push({
          learner,
          rowIndex: existingRowIdx,
        });
      } else {
        // APPEND new row
        const newRow = buildAlignedRow(headers, columnMap, rowDict, []);
        newRowsToAppend.push(newRow);
        appendLearnerMeta.push({
          learner,
        });
      }
    }

    // Execute batch updates if any
    if (batchUpdates.length > 0) {
      await withSheetsRetry(
        () =>
          sheets.spreadsheets.values.batchUpdate({
            spreadsheetId,
            requestBody: {
              valueInputOption: 'USER_ENTERED',
              data: batchUpdates,
            },
          }),
        { label: 'migrateBatchUpdate' }
      );

      for (const item of updateLearnerMeta) {
        await User.findByIdAndUpdate(item.learner._id, {
          googleSheetsSyncStatus: 'synced',
          googleSheetsSyncedAt: now,
          googleSheetsSyncError: '',
          googleSheetsRowIndex: item.rowIndex,
          googleSheetsTabName: targetSheet,
        });
      }
    }

    // Execute append if any
    let nextAppendRow = existingRows.length + 2;
    if (newRowsToAppend.length > 0) {
      const appendRes = await withSheetsRetry(
        () =>
          sheets.spreadsheets.values.append({
            spreadsheetId,
            range: `'${targetSheet}'!A1`,
            valueInputOption: 'USER_ENTERED',
            insertDataOption: 'INSERT_ROWS',
            requestBody: {
              values: newRowsToAppend,
            },
          }),
        { label: 'migrateAppend' }
      );

      const updatedRange = appendRes.data.updates?.updatedRange || '';
      const rowMatch = updatedRange.match(/!A(\d+)/);
      if (rowMatch) {
        nextAppendRow = parseInt(rowMatch[1], 10);
      }

      for (let i = 0; i < appendLearnerMeta.length; i++) {
        const item = appendLearnerMeta[i];
        const assignedRow = nextAppendRow + i;
        await User.findByIdAndUpdate(item.learner._id, {
          googleSheetsSyncStatus: 'synced',
          googleSheetsSyncedAt: now,
          googleSheetsSyncError: '',
          googleSheetsRowIndex: assignedRow,
          googleSheetsTabName: targetSheet,
        });
      }
    }

    const insertedCount = newRowsToAppend.length;
    const updatedCount = batchUpdates.length;

    console.log(
      `[sheets-sync] Historical migration complete: ${learners.length} processed (${insertedCount} inserted, ${updatedCount} updated, ${errors.length} failed) in "${targetSheet}".`
    );

    return {
      success: true,
      total: learners.length,
      processed: learners.length,
      inserted: insertedCount,
      updated: updatedCount,
      skipped: 0,
      failed: errors.length,
      errors,
      sheet: targetSheet,
      spreadsheetId,
    };
  } catch (err) {
    const errorMsg = formatSyncError(err, spreadsheetId, serviceEmail);
    console.error('[sheets-sync] Historical migration failed:', errorMsg);
    return {
      success: false,
      total: 0,
      processed: 0,
      inserted: 0,
      updated: 0,
      skipped: 0,
      failed: 1,
      errors: [{ email: 'all', error: errorMsg }],
      error: errorMsg,
      spreadsheetId,
      sheet: options.tabName || DEFAULT_TAB_NAME,
    };
  }
}

/**
 * Synchronizes all learners whose sync status is not yet 'synced'.
 */
async function syncAllPendingLearners() {
  return await migrateHistoricalLearners({ onlyPending: true });
}

/**
 * Verifies whether a student's normalized email exists in the expected class tab
 * of the configured student roster Google Spreadsheet (`LMS_STUDENT_SPREADSHEET_ID`).
 *
 * - Class A -> first tab (or `LMS_CLASS_A_TAB`)
 * - Class B -> second tab (or `LMS_CLASS_B_TAB`)
 *
 * Reuses the existing Google Service Account credentials. Fails closed on API errors
 * so PIN-only access is never granted.
 */
async function verifyStudentClassEligibility({ email, categoryConfig, spreadsheetId: explicitSheetId, sheetsClient } = {}) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail || !categoryConfig) {
    return { eligible: false, reason: 'Email and class configuration are required.' };
  }

  const spreadsheetId =
    explicitSheetId ||
    process.env.LMS_STUDENT_SPREADSHEET_ID ||
    DEFAULT_SPREADSHEET_ID;
  const serviceEmail = getServiceAccountEmail();

  try {
    const sheets =
      sheetsClient || google.sheets({ version: 'v4', auth: getAuthClient() });

    const meta = await sheets.spreadsheets.get({ spreadsheetId });
    const tabs = meta.data?.sheets || [];
    if (tabs.length === 0) {
      const err = new Error('Student class spreadsheet contains no worksheet tabs.');
      err.status = 503;
      err.code = 'CLASS_ROSTER_UNAVAILABLE';
      throw err;
    }

    const expectedTabName = String(categoryConfig.sheetTabName || '').trim().toLowerCase();
    let targetTab = expectedTabName
      ? tabs.find((t) => String(t.properties?.title || '').trim().toLowerCase() === expectedTabName)
      : null;

    if (!targetTab && Number.isInteger(categoryConfig.sheetTabIndex) && tabs[categoryConfig.sheetTabIndex]) {
      targetTab = tabs[categoryConfig.sheetTabIndex];
    }

    if (!targetTab) {
      const err = new Error(
        `Could not locate worksheet tab for ${categoryConfig.className || `Category ${categoryConfig.category}`} in Google Spreadsheet.`
      );
      err.status = 503;
      err.code = 'CLASS_ROSTER_UNAVAILABLE';
      throw err;
    }

    const tabTitle = targetTab.properties.title;
    const valuesRes = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `'${tabTitle}'!A:Z`,
    });
    const rows = valuesRes.data?.values || [];
    if (rows.length === 0) {
      return { eligible: false, tabTitle, spreadsheetId, checkedRows: 0 };
    }

    const { matchedRowIndex, checkedRows } = findEmailMatchInSheetRows(rows, normalizedEmail);

    return {
      eligible: matchedRowIndex !== null,
      tabTitle,
      spreadsheetId,
      matchedRowIndex,
      checkedRows,
    };
  } catch (err) {
    if (err.code === 'CLASS_ROSTER_UNAVAILABLE') throw err;
    const formatted = formatSyncError(err, spreadsheetId, serviceEmail);
    const rosterErr = new Error(formatted);
    rosterErr.status = 503;
    rosterErr.code = 'CLASS_ROSTER_UNAVAILABLE';
    rosterErr.originalError = err;
    throw rosterErr;
  }
}

/**
 * Non-destructively backfills `pinCategory` in MongoDB for pre-existing activated learners
 * whose packageIdentifier unambiguously maps to a Category (A, B, or C), and then runs
 * `migrateHistoricalLearners` to backfill the 'Assigned PIN Category' column in Google Sheets.
 * Never alters activation status, payment status, enrollment, course access, or PINs,
 * and skips records with ambiguous or unactivated histories.
 */
async function backfillHistoricalAssignedPinCategories(options = {}) {
  const candidates = await DeviceActivation.find({
    $or: [{ isActivated: true }, { status: 'activated' }],
    pinCategory: { $in: [null, ''] },
    packageIdentifier: { $in: ['core-skills', 'advanced-skills', 'full-lms'] },
  })
    .select('_id studentId email isActivated status packageIdentifier pinCategory')
    .lean();

  let dbUpdated = 0;
  for (const act of candidates) {
    const resolvedDisplay = resolveAssignedPinCategory(act); // e.g. 'Category A'
    const code = resolvedDisplay.replace('Category ', '').trim();
    if (code === 'A' || code === 'B' || code === 'C') {
      await DeviceActivation.updateOne(
        { _id: act._id, pinCategory: { $in: [null, ''] } },
        { $set: { pinCategory: code } }
      );
      dbUpdated += 1;
    }
  }

  const sheetResult = await migrateHistoricalLearners(options);
  return {
    ...sheetResult,
    dbBackfilledCount: dbUpdated,
  };
}

// ============================================================================
// STUDENT SIGNUP GOOGLE SHEETS SYNCHRONIZATION (`signup` TAB)
// ============================================================================

const SIGNUP_FIELD_SYNONYMS = {
  userid: 'User ID',
  id: 'User ID',
  studentid: 'User ID',
  uid: 'User ID',
  firstname: 'First Name',
  givenname: 'First Name',
  lastname: 'Last Name',
  familyname: 'Last Name',
  surname: 'Last Name',
  fullname: 'Full Name',
  name: 'Full Name',
  learnername: 'Full Name',
  studentname: 'Full Name',
  email: 'Email Address',
  emailaddress: 'Email Address',
  phone: 'Phone Number',
  phonenumber: 'Phone Number',
  mobile: 'Phone Number',
  mobilenumber: 'Phone Number',
  contactnumber: 'Phone Number',
  signupdatetime: 'Signup Date & Time',
  signupdate: 'Signup Date & Time',
  signuptime: 'Signup Date & Time',
  registeredat: 'Signup Date & Time',
  createdat: 'Signup Date & Time',
  timestamp: 'Signup Date & Time',
  accountrole: 'Account Role',
  role: 'Account Role',
  registrationstatus: 'Registration Status',
  accountstatus: 'Registration Status',
  status: 'Registration Status',
  profilecompleted: 'Profile Completed',
  programenrolled: 'Program Enrolled',
  couponapplied: 'Coupon Applied',
  couponcode: 'Coupon Code',
  accesspackage: 'Access Package',
  enrollmentmethod: 'Enrollment Method',
  lmsaccessstatus: 'LMS Access Status',
  enrollmentcategory: 'Enrollment Category',
  enrollmentsource: 'Enrollment Source',
  couponredemptionstatus: 'Coupon Redemption Status',
  couponstatus: 'Coupon Redemption Status',
};

const DEFAULT_VENDOR_SPREADSHEET_ID = '1CgUZ7h1rwlY_-XhZnhCnVq8nbP0VCKvnFoNJLtFALZ4';

function columnIndexToA1(index) {
  let n = Number(index);
  let label = '';
  while (n >= 0) {
    label = String.fromCharCode((n % 26) + 65) + label;
    n = Math.floor(n / 26) - 1;
  }
  return label;
}

/**
 * Loads ONLY Class A and Class B tabs from External Vendors Checklist in read-only mode.
 * Never modifies source sheets or adds formulas/columns.
 */
async function fetchVendorChecklistSnapshot({ spreadsheetId, sheetsClient } = {}) {
  const vendorId =
    spreadsheetId || process.env.LMS_STUDENT_SPREADSHEET_ID || DEFAULT_VENDOR_SPREADSHEET_ID;
  if (!vendorId) return null;

  const sheets = sheetsClient || google.sheets({ version: 'v4', auth: getAuthClient() });
  const meta = await sheets.spreadsheets.get({ spreadsheetId: vendorId });
  const tabs = meta.data?.sheets || [];
  if (!tabs.length) return { spreadsheetId: vendorId, entries: [] };

  const findExactOrIndexed = (names, fallbackIdx = null) => {
    for (const name of names) {
      if (!name) continue;
      const found = tabs.find(
        (t) => String(t.properties?.title || '').trim().toLowerCase() === String(name).trim().toLowerCase()
      );
      if (found) return found;
    }
    if (Number.isInteger(fallbackIdx) && tabs[fallbackIdx]) return tabs[fallbackIdx];
    return null;
  };

  const targets = [
    {
      className: 'Class A',
      tab: findExactOrIndexed([process.env.LMS_CLASS_A_TAB, 'Class A', 'Category A'], null),
    },
    {
      className: 'Class B',
      tab: findExactOrIndexed([process.env.LMS_CLASS_B_TAB, 'Class B', 'Category B'], null),
    },
  ];

  const validTargets = targets.filter((item) => item.tab);
  const entries = [];
  if (validTargets.length > 0 && typeof sheets.spreadsheets.values.batchGet === 'function') {
    const ranges = validTargets.map((item) => `'${item.tab.properties.title}'!A:Z`);
    const batchRes = await sheets.spreadsheets.values.batchGet({
      spreadsheetId: vendorId,
      ranges,
    });
    const valueRanges = batchRes.data?.valueRanges || [];
    validTargets.forEach((item, idx) => {
      entries.push({
        className: item.className,
        tabTitle: item.tab.properties.title,
        rows: valueRanges[idx]?.values || [],
      });
    });
  } else {
    for (const item of validTargets) {
      const tabTitle = item.tab.properties.title;
      const valuesRes = await sheets.spreadsheets.values.get({
        spreadsheetId: vendorId,
        range: `'${tabTitle}'!A:Z`,
      });
      entries.push({
        className: item.className,
        tabTitle,
        rows: valuesRes.data?.values || [],
      });
    }
  }

  return { spreadsheetId: vendorId, entries };
}

/**
 * System A: Independent external program enrollment verification against Class A and Class B
 * in External Vendors Checklist. Matches email only (trimmed, lowercased). Never uses coupon
 * or PIN data to infer Program Enrolled.
 */
async function verifyExternalProgramEnrollment({
  email,
  vendorSpreadsheetId,
  sheetsClient,
  snapshot = null,
} = {}) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail) {
    return {
      checked: true,
      enrolled: false,
      programEnrolled: 'Not Enrolled',
      matchedClass: null,
      matchedRowIndex: null,
    };
  }

  const resolvedSnapshot =
    snapshot || (await fetchVendorChecklistSnapshot({ spreadsheetId: vendorSpreadsheetId, sheetsClient }));

  if (!resolvedSnapshot || !resolvedSnapshot.entries?.length) {
    return {
      checked: false,
      enrolled: false,
      programEnrolled: 'Not Enrolled',
      matchedClass: null,
      matchedRowIndex: null,
    };
  }

  for (const entry of resolvedSnapshot.entries) {
    const match = findEmailMatchInSheetRows(entry.rows, normalizedEmail);
    if (match.matchedRowIndex !== null) {
      return {
        checked: true,
        enrolled: true,
        programEnrolled: 'Enrolled',
        matchedClass: entry.className,
        tabTitle: entry.tabTitle,
        matchedRowIndex: match.matchedRowIndex,
      };
    }
  }

  return {
    checked: true,
    enrolled: false,
    programEnrolled: 'Not Enrolled',
    matchedClass: null,
    matchedRowIndex: null,
  };
}

/**
 * Computes Signup columns K–P strictly from independent backend systems:
 * - K (`Program Enrolled`) strictly from System A (Class A/B match)
 * - L–P (`Coupon Applied`, `Coupon Code`, `Access Package`, `Enrollment Method`, `LMS Access Status`)
 *   strictly from effective System B entitlements across Coupon + PIN + Manual.
 */
async function buildSignupTrackingExtra(user, { programResult = null, existingRowData = [], columnMap = [] } = {}) {
  const [effective, latestAttempt] = await Promise.all([
    resolveEffectiveStudentAccess(user._id),
    CouponRedemption.findOne({ studentId: user._id }).sort({ createdAt: -1 }).lean(),
  ]);

  let programEnrolled = user.programEnrolled || '';
  if (programResult?.checked) {
    programEnrolled = programResult.programEnrolled;
  } else if (!programEnrolled) {
    programEnrolled = 'Not Enrolled';
  }

  const matchedClass = programResult?.checked
    ? programResult.matchedClass || ''
    : user.programEnrolledClass || '';
  const enrollmentCategory =
    matchedClass === 'Class A'
      ? 'Category A'
      : matchedClass === 'Class B'
      ? 'Category B'
      : user.fullLmsCouponApproved
      ? 'Admin Approved'
      : 'Not Enrolled';

  const activeCoupon = effective.activeCouponEntitlement;
  const latestCoupon = effective.latestCouponEntitlement;
  let couponApplied = '';
  let couponCode = '';
  let couponRedemptionStatus = 'Not Redeemed';

  if (activeCoupon) {
    const tierDef = activeCoupon.packageTier ? resolveCouponTierByInput(activeCoupon.packageTier) : null;
    couponApplied = tierDef?.label || activeCoupon.packageName || '';
    couponCode = activeCoupon.couponCode || '';
    couponRedemptionStatus = 'Redeemed';
  } else if (latestAttempt?.status === 'redeemed' && effective.effectiveAccessStatus === 'Active') {
    couponApplied = latestAttempt.couponPackageLabel || '';
    couponCode = latestAttempt.couponCode || '';
    couponRedemptionStatus = 'Redeemed';
  } else if (latestCoupon && latestCoupon.status && latestCoupon.status !== 'active') {
    const tierDef = latestCoupon.packageTier ? resolveCouponTierByInput(latestCoupon.packageTier) : null;
    couponApplied = tierDef?.label || latestCoupon.packageName || '';
    couponCode = latestCoupon.couponCode || '';
    couponRedemptionStatus = latestCoupon.status === 'revoked' ? 'Revoked' : 'Expired';
  } else if (latestAttempt?.status === 'not_eligible') {
    couponRedemptionStatus = 'Not Eligible';
  } else if (latestAttempt?.status === 'invalid') {
    couponRedemptionStatus = 'Invalid';
  }

  // Never overwrite existing non-empty sheet coupon tracking with blank if no DB coupon history yet
  const couponAppliedIdx = columnMap.findIndex((k) => k === 'Coupon Applied');
  const couponCodeIdx = columnMap.findIndex((k) => k === 'Coupon Code');
  if (!couponApplied && couponAppliedIdx !== -1 && existingRowData[couponAppliedIdx]) {
    couponApplied = String(existingRowData[couponAppliedIdx]).trim();
  }
  if (!couponCode && couponCodeIdx !== -1 && existingRowData[couponCodeIdx]) {
    couponCode = String(existingRowData[couponCodeIdx]).trim();
  }

  const sourceParts = [];
  if (matchedClass) sourceParts.push(`External ${matchedClass}`);
  if (effective.effectiveEnrollmentMethod) sourceParts.push(effective.effectiveEnrollmentMethod);

  return {
    programEnrolled,
    couponApplied,
    couponCode,
    accessPackage: effective.effectiveAccessPackage || '',
    enrollmentMethod: effective.effectiveEnrollmentMethod || '',
    lmsAccessStatus: effective.effectiveAccessStatus || '',
    enrollmentCategory,
    enrollmentSource: sourceParts.join(' + '),
    couponRedemptionStatus,
  };
}

/**
 * Builds the Google Sheets formula for `Program Enrolled` so Class A / Class B
 * matches in `Enrollment Lookup` are preserved AND active redeemed LMS package
 * coupons evaluate to `Enrolled`.
 */
function buildProgramEnrolledFormula({ rowNumber, columnMap = [] }) {
  const colLetter = (canonicalName, fallbackLetter) => {
    const idx = columnMap.findIndex((k) => k === canonicalName);
    return idx !== -1 ? columnIndexToA1(idx) : fallbackLetter;
  };
  const emailCol = colLetter('Email Address', 'E');
  const lmsStatusCol = colLetter('LMS Access Status', 'P');
  const couponCodeCol = colLetter('Coupon Code', 'Q');
  const couponStatusCol = colLetter('Coupon Redemption Status', 'T');

  return (
    `=IF(${emailCol}${rowNumber}="","",` +
    `IF(COUNTIF('Enrollment Lookup'!A:A,${emailCol}${rowNumber})>0,"Enrolled - Category A",` +
    `IF(COUNTIF('Enrollment Lookup'!B:B,${emailCol}${rowNumber})>0,"Enrolled - Category B",` +
    `IF(AND(${couponStatusCol}${rowNumber}="Redeemed",${lmsStatusCol}${rowNumber}="Active",${couponCodeCol}${rowNumber}<>""),"Enrolled","Not Enrolled"))))`
  );
}

/**
 * Only upgrade `Program Enrolled` when the cell is blank, static text (e.g. a
 * previously raw-appended row), or the legacy `Enrollment Lookup`-only formula.
 * Returns false if already equal to `targetFormula` or if an unrelated custom
 * formula is present.
 */
function shouldWriteProgramEnrolledFormula(existingCell, targetFormula) {
  const existing = String(existingCell ?? '').trim();
  if (existing === targetFormula) return false;
  if (!existing || !existing.startsWith('=')) return true;
  return existing.includes("'Enrollment Lookup'!A:A") && existing.includes("'Enrollment Lookup'!B:B");
}

/**
 * Builds targeted range update entries for a Signup row, preserving `RAW`
 * encoding on all user/backend data cells and applying `USER_ENTERED` solely
 * for the `Program Enrolled` formula cell.
 */
function buildSignupRowUpdateRequests({
  targetSheet,
  rowNumber,
  headers,
  columnMap,
  rowDict,
  existingRowData = [],
}) {
  const updatedRow = buildAlignedRow(headers, columnMap, rowDict, existingRowData);
  const programColIdx = columnMap.findIndex((k) => k === 'Program Enrolled');
  const rawRequests = [];
  const formulaRequests = [];

  if (programColIdx === -1) {
    if (!rowsEqualShallow(existingRowData, updatedRow)) {
      rawRequests.push({ range: `'${targetSheet}'!A${rowNumber}`, values: [updatedRow] });
    }
    return { rawRequests, formulaRequests };
  }

  const targetFormula = buildProgramEnrolledFormula({ rowNumber, columnMap });
  const existingKCell = String(existingRowData[programColIdx] ?? '');
  const needsFormulaUpgrade = shouldWriteProgramEnrolledFormula(existingKCell, targetFormula);
  const preserveKAsFormula = existingKCell.trim().startsWith('=') || needsFormulaUpgrade;

  if (needsFormulaUpgrade) {
    const programColLetter = columnIndexToA1(programColIdx);
    formulaRequests.push({
      range: `'${targetSheet}'!${programColLetter}${rowNumber}`,
      values: [[targetFormula]],
    });
  }

  if (!preserveKAsFormula) {
    if (!rowsEqualShallow(existingRowData, updatedRow)) {
      rawRequests.push({ range: `'${targetSheet}'!A${rowNumber}`, values: [updatedRow] });
    }
    return { rawRequests, formulaRequests };
  }

  // Split RAW updates around `Program Enrolled` so formula cells are never overwritten with RAW strings
  if (programColIdx > 0) {
    const leftExisting = existingRowData.slice(0, programColIdx);
    const leftNext = updatedRow.slice(0, programColIdx);
    if (!rowsEqualShallow(leftExisting, leftNext)) {
      const endCol = columnIndexToA1(programColIdx - 1);
      rawRequests.push({
        range: `'${targetSheet}'!A${rowNumber}:${endCol}${rowNumber}`,
        values: [leftNext],
      });
    }
  }
  if (programColIdx + 1 < updatedRow.length) {
    const startCol = columnIndexToA1(programColIdx + 1);
    const rightExisting = existingRowData.slice(programColIdx + 1);
    const rightNext = updatedRow.slice(programColIdx + 1);
    if (!rowsEqualShallow(rightExisting, rightNext)) {
      rawRequests.push({
        range: `'${targetSheet}'!${startCol}${rowNumber}`,
        values: [rightNext],
      });
    }
  }

  return { rawRequests, formulaRequests };
}

function buildSignupColumnMap(headers = []) {
  return headers.map((col) => {
    const trimmed = String(col || '').trim();
    const norm = normalizeKey(trimmed);
    return SIGNUP_FIELD_SYNONYMS[norm] || trimmed;
  });
}

function getSignupSpreadsheetId(explicitId = '') {
  return (
    String(explicitId || '').trim() ||
    process.env.GOOGLE_SIGNUP_SPREADSHEET_ID ||
    SIGNUP_SPREADSHEET_ID
  );
}

/**
 * Strictly resolves the exact `signup` worksheet tab in the target spreadsheet
 * (case-insensitive match, so an existing `Signup` tab is reused directly).
 * Never falls back to Leads or onboarding tabs. Creates `signup` only if absent.
 */
async function selectSignupSheet(sheetsApi, spreadsheetId, preferredTab = SIGNUP_TAB_NAME) {
  const meta = await sheetsApi.spreadsheets.get({ spreadsheetId });
  const tabs = meta.data.sheets || [];
  const requested = String(preferredTab || SIGNUP_TAB_NAME).trim() || SIGNUP_TAB_NAME;

  const existing = tabs.find(
    (s) => String(s.properties?.title || '').trim().toLowerCase() === requested.toLowerCase()
  );
  if (existing) {
    return existing.properties.title;
  }

  await sheetsApi.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [{ addSheet: { properties: { title: requested } } }],
    },
  });
  console.log(`[sheets-signup] Created missing worksheet tab "${requested}" in "${spreadsheetId}".`);
  return requested;
}

/**
 * Initializes Row 1 signup headers if the sheet is blank, or appends only
 * missing signup headers safely without removing or reordering existing columns.
 */
async function ensureSignupSheetHeaders(sheets, spreadsheetId, targetSheet) {
  const headerRes = await sheetsApiGetSafe(sheets, spreadsheetId, `'${targetSheet}'!1:1`);
  const headers = [...(headerRes.data.values?.[0] || [])];

  if (headers.length === 0 || !headers.some((h) => String(h || '').trim() !== '')) {
    const initialHeaders = [...SIGNUP_SPREADSHEET_COLUMNS];
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `'${targetSheet}'!1:1`,
      valueInputOption: 'RAW',
      requestBody: { values: [initialHeaders] },
    });
    console.log(`[sheets-signup] Initialized header row in "${targetSheet}".`);
    return initialHeaders;
  }

  const addedHeaders = [];
  for (const col of SIGNUP_SPREADSHEET_COLUMNS) {
    const colNorm = normalizeKey(col);
    const exists = headers.some(
      (h) => normalizeKey(h) === colNorm || SIGNUP_FIELD_SYNONYMS[normalizeKey(h)] === col
    );
    if (!exists) {
      headers.push(col);
      addedHeaders.push(col);
    }
  }

  if (addedHeaders.length > 0) {
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `'${targetSheet}'!1:1`,
      valueInputOption: 'RAW',
      requestBody: { values: [headers] },
    });
    console.log(`[sheets-signup] Appended missing header(s) [${addedHeaders.join(', ')}] in "${targetSheet}".`);
  }

  return headers;
}

function isEligibleStudentSignup(user) {
  if (!user) return false;
  if (user.role !== 'student') return false;
  if (user.status === 'deleted') return false;
  if (/@deleted\.local$/i.test(String(user.email || '').trim())) return false;
  return true;
}

function rowsEqualShallow(a = [], b = []) {
  const maxLen = Math.max(a.length, b.length);
  for (let i = 0; i < maxLen; i++) {
    const left = a[i] === undefined || a[i] === null ? '' : String(a[i]);
    const right = b[i] === undefined || b[i] === null ? '' : String(b[i]);
    if (left !== right) return false;
  }
  return true;
}

/**
 * Synchronizes a single student signup record into the `signup` worksheet tab
 * of workbook 1Lk7DjAxcAgfDKZ197vEkcyDXXbSgt1-2BOGDUBpggBM.
 * Deduplicates by User ID and normalized Email Address. Non-blocking on errors.
 */
async function syncStudentSignupToSheets(userOrId, options = {}) {
  let user = null;
  if (typeof userOrId === 'string' || userOrId instanceof User.base.Types.ObjectId) {
    user = await User.findById(userOrId);
  } else if (userOrId && userOrId._id) {
    user = userOrId;
  }

  if (!user) {
    return { success: false, skipped: true, error: 'User record not found for signup sync' };
  }

  if (!isEligibleStudentSignup(user)) {
    return { success: true, skipped: true, reason: 'Ineligible or non-student account' };
  }

  const spreadsheetId = getSignupSpreadsheetId(options.spreadsheetId);
  const serviceEmail = getServiceAccountEmail();
  const requestedTab = options.tabName || SIGNUP_TAB_NAME;

  try {
    const sheets =
      options.sheetsClient || google.sheets({ version: 'v4', auth: getAuthClient() });

    const targetSheet = await selectSignupSheet(sheets, spreadsheetId, requestedTab);
    const headers = await ensureSignupSheetHeaders(sheets, spreadsheetId, targetSheet);
    const columnMap = buildSignupColumnMap(headers);

    const userIdColIdx = columnMap.findIndex((k) => k === 'User ID');
    const emailColIdx = columnMap.findIndex((k) => k === 'Email Address');

    const dataRes = await sheetsApiGetSafe(sheets, spreadsheetId, `'${targetSheet}'!A2:ZZ`, {
      valueRenderOption: 'FORMULA',
    });
    const existingRows = dataRes.data.values || [];

    const programColIdx = columnMap.findIndex((k) => k === 'Program Enrolled');
    const learnerIdStr = String(user._id || user.id || '').trim();
    const learnerEmailStr = String(user.email || '').trim().toLowerCase();

    // Prefer LMS User ID first; fall back to normalized Email Address
    let targetRowIndex = -1;
    let emailFallbackRowIndex = -1;
    for (let i = 0; i < existingRows.length; i++) {
      const r = existingRows[i];
      const rowUserId = userIdColIdx !== -1 && r[userIdColIdx] ? String(r[userIdColIdx]).trim() : '';
      const rowEmail = emailColIdx !== -1 && r[emailColIdx] ? String(r[emailColIdx]).trim().toLowerCase() : '';
      if (learnerIdStr && rowUserId && rowUserId === learnerIdStr) {
        targetRowIndex = i + 2;
        break;
      }
      if (emailFallbackRowIndex === -1 && learnerEmailStr && rowEmail && rowEmail === learnerEmailStr) {
        emailFallbackRowIndex = i + 2;
      }
    }
    if (targetRowIndex === -1 && emailFallbackRowIndex !== -1) {
      targetRowIndex = emailFallbackRowIndex;
    }

    const existingRowData = targetRowIndex > 0 ? existingRows[targetRowIndex - 2] || [] : [];

    // Independent System A lookup (Class A / Class B read-only check). Never blocks if roster lookup errors.
    let programResult = null;
    try {
      programResult = await verifyExternalProgramEnrollment({
        email: user.email,
        vendorSpreadsheetId: options.vendorSpreadsheetId,
        sheetsClient: options.vendorSheetsClient || sheets,
        snapshot: options.vendorSnapshot || null,
      });
    } catch (programErr) {
      console.warn('[sheets-signup] Vendor Class A/B check skipped:', programErr.message);
    }

    const extraFields = await buildSignupTrackingExtra(user, {
      programResult,
      existingRowData,
      columnMap,
    });
    const rowDict = prepareSignupSpreadsheetRow(user, extraFields);
    let action = 'unchanged';

    if (targetRowIndex > 0) {
      const { rawRequests, formulaRequests } = buildSignupRowUpdateRequests({
        targetSheet,
        rowNumber: targetRowIndex,
        headers,
        columnMap,
        rowDict,
        existingRowData,
      });
      if (rawRequests.length > 0) {
        await sheets.spreadsheets.values.batchUpdate({
          spreadsheetId,
          requestBody: {
            valueInputOption: 'RAW',
            data: rawRequests,
          },
        });
        action = 'updated';
      }
      if (formulaRequests.length > 0) {
        await sheets.spreadsheets.values.batchUpdate({
          spreadsheetId,
          requestBody: {
            valueInputOption: 'USER_ENTERED',
            data: formulaRequests,
          },
        });
        action = 'updated';
      }
    } else {
      const newRow = buildAlignedRow(headers, columnMap, rowDict, []);
      if (programColIdx !== -1) {
        newRow[programColIdx] = '';
      }
      const appendRes = await sheets.spreadsheets.values.append({
        spreadsheetId,
        range: `'${targetSheet}'!A1`,
        valueInputOption: 'RAW',
        insertDataOption: 'INSERT_ROWS',
        requestBody: { values: [newRow] },
      });
      action = 'appended';
      const updatedRange = appendRes.data.updates?.updatedRange || '';
      const rowMatch = updatedRange.match(/!A(\d+)/);
      if (rowMatch) {
        targetRowIndex = parseInt(rowMatch[1], 10);
      } else {
        targetRowIndex = existingRows.length + 2;
      }

      if (programColIdx !== -1 && targetRowIndex > 0) {
        const programColLetter = columnIndexToA1(programColIdx);
        const formula = buildProgramEnrolledFormula({ rowNumber: targetRowIndex, columnMap });
        await sheets.spreadsheets.values.batchUpdate({
          spreadsheetId,
          requestBody: {
            valueInputOption: 'USER_ENTERED',
            data: [
              {
                range: `'${targetSheet}'!${programColLetter}${targetRowIndex}`,
                values: [[formula]],
              },
            ],
          },
        });
      }
    }

    const syncedAt = new Date();
    const updateDoc = {
      googleSheetsSignupSyncStatus: 'synced',
      googleSheetsSignupSyncedAt: syncedAt,
      googleSheetsSignupSyncError: '',
      googleSheetsSignupTabName: targetSheet,
      signupAccessSyncPending: false,
      signupAccessSyncError: '',
      signupAccessSyncedAt: syncedAt,
    };
    if (programResult?.checked) {
      updateDoc.programEnrolled = programResult.programEnrolled;
      updateDoc.programEnrolledClass = programResult.matchedClass || '';
      updateDoc.programEnrolledCheckedAt = syncedAt;
    } else if (!user.programEnrolled) {
      updateDoc.programEnrolled = extraFields.programEnrolled;
    }
    if (targetRowIndex > 0) {
      updateDoc.googleSheetsSignupRowIndex = targetRowIndex;
    }

    await User.findByIdAndUpdate(user._id, updateDoc);
    if (typeof user === 'object') {
      Object.assign(user, updateDoc);
    }

    return {
      success: true,
      action,
      sheet: targetSheet,
      rowIndex: targetRowIndex,
      spreadsheetId,
      programEnrolled: extraFields.programEnrolled,
      tracking: extraFields,
    };
  } catch (err) {
    const errorMsg = formatSyncError(err, spreadsheetId, serviceEmail);
    console.error(`[sheets-signup] Sync failed for ${user.email}:`, errorMsg);

    try {
      await User.findByIdAndUpdate(user._id, {
        googleSheetsSignupSyncStatus: 'failed',
        googleSheetsSignupSyncError: errorMsg,
        signupAccessSyncPending: true,
        signupAccessSyncError: errorMsg,
      });
      if (typeof user === 'object') {
        user.googleSheetsSignupSyncStatus = 'failed';
        user.googleSheetsSignupSyncError = errorMsg;
        user.signupAccessSyncPending = true;
        user.signupAccessSyncError = errorMsg;
      }
    } catch (saveErr) {
      console.error('[sheets-signup] Failed to persist signup sync error:', saveErr.message);
    }

    return {
      success: false,
      error: errorMsg,
      spreadsheetId,
      sheet: requestedTab,
    };
  }
}

/**
 * Idempotently backfills all eligible historical student signups from MongoDB
 * into the `signup` tab without deleting existing rows or creating duplicates.
 */
async function backfillHistoricalSignups(options = {}) {
  const spreadsheetId = getSignupSpreadsheetId(options.spreadsheetId);
  const serviceEmail = getServiceAccountEmail();
  const requestedTab = options.tabName || SIGNUP_TAB_NAME;

  const query = {
    role: 'student',
    status: { $ne: 'deleted' },
    email: { $not: /@deleted\.local$/i },
  };
  if (options.onlyPending) {
    query.$or = [
      { googleSheetsSignupSyncStatus: { $ne: 'synced' } },
      { signupAccessSyncPending: true },
    ];
  }

  try {
    const sheets =
      options.sheetsClient || google.sheets({ version: 'v4', auth: getAuthClient() });

    const targetSheet = await selectSignupSheet(sheets, spreadsheetId, requestedTab);
    const headers = await ensureSignupSheetHeaders(sheets, spreadsheetId, targetSheet);
    const columnMap = buildSignupColumnMap(headers);

    const userIdColIdx = columnMap.findIndex((k) => k === 'User ID');
    const emailColIdx = columnMap.findIndex((k) => k === 'Email Address');

    const dataRes = await sheetsApiGetSafe(sheets, spreadsheetId, `'${targetSheet}'!A2:ZZ`, {
      valueRenderOption: 'FORMULA',
    });
    const existingRows = dataRes.data.values || [];

    const rowMapByUserId = new Map();
    const rowMapByEmail = new Map();

    for (let i = 0; i < existingRows.length; i++) {
      const r = existingRows[i];
      const sheetRowNumber = i + 2;
      const rowUserId = userIdColIdx !== -1 && r[userIdColIdx] ? String(r[userIdColIdx]).trim() : '';
      const rowEmail = emailColIdx !== -1 && r[emailColIdx] ? String(r[emailColIdx]).trim().toLowerCase() : '';
      if (rowUserId && !rowMapByUserId.has(rowUserId)) rowMapByUserId.set(rowUserId, sheetRowNumber);
      if (rowEmail && !rowMapByEmail.has(rowEmail)) rowMapByEmail.set(rowEmail, sheetRowNumber);
    }

    let vendorSnapshot = options.vendorSnapshot || null;
    if (!vendorSnapshot && !options.skipVendorCheck) {
      try {
        vendorSnapshot = await fetchVendorChecklistSnapshot({
          spreadsheetId: options.vendorSpreadsheetId,
          sheetsClient: options.vendorSheetsClient || sheets,
        });
      } catch (snapErr) {
        console.warn('[sheets-signup] Vendor snapshot unavailable during batch sync:', snapErr.message);
      }
    }

    const students = await User.find(query).sort({ createdAt: 1, _id: 1 }).lean();

    const programColIdx = columnMap.findIndex((k) => k === 'Program Enrolled');
    const batchUpdates = [];
    const formulaUpdates = [];
    const updateLearnerMeta = [];
    const unchangedLearnerMeta = [];
    const newRowsToAppend = [];
    const appendLearnerMeta = [];
    const seenIds = new Set();
    const seenEmails = new Set();

    for (const student of students) {
      const learnerIdStr = String(student._id).trim();
      const learnerEmailStr = String(student.email || '').trim().toLowerCase();

      if ((learnerIdStr && seenIds.has(learnerIdStr)) || (learnerEmailStr && seenEmails.has(learnerEmailStr))) {
        continue;
      }
      if (learnerIdStr) seenIds.add(learnerIdStr);
      if (learnerEmailStr) seenEmails.add(learnerEmailStr);

      const existingRowIdx =
        (learnerIdStr && rowMapByUserId.get(learnerIdStr)) ||
        (learnerEmailStr && rowMapByEmail.get(learnerEmailStr)) ||
        null;

      const existingRowData = existingRowIdx ? existingRows[existingRowIdx - 2] || [] : [];

      const programResult = vendorSnapshot
        ? await verifyExternalProgramEnrollment({
            email: student.email,
            snapshot: vendorSnapshot,
          })
        : null;

      const extraFields = await buildSignupTrackingExtra(student, {
        programResult,
        existingRowData,
        columnMap,
      });

      const rowDict = prepareSignupSpreadsheetRow(student, extraFields);

      if (existingRowIdx) {
        const { rawRequests, formulaRequests } = buildSignupRowUpdateRequests({
          targetSheet,
          rowNumber: existingRowIdx,
          headers,
          columnMap,
          rowDict,
          existingRowData,
        });
        if (rawRequests.length === 0 && formulaRequests.length === 0) {
          unchangedLearnerMeta.push({ student, rowIndex: existingRowIdx, programResult });
        } else {
          if (rawRequests.length > 0) batchUpdates.push(...rawRequests);
          if (formulaRequests.length > 0) formulaUpdates.push(...formulaRequests);
          updateLearnerMeta.push({ student, rowIndex: existingRowIdx, programResult });
        }
      } else {
        const newRow = buildAlignedRow(headers, columnMap, rowDict, []);
        if (programColIdx !== -1) {
          newRow[programColIdx] = '';
        }
        newRowsToAppend.push(newRow);
        appendLearnerMeta.push({ student, programResult });
      }
    }

    const now = new Date();

    // Update changed existing rows in chunks (RAW data + USER_ENTERED formula)
    const UPDATE_CHUNK = 250;
    for (let i = 0; i < batchUpdates.length; i += UPDATE_CHUNK) {
      const chunk = batchUpdates.slice(i, i + UPDATE_CHUNK);
      await sheets.spreadsheets.values.batchUpdate({
        spreadsheetId,
        requestBody: {
          valueInputOption: 'RAW',
          data: chunk,
        },
      });
    }
    for (let i = 0; i < formulaUpdates.length; i += UPDATE_CHUNK) {
      const chunk = formulaUpdates.slice(i, i + UPDATE_CHUNK);
      await sheets.spreadsheets.values.batchUpdate({
        spreadsheetId,
        requestBody: {
          valueInputOption: 'USER_ENTERED',
          data: chunk,
        },
      });
    }

    for (const item of [...updateLearnerMeta, ...unchangedLearnerMeta]) {
      const updateFields = {
        googleSheetsSignupSyncStatus: 'synced',
        googleSheetsSignupSyncedAt: now,
        googleSheetsSignupSyncError: '',
        googleSheetsSignupRowIndex: item.rowIndex,
        googleSheetsSignupTabName: targetSheet,
        signupAccessSyncPending: false,
        signupAccessSyncError: '',
        signupAccessSyncedAt: now,
      };
      if (item.programResult?.checked) {
        updateFields.programEnrolled = item.programResult.programEnrolled;
        updateFields.programEnrolledClass = item.programResult.matchedClass || '';
        updateFields.programEnrolledCheckedAt = now;
      }
      await User.findByIdAndUpdate(item.student._id, updateFields);
    }

    // Append missing student signups in chunks
    let nextAppendRow = existingRows.length + 2;
    const APPEND_CHUNK = 500;
    let appendedOffset = 0;
    for (let i = 0; i < newRowsToAppend.length; i += APPEND_CHUNK) {
      const rowChunk = newRowsToAppend.slice(i, i + APPEND_CHUNK);
      const metaChunk = appendLearnerMeta.slice(i, i + APPEND_CHUNK);

      const appendRes = await sheets.spreadsheets.values.append({
        spreadsheetId,
        range: `'${targetSheet}'!A1`,
        valueInputOption: 'RAW',
        insertDataOption: 'INSERT_ROWS',
        requestBody: { values: rowChunk },
      });

      const updatedRange = appendRes.data.updates?.updatedRange || '';
      const rowMatch = updatedRange.match(/!A(\d+)/);
      const chunkStartRow = rowMatch ? parseInt(rowMatch[1], 10) : nextAppendRow + appendedOffset;

      if (programColIdx !== -1 && metaChunk.length > 0) {
        const programColLetter = columnIndexToA1(programColIdx);
        const appendedFormulaUpdates = metaChunk.map((_, j) => {
          const rowNum = chunkStartRow + j;
          return {
            range: `'${targetSheet}'!${programColLetter}${rowNum}`,
            values: [[buildProgramEnrolledFormula({ rowNumber: rowNum, columnMap })]],
          };
        });
        await sheets.spreadsheets.values.batchUpdate({
          spreadsheetId,
          requestBody: {
            valueInputOption: 'USER_ENTERED',
            data: appendedFormulaUpdates,
          },
        });
      }

      for (let j = 0; j < metaChunk.length; j++) {
        const item = metaChunk[j];
        const updateFields = {
          googleSheetsSignupSyncStatus: 'synced',
          googleSheetsSignupSyncedAt: now,
          googleSheetsSignupSyncError: '',
          googleSheetsSignupRowIndex: chunkStartRow + j,
          googleSheetsSignupTabName: targetSheet,
          signupAccessSyncPending: false,
          signupAccessSyncError: '',
          signupAccessSyncedAt: now,
        };
        if (item.programResult?.checked) {
          updateFields.programEnrolled = item.programResult.programEnrolled;
          updateFields.programEnrolledClass = item.programResult.matchedClass || '';
          updateFields.programEnrolledCheckedAt = now;
        }
        await User.findByIdAndUpdate(item.student._id, updateFields);
      }
      appendedOffset += rowChunk.length;
    }

    return {
      success: true,
      spreadsheetId,
      sheet: targetSheet,
      total: students.length,
      inserted: newRowsToAppend.length,
      updated: updateLearnerMeta.length,
      unchanged: unchangedLearnerMeta.length,
      failed: 0,
      errors: [],
    };
  } catch (err) {
    const errorMsg = formatSyncError(err, spreadsheetId, serviceEmail);
    console.error('[sheets-signup] Backfill failed:', errorMsg);
    try {
      await User.updateMany(query, {
        $set: {
          googleSheetsSignupSyncStatus: 'failed',
          googleSheetsSignupSyncError: errorMsg,
        },
      });
    } catch {}
    return {
      success: false,
      spreadsheetId,
      sheet: requestedTab,
      total: 0,
      inserted: 0,
      updated: 0,
      unchanged: 0,
      failed: 1,
      errors: [{ email: 'all', error: errorMsg }],
      error: errorMsg,
    };
  }
}

async function retryFailedSignupSyncs(options = {}) {
  return backfillHistoricalSignups({ ...options, onlyPending: true });
}

module.exports = {
  syncLearnerProfileToSheets,
  migrateHistoricalLearners,
  syncAllPendingLearners,
  backfillHistoricalAssignedPinCategories,
  syncStudentSignupToSheets,
  backfillHistoricalSignups,
  retryFailedSignupSyncs,
  verifyExternalProgramEnrollment,
  fetchVendorChecklistSnapshot,
  selectSignupSheet,
  ensureSignupSheetHeaders,
  ensureSheetHeaders,
  verifyStudentClassEligibility,
  verifyStudentRosterCategories,
  resolveAndAutoAuthorizeFromSheets,
  testWorkbookConnection,
  getTargetSpreadsheetId,
  getSignupSpreadsheetId,
  getServiceAccountEmail,
  getAuthClient,
  buildProgramEnrolledFormula,
  shouldWriteProgramEnrolledFormula,
  buildSignupColumnMap,
  DEFAULT_SPREADSHEET_ID,
  DEFAULT_TAB_NAME,
  SIGNUP_SPREADSHEET_ID,
  SIGNUP_TAB_NAME,
};
