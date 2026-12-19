const mongoose = require('mongoose');
const { google } = require('googleapis');
const Enquiry = require('../models/Enquiry');
const settingsService = require('../services/settingsService');
const sheets = require('../services/googleSheetsService');
const { getAuthClient } = require('../services/learnerSheetsSyncService');
const { notifyAdmins } = require('../services/notificationService');

const CONSULTATION_SPREADSHEET_ID =
  process.env.GOOGLE_CONSULTATION_SPREADSHEET_ID || '1Lk7DjAxcAgfDKZ197vEkcyDXXbSgt1-2BOGDUBpggBM';
const CONSULTATION_TAB_GID = Number(process.env.GOOGLE_CONSULTATION_TAB_GID || 1728008533);
const CONSULTATION_TAB_NAME = process.env.GOOGLE_CONSULTATION_TAB_NAME || 'copy of LMS_ENQUIRY';

/**
 * The homepage "Enroll Now" form.
 *
 * Every response is saved to MongoDB first and then appended to the Google
 * Sheet in Settings → Google Sheet. A failed copy never loses the response:
 * it is marked `failed` with the reason, and staff can retry it from
 * Admin → Enquiries once the sheet is fixed.
 */

/**
 * Column order in the sheet. Changing it only affects rows written afterwards,
 * so new columns go on the end: a sheet that already has a header row keeps
 * its existing columns lined up.
 */
const SHEET_HEADERS = [
  'Submitted at', 'Name', 'Email', 'Phone', 'Program', 'Location', 'Profile summary', 'Source', 'Enquiry ID',
  'Status', 'Designation', 'Alternate number',
];

/** What the homepage form enrols people for; used when the form sends none. */
const DEFAULT_PROGRAM = 'Nationwide Gen AI Program';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+?[\d\s()-]{7,20}$/;
const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* --- a small per-IP limit, so the public form cannot be used to flood the sheet --- */
const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 5;
const recent = new Map();

/**
 * The visitor's address for rate limiting. Behind a hosting proxy req.ip is
 * the proxy's, which would make every visitor share one limit, so the first
 * X-Forwarded-For entry is used when present. A spoofed header only gets
 * around this light anti-spam limit; it is not trusted for anything else.
 */
function clientKey(req) {
  const forwarded = String(req.get('x-forwarded-for') || '').split(',')[0].trim();
  return forwarded || req.ip || 'unknown';
}

function rateLimited(ip) {
  const now = Date.now();
  const hits = (recent.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  if (hits.length >= MAX_PER_WINDOW) {
    recent.set(ip, hits);
    return true;
  }
  hits.push(now);
  recent.set(ip, hits);
  // Keep the map from growing without bound on a busy day.
  if (recent.size > 5000) {
    for (const [key, times] of recent) if (!times.some((t) => now - t < WINDOW_MS)) recent.delete(key);
  }
  return false;
}

const sheetRow = (enquiry) => [
  new Date(enquiry.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }),
  enquiry.name,
  enquiry.email,
  enquiry.phone,
  enquiry.program,
  enquiry.city,
  enquiry.message,
  enquiry.source,
  String(enquiry._id),
  enquiry.careerStatus,
  enquiry.designation,
  enquiry.alternatePhone,
];

/** Copies one enquiry to the sheet and records how it went. Never throws. */
async function syncToSheet(enquiry) {
  try {
    const { integrations } = await settingsService.get();
    if (!integrations.googleSheetEnabled) {
      enquiry.sheetStatus = 'skipped';
      enquiry.sheetError = 'Google Sheet sync is switched off in Settings.';
    } else if (!integrations.googleSheetWebAppUrl) {
      enquiry.sheetStatus = 'skipped';
      enquiry.sheetError = 'No Apps Script web app URL is set in Settings → Google Sheet.';
    } else {
      await sheets.appendRow(integrations, SHEET_HEADERS, sheetRow(enquiry));
      enquiry.sheetStatus = 'synced';
      enquiry.sheetError = '';
      enquiry.sheetSyncedAt = new Date();
    }
  } catch (err) {
    console.error('[enquiry] sheet sync failed:', err.message);
    enquiry.sheetStatus = 'failed';
    enquiry.sheetError = String(err.message || 'Unknown error').slice(0, 500);
  }
  await enquiry.save().catch((err) => console.error('[enquiry] could not record sync result:', err.message));
  return enquiry;
}

