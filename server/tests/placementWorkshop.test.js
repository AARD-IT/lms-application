const test = require('node:test');
const assert = require('node:assert/strict');

const {
  PLACEMENT_WORKSHOP_DEFINITION,
  PLACEMENT_PREP_WORKSHOPS,
  computeTaskProgressFromRecords,
} = require('../src/services/placementWorkshopService');
const { forStudent, isPlacementSlotRequired } = require('../src/controllers/eventController');

test('computeTaskProgressFromRecords marks learner ineligible with no_tasks_allocated when no mentor tasks exist', () => {
  const result = computeTaskProgressFromRecords(
    [{ _id: 'a-pbi', title: 'Sales Dashboard', domain: 'Power BI' }],
    []
  );
  assert.equal(result.totalAllocated, 0);
  assert.equal(result.hasAllocatedTasks, false);
  assert.equal(result.allTasksSubmitted, false);
  assert.equal(result.eligibilityStatus, 'no_tasks_allocated');
});

test('computeTaskProgressFromRecords reports per-track completed/total and blocks eligibility while tasks are pending', () => {
  const assignments = [
    { _id: 'sql-1', title: 'SQL Joins Challenge', domain: 'SQL' },
    { _id: 'py-1', title: 'Pandas EDA Notebook', domain: 'Python' },
    { _id: 'ds-1', title: 'Regression Capstone', domain: 'Data Science' },
  ];
  const submissions = [
    { assignmentId: 'sql-1', status: 'submitted', createdAt: new Date('2026-12-20T10:00:00Z') },
    { assignmentId: 'py-1', status: 'needs_revision', createdAt: new Date('2026-12-21T10:00:00Z') },
  ];

  const pendingResult = computeTaskProgressFromRecords(assignments, submissions);
  assert.equal(pendingResult.tracks.SQL.completed, 1);
  assert.equal(pendingResult.tracks.SQL.total, 1);
  assert.equal(pendingResult.tracks.Python.completed, 0);
  assert.equal(pendingResult.tracks.Python.pendingTasks.length, 1);
  assert.equal(pendingResult.tracks['Data Science'].completed, 0);
  assert.equal(pendingResult.tracks['Data Science'].pendingTasks.length, 1);
  assert.equal(pendingResult.allTasksSubmitted, false);
  assert.equal(pendingResult.eligibilityStatus, 'tasks_pending');

  const completedResult = computeTaskProgressFromRecords(assignments, [
    ...submissions,
    { assignmentId: 'py-1', status: 'accepted', createdAt: new Date('2026-12-22T10:00:00Z') },
    { assignmentId: 'ds-1', status: 'under_review', createdAt: new Date('2026-12-23T10:00:00Z') },
  ]);
  assert.equal(completedResult.totalCompleted, 3);
  assert.equal(completedResult.totalPending, 0);
  assert.equal(completedResult.allTasksSubmitted, true);
  assert.equal(completedResult.eligibilityStatus, 'eligible');
});

test('forStudent hides joinUrl for slot-gated placement workshop unless slot is booked and tasks remain eligible', () => {
  const duringDrive = new Date('2027-02-01T12:00:00+05:30');
  const workshopEvent = {
    _id: 'pw-1',
    ...PLACEMENT_WORKSHOP_DEFINITION,
    joinUrl: 'https://meet.google.com/placement-drive-room',
  };

  const unbooked = forStudent(workshopEvent, duringDrive, { hasAccess: true, isRestricted: false }, null);
  assert.equal(unbooked.slotBooked, false);
  assert.equal(unbooked.joinUrl, undefined);
  assert.equal(unbooked.joinAvailable, false);

  const bookedPending = forStudent(
    workshopEvent,
    duringDrive,
    { hasAccess: true, isRestricted: false },
    { booked: true, eligible: false }
  );
  assert.equal(bookedPending.joinUrl, undefined);

  const bookedEligible = forStudent(
    workshopEvent,
    duringDrive,
    { hasAccess: true, isRestricted: false },
    { booked: true, eligible: true }
  );
  assert.equal(bookedEligible.slotBooked, true);
  assert.equal(bookedEligible.joinUrl, 'https://meet.google.com/placement-drive-room');
  assert.equal(bookedEligible.joinAvailable, true);
});

test('PLACEMENT_WORKSHOP_DEFINITION carries required title, date range, and copy', () => {
  assert.equal(PLACEMENT_WORKSHOP_DEFINITION.title, 'DATA ANALYTICS & DATA SCIENCE – PLACEMENT DRIVE!');
  assert.equal(PLACEMENT_WORKSHOP_DEFINITION.type, 'placement');
  assert.equal(PLACEMENT_WORKSHOP_DEFINITION.startsAt.toISOString(), new Date('2027-01-23T09:00:00+05:30').toISOString());
  assert.equal(PLACEMENT_WORKSHOP_DEFINITION.endsAt.toISOString(), new Date('2027-02-28T23:59:59+05:30').toISOString());
  assert.equal(PLACEMENT_WORKSHOP_DEFINITION.descriptionHtml.includes('5 industry sectors'), true);
  assert.equal(PLACEMENT_WORKSHOP_DEFINITION.descriptionHtml.includes('SQL | Python | Data Science'), true);
  assert.equal(PLACEMENT_WORKSHOP_DEFINITION.descriptionHtml.includes('Prepare. Perform. Get Placed.'), true);
  assert.equal(PLACEMENT_WORKSHOP_DEFINITION.descriptionHtml.includes('Book Your Placement Slot Now!'), true);
});

