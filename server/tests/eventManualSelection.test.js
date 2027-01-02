const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const User = require('../src/models/User');
const Course = require('../src/models/Course');
const Package = require('../src/models/Package');
const DeviceActivation = require('../src/models/DeviceActivation');
const UserEntitlement = require('../src/models/UserEntitlement');
const CourseAccess = require('../src/models/CourseAccess');
const Enrollment = require('../src/models/Enrollment');
const ExternalPaymentVerification = require('../src/models/ExternalPaymentVerification');
const PaymentInstallment = require('../src/models/PaymentInstallment');
const Event = require('../src/models/Event');

const {
  resolveEventRecipients,
  evaluateUserEventsAccess,
  listManualSelectionLearners,
} = require('../src/services/eventAudienceService');

const {
  computeEventDispatchPlan,
  mergeManualApprovals,
  forStudent,
  joinEvent,
} = require('../src/controllers/eventController');

function mockChain(result) {
  const chain = {
    select() { return chain; },
    populate() { return chain; },
    sort() { return chain; },
    limit() { return chain; },
    lean() { return Promise.resolve(result); },
    then(onFulfilled, onRejected) { return Promise.resolve(result).then(onFulfilled, onRejected); },
    catch(onRejected) { return Promise.resolve(result).catch(onRejected); },
  };
  return chain;
}

const PKG_T1_ID = '650000000000000000000001';
const PKG_T3_ID = '650000000000000000000003';
const COURSE_PY_ID = '650000000000000000000011';
const COURSE_DS_ID = '650000000000000000000012';

const USER_ELIGIBLE_ID = '650000000000000000000101';
const USER_APPROVED_ID = '650000000000000000000102';
const USER_UNAPPROVED_ID = '650000000000000000000103';
const ADMIN_ID = '650000000000000000000999';
const EVENT_ID = '650000000000000000000501';

function installMockModels() {
  const originals = {
    packageFind: Package.find,
    userFind: User.find,
    courseFind: Course.find,
    activationFind: DeviceActivation.find,
    activationFindOne: DeviceActivation.findOne,
    entitlementFind: UserEntitlement.find,
    courseAccessFind: CourseAccess.find,
    enrollmentFind: Enrollment.find,
    externalFind: ExternalPaymentVerification.find,
    installmentFind: PaymentInstallment.find,
    eventFindById: Event.findById,
  };

  const courses = [
    { _id: COURSE_PY_ID, title: 'Python', slug: 'python', published: true },
    { _id: COURSE_DS_ID, title: 'Data Science', slug: 'data-science', published: true },
  ];

  const packages = [
    {
      _id: PKG_T1_ID,
      identifier: 'core-skills',
      name: 'Core Skills Package – Tier 1',
      tier: 1,
      isFullAccess: false,
      status: 'active',
      courses: [courses[0]],
    },
    {
      _id: PKG_T3_ID,
      identifier: 'full-lms',
      name: 'Full LMS Package – Tier 3',
      tier: 3,
      isFullAccess: true,
      status: 'active',
      courses: [courses[0], courses[1]],
    },
  ];

  const learners = [
    { _id: USER_ELIGIBLE_ID, name: 'Ananya Eligible', email: 'ananya@example.com', status: 'active', fullAccess: true, role: 'student' },
    { _id: USER_APPROVED_ID, name: 'Bharat Approved', email: 'bharat@example.com', status: 'active', fullAccess: false, role: 'student' },
    { _id: USER_UNAPPROVED_ID, name: 'Chaya Unapproved', email: 'chaya@example.com', status: 'active', fullAccess: false, role: 'student' },
  ];

  const activations = [
    {
      studentId: USER_ELIGIBLE_ID,
      email: 'ananya@example.com',
      isActivated: true,
      status: 'activated',
      paymentStatus: 'verified',
      pinCategory: 'C',
      packageIdentifier: 'full-lms',
      packageId: PKG_T3_ID,
      authorizedCourses: [COURSE_PY_ID, COURSE_DS_ID],
    },
    {
      studentId: USER_APPROVED_ID,
      email: 'bharat@example.com',
      isActivated: false,
      status: 'payment_pending',
      paymentStatus: 'pending',
      pinCategory: 'A',
      packageIdentifier: 'core-skills',
      packageId: PKG_T1_ID,
      authorizedCourses: [COURSE_PY_ID],
    },
    {
      studentId: USER_UNAPPROVED_ID,
      email: 'chaya@example.com',
      isActivated: false,
      status: 'payment_pending',
      paymentStatus: 'pending',
      pinCategory: 'A',
      packageIdentifier: 'core-skills',
      packageId: PKG_T1_ID,
      authorizedCourses: [COURSE_PY_ID],
    },
  ];

  const entitlements = [
    {
      studentId: USER_ELIGIBLE_ID,
      status: 'active',
      source: 'payment',
      packageTier: 'full_lms',
      packageIdentifier: 'full-lms',
      packageName: 'Full LMS Package – Tier 3',
      packageId: PKG_T3_ID,
      courseIds: [COURSE_PY_ID, COURSE_DS_ID],
    },
  ];

  Package.find = () => mockChain(packages);
  Course.find = () => mockChain(courses);
  User.find = () => mockChain(learners);
  DeviceActivation.find = () => mockChain(activations);
  DeviceActivation.findOne = (query = {}) => {
    const found = activations.find((a) =>
      query.studentId ? String(a.studentId) === String(query.studentId) : query.email ? a.email === query.email : false
    );
    return mockChain(found || null);
  };
  UserEntitlement.find = (query = {}) =>
    mockChain(query.studentId ? entitlements.filter((e) => String(e.studentId) === String(query.studentId)) : entitlements);
  CourseAccess.find = () => mockChain([]);
  Enrollment.find = () => mockChain([]);
  ExternalPaymentVerification.find = () => mockChain([]);
  PaymentInstallment.find = () => mockChain([]);

  const restore = () => {
    Package.find = originals.packageFind;
    User.find = originals.userFind;
    Course.find = originals.courseFind;
    DeviceActivation.find = originals.activationFind;
    DeviceActivation.findOne = originals.activationFindOne;
    UserEntitlement.find = originals.entitlementFind;
    CourseAccess.find = originals.courseAccessFind;
    Enrollment.find = originals.enrollmentFind;
    ExternalPaymentVerification.find = originals.externalFind;
    PaymentInstallment.find = originals.installmentFind;
    Event.findById = originals.eventFindById;
  };

  return { restore, learners, activations, entitlements, courses, packages };
}

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