/** Validates the public form. Returns { fields } or { error }. */
function readForm(body = {}) {
  const text = (key, max) => String(body[key] ?? '').trim().slice(0, max);
  const fields = {
    name: text('name', 80),
    email: text('email', 120).toLowerCase(),
    phone: text('phone', 20),
    program: text('program', 120) || DEFAULT_PROGRAM,
    city: text('city', 80),
    message: text('message', 1000),
    careerStatus: text('careerStatus', 60),
    designation: text('designation', 100),
    alternatePhone: text('alternatePhone', 20),
  };
  const validPhone = (value) => PHONE.test(value) && value.replace(/\D/g, '').length >= 7;

  if (fields.name.length < 2) return { error: 'Enter your full name.' };
  if (!EMAIL.test(fields.email)) return { error: 'Enter a valid email address.' };
  if (!validPhone(fields.phone)) return { error: 'Enter a valid phone number.' };
  if (!Enquiry.CAREER_STATUSES.includes(fields.careerStatus)) return { error: 'Select your current status.' };
  if (fields.city.length < 2) return { error: 'Enter your location.' };
  if (!validPhone(fields.alternatePhone)) return { error: 'Enter a valid alternate number.' };
  if (fields.message.length < 3) return { error: 'Add a brief profile summary.' };
  return { fields };
}

/** POST /api/enquiries — public. */
async function create(req, res, next) {
  try {
    // Bots fill every field; people never see this one.
    if (String(req.body?.website || '').trim()) return res.status(201).json({ success: true });

    if (rateLimited(clientKey(req))) {
      return res.status(429).json({ error: 'Too many enquiries from this connection. Please try again in a few minutes.' });
    }

    const { fields, error } = readForm(req.body);
    if (error) return res.status(400).json({ error });

    const enquiry = await Enquiry.create({ ...fields, source: 'homepage', userId: req.user?._id });

    // Answer the visitor straight away; the sheet copy and the admin bell follow.
    res.status(201).json({ success: true, id: enquiry._id });

    await syncToSheet(enquiry);
    await notifyAdmins(
      {
        type: 'enquiry',
        title: 'New enrolment enquiry',
        message: `${enquiry.name} (${enquiry.phone}) asked about ${enquiry.program || 'the programs'}.`,
        link: '/admin/enquiries',
      },
      { setting: 'admin.newEnquiry' }
    ).catch((err) => console.error('[enquiry] admin notification failed:', err.message));
  } catch (err) {
    if (res.headersSent) console.error('[enquiry] after response:', err.message);
    else next(err);
  }
}

/* ---------------------------------------------------------------- admin */

/** GET /api/admin/enquiries?search=&sheet=&from=&to= */
async function listAll(req, res, next) {
  try {
    const { search, sheet, from, to } = req.query;
    const filter = {};
    if (Enquiry.SHEET_STATUSES.includes(sheet)) filter.sheetStatus = sheet;
    if (search) {
      const pattern = new RegExp(escapeRegex(String(search).trim()), 'i');
      filter.$or = [
        { name: pattern },
        { email: pattern },
        { phone: pattern },
        { alternatePhone: pattern },
        { program: pattern },
        { city: pattern },
        { careerStatus: pattern },
        { designation: pattern },
      ];
    }
    const range = {};
    if (from && !Number.isNaN(new Date(from).getTime())) range.$gte = new Date(from);
    if (to && !Number.isNaN(new Date(to).getTime())) {
      const end = new Date(to);
      end.setHours(23, 59, 59, 999);
      range.$lte = end;
    }
    if (Object.keys(range).length) filter.createdAt = range;

    const [enquiries, counts] = await Promise.all([
      Enquiry.find(filter).sort({ createdAt: -1 }).limit(1000),
      Enquiry.aggregate([{ $group: { _id: '$sheetStatus', count: { $sum: 1 } } }]),
    ]);
    const byStatus = Object.fromEntries(Enquiry.SHEET_STATUSES.map((s) => [s, 0]));
    for (const row of counts) byStatus[row._id] = row.count;

    res.json({ enquiries, summary: { total: Object.values(byStatus).reduce((a, b) => a + b, 0), byStatus } });
  } catch (err) {
    next(err);
  }
}

