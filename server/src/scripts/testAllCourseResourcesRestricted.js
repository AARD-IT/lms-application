/**
 * Automated Verification Script:
 * Tests that GET /api/resources/mine displays all published courses with study materials,
 * grants full URL access to authorized courses, strictly restricts unauthorized courses,
 * strips protected URLs from unauthorized course resources, and enforces 403 on direct access.
 */

const mongoose = require('mongoose');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });

const User = require('../models/User');
const Course = require('../models/Course');
const Resource = require('../models/Resource');
const CourseAccess = require('../models/CourseAccess');
const { listMine, getResourceById } = require('../controllers/resourceController');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/lms_db';

async function runTests() {
  console.log('--- Testing All Published Courses Resource Access & Restrictions ---\n');

  await mongoose.connect(MONGODB_URI);
  console.log('Connected to MongoDB Atlas successfully.');

  let testUser = null;
  let testCourseA = null;
  let testCourseB = null;
  let resourceA1 = null;
  let resourceB1 = null;

  try {
    const timestamp = Date.now();

    // 1. Create Test Courses
    console.log('[TEST 1] Creating published test courses...');
    testCourseA = await Course.create({
      title: `Authorized Course ${timestamp}`,
      slug: `auth-course-${timestamp}`,
      price: 2999,
      published: true,
      category: 'Data Engineering',
    });

    testCourseB = await Course.create({
      title: `Restricted Course ${timestamp}`,
      slug: `restricted-course-${timestamp}`,
      price: 4999,
      published: true,
      category: 'Generative AI',
    });
    console.log(`✓ Created Course A: ${testCourseA.title} (${testCourseA._id})`);
    console.log(`✓ Created Course B: ${testCourseB.title} (${testCourseB._id})`);

    // 2. Create Study Materials under both courses with secret URLs
    console.log('\n[TEST 2] Creating study materials for both courses...');
    resourceA1 = await Resource.create({
      courseId: testCourseA._id,
      title: 'Course A Hands-on Handout',
      description: 'Authorized study material description',
      type: 'pdf',
      url: 'https://drive.google.com/file/d/SECRET_COURSE_A_FILE/view?usp=sharing',
    });

    resourceB1 = await Resource.create({
      courseId: testCourseB._id,
      title: 'Course B Master Architecture Slides',
      description: 'Restricted high-value architecture guide',
      type: 'slides',
      url: 'https://drive.google.com/file/d/SUPER_SECRET_COURSE_B_PROTECTED/view?usp=sharing',
    });
    console.log(`✓ Created Material for Course A: "${resourceA1.title}"`);
    console.log(`✓ Created Material for Course B: "${resourceB1.title}"`);

    // 3. Create a test student who only has access to Course A
    console.log('\n[TEST 3] Creating student with access to Course A only...');
    testUser = await User.create({
      name: 'Aditya Verma',
      email: `aditya_test_${timestamp}@analyticsavenue.test`,
      password: 'HashedPassword123!',
      role: 'student',
      status: 'active',
      profileCompleted: true,
    });

    const DeviceActivation = require('../models/DeviceActivation');
    await DeviceActivation.create({
      studentId: testUser._id,
      email: testUser.email,
      isActivated: true,
      status: 'activated',
      paymentStatus: 'verified',
      authorizedCourses: [testCourseA._id],
    });

    await CourseAccess.create({
      studentId: testUser._id,
      courseId: testCourseA._id,
      active: true,
      suspended: false,
      source: 'manual',
    });
    console.log(`✓ User created and granted active access to Course A only.`);

    // 4. Test listMine API logic
    console.log('\n[TEST 4] Invoking listMine controller for student...');
    let listMineResult = null;
    const req = { user: testUser };
    const res = {
      json: (data) => {
        listMineResult = data;
      },
      status: (code) => ({
        json: (data) => {
          listMineResult = { status: code, ...data };
        },
      }),
    };

    await listMine(req, res, (err) => {
      if (err) throw err;
    });

    if (!Array.isArray(listMineResult)) {
      throw new Error(`Expected array from listMine, got ${typeof listMineResult}`);
    }

    console.log(`✓ listMine returned ${listMineResult.length} course-resource groups.`);

    const groupA = listMineResult.find((g) => String(g.course._id) === String(testCourseA._id));
    const groupB = listMineResult.find((g) => String(g.course._id) === String(testCourseB._id));

    if (!groupA) throw new Error('Course A not found in listMine result');
    if (!groupB) throw new Error('Course B not found in listMine result! (Expected all published courses to appear)');

    console.log('✓ Both Course A (authorized) and Course B (unauthorized) appear in Course Resources.');

    // 5. Verify Course A (Authorized) Access Details
    console.log('\n[TEST 5] Checking Course A access & resource URLs...');
    if (!groupA.isAuthorized) throw new Error('Course A should have isAuthorized: true');
    if (groupA.access !== 'course') throw new Error(`Course A should have access: "course", got ${groupA.access}`);
    if (!groupA.resources[0].url || !groupA.resources[0].url.includes('SECRET_COURSE_A_FILE')) {
      throw new Error('Authorized Course A resource must include its URL');
    }
    console.log(`✓ Course A is verified authorized and URL is present: ${groupA.resources[0].url}`);

    // 6. Verify Course B (Unauthorized) Access Details & Security
    console.log('\n[TEST 6] Checking Course B restricted status & URL stripping...');
    if (groupB.isAuthorized !== false) throw new Error('Course B should have isAuthorized: false');
    if (groupB.access !== 'restricted') throw new Error(`Course B should have access: "restricted", got ${groupB.access}`);
    if (!groupB.restriction) throw new Error('Course B must have a restriction object');

    console.log('Course B restriction metadata:');
    console.log(groupB.restriction);

    if (!groupB.restriction.ctaLabel || !groupB.restriction.ctaLink) {
      throw new Error('Course B restriction must contain dynamic ctaLabel and ctaLink');
    }

    const restrictedRes = groupB.resources[0];
    if (restrictedRes.url !== undefined) {
      throw new Error(`CRITICAL SECURITY FAILURE: Course B resource exposed URL: "${restrictedRes.url}"!`);
    }
    if (!restrictedRes.restricted) {
      throw new Error('Expected restricted: true flag on unauthorized resource preview');
    }
    if (restrictedRes.title !== 'Course B Master Architecture Slides') {
      throw new Error('Expected safe preview title to be present');
    }
    console.log('✓ Course B is properly marked as restricted.');
    console.log('✓ Course B protected URL was STRICTLY STRIPPED by backend (url is undefined). Safe preview metadata preserved.');

    // 7. Verify Direct API Access Security to /api/resources/:id
    console.log('\n[TEST 7] Testing direct resource retrieval via getResourceById...');

    // Access authorized Course A resource
    let resAData = null;
    let resAStatus = 200;
    const reqA = { user: testUser, params: { id: String(resourceA1._id) } };
    const mockResA = {
      json: (data) => { resAData = data; },
      status: (code) => {
        resAStatus = code;
        return { json: (data) => { resAData = data; } };
      },
    };
    await getResourceById(reqA, mockResA, (err) => { if (err) throw err; });

    if (resAStatus !== 200 || !resAData) {
      throw new Error(`Expected 200 for authorized resource, got ${resAStatus}`);
    }
    console.log('✓ Direct access to authorized resource succeeded (HTTP 200).');

    // Access unauthorized Course B resource
    let resBData = null;
    let resBStatus = 200;
    const reqB = { user: testUser, params: { id: String(resourceB1._id) } };
    const mockResB = {
      json: (data) => { resBData = data; },
      status: (code) => {
        resBStatus = code;
        return { json: (data) => { resBData = data; } };
      },
    };
    await getResourceById(reqB, mockResB, (err) => { if (err) throw err; });

    if (resBStatus !== 403) {
      throw new Error(`Expected 403 Forbidden for unauthorized resource, got HTTP ${resBStatus}`);
    }
    if (resBData?.code !== 'COURSE_ACCESS_REQUIRED') {
      throw new Error(`Expected code COURSE_ACCESS_REQUIRED, got ${resBData?.code}`);
    }
    console.log(`✓ Direct access to unauthorized resource rejected with HTTP 403 (${resBData?.code}: "${resBData?.error}").`);

    console.log('\n======================================================');
    console.log('ALL COURSE RESOURCE RESTRICTION & ACCESS CHECKS PASSED');
    console.log('======================================================\n');
  } finally {
    console.log('Cleaning up test data...');
    if (resourceA1?._id) await Resource.deleteOne({ _id: resourceA1._id });
    if (resourceB1?._id) await Resource.deleteOne({ _id: resourceB1._id });
    if (testCourseA?._id) {
      await CourseAccess.deleteMany({ courseId: testCourseA._id });
      await Course.deleteOne({ _id: testCourseA._id });
    }
    if (testCourseB?._id) {
      await CourseAccess.deleteMany({ courseId: testCourseB._id });
      await Course.deleteOne({ _id: testCourseB._id });
    }
    if (testUser?._id) {
      const DeviceActivation = require('../models/DeviceActivation');
      await DeviceActivation.deleteMany({ studentId: testUser._id });
      await User.deleteOne({ _id: testUser._id });
    }

    await mongoose.disconnect();
    console.log('Cleanup finished. MongoDB disconnected.');
  }
}

runTests().catch((err) => {
  console.error('\n❌ Test failed with error:', err);
  process.exit(1);
});