test('Section C: eligible, non-eligible approved, and non-eligible unapproved learners are classified cleanly with zero overlap', async (t) => {
  const ctx = installMockModels();
  t.after(ctx.restore);

  const actor = { _id: ADMIN_ID, name: 'Admin Reviewer', email: 'admin@example.com' };
  const merged = mergeManualApprovals({
    incomingList: [USER_APPROVED_ID],
    existingList: [],
    actorUser: actor,
    eligibilityMap: new Map([[USER_ELIGIBLE_ID, true]]),
  });

  assert.equal(merged.nextList.length, 1);
  assert.equal(merged.nextList[0].approvedBy, ADMIN_ID);
  assert.equal(merged.nextList[0].approvedByName, 'Admin Reviewer');
  assert.equal(merged.nextList[0].wasEligibleAtApproval, false);
  assert.ok(merged.nextList[0].approvedAt instanceof Date);

  const audience = await resolveEventRecipients({
    audienceMode: 'batches',
    targetBatches: ['full-lms'],
    promoBatches: ['core-skills'],
    manuallyApprovedLearners: merged.nextList,
  });

  assert.equal(audience.eligibleByBatchCount, 1);
  assert.equal(audience.manuallyApprovedCount, 1);
  assert.equal(audience.manuallyApprovedOnlyCount, 1);
  assert.equal(audience.upgradeNoticeCount, 1);
  assert.equal(audience.totalUniqueRecipients, 3);
  assert.equal(audience.overlapExcludedCount, 1);

  const groupAIds = audience.learners.map((u) => String(u._id)).sort();
  const groupBIds = audience.promoLearners.map((u) => String(u._id));
  assert.deepEqual(groupAIds, [USER_ELIGIBLE_ID, USER_APPROVED_ID].sort());
  assert.deepEqual(groupBIds, [USER_UNAPPROVED_ID]);

  // Verify package/payment/fullAccess were NEVER mutated by manual event approval
  const bharat = ctx.learners.find((l) => l._id === USER_APPROVED_ID);
  const bharatAct = ctx.activations.find((a) => a.studentId === USER_APPROVED_ID);
  assert.equal(bharat.fullAccess, false);
  assert.equal(bharatAct.paymentStatus, 'pending');
  assert.equal(bharatAct.packageIdentifier, 'core-skills');
});

