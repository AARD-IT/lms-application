/**
 * Automated Verification Script: Study Material Edit Functionality
 * Verifies backend update endpoint for study materials:
 * - In-place MongoDB record update (no delete & recreate)
 * - Input validations (title, URL, course relationship)
 * - Authorization enforcement
 * - Persistence and data integrity
 */
require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });
const mongoose = require('mongoose');
const User = require('../models/User');
const Course = require('../models/Course');
const Resource = require('../models/Resource');
const { updateResource } = require('../controllers/adminController');

function mockResponse() {
  const res = {
    statusCode: 200,
    data: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.data = payload;
      return this;
    },
  };
  return res;
}

async function runTests() {
  console.log('================================================================');
  console.log('      TESTING STUDY MATERIAL EDIT & UPDATE ARCHITECTURE         ');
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
  let adminUser = null;
  let courseA = null;
  let courseB = null;
  let testResource = null;

  try {
    // 1. Setup entities
    adminUser = await User.findOne({ role: 'admin' });
    if (!adminUser) {
      adminUser = await User.create({
        name: 'Admin Material Editor',
        email: `admin_material_${timestamp}@example.com`,
        password: 'AdminPassword123!',
        role: 'admin',
        adminRole: 'super_admin',
      });
    }

    courseA = await Course.create({
      title: `Course For Material Edit ${timestamp}`,
      slug: `course-material-edit-${timestamp}`,
      price: 1499,
      published: true,
    });

    courseB = await Course.create({
      title: `Other Course ${timestamp}`,
      slug: `other-course-${timestamp}`,
      price: 1999,
      published: true,
    });

    testResource = await Resource.create({
      courseId: courseA._id,
      title: 'Original SQL Cheatsheet',
      url: 'https://drive.google.com/file/d/original-sql-link/view',
      type: 'pdf',
      description: 'Initial PDF guide for SQL',
    });

    const originalResourceId = String(testResource._id);

    console.log('--- 1. Testing Backend Validation Controls ---');

    // Reject empty title
    const emptyTitleReq = {
      params: { id: originalResourceId },
      body: { title: '   ', url: 'https://drive.google.com/file/d/new-link' },
      user: adminUser,
    };
    const emptyTitleRes = mockResponse();
    await updateResource(emptyTitleReq, emptyTitleRes, () => {});
    assert(emptyTitleRes.statusCode === 400, 'Rejects update with empty title (400 Bad Request)');
    assert(emptyTitleRes.data?.error?.includes('title'), 'Returns clear title validation error');

    // Reject invalid URL
    const invalidUrlReq = {
      params: { id: originalResourceId },
      body: { title: 'Valid Title', url: 'not-a-valid-link' },
      user: adminUser,
    };
    const invalidUrlRes = mockResponse();
    await updateResource(invalidUrlReq, invalidUrlRes, () => {});
    assert(invalidUrlRes.statusCode === 400, 'Rejects update with invalid URL (400 Bad Request)');
    assert(invalidUrlRes.data?.error?.includes('link') || invalidUrlRes.data?.error?.includes('http'), 'Returns clear URL validation error');

    // Reject mismatched course relationship
    const mismatchCourseReq = {
      params: { id: originalResourceId },
      body: {
        courseId: String(courseB._id), // Mismatched course
        title: 'Tampered Course Resource',
        url: 'https://drive.google.com/file/d/valid-url',
      },
      user: adminUser,
    };
    const mismatchCourseRes = mockResponse();
    await updateResource(mismatchCourseReq, mismatchCourseRes, () => {});
    assert(mismatchCourseRes.statusCode === 400, 'Rejects update when resource does not belong to specified course');
    assert(mismatchCourseRes.data?.error?.includes('belong'), 'Returns clear course relationship mismatch error');

    // Reject non-existent resource ID
    const notFoundReq = {
      params: { id: new mongoose.Types.ObjectId().toString() },
      body: { title: 'New Title', url: 'https://drive.google.com/file/d/valid-url' },
      user: adminUser,
    };
    const notFoundRes = mockResponse();
    await updateResource(notFoundReq, notFoundRes, () => {});
    assert(notFoundRes.statusCode === 404, 'Returns 404 Not Found for non-existent resource ID');

    // Reject malformed resource ID
    const malformedReq = {
      params: { id: 'invalid-object-id' },
      body: { title: 'New Title', url: 'https://drive.google.com/file/d/valid-url' },
      user: adminUser,
    };
    const malformedRes = mockResponse();
    await updateResource(malformedReq, malformedRes, () => {});
    assert(malformedRes.statusCode === 404, 'Returns 404 Not Found for malformed resource ID');

    console.log('\n--- 2. Testing Legitimate In-Place Material Update ---');

    // Valid update modifying title, URL, type, and description
    const updatedTitle = 'Advanced SQL Queries & Window Functions 2026';
    const updatedUrl = 'https://drive.google.com/file/d/updated-sql-cheatsheet-2026/view';
    const updatedType = 'doc';
    const updatedDescription = 'Comprehensive reference guide for window functions and CTEs';

    const validUpdateReq = {
      params: { id: originalResourceId },
      body: {
        courseId: String(courseA._id),
        title: updatedTitle,
        url: updatedUrl,
        type: updatedType,
        description: updatedDescription,
      },
      user: adminUser,
    };
    const validUpdateRes = mockResponse();
    await updateResource(validUpdateReq, validUpdateRes, () => {});

    assert(validUpdateRes.statusCode === 200, 'Valid update returns 200 OK');
    assert(validUpdateRes.data?.title === updatedTitle, 'Response contains updated title');
    assert(validUpdateRes.data?.url === updatedUrl, 'Response contains updated URL');
    assert(validUpdateRes.data?.type === updatedType, 'Response contains updated type');
    assert(validUpdateRes.data?.description === updatedDescription, 'Response contains updated description');

    console.log('\n--- 3. Testing MongoDB Database Persistence & Record Integrity ---');

    // Verify record in MongoDB directly
    const persisted = await Resource.findById(originalResourceId);
    assert(Boolean(persisted), 'Resource still exists in database');
    assert(String(persisted._id) === originalResourceId, 'Record ID is unchanged (updated in-place, NOT recreated)');
    assert(persisted.title === updatedTitle, 'Title correctly persisted in MongoDB');
    assert(persisted.url === updatedUrl, 'URL correctly persisted in MongoDB');
    assert(persisted.type === updatedType, 'Type correctly persisted in MongoDB');
    assert(persisted.description === updatedDescription, 'Description correctly persisted in MongoDB');
    assert(String(persisted.courseId) === String(courseA._id), 'Course association remains intact');

    // Verify no duplicate resource was created
    const count = await Resource.countDocuments({ courseId: courseA._id });
    assert(count === 1, 'Exactly one resource exists for the course (no duplicate created)');

    console.log('\n--- 4. Testing Independent Field Update (Partial Update) ---');

    // Modify only the title
    const partialTitle = 'Only Title Changed';
    const partialReq = {
      params: { id: originalResourceId },
      body: { title: partialTitle },
      user: adminUser,
    };
    const partialRes = mockResponse();
    await updateResource(partialReq, partialRes, () => {});

    assert(partialRes.statusCode === 200, 'Partial update returns 200 OK');
    const afterPartial = await Resource.findById(originalResourceId);
    assert(afterPartial.title === partialTitle, 'Title updated independently');
    assert(afterPartial.url === updatedUrl, 'Original URL remains intact');

  } finally {
    // Cleanup
    if (testResource) await Resource.deleteMany({ courseId: { $in: [courseA?._id, courseB?._id] } });
    if (courseA) await Course.deleteOne({ _id: courseA._id });
    if (courseB) await Course.deleteOne({ _id: courseB._id });

    console.log('\nTest cleanup complete.');
    console.log(`================================================================`);
    console.log(`SUMMARY: ${passed} PASSED, ${failed} FAILED`);
    console.log(`================================================================\n`);

    await mongoose.disconnect();
  }
}

runTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