async function appendConsultationViaServiceAccount(enquiry, sheetsClientOverride = null, preferredTabName = '') {
  const sheetsApi =
    sheetsClientOverride || google.sheets({ version: 'v4', auth: getAuthClient() });

  const meta = await sheetsApi.spreadsheets.get({
    spreadsheetId: CONSULTATION_SPREADSHEET_ID,
    fields: 'sheets.properties',
  });
  const tabs = meta.data?.sheets || [];
  const wantedName = String(preferredTabName || CONSULTATION_TAB_NAME).trim().toLowerCase();
  const targetTab =
    tabs.find((t) => String(t.properties?.title || '').trim().toLowerCase() === wantedName) ||
    tabs.find((t) => Number(t.properties?.sheetId) === CONSULTATION_TAB_GID) ||
    tabs.find((t) => /^copy of lms_enquir/i.test(String(t.properties?.title || '').trim())) ||
    tabs.find((t) => String(t.properties?.title || '').trim().toLowerCase() === 'lms_enquiries') ||
    tabs[0];

  if (!targetTab?.properties?.title) {
    throw new Error('Target consultation worksheet tab could not be resolved.');
  }

  const tabTitle = targetTab.properties.title;
  const headerRes = await sheetsApi.spreadsheets.values.get({
    spreadsheetId: CONSULTATION_SPREADSHEET_ID,
    range: `'${tabTitle}'!1:1`,
  });
  let headers = headerRes.data?.values?.[0] || [];
  if (!headers.length) {
    headers = [...SHEET_HEADERS];
    await sheetsApi.spreadsheets.values.update({
      spreadsheetId: CONSULTATION_SPREADSHEET_ID,
      range: `'${tabTitle}'!1:1`,
      valueInputOption: 'RAW',
      requestBody: { values: [headers] },
    });
  }

  const submittedAt = new Date(enquiry.createdAt || Date.now()).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const fieldByNorm = {
    submittedat: submittedAt,
    name: enquiry.name,
    email: enquiry.email,
    phone: enquiry.phone,
    program: enquiry.program || 'One-to-One Consultation',
    location: enquiry.city,
    city: enquiry.city,
    profilesummary: enquiry.message,
    briefprofilesummary: enquiry.message,
    summary: enquiry.message,
    source: enquiry.source || 'one_to_one_consultation',
    enquiryid: String(enquiry._id),
    status: enquiry.careerStatus,
    designation: enquiry.designation || '',
    alternatenumber: enquiry.alternatePhone,
    alternativenumber: enquiry.alternatePhone,
  };

  const alignedRow = headers.map((h) => {
    const norm = String(h || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
    return Object.prototype.hasOwnProperty.call(fieldByNorm, norm) ? fieldByNorm[norm] : '';
  });

  const appendRes = await sheetsApi.spreadsheets.values.append({
    spreadsheetId: CONSULTATION_SPREADSHEET_ID,
    range: `'${tabTitle}'!A:Z`,
    valueInputOption: 'RAW',
    insertDataOption: 'INSERT_ROWS',
    requestBody: { values: [alignedRow] },
  });

  return {
    spreadsheetId: CONSULTATION_SPREADSHEET_ID,
    tabTitle,
    updatedRange: appendRes.data?.updates?.updatedRange || '',
  };
}

/**
 * Appends a One-to-One Consultation record to the configured Google Sheet tab
 * (`copy of LMS_ENQUIRY` in spreadsheet `1Lk7DjAxcAgfDKZ197vEkcyDXXbSgt1-2BOGDUBpggBM`).
 * Uses the configured Apps Script web app first (`action: "append"`), and falls
 * back to the backend Google Service Account API if Apps Script is unavailable.
 */
async function appendConsultationToGoogleSheet(enquiry, sheetsClientOverride = null) {
  if (sheetsClientOverride) {
    return appendConsultationViaServiceAccount(enquiry, sheetsClientOverride);
  }

  const { integrations } = await settingsService.get();
  const targetTabName =
    String(integrations?.googleSheetTab || CONSULTATION_TAB_NAME).trim() || CONSULTATION_TAB_NAME;

  let scriptError = null;
  if (integrations?.googleSheetEnabled && integrations?.googleSheetWebAppUrl) {
    try {
      await sheets.appendRow(
        { ...integrations, googleSheetTab: targetTabName },
        SHEET_HEADERS,
        sheetRow(enquiry)
      );
      return {
        spreadsheetId: integrations.googleSheetId || CONSULTATION_SPREADSHEET_ID,
        tabTitle: targetTabName,
        via: 'apps_script',
      };
    } catch (err) {
      scriptError = err;
      console.warn(
        '[consultation] Apps Script append failed, attempting service account fallback:',
        err?.message || err
      );
    }
  }

  try {
    return await appendConsultationViaServiceAccount(enquiry, null, targetTabName);
  } catch (saErr) {
    throw scriptError || saErr;
  }
}

/** POST /api/consultations — public One-to-One Consultation booking synced to Google Sheets. */
async function createConsultation(req, res, next) {
  try {
    if (String(req.body?.website || '').trim()) {
      return res.status(201).json({
        success: true,
        message: 'Your consultation request has been submitted successfully. Our team will contact you within 24 hours.',
      });
    }

    if (rateLimited(clientKey(req))) {
      return res.status(429).json({ error: 'Unable to submit your request right now. Please try again.' });
    }

    const { fields, error } = readForm({ ...req.body, program: 'One-to-One Consultation' });
    if (error) return res.status(400).json({ error });

    const duplicateCutoff = new Date(Date.now() - 60 * 1000);
    const existingRecent = await Enquiry.findOne({
      email: fields.email,
      phone: fields.phone,
      source: 'one_to_one_consultation',
      createdAt: { $gte: duplicateCutoff },
    });

    if (existingRecent) {
      if (existingRecent.sheetStatus !== 'synced') {
        try {
          const sheetsClient = req.app?.get?.('consultationSheetsClient') || null;
          await appendConsultationToGoogleSheet(existingRecent, sheetsClient);
          existingRecent.sheetStatus = 'synced';
          existingRecent.sheetError = '';
          existingRecent.sheetSyncedAt = new Date();
          await existingRecent.save();
        } catch (sheetErr) {
          console.error('[consultation] Retry sheet sync failed:', sheetErr?.message || sheetErr);
        }
      }
      return res.status(200).json({
        success: true,
        duplicate: true,
        id: existingRecent._id,
        sheetSynced: existingRecent.sheetStatus === 'synced',
        message: 'Your consultation request has been submitted successfully. Our team will contact you within 24 hours.',
      });
    }

    const enquiry = await Enquiry.create({
      ...fields,
      program: 'One-to-One Consultation',
      source: 'one_to_one_consultation',
      userId: req.user?._id,
      sheetStatus: 'pending',
    });

    try {
      const sheetsClient = req.app?.get?.('consultationSheetsClient') || null;
      await appendConsultationToGoogleSheet(enquiry, sheetsClient);
      enquiry.sheetStatus = 'synced';
      enquiry.sheetError = '';
      enquiry.sheetSyncedAt = new Date();
      await enquiry.save();
    } catch (sheetErr) {
      // Save failure details for admin retry without ever failing or 502-ing the visitor submission.
      const safeError = String(sheetErr?.message || 'Google Sheets append failed').slice(0, 500);
      console.error('[consultation] Google Sheets append failed:', safeError);
      enquiry.sheetStatus = 'failed';
      enquiry.sheetError = safeError;
      await enquiry.save().catch(() => {});
    }

    res.status(201).json({
      success: true,
      id: enquiry._id,
      sheetSynced: enquiry.sheetStatus === 'synced',
      message: 'Your consultation request has been submitted successfully. Our team will contact you within 24 hours.',
    });

    await notifyAdmins(
      {
        type: 'enquiry',
        title: `One-to-One Consultation request from ${enquiry.name}`,
        message: `${enquiry.name} (${enquiry.email}, ${enquiry.phone}) — ${enquiry.city || 'Location not shared'}.`,
        link: `/admin/enquiries?open=${enquiry._id}`,
      },
      { setting: 'admin.newEnquiry' }
    ).catch((notifyErr) => console.error('[consultation] admin notification failed:', notifyErr?.message || notifyErr));
  } catch (err) {
    if (res.headersSent) console.error('[consultation] after response:', err?.message || err);
    else next(err);
  }
}

/** POST /api/admin/enquiries/:id/sync — retry one. */
async function resync(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Enquiry not found' });
    const enquiry = await Enquiry.findById(req.params.id);
    if (!enquiry) return res.status(404).json({ error: 'Enquiry not found' });
    if (enquiry.sheetStatus === 'synced') return res.json(enquiry);

    if (enquiry.source === 'one_to_one_consultation') {
      try {
        await appendConsultationToGoogleSheet(enquiry);
        enquiry.sheetStatus = 'synced';
        enquiry.sheetError = '';
        enquiry.sheetSyncedAt = new Date();
        await enquiry.save();
      } catch (err) {
        enquiry.sheetStatus = 'failed';
        enquiry.sheetError = String(err.message || 'Unknown error').slice(0, 500);
        await enquiry.save();
      }
    } else {
      await syncToSheet(enquiry);
    }
    if (enquiry.sheetStatus === 'failed') return res.status(502).json({ error: enquiry.sheetError, enquiry });
    res.json(enquiry);
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/enquiries/sync — retry every enquiry not yet in the sheet, oldest first. */
async function resyncAll(_req, res, next) {
  try {
    const pending = await Enquiry.find({ sheetStatus: { $in: ['pending', 'failed', 'skipped'] } }).sort({ createdAt: 1 }).limit(200);
    let synced = 0;
    for (const enquiry of pending) {
      if (enquiry.source === 'one_to_one_consultation') {
        try {
          // eslint-disable-next-line no-await-in-loop
          await appendConsultationToGoogleSheet(enquiry);
          enquiry.sheetStatus = 'synced';
          enquiry.sheetError = '';
          enquiry.sheetSyncedAt = new Date();
          // eslint-disable-next-line no-await-in-loop
          await enquiry.save();
        } catch (err) {
          enquiry.sheetStatus = 'failed';
          enquiry.sheetError = String(err.message || 'Unknown error').slice(0, 500);
          // eslint-disable-next-line no-await-in-loop
          await enquiry.save();
        }
      } else {
        // eslint-disable-next-line no-await-in-loop
        await syncToSheet(enquiry);
      }
      if (enquiry.sheetStatus === 'synced') synced += 1;
      // One failure (sheet unshared, API off) will fail the rest the same way.
      else if (enquiry.sheetStatus === 'failed') {
        return res.status(502).json({ error: enquiry.sheetError, synced, remaining: pending.length - synced });
      } else break;
    }
    res.json({ success: true, synced, remaining: pending.length - synced });
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/integrations/google-sheet/test — checks the sheet is writable and adds the header row. */
async function testSheet(_req, res, next) {
  try {
    const { integrations } = await settingsService.get();
    const result = await sheets.testConnection(integrations, SHEET_HEADERS);
    res.json({
      success: true,
      ...result,
      message: `Connected to "${result.title}" → tab "${result.tab}".${result.headerWritten ? ' Column headings were added.' : ''}`,
    });
  } catch (err) {
    next(err);
  }
}

/** GET /api/enquiries/options — public; the form's Status dropdown. */
function options(_req, res) {
  res.json({ careerStatuses: Enquiry.CAREER_STATUSES, program: DEFAULT_PROGRAM });
}

module.exports = {
  create,
  createConsultation,
  appendConsultationToGoogleSheet,
  CONSULTATION_SPREADSHEET_ID,
  CONSULTATION_TAB_GID,
  options,
  listAll,
  resync,
  resyncAll,
  testSheet,
  SHEET_HEADERS,
};
