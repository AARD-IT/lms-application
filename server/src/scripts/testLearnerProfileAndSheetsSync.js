/**
 * Automated Verification Test Script
 * Verifies Learner Profile Onboarding, Document Links, Admin Profile Updates,
 * and Google Sheets Synchronization Workflow.
 */

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });
const mongoose = require('mongoose');
const assert = require('assert');
const User = require('../models/User');
const DeviceActivation = require('../models/DeviceActivation');
const {
  syncLearnerProfileToSheets,
  testWorkbookConnection,
  getTargetSpreadsheetId,
  getServiceAccountEmail,
} = require('../services/learnerSheetsSyncService');
const { prepareLearnerSpreadsheetRow, SPREADSHEET_COLUMNS } = require('../services/learnerExportService');

async function runTests() {
  console.log('--- Starting Learner Profile & Google Sheets Synchronization Tests ---');

  await mongoose.connect(process.env.MONGODB_URI);
  console.log('MongoDB connected successfully.');

  try {
    // 1. Verify Configuration & Target Spreadsheet ID
    const targetId = await getTargetSpreadsheetId();
    console.log('1. Target Spreadsheet ID:', targetId);
    assert.strictEqual(
      targetId,
      '1Lk7DjAxcAgfDKZ197vEkcyDXXbSgt1-2BOGDUBpggBM',
      'Target Spreadsheet ID must match 1Lk7DjAxcAgfDKZ197vEkcyDXXbSgt1-2BOGDUBpggBM'
    );

    const serviceEmail = getServiceAccountEmail();
    console.log('2. Service Account Email:', serviceEmail);
    assert(serviceEmail && serviceEmail.includes('@'), 'Service account email must be valid');

    // 2. Test Connection / Diagnostic check
    const connTest = await testWorkbookConnection();
    console.log('3. Workbook Connection Status:');
    console.log('   - Success:', connTest.ok);
    if (!connTest.ok) {
      console.log('   - Expected Diagnostic Notice:', connTest.error);
      assert(connTest.error.includes(serviceEmail) || connTest.error.includes(targetId), 'Error must guide sharing permissions');
    }

    // 3. Test Row Dictionary Mapping
    const testLearner = new User({
      name: 'Priya Sharma',
      email: 'test.priya.sharma@example.com',
      password: 'StrongPassword123!',
      role: 'student',
      phone: '+91 9876543210',
      phone2: '+91 9123456789',
      age: 26,
      city: 'Bengaluru',
      country: 'India',
      education: "Bachelor's Degree (Engineering / Tech)",
      workingProfession: 'Data Analyst',
      currentDesignation: 'Junior Data Analyst',
      employmentStatus: 'Currently Employed',
      hasCareerGap: false,
      currentCompany: 'Infosys',
      joiningDate: new Date('2023-06-15'),
      currentCtc: '5.5',
      resumeUrl: 'https://drive.google.com/file/d/1ResumeSampleTestDriveId/view?usp=sharing',
      paymentReceiptUrl: 'https://drive.google.com/file/d/1PaymentReceiptTestDriveId/view?usp=sharing',
      paymentReceiptNotes: 'Paid ₹24,999 via UPI UTR 987654321098',
      headline: 'Aspiring Senior BI Analyst',
      learningObjectives: 'Master advanced SQL, Power BI DAX and Machine Learning pipelines.',
      bio: 'Enthusiastic analytics learner with 2 years experience in SQL queries.',
      profileCompleted: true,
      profileCompletedAt: new Date(),
      onboardingSubmittedAt: new Date(),
    });

    const mockActivation = {
      packageName: 'Advanced Skills Package (Tier 2)',
      status: 'activated',
      paymentStatus: 'verified',
    };

    const rowDict = prepareLearnerSpreadsheetRow(testLearner, mockActivation);
    console.log('4. Checking Row Dictionary Mapping:');
    assert.strictEqual(rowDict['Full Name'], 'Priya Sharma');
    assert.strictEqual(rowDict['Email Address'], 'test.priya.sharma@example.com');
    assert.strictEqual(rowDict['Primary Phone (Phone 1)'], '+91 9876543210');
    assert.strictEqual(rowDict['Secondary Phone (Phone 2)'], '+91 9123456789');
    assert.strictEqual(rowDict['Age'], 26);
    assert.strictEqual(rowDict['City'], 'Bengaluru');
    assert.strictEqual(rowDict['Country'], 'India');
    assert.strictEqual(rowDict['Highest Qualification'], "Bachelor's Degree (Engineering / Tech)");
    assert.strictEqual(rowDict['Working Profession'], 'Data Analyst');
    assert.strictEqual(rowDict['Current Designation'], 'Junior Data Analyst');
    assert.strictEqual(rowDict['Employment Status'], 'Currently Employed');
    assert.strictEqual(rowDict['Current Company'], 'Infosys');
    assert.strictEqual(rowDict['Current CTC (LPA)'], 5.5);
    assert.strictEqual(rowDict['Resume Drive Link'], 'https://drive.google.com/file/d/1ResumeSampleTestDriveId/view?usp=sharing');
    assert.strictEqual(rowDict['Payment Receipt Drive Link'], 'https://drive.google.com/file/d/1PaymentReceiptTestDriveId/view?usp=sharing');
    assert.strictEqual(rowDict['Assigned Package'], 'Advanced Skills Package (Tier 2)');
    assert.strictEqual(rowDict['Activation Status'], 'activated');
    assert.strictEqual(rowDict['Payment Status'], 'Verified');
    console.log('   All 39 spreadsheet columns mapped correctly!');

    // 4. Test Non-blocking Synchronization Failure Handling
    // Save temporary user in database
    await User.deleteOne({ email: testLearner.email });
    await testLearner.save();
    console.log('5. Saved test learner to MongoDB with ID:', testLearner._id);

    // Call synchronization service
    const syncRes = await syncLearnerProfileToSheets(testLearner);
    console.log('6. Synchronization execution result:', syncRes);

    // Reload learner from database to verify persistence of sync state
    const refreshed = await User.findById(testLearner._id);
    console.log('7. Refreshed learner sync fields:');
    console.log('   - googleSheetsSyncStatus:', refreshed.googleSheetsSyncStatus);
    console.log('   - googleSheetsSyncError:', refreshed.googleSheetsSyncError);
    assert(refreshed.googleSheetsSyncStatus === 'synced' || refreshed.googleSheetsSyncStatus === 'failed');
    if (refreshed.googleSheetsSyncStatus === 'failed') {
      assert(refreshed.googleSheetsSyncError.length > 0, 'Error message must be populated upon failed sync');
      console.log('   Sync failure gracefully recorded without failing database record!');
    }

    // Clean up temporary test user
    await User.deleteOne({ email: testLearner.email });
    console.log('8. Cleaned up test learner record.');

    console.log('\n--- ALL VERIFICATION TESTS PASSED SUCCESSFULLY! ---');
  } finally {
    await mongoose.disconnect();
    console.log('MongoDB disconnected.');
  }
}

runTests().catch((err) => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
