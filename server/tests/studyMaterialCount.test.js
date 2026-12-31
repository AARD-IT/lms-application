const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const Lesson = require('../src/models/Lesson');
const Course = require('../src/models/Course');
const activity = require('../src/services/activityService');
const {
  normalizeStudyMaterialCount,
  hasExplicitStudyMaterialCount,
  parseStudyMaterialCount,
  computeCourseStudyMaterialSummary,
} = require('../src/utils/studyMaterialCount');

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

test('parseStudyMaterialCount accepts non-negative integers and rejects invalid values', () => {
  assert.deepEqual(parseStudyMaterialCount(0), { valid: true, value: 0 });
  assert.deepEqual(parseStudyMaterialCount('5'), { valid: true, value: 5 });
  assert.deepEqual(parseStudyMaterialCount(undefined, { defaultValue: 0 }), { valid: true, value: 0 });

  assert.equal(parseStudyMaterialCount(-1).valid, false);
  assert.equal(parseStudyMaterialCount('-3').valid, false);
  assert.equal(parseStudyMaterialCount(2.5).valid, false);
  assert.equal(parseStudyMaterialCount('abc').valid, false);
  assert.equal(parseStudyMaterialCount('').valid, false);
});

test('computeCourseStudyMaterialSummary handles missing legacy counts and explicit 0 overrides', () => {
  // Legacy course with no admin-set lesson counts falls back to uploaded Resource count
  const legacySummary = computeCourseStudyMaterialSummary(
    [{ _id: '1' }, { _id: '2', studyMaterialCount: null }],
    13
  );
  assert.equal(legacySummary.hasConfiguredCounts, false);
  assert.equal(legacySummary.configuredTotal, 0);
  assert.equal(legacySummary.displayCount, 13);

  // Course where admin configured Introduction = 3 and Data Visualization = 5
  const configuredSummary = computeCourseStudyMaterialSummary(
    [
      { _id: '1', studyMaterialCount: 3 },
      { _id: '2', studyMaterialCount: 5 },
    ],
    13
  );
  assert.equal(configuredSummary.hasConfiguredCounts, true);
  assert.equal(configuredSummary.configuredTotal, 8);
  assert.equal(configuredSummary.displayCount, 8);

  // Explicit 0 set by admin still counts as configured and overrides legacy fallback
  const zeroSummary = computeCourseStudyMaterialSummary([{ _id: '1', studyMaterialCount: 0 }], 13);
  assert.equal(zeroSummary.hasConfiguredCounts, true);
  assert.equal(zeroSummary.displayCount, 0);
  assert.equal(normalizeStudyMaterialCount(undefined), 0);
  assert.equal(hasExplicitStudyMaterialCount({ studyMaterialCount: 0 }), true);
  assert.equal(hasExplicitStudyMaterialCount({ studyMaterialCount: null }), false);
});

test('adminController.updateLessonStudyMaterialCount persists independent per-lesson counts across courses', async () => {
  const originalLessonFindById = Lesson.findById;
  const originalLessonFind = Lesson.find;
  const originalCourseFindById = Course.findById;
  const originalActivityLog = activity.log;

  const courseAId = new mongoose.Types.ObjectId();
  const lesson1Id = new mongoose.Types.ObjectId();
  const lesson2Id = new mongoose.Types.ObjectId();

  const dbLessons = new Map([
    [
      String(lesson1Id),
      {
        _id: lesson1Id,
        courseId: courseAId,
        title: 'Introduction',
        studyMaterialCount: null,
        async save() {
          return this;
        },
        toJSON() {
          return {
            _id: this._id,
            courseId: this.courseId,
            title: this.title,
            studyMaterialCount: this.studyMaterialCount,
          };
        },
      },
    ],
    [
      String(lesson2Id),
      {
        _id: lesson2Id,
        courseId: courseAId,
        title: 'Data Visualization',
        studyMaterialCount: 5,
        async save() {
          return this;
        },
        toJSON() {
          return {
            _id: this._id,
            courseId: this.courseId,
            title: this.title,
            studyMaterialCount: this.studyMaterialCount,
          };
        },
      },
    ],
  ]);

  Lesson.findById = async (id) => dbLessons.get(String(id)) || null;
  Lesson.find = ({ courseId }) => ({
    select() {
      return {
        lean: async () =>
          Array.from(dbLessons.values()).filter((l) => String(l.courseId) === String(courseId)),
      };
    },
  });
  Course.findById = (id) => ({
    select: async () => ({ _id: id, title: 'Power BI' }),
  });
  activity.log = async () => {};

  try {
    const adminController = require('../src/controllers/adminController');

    // Invalid negative input rejected
    const badRes = createMockRes();
    await adminController.updateLessonStudyMaterialCount(
      { params: { id: String(lesson1Id) }, body: { studyMaterialCount: -2 }, user: { _id: new mongoose.Types.ObjectId() } },
      badRes,
      (err) => {
        throw err;
      }
    );
    assert.equal(badRes.statusCode, 400);

    // Update Lesson 1 to 3 -> Course total becomes 3 + 5 = 8 without altering Lesson 2
    const okRes = createMockRes();
    await adminController.updateLessonStudyMaterialCount(
      { params: { id: String(lesson1Id) }, body: { studyMaterialCount: 3 }, user: { _id: new mongoose.Types.ObjectId() } },
      okRes,
      (err) => {
        throw err;
      }
    );
    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.body.lesson.studyMaterialCount, 3);
    assert.equal(okRes.body.courseStudyMaterialCount, 8);
    assert.equal(dbLessons.get(String(lesson2Id)).studyMaterialCount, 5);
  } finally {
    Lesson.findById = originalLessonFindById;
    Lesson.find = originalLessonFind;
    Course.findById = originalCourseFindById;
    activity.log = originalActivityLog;
  }
});