test('Section A = None never silently defaults to all eligible batches (manual-only events)', async (t) => {
  const ctx = installMockModels();
  t.after(ctx.restore);

  const emptyManualAudience = await resolveEventRecipients({
    audienceMode: 'none',
    targetBatches: [],
    manuallyApprovedLearners: [],
  });
  assert.equal(emptyManualAudience.audienceMode, 'none');
  assert.equal(emptyManualAudience.eligibleByBatchCount, 0);
  assert.equal(emptyManualAudience.learners.length, 0);
  assert.equal(emptyManualAudience.totalUniqueRecipients, 0);

  const manualOnlyAudience = await resolveEventRecipients({
    audienceMode: 'none',
    targetBatches: ['full-lms'], // ignored because audienceMode === 'none'
    manuallyApprovedLearners: [
      { studentId: USER_APPROVED_ID, approvedBy: ADMIN_ID, approvedByName: 'Admin', approvedAt: new Date(), wasEligibleAtApproval: false },
    ],
  });
  assert.equal(manualOnlyAudience.audienceMode, 'none');
  assert.equal(manualOnlyAudience.eligibleByBatchCount, 0);
  assert.equal(manualOnlyAudience.manuallyApprovedCount, 1);
  assert.deepEqual(manualOnlyAudience.learners.map((u) => String(u._id)), [USER_APPROVED_ID]);
});

test('listManualSelectionLearners supports tabs, search, batch filter, course filter, and cross-page filteredIds', async (t) => {
  const ctx = installMockModels();
  t.after(ctx.restore);

  const allRes = await listManualSelectionLearners({
    audienceMode: 'batches',
    targetBatches: ['full-lms'],
    promoBatches: ['core-skills'],
    manuallyApprovedLearners: [USER_APPROVED_ID],
    eligibilityTab: 'all',
    page: 1,
    pageSize: 1,
  });

  assert.equal(allRes.counts.all, 3);
  assert.equal(allRes.counts.eligible, 1);
  assert.equal(allRes.counts.nonEligible, 2);
  assert.equal(allRes.learners.length, 1); // paginated
  assert.equal(allRes.filteredIds.length, 3); // all filtered IDs across pages

  const nonEligRes = await listManualSelectionLearners({
    audienceMode: 'batches',
    targetBatches: ['full-lms'],
    manuallyApprovedLearners: [USER_APPROVED_ID],
    eligibilityTab: 'non_eligible',
    search: 'bharat',
    batchFilter: 'core-skills',
  });
  assert.equal(nonEligRes.learners.length, 1);
  assert.equal(nonEligRes.learners[0].studentId, USER_APPROVED_ID);
  assert.equal(nonEligRes.learners[0].eligibilityLabel, 'Non-eligible');
  assert.equal(nonEligRes.learners[0].isManuallyApproved, true);
  assert.equal(nonEligRes.learners[0].paymentStatus, 'Pending');

  const courseFiltered = await listManualSelectionLearners({
    audienceMode: 'batches',
    targetBatches: ['full-lms'],
    courseFilter: COURSE_DS_ID,
  });
  assert.deepEqual(courseFiltered.learners.map((r) => r.studentId), [USER_ELIGIBLE_ID]);
});

