const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });
const mongoose = require('mongoose');
const assert = require('assert');
const User = require('../models/User');
const learnerController = require('../controllers/learnerController');

async function testAdminRoutes() {
  console.log('--- Testing Admin Learner Profile Controller Handlers ---');
  await mongoose.connect(process.env.MONGODB_URI);

  try {
    // Create temporary learner
    const learner = new User({
      name: 'Aditi Rao',
      email: 'test.aditi.rao@example.com',
      password: 'StrongPassword123!',
      role: 'student',
      phone: '+91 9988776655',
      city: 'Hyderabad',
      country: 'India',
      education: "Bachelor's Degree",
      workingProfession: 'QA Engineer',
      employmentStatus: 'Currently Employed',
      currentCompany: 'Wipro',
      profileCompleted: true,
    });
    await learner.save();

    // Mock Admin User
    const adminUser = new User({
      name: 'Super Admin',
      email: 'admin.test@example.com',
      role: 'admin',
      adminRole: 'super_admin',
    });

    // 1. Test updateLearnerProfile handler
    const reqUpdate = {
      params: { id: String(learner._id) },
      user: adminUser,
      body: {
        headline: 'Transitioning to Data Science & Analytics',
        currentDesignation: 'Senior QA Analyst',
        currentCtc: '7.2',
        resumeUrl: 'https://drive.google.com/file/d/1AditiResumeTestLink/view',
      },
    };

    let updatedResponse = null;
    const resUpdate = {
      json: (data) => {
        updatedResponse = data;
      },
      status: () => resUpdate,
    };

    await learnerController.updateLearnerProfile(reqUpdate, resUpdate, (err) => {
      if (err) throw err;
    });

    assert(updatedResponse, 'Response must be returned');
    assert.strictEqual(updatedResponse.learner.headline, 'Transitioning to Data Science & Analytics');
    assert.strictEqual(updatedResponse.learner.currentDesignation, 'Senior QA Analyst');
    assert.strictEqual(updatedResponse.learner.currentCtc, '7.2');
    assert.strictEqual(updatedResponse.learner.resumeUrl, 'https://drive.google.com/file/d/1AditiResumeTestLink/view');
    console.log('1. Admin updateLearnerProfile handler executed and updated DB successfully!');

    // 2. Test syncLearnerToSheets handler
    const reqSync = {
      params: { id: String(learner._id) },
      user: adminUser,
    };
    let syncResponse = null;
    const resSync = {
      json: (data) => {
        syncResponse = data;
      },
      status: () => resSync,
    };

    await learnerController.syncLearnerToSheets(reqSync, resSync, (err) => {
      if (err) throw err;
    });

    assert(syncResponse, 'Sync response must be returned');
    assert(syncResponse.result !== undefined, 'Sync result must be defined');
    console.log('2. Admin syncLearnerToSheets handler executed and recorded sync status successfully!');

    // 3. Test testSheetsConnection handler
    const reqTest = { query: {} };
    let testResponse = null;
    const resTest = {
      json: (data) => {
        testResponse = data;
      },
      status: () => resTest,
    };

    await learnerController.testSheetsConnection(reqTest, resTest, (err) => {
      if (err) throw err;
    });

    assert(testResponse, 'Test connection response must be returned');
    assert.strictEqual(testResponse.spreadsheetId, '1Lk7DjAxcAgfDKZ197vEkcyDXXbSgt1-2BOGDUBpggBM');
    console.log('3. Admin testSheetsConnection handler executed successfully!');

    // Clean up
    await User.deleteOne({ email: learner.email });
    console.log('4. Cleaned up temporary learner.');
    console.log('--- ALL ADMIN HANDLER TESTS PASSED! ---');
  } finally {
    await mongoose.disconnect();
  }
}

testAdminRoutes().catch((err) => {
  console.error('Admin test failed:', err);
  process.exit(1);
});
