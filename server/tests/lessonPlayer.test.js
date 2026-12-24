const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const { applyWatchReport } = require('../src/services/lessonProgressService');

async function loadLessonPlayerUtils() {
  const modPath = path.resolve(__dirname, '../../client/src/utils/lessonPlayer.js');
  return import(pathToFileURL(modPath).href);
}

test('groupLessonsIntoModules preserves module order and counts completed lessons', async () => {
  const { groupLessonsIntoModules } = await loadLessonPlayerUtils();
  const lessons = [
    { _id: '1', title: 'Intro', folderName: 'Module 1: Basics', progress: { completed: true } },
    { _id: '2', title: 'Setup', folderName: 'Module 1: Basics', progress: { completed: false } },
    { _id: '3', title: 'Functions', folderName: 'Module 2: Core', progress: { completed: false } },
    { _id: '4', title: 'Bonus', folderName: '', progress: { completed: true } },
  ];

  const modules = groupLessonsIntoModules(lessons);
  assert.equal(modules.length, 3);
  assert.equal(modules[0].title, 'Module 1: Basics');
  assert.equal(modules[0].completedCount, 1);
  assert.equal(modules[0].lessons.length, 2);
  assert.equal(modules[1].title, 'Module 2: Core');
  assert.equal(modules[1].completedCount, 0);
  assert.equal(modules[2].title, 'Course Content');
  assert.equal(modules[2].isDefault, true);
});

test('resolveInitialResumeState starts completed or failed-load lessons at 0:00 and resumes unfinished ones', async () => {
  const { resolveInitialResumeState } = await loadLessonPlayerUtils();

  assert.deepEqual(
    resolveInitialResumeState({ position: 145, duration: 600, completed: false }, 600),
    { resumeAt: 145, resumedFromPos: 145 }
  );

  assert.deepEqual(
    resolveInitialResumeState({ position: 145, duration: 600, completed: true }, 600),
    { resumeAt: 0, resumedFromPos: null }
  );

  assert.deepEqual(
    resolveInitialResumeState({ position: 597, duration: 600, completed: false }, 600),
    { resumeAt: 0, resumedFromPos: null }
  );

  assert.deepEqual(
    resolveInitialResumeState({ _loadFailed: true, position: 145 }, 600),
    { resumeAt: 0, resumedFromPos: null }
  );
});

test('applyWatchReport with watched: [] updates playback position without resetting watched history', () => {
  const existing = {
    position: 180,
    duration: 600,
    watchedRanges: [{ start: 0, end: 180 }],
    watchedSeconds: 180,
    percent: 30,
    completed: true,
    createdAt: new Date(Date.now() - 300_000),
  };

  // Simulates Start Over saving position=0 with watched: []
  const result = applyWatchReport(existing, { position: 0, duration: 600, watched: [] }, { duration: 600 });
  assert.equal(result.position, 0);
  assert.equal(result.watchedSeconds, 180);
  assert.equal(result.percent, 30);
  assert.deepEqual(result.watchedRanges, [{ start: 0, end: 180 }]);
});