test('joinEvent enforces server-side access for eligible, non-eligible approved, unapproved, and revoked learners', async (t) => {
  const ctx = installMockModels();
  t.after(ctx.restore);

  const now = new Date();
  const baseEvent = {
    _id: EVENT_ID,
    title: 'Manual Selection Live Workshop',
    type: 'workshop',
    published: true,
    audienceMode: 'none',
    startsAt: new Date(now.getTime() + 2 * 3600 * 1000),
    endsAt: new Date(now.getTime() + 4 * 3600 * 1000),
    joinUrl: 'https://meet.google.com/manual-workshop-link',
    manuallyApprovedLearners: [
      {
        studentId: USER_APPROVED_ID,
        approvedBy: ADMIN_ID,
        approvedByName: 'Admin Reviewer',
        approvedAt: now,
        wasEligibleAtApproval: false,
      },
    ],
  };

  Event.findById = () => mockChain(baseEvent);

  // 1. Non-eligible manually approved learner -> ALLOWED
  const resApproved = createMockRes();
  await joinEvent({ params: { id: EVENT_ID }, user: ctx.learners[1] }, resApproved, (e) => { throw e; });
  assert.equal(resApproved.statusCode, 200);
  assert.equal(resApproved.body.joinUrl, 'https://meet.google.com/manual-workshop-link');

  // 2. Non-eligible unapproved learner -> DENIED (403), no joinUrl, no upgradeUrl redirect
  const resUnapproved = createMockRes();
  await joinEvent({ params: { id: EVENT_ID }, user: ctx.learners[2] }, resUnapproved, (e) => { throw e; });
  assert.equal(resUnapproved.statusCode, 403);
  assert.equal(resUnapproved.body.code, 'EVENT_ACCESS_DENIED');
  assert.equal(resUnapproved.body.joinUrl, undefined);
  assert.equal(resUnapproved.body.upgradeUrl, undefined);
  assert.equal(
    resUnapproved.body.error,
    'You do not have access to this live event. Please contact our team on Monday to upgrade your plan and get access to upcoming events.'
  );

  // Verify forStudent strips joinUrl for unapproved and exposes for approved
  const accessMapApproved = await evaluateUserEventsAccess(ctx.learners[1], [baseEvent]);
  const accessMapUnapproved = await evaluateUserEventsAccess(ctx.learners[2], [baseEvent]);
  assert.equal(forStudent(baseEvent, now, accessMapApproved.get(EVENT_ID)).joinUrl, baseEvent.joinUrl);
  assert.equal(forStudent(baseEvent, now, accessMapUnapproved.get(EVENT_ID)).joinUrl, undefined);

  // 3. Revoke manual approval -> immediately DENIED (403)
  const revoked = mergeManualApprovals({
    incomingList: [],
    existingList: baseEvent.manuallyApprovedLearners,
    actorUser: { _id: ADMIN_ID, name: 'Admin Reviewer', email: 'admin@example.com' },
  });
  assert.equal(revoked.nextList.length, 0);
  assert.equal(revoked.revokedIds[0], USER_APPROVED_ID);
  assert.equal(revoked.historyEntries[0].action, 'revoked');

  const revokedEvent = { ...baseEvent, manuallyApprovedLearners: revoked.nextList };
  Event.findById = () => mockChain(revokedEvent);

  const resAfterRevoke = createMockRes();
  await joinEvent({ params: { id: EVENT_ID }, user: ctx.learners[1] }, resAfterRevoke, (e) => { throw e; });
  assert.equal(resAfterRevoke.statusCode, 403);
  assert.equal(resAfterRevoke.body.code, 'EVENT_ACCESS_DENIED');
});

test('computeEventDispatchPlan emails only newly added learners on edit and guarantees one email per learner', () => {
  const audience = {
    learners: [
      { _id: USER_ELIGIBLE_ID, email: 'ananya@example.com' },
      { _id: USER_ELIGIBLE_ID, email: 'ANANYA@example.com' }, // duplicate across Section A & C
      { _id: USER_APPROVED_ID, email: 'bharat@example.com' },
    ],
    promoLearners: [
      { _id: USER_APPROVED_ID, email: 'bharat@example.com' }, // manually approved -> must NEVER get upgrade email
      { _id: USER_UNAPPROVED_ID, email: 'chaya@example.com' },
      { _id: '650000000000000000000104', email: 'CHAYA@example.com' }, // duplicate email in promo
    ],
  };

  // Initial send: 2 unique announcement emails + 1 unique upgrade email
  const initialPlan = computeEventDispatchPlan(audience, { isUpdate: false });
  assert.deepEqual(
    initialPlan.targetLearners.map((u) => u._id).sort(),
    [USER_ELIGIBLE_ID, USER_APPROVED_ID].sort()
  );
  assert.deepEqual(
    initialPlan.targetPromoLearners.map((u) => u._id),
    [USER_UNAPPROVED_ID]
  );

  // Subsequent edit (isUpdate: true, forceResend: false) after Ananya & Chaya were already notified:
  // ONLY Bharat (newly manually approved) receives an email — Ananya and Chaya are NOT re-emailed!
  const editPlan = computeEventDispatchPlan(audience, {
    isUpdate: true,
    existingNotifiedIds: [USER_ELIGIBLE_ID],
    existingNotifiedEmails: ['ananya@example.com'],
    existingPromoNotifiedIds: [USER_UNAPPROVED_ID],
    existingPromoNotifiedEmails: ['chaya@example.com'],
    forceResend: false,
  });
  assert.deepEqual(editPlan.targetLearners.map((u) => u._id), [USER_APPROVED_ID]);
  assert.deepEqual(editPlan.targetPromoLearners, []);
  assert.equal(mongoose.isValidObjectId(EVENT_ID), true);
});
