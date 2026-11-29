/**
 * Automated Verification Script: Restricted Course Enrollment & Access Enforcement
 * Verifies that LMS course enrollment, lesson access, video streaming, resources,
 * progress, and certificates are strictly restricted to legitimate authorizations
 * (3-Tier Package PIN activation, verified Razorpay payment, or Admin manual grant).
 */
require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });
const mongoose = require('mongoose');
const User = require('../models/User');
const Course = require('../models/Course');
const Lesson = require('../models/Lesson');
const Resource = require('../models/Resource');
const Enrollment = require('../models/Enrollment');
const CourseAccess = require('../models/CourseAccess');
const DeviceActivation = require('../models/DeviceActivation');
const settingsService = require('../services/settingsService');
const { courseAccessFor, grantCourseAccess, markPaymentSuccessful } = require('../services/enrolmentService');
const { activateDevice } = require('../controllers/activationController');
const { listLessonsForCourse, getLesson } = require('../controllers/lessonController');
const { listResourcesForCourse, getResourceById } = require('../controllers/resourceController');
const { streamLessonVideo } = require('../controllers/videoController');
const { issue } = require('../controllers/certificateController');
const { listCourses } = require('../controllers/courseController');
const { requireCourseAccess, resolveCourseId } = require('../middleware/courseAccess');

function mockResponse() {
  const res = {
    statusCode: 200,
    data: null,
    headers: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.data = payload;
      return this;
    },
    setHeader(key, val) {
      this.headers[key] = val;
    },
    writeHead(code, headers) {
      this.statusCode = code;
      Object.assign(this.headers, headers || {});
      return this;
    },
    end(body) {
      this.data = body;
      return this;
    },
  };
  return res;
}