test('PLACEMENT_PREP_WORKSHOPS defines Dec 26 and Dec 27 workshops cleanly with Kishor mentor and Placement tab visibility', () => {
  assert.equal(PLACEMENT_PREP_WORKSHOPS.length, 2);
  const [ev1, ev2] = PLACEMENT_PREP_WORKSHOPS;

  assert.equal(ev1.title, 'PLACEMENT DRIVE WORKSHOP | JANUARY – MARCH 2027');
  assert.equal(ev2.title, 'PLACEMENT DRIVE WORKSHOP | JANUARY – MARCH 2027');
  assert.equal(ev1.type, 'workshop');
  assert.equal(ev1.mode, 'online');
  assert.equal(ev1.host, 'Kishor');
  assert.equal(ev2.host, 'Kishor');
  assert.equal(ev1.showInPlacementTab, true);
  assert.equal(ev2.showInPlacementTab, true);
  assert.equal(ev1.requiresSlotBooking, false);
  assert.equal(ev2.requiresSlotBooking, false);

  assert.equal(ev1.startsAt.toISOString(), new Date('2026-12-26T18:00:00+05:30').toISOString());
  assert.equal(ev1.endsAt.toISOString(), new Date('2026-12-26T20:00:00+05:30').toISOString());
  assert.equal(ev2.startsAt.toISOString(), new Date('2026-12-27T20:00:00+05:30').toISOString());
  assert.equal(ev2.endsAt.toISOString(), new Date('2026-12-27T22:00:00+05:30').toISOString());
  assert.equal(ev1.startsAt < ev2.startsAt, true);
  assert.equal(ev1.descriptionHtml.includes('Supply Chain, BFSI &amp; E-commerce'), true);
});

test('isPlacementSlotRequired and forStudent apply placement slot booking to every placement event, not just one', () => {
  const duringDrive = new Date('2027-02-01T12:00:00+05:30');
  const customPlacementEvent = {
    _id: 'custom-placement-2',
    title: 'BFSI & Supply Chain Placement Drive',
    type: 'placement',
    mode: 'online',
    startsAt: new Date('2027-02-01T10:00:00+05:30'),
    endsAt: new Date('2027-02-01T18:00:00+05:30'),
    joinUrl: 'https://meet.google.com/second-drive',
    published: true,
    isPlacementWorkshop: false,
    requiresSlotBooking: false,
  };

  assert.equal(isPlacementSlotRequired(customPlacementEvent), true);
  assert.equal(
    isPlacementSlotRequired({ type: 'webinar', isPlacementWorkshop: false, requiresSlotBooking: false }),
    false
  );

  const unbookedView = forStudent(customPlacementEvent, duringDrive, { hasAccess: true }, null);
  assert.equal(unbookedView.requiresSlotBooking, true);
  assert.equal(unbookedView.slotBooked, false);
  assert.equal(unbookedView.joinUrl, undefined);

  const bookedView = forStudent(
    customPlacementEvent,
    duringDrive,
    { hasAccess: true },
    { booked: true, eligible: true }
  );
  assert.equal(bookedView.requiresSlotBooking, true);
  assert.equal(bookedView.slotBooked, true);
  assert.equal(bookedView.joinUrl, 'https://meet.google.com/second-drive');
});

test('updates progress counts when a student with allocated tasks submits SQL, Python and Data Science vs a student with none', () => {
  // Student 1: has SQL, Python, and Data Science tasks allocated
  const allocatedTasks = [
    { _id: 'sql-a', title: 'Window Functions', domain: 'SQL' },
    { _id: 'py-a', title: 'EDA Pipeline', domain: 'Python' },
    { _id: 'ds-a', title: 'Churn Model', domain: 'Data Science' },
  ];

  const initialProgress = computeTaskProgressFromRecords(allocatedTasks, []);
  assert.equal(initialProgress.totalAllocated, 3);
  assert.equal(initialProgress.totalCompleted, 0);
  assert.equal(initialProgress.eligibilityStatus, 'tasks_pending');

  const afterSqlProgress = computeTaskProgressFromRecords(allocatedTasks, [
    { assignmentId: 'sql-a', status: 'submitted', createdAt: new Date('2027-01-01T08:00:00Z') },
  ]);
  assert.equal(afterSqlProgress.tracks.SQL.completed, 1);
  assert.equal(afterSqlProgress.totalCompleted, 1);
  assert.equal(afterSqlProgress.eligibilityStatus, 'tasks_pending');

  const afterAllProgress = computeTaskProgressFromRecords(allocatedTasks, [
    { assignmentId: 'sql-a', status: 'submitted', createdAt: new Date('2027-01-01T08:00:00Z') },
    { assignmentId: 'py-a', status: 'submitted', createdAt: new Date('2027-01-01T08:10:00Z') },
    { assignmentId: 'ds-a', status: 'submitted', createdAt: new Date('2027-01-01T08:20:00Z') },
  ]);
  assert.equal(afterAllProgress.tracks['Data Science'].completed, 1);
  assert.equal(afterAllProgress.totalCompleted, 3);
  assert.equal(afterAllProgress.totalPending, 0);
  assert.equal(afterAllProgress.eligibilityStatus, 'eligible');

  // Student 2: has no allocated placement tasks
  const emptyStudentProgress = computeTaskProgressFromRecords([], []);
  assert.equal(emptyStudentProgress.hasAllocatedTasks, false);
  assert.equal(emptyStudentProgress.totalAllocated, 0);
  assert.equal(emptyStudentProgress.totalCompleted, 0);
  assert.equal(emptyStudentProgress.eligibilityStatus, 'no_tasks_allocated');
});
