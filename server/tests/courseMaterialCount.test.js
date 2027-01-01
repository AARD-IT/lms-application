const test = require('node:test');
const assert = require('node:assert/strict');

const {
  parseStudyMaterialCount,
  resolveCourseStudyMaterialSummary,
} = require('../src/utils/studyMaterialCount');

test('parseStudyMaterialCount enforces non-negative whole numbers and optional null reset', () => {
  assert.deepEqual(parseStudyMaterialCount('0'), { valid: true, value: 0 });
  assert.deepEqual(parseStudyMaterialCount(20), { valid: true, value: 20 });
  assert.deepEqual(parseStudyMaterialCount(' 21 '), { valid: true, value: 21 });

  for (const invalid of [-1, '-5', 1.5, '2.5', 'abc', '', true, false, undefined]) {
    const res = parseStudyMaterialCount(invalid);
    assert.equal(res.valid, false);
  }

  assert.equal(parseStudyMaterialCount(null).valid, false);
  assert.deepEqual(parseStudyMaterialCount(null, { allowNull: true }), { valid: true, value: null });
});

test('resolveCourseStudyMaterialSummary prefers course manual total, ignores old lesson counts, and falls back when null', () => {
  // Course with manual count 21 replaces actual resource count (13) and ignores old lesson values
  const manualCourse = { _id: 'c1', studyMaterialCount: 21 };
  const manualSummary = resolveCourseStudyMaterialSummary(manualCourse, 13);
  assert.equal(manualSummary.displayCount, 21);
  assert.equal(manualSummary.manualCount, 21);
  assert.equal(manualSummary.isManualCount, true);
  assert.equal(manualSummary.actualResourceCount, 13);

  // Manual 0 overrides non-zero actual resources (0 is valid explicit total)
  const zeroManual = resolveCourseStudyMaterialSummary({ _id: 'c2', studyMaterialCount: 0 }, 8);
  assert.equal(zeroManual.displayCount, 0);
  assert.equal(zeroManual.manualCount, 0);
  assert.equal(zeroManual.isManualCount, true);

  // Course with no manual count (null / undefined) keeps showing automatic resource count
  const autoCourse = { _id: 'c3', studyMaterialCount: null };
  const autoSummary = resolveCourseStudyMaterialSummary(autoCourse, 9);
  assert.equal(autoSummary.displayCount, 9);
  assert.equal(autoSummary.manualCount, null);
  assert.equal(autoSummary.isManualCount, false);
  assert.equal(autoSummary.actualResourceCount, 9);
});

test('header total sums each course total (manual where set + automatic fallback where unset)', () => {
  const courses = [
    { course: { studyMaterialCount: 20 }, resourcesCount: 13 },
    { course: { studyMaterialCount: 21 }, resourcesCount: 11 },
    { course: { studyMaterialCount: null }, resourcesCount: 15 },
  ];

  const headerTotal = courses.reduce(
    (sum, entry) => sum + resolveCourseStudyMaterialSummary(entry.course, entry.resourcesCount).displayCount,
    0
  );
  assert.equal(headerTotal, 56);
});
