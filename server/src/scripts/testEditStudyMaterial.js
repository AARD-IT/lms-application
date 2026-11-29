/**
 * Automated Verification Script: Study Material Editing & Persistence
 * Verifies that study material title editing supports full multi-character titles,
 * spaces, long strings (50+, 100+ chars), URL, type, and description updates,
 * persisting directly in MongoDB without duplicates.
 */

const mongoose = require('mongoose');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });

const Course = require('../models/Course');
const Resource = require('../models/Resource');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/lms_db';

async function runTests() {
  console.log('--- Testing Study Material Title & Details Editing ---');

  await mongoose.connect(MONGODB_URI);
  console.log('Connected to MongoDB Atlas successfully.');

  let testCourse = null;
  let testResource = null;

  try {
    // 1. Create a test course
    console.log('\n[TEST 1] Creating test course...');
    testCourse = await Course.create({
      title: `Test Study Material Course ${Date.now()}`,
      slug: `test-study-material-course-${Date.now()}`,
      price: 1999,
      published: true,
    });
    console.log(`✓ Test course created: ${testCourse.title} (${testCourse._id})`);

    // 2. Create initial study material with a short 1-char title to simulate starting state
    console.log('\n[TEST 2] Creating initial study material...');
    testResource = await Resource.create({
      courseId: testCourse._id,
      title: 'A',
      url: 'https://drive.google.com/file/d/test1/view?usp=sharing',
      type: 'pdf',
      description: 'Initial handout',
    });
    console.log(`✓ Initial study material created: "${testResource.title}" (ID: ${testResource._id})`);

    // 3. Test multi-word and normal editing
    console.log('\n[TEST 3] Updating material title to normal multi-word sentence...');
    const multiWordTitle = 'SQL Comprehensive Cheatsheet & Query Guide';
    testResource.title = multiWordTitle;
    await testResource.save();

    let reloaded = await Resource.findById(testResource._id);
    if (reloaded.title !== multiWordTitle) {
      throw new Error(`Expected title "${multiWordTitle}", got "${reloaded.title}"`);
    }
    console.log(`✓ Material title successfully updated to: "${reloaded.title}"`);

    // 4. Test long title (50+ characters)
    console.log('\n[TEST 4] Updating material title to 50+ characters with special chars...');
    const fiftyCharTitle = 'Advanced SQL Optimization, Window Functions & CTEs Master Guide [2026]';
    if (fiftyCharTitle.length < 50) throw new Error('Title must be at least 50 chars');
    testResource.title = fiftyCharTitle;
    await testResource.save();

    reloaded = await Resource.findById(testResource._id);
    if (reloaded.title !== fiftyCharTitle) {
      throw new Error(`Expected title "${fiftyCharTitle}", got "${reloaded.title}"`);
    }
    console.log(`✓ 50+ character title saved successfully (${fiftyCharTitle.length} chars): "${reloaded.title}"`);

    // 5. Test 100+ character title
    console.log('\n[TEST 5] Updating material title to 100+ characters...');
    const hundredCharTitle = 'The Complete Production Data Engineering Handout: PySpark, Databricks, Delta Lake Architecture and End-to-End Pipeline Patterns';
    if (hundredCharTitle.length < 100) throw new Error('Title must be at least 100 chars');
    if (hundredCharTitle.length > 160) throw new Error('Title must be within 160 chars limit');
    testResource.title = hundredCharTitle;
    await testResource.save();

    reloaded = await Resource.findById(testResource._id);
    if (reloaded.title !== hundredCharTitle) {
      throw new Error(`Expected title "${hundredCharTitle}", got "${reloaded.title}"`);
    }
    console.log(`✓ 100+ character title saved successfully (${hundredCharTitle.length} chars): "${reloaded.title}"`);

    // 6. Test updating URL, Resource Type, and Description together
    console.log('\n[TEST 6] Updating all fields (Title, URL, Type, Description) simultaneously...');
    const fullUpdate = {
      title: 'Python for Data Analysis - Full Reference Notebook',
      url: 'https://drive.google.com/file/d/testUpdatedNotebook/view?usp=sharing',
      type: 'slides',
      description: 'Updated presentation slides and interactive Jupyter notebook download links.',
    };

    Object.assign(testResource, fullUpdate);
    await testResource.save();

    reloaded = await Resource.findById(testResource._id);
    if (reloaded.title !== fullUpdate.title) throw new Error('Title update failed');
    if (reloaded.url !== fullUpdate.url) throw new Error('URL update failed');
    if (reloaded.type !== fullUpdate.type) throw new Error('Type update failed');
    if (reloaded.description !== fullUpdate.description) throw new Error('Description update failed');
    console.log('✓ All material fields updated and persisted successfully:');
    console.log({
      title: reloaded.title,
      url: reloaded.url,
      type: reloaded.type,
      description: reloaded.description,
    });

    // 7. Verify no duplicates were created
    console.log('\n[TEST 7] Verifying no duplicate resources were created...');
    const allForCourse = await Resource.find({ courseId: testCourse._id });
    if (allForCourse.length !== 1) {
      throw new Error(`Expected exactly 1 resource for course, found ${allForCourse.length}`);
    }
    console.log('✓ Single unique resource maintained; no duplicates created.');

    console.log('\n======================================================');
    console.log('ALL STUDY MATERIAL EDITING & PERSISTENCE CHECKS PASSED');
    console.log('======================================================\n');
  } finally {
    if (testResource && testResource._id) {
      console.log('Cleaning up test study material...');
      await Resource.deleteOne({ _id: testResource._id });
    }
    if (testCourse && testCourse._id) {
      console.log('Cleaning up test course...');
      await Course.deleteOne({ _id: testCourse._id });
    }
    await mongoose.disconnect();
    console.log('MongoDB disconnected.');
  }
}

runTests().catch((err) => {
  console.error('\n❌ Test failed with error:', err);
  process.exit(1);
});
