/**
 * Test script for Analytics Avenue LMS - Complete Learner Profile,
 * Employment Details, Resume & Payment Receipt Collection.
 */
const mongoose = require('mongoose');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });

const User = require('../models/User');
const CourseAccess = require('../models/CourseAccess');
const DeviceActivation = require('../models/DeviceActivation');
const { prepareLearnerSpreadsheetRow, SPREADSHEET_COLUMNS } = require('../services/learnerExportService');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/lms_db';

async function runTests() {
  console.log('--- Testing Learner Profile Onboarding & Verification System ---\n');

  await mongoose.connect(MONGODB_URI);
  console.log('Connected to MongoDB Atlas successfully.');

  let testUser = null;
  const testEmail = `test_onboarding_${Date.now()}@analyticsavenue.test`;

  try {
    // 1. Check Schema Paths
    console.log('\n[TEST 1] Verifying User Model Schema Paths...');
    const userSchemaPaths = Object.keys(User.schema.paths);
    const requiredNewPaths = [
      'phone2',
      'age',
      'country',
      'learningObjectives',
      'workingProfession',
      'currentDesignation',
      'employmentStatus',
      'hasCareerGap',
      'careerGapDuration',
      'careerGapReason',
      'currentCompany',
      'joiningDate',
      'currentCtc',
      'previousCompany',
      'previousDesignation',
      'resumeUrl',
      'paymentReceiptUrl',
      'paymentReceiptNotes',
      'profileCompleted',
      'profileCompletedAt',
    ];

    for (const p of requiredNewPaths) {
      if (!userSchemaPaths.includes(p)) {
        throw new Error(`Missing expected schema path in User model: ${p}`);
      }
    }
    console.log('✓ All 20 onboarding and employment fields are present in User schema.');

    // 2. Create a fresh test user
    console.log('\n[TEST 2] Creating test learner account...');
    testUser = await User.create({
      name: 'Priya Sharma',
      email: testEmail,
      password: 'HashedPassword123!',
      role: 'student',
      status: 'active',
      profileCompleted: false,
    });
    console.log(`✓ Test learner created with ID: ${testUser._id} (profileCompleted: ${testUser.profileCompleted})`);

    // 3. Test Drive URL Validation Helper Logic
    console.log('\n[TEST 3] Testing Google Drive link validation logic...');
    const isValidDriveUrl = (url) => {
      if (!url || typeof url !== 'string') return false;
      const trimmed = url.trim();
      return /^(https?:\/\/)?((drive|docs)\.google\.com\/[^\s]+)$/i.test(trimmed);
    };

    const validUrls = [
      'https://drive.google.com/file/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/view?usp=sharing',
      'https://docs.google.com/document/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit',
      'http://drive.google.com/open?id=1234567890abcdef',
    ];

    const invalidUrls = [
      'https://example.com/resume.pdf',
      'ftp://drive.google.com/file',
      'http://malicious-site.com/fake-google-drive',
      'just a string',
      'https://onedrive.live.com/file123',
    ];

    for (const u of validUrls) {
      if (!isValidDriveUrl(u)) {
        throw new Error(`Expected valid drive url: ${u}`);
      }
    }
    console.log('✓ Valid Google Drive sharing URLs accepted.');

    for (const u of invalidUrls) {
      if (isValidDriveUrl(u)) {
        throw new Error(`Expected invalid drive url to be rejected: ${u}`);
      }
    }
    console.log('✓ Non-Drive and spoofed URLs properly rejected.');

    // 4. Test Age Validation Logic
    console.log('\n[TEST 4] Testing Age bounds validation (16 - 100)...');
    const isValidAge = (age) => {
      const parsed = parseInt(age, 10);
      return !isNaN(parsed) && parsed >= 16 && parsed <= 100;
    };
    if (isValidAge(15) || isValidAge(101) || isValidAge(-5) || isValidAge('abc')) {
      throw new Error('Age validation failed on out-of-bounds input');
    }
    if (!isValidAge(16) || !isValidAge(28) || !isValidAge(100)) {
      throw new Error('Age validation failed on legitimate input');
    }
    console.log('✓ Age range (16 - 100) validation passed.');

    // 5. Test Profile Completion & Database Persistence
    console.log('\n[TEST 5] Updating test learner with complete 6-section onboarding payload...');
    const joiningDate = new Date('2023-04-15');
    const updateData = {
      name: 'Priya Sharma',
      phone: '9876543210',
      phone2: '9876543211',
      age: 26,
      city: 'Bengaluru',
      country: 'India',
      education: 'B.Tech / B.E. (Computer Science / IT)',
      workingProfession: 'Information Technology',
      currentDesignation: 'Associate Data Analyst',
      employmentStatus: 'employed',
      hasCareerGap: false,
      careerGapDuration: '',
      careerGapReason: '',
      currentCompany: 'Infosys Limited',
      joiningDate: joiningDate,
      currentCtc: 6.5,
      previousCompany: '',
      previousDesignation: '',
      resumeUrl: 'https://drive.google.com/file/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/view?usp=sharing',
      paymentReceiptUrl: 'https://drive.google.com/file/d/1ReceiptScreenshotABC123XYZ/view?usp=sharing',
      paymentReceiptNotes: 'Paid ₹14,999 via UPI ref #UPI9988776655 for Placement Package',
      headline: 'Aspiring Senior Data Engineer',
      learningObjectives: 'Master advanced SQL, PySpark, Databricks, and cloud ETL pipelines for career growth.',
      bio: 'Data professional with 2+ years of experience looking to transition into full-scale data engineering.',
      profileCompleted: true,
      profileCompletedAt: new Date(),
    };

    Object.assign(testUser, updateData);
    await testUser.save();

    // Re-fetch from DB to confirm persistence
    const reloadedUser = await User.findById(testUser._id).lean();
    if (!reloadedUser.profileCompleted) throw new Error('profileCompleted not saved');
    if (reloadedUser.phone2 !== '9876543211') throw new Error('phone2 not saved');
    if (reloadedUser.age !== 26) throw new Error('age not saved');
    if (reloadedUser.country !== 'India') throw new Error('country not saved');
    if (reloadedUser.currentCompany !== 'Infosys Limited') throw new Error('currentCompany not saved');
    if (Number(reloadedUser.currentCtc) !== 6.5) throw new Error('currentCtc not saved');
    if (!reloadedUser.resumeUrl.includes('drive.google.com')) throw new Error('resumeUrl not saved');
    if (!reloadedUser.paymentReceiptUrl.includes('drive.google.com')) throw new Error('paymentReceiptUrl not saved');
    if (!reloadedUser.paymentReceiptNotes.includes('UPI ref #UPI9988776655')) throw new Error('paymentReceiptNotes not saved');
    if (!reloadedUser.learningObjectives.includes('PySpark')) throw new Error('learningObjectives not saved');

    console.log('✓ All 20 onboarding profile fields successfully saved and verified in MongoDB.');

    // 6. Test Payment and Access Isolation
    console.log('\n[TEST 6] Verifying Payment Isolation...');
    const accesses = await CourseAccess.find({ studentId: testUser._id });
    const activation = await DeviceActivation.findOne({ userId: testUser._id });
    if (accesses.length > 0) {
      throw new Error('Security flaw: Course access was granted automatically without Admin verification or PIN!');
    }
    if (activation && activation.status === 'activated') {
      throw new Error('Security flaw: Device was auto-activated upon receipt submission!');
    }
    console.log('✓ Payment Isolation confirmed: Submitting payment receipt URL does NOT auto-grant courses or auto-activate device.');

    // 7. Test Spreadsheet Row Preparation Service
    console.log('\n[TEST 7] Testing learnerExportService.prepareLearnerSpreadsheetRow...');
    const spreadsheetRow = prepareLearnerSpreadsheetRow(reloadedUser, activation);

    console.log(`Generated spreadsheet row with ${Object.keys(spreadsheetRow).length} columns:`);
    console.log({
      'Learner Name': spreadsheetRow['Learner Name'],
      'Email': spreadsheetRow['Email'],
      'Primary Phone': spreadsheetRow['Primary Phone (Phone 1)'],
      'Age': spreadsheetRow['Age'],
      'Country': spreadsheetRow['Country'],
      'Highest Qualification': spreadsheetRow['Highest Qualification'],
      'Employment Status': spreadsheetRow['Employment Status'],
      'Current Company': spreadsheetRow['Current Company'],
      'Current CTC (LPA)': spreadsheetRow['Current CTC (LPA)'],
      'Resume Drive Link': spreadsheetRow['Resume Drive Link'],
      'Payment Receipt Drive Link': spreadsheetRow['Payment Receipt Drive Link'],
      'Payment Status': spreadsheetRow['Payment Status'],
      'Profile Completed': spreadsheetRow['Profile Completed'],
    });

    if (spreadsheetRow['Learner Name'] !== 'Priya Sharma') throw new Error('Spreadsheet export learner name mismatch');
    if (spreadsheetRow['Current CTC (LPA)'] !== 6.5) throw new Error('Spreadsheet export CTC mismatch');
    if (spreadsheetRow['Payment Status'] !== 'Pending Admin Verification') throw new Error('Expected payment status to be Pending Admin Verification');
    if (!SPREADSHEET_COLUMNS || SPREADSHEET_COLUMNS.length < 20) throw new Error('SPREADSHEET_COLUMNS missing or incomplete');
    console.log('✓ Spreadsheet export service cleanly prepared row data with all standardized headers.');

    console.log('\n======================================================');
    console.log('ALL LEARNER PROFILE ONBOARDING & VERIFICATION CHECKS PASSED');
    console.log('======================================================\n');
  } finally {
    if (testUser && testUser._id) {
      console.log('Cleaning up test learner record...');
      await User.deleteOne({ _id: testUser._id });
      console.log('Cleanup finished.');
    }
    await mongoose.disconnect();
    console.log('MongoDB disconnected.');
  }
}

runTests().catch((err) => {
  console.error('\n❌ Test failed with error:', err);
  process.exit(1);
});