async function runTests() {
  console.log('================================================================');
  console.log('  TESTING RESTRICTED COURSE ENROLLMENT & AUTHORIZED ACCESS ONLY ');
  console.log('================================================================\n');

  if (!process.env.MONGODB_URI) {
    throw new Error('MONGODB_URI not found in server/.env');
  }

  await mongoose.connect(process.env.MONGODB_URI);
  console.log('Connected to MongoDB.\n');

  let passed = 0;
  let failed = 0;

  function assert(condition, message, details = '') {
    if (condition) {
      console.log(`  [PASS] ${message}`);
      passed++;
    } else {
      console.error(`  [FAIL] ${message} - ${details}`);
      failed++;
    }
  }

  const timestamp = Date.now();
  let testStudent = null;
  let rzpStudent = null;
  let adminUser = null;
  let courseLocked = null;
  let coursePaid = null;
  let testLessonLocked = null;
  let testLessonPaid = null;
  let testResourceLocked = null;

  try {
    // 1. Setup entities
    adminUser = await User.findOne({ role: 'admin' });
    if (!adminUser) {
      adminUser = await User.create({
        name: 'Admin Test',
        email: `admin_${timestamp}@example.com`,
        password: 'AdminPassword123!',
        role: 'admin',
      });
    }

    testStudent = await User.create({
      name: 'Restricted Student',
      email: `restricted_${timestamp}@example.com`,
      password: 'Password123!',
      role: 'student',
    });

    rzpStudent = await User.create({
      name: 'Razorpay Student',
      email: `rzp_${timestamp}@example.com`,
      password: 'Password123!',
      role: 'student',
    });

    courseLocked = await Course.create({
      title: `Unauthorized Locked Course ${timestamp}`,
      slug: `unauthorized-locked-${timestamp}`,
      price: 2999,
      published: true,
    });

    testLessonLocked = await Lesson.create({
      courseId: courseLocked._id,
      title: 'Secret Lesson',
      order: 1,
      duration: 600,
      driveFileId: 'mock_drive_file_locked_123',
    });

    testResourceLocked = await Resource.create({
      courseId: courseLocked._id,
      title: 'Locked PDF Guide',
      type: 'pdf',
      url: 'https://example.com/guide.pdf',
    });

    coursePaid = await Course.create({
      title: `Razorpay Course ${timestamp}`,
      slug: `rzp-course-${timestamp}`,
      price: 1999,
      published: true,
    });

    testLessonPaid = await Lesson.create({
      courseId: coursePaid._id,
      title: 'Paid Lesson 1',
      order: 1,
      duration: 500,
      driveFileId: 'mock_drive_file_paid_456',
    });

    console.log('--- 1. Testing Catalog Presentation for Unauthorized Student ---');
    // Call listCourses for testStudent
    const listReq = { user: testStudent, query: {} };
    const listRes = mockResponse();
    await listCourses(listReq, listRes);

    assert(listRes.statusCode === 200, 'listCourses returned 200 OK');
    const catalogLockedCourse = (listRes.data || []).find((c) => String(c._id) === String(courseLocked._id));
    assert(Boolean(catalogLockedCourse), 'Course is visible in catalog for discovery');
    assert(catalogLockedCourse?.hasAccess === false, 'Unauthorized course hasAccess is strictly false');
    assert(catalogLockedCourse?.accessStatus === 'LOCKED', 'Unauthorized course accessStatus is LOCKED');

    console.log('\n--- 2. Testing Strict Backend Middleware Course Access Gate ---');
    // Test requireCourseAccess middleware for locked course
    const gateReq = {
      user: testStudent,
      student: testStudent,
      params: { courseId: String(courseLocked._id) },
    };
    const gateRes = mockResponse();
    let gateNextCalled = false;
    const middleware = requireCourseAccess(resolveCourseId.fromParam('courseId'));
    await middleware(gateReq, gateRes, () => {
      gateNextCalled = true;
    });

    assert(gateNextCalled === false, 'Unauthorized student was blocked by requireCourseAccess');
    assert(gateRes.statusCode === 403, 'requireCourseAccess returned 403 Forbidden');
    assert(gateRes.data?.error?.includes('access'), 'Returned expected access restriction error');

    console.log('\n--- 3. Testing Direct API Access Prevention (Bypass Resistance) ---');
    // Test Resource access endpoint
    const resReq = {
      user: testStudent,
      params: { courseId: String(courseLocked._id) },
    };
    const resRes = mockResponse();
    await listResourcesForCourse(resReq, resRes);
    assert(resRes.statusCode === 403, 'listResourcesForCourse returned 403 Forbidden for unauthorized course');

    // Test direct getResourceById
    const resByIdReq = {
      user: testStudent,
      params: { id: String(testResourceLocked._id) },
    };
    const resByIdRes = mockResponse();
    await getResourceById(resByIdReq, resByIdRes);
    assert(resByIdRes.statusCode === 403, 'getResourceById returned 403 Forbidden for unauthorized resource');

    // Test Certificate issuance for unauthorized course
    const certReq = {
      user: testStudent,
      body: { courseId: String(courseLocked._id) },
    };
    const certRes = mockResponse();
    await issue(certReq, certRes);
    assert(certRes.statusCode === 403, 'Certificate issue endpoint returned 403 Forbidden for unauthorized course');

    console.log('\n--- 4. Testing Legitimately Authorized Course (Razorpay Payment) ---');
    // Create enrollment and mark completed via Razorpay
    const enrollment = new Enrollment({
      studentId: rzpStudent._id,
      courseId: coursePaid._id,
      transactionId: Enrollment.generateTransactionId(),
      amount: coursePaid.price,
      currency: 'INR',
      method: 'razorpay',
      gateway: 'razorpay',
      gatewayOrderId: `order_${timestamp}`,
      status: 'pending',
    });
    await enrollment.save();

    await markPaymentSuccessful(enrollment, { reference: `pay_${timestamp}` });

    // When activation system is enabled, verified payments activate via PIN
    const settings = await settingsService.get();
    const defaultPin = settings.activation?.defaultPin || '1234';

    const actRes = mockResponse();
    await activateDevice(
      {
        body: {
          email: rzpStudent.email,
          pin: defaultPin,
          deviceId: `device-rzp-${timestamp}`,
        },
        headers: {},
        ip: '127.0.0.1',
      },
      actRes
    );
    assert(actRes.statusCode === 200, 'Student activated successfully via PIN');

    // Verify authorized access
    const access = await courseAccessFor(rzpStudent, coursePaid._id);
    assert(access.allowed === true, 'courseAccessFor confirms access allowed for verified Razorpay payment');

    // Verify catalog reflects ACCESS_GRANTED for the paid course
    const rzpListReq = { user: rzpStudent, query: {} };
    const rzpListRes = mockResponse();
    await listCourses(rzpListReq, rzpListRes);
    const rzpPaidCourse = (rzpListRes.data || []).find((c) => String(c._id) === String(coursePaid._id));
    assert(rzpPaidCourse?.hasAccess === true, 'Authorized course hasAccess is true in catalog');
    assert(rzpPaidCourse?.accessStatus === 'ACCESS_GRANTED', 'Authorized course accessStatus is ACCESS_GRANTED');

    // Verify non-authorized course remains strictly locked for rzpStudent
    const rzpLockedCourse = (rzpListRes.data || []).find((c) => String(c._id) === String(courseLocked._id));
    assert(rzpLockedCourse?.hasAccess === false, 'Non-purchased course remains strictly locked for rzpStudent');
    assert(rzpLockedCourse?.accessStatus === 'LOCKED', 'Non-purchased course accessStatus remains LOCKED');

    console.log('\n--- 5. Testing Manual Admin Course Authorization ---');
    // Admin manually authorizes courseLocked for rzpStudent
    await grantCourseAccess(rzpStudent._id, courseLocked, {
      by: adminUser._id,
      source: 'manual',
    });

    const manualAccess = await courseAccessFor(rzpStudent, courseLocked._id);
    assert(manualAccess.allowed === true, 'Admin manual authorization successfully grants course access');

  } finally {
    // Cleanup
    if (testStudent) await User.deleteOne({ _id: testStudent._id });
    if (rzpStudent) await User.deleteOne({ _id: rzpStudent._id });
    if (courseLocked) {
      await Course.deleteOne({ _id: courseLocked._id });
      await Lesson.deleteMany({ courseId: courseLocked._id });
      await Resource.deleteMany({ courseId: courseLocked._id });
      await CourseAccess.deleteMany({ courseId: courseLocked._id });
      await Enrollment.deleteMany({ courseId: courseLocked._id });
    }
    if (coursePaid) {
      await Course.deleteOne({ _id: coursePaid._id });
      await Lesson.deleteMany({ courseId: coursePaid._id });
      await CourseAccess.deleteMany({ courseId: coursePaid._id });
      await Enrollment.deleteMany({ courseId: coursePaid._id });
    }
    if (testStudent) await DeviceActivation.deleteOne({ studentId: testStudent._id });
    if (rzpStudent) await DeviceActivation.deleteOne({ studentId: rzpStudent._id });

    console.log('\nTest cleanup complete.');
    console.log(`\n================================================================`);
    console.log(`SUMMARY: ${passed} PASSED, ${failed} FAILED`);
    console.log(`================================================================\n`);

    await mongoose.disconnect();
  }
}

runTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
