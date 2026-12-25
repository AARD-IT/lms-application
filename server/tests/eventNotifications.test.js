const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildLearnerAccessHealth,
  classifyLearnerForEvent,
} = require('../src/services/eventAudienceService');
const {
  UPGRADE_EMAIL_SUBJECT,
  buildEventEmail,
  buildEventUpgradeEmail,
  countValidDispatchEmails,
} = require('../src/services/eventEmailService');
const {
  computeEventDispatchPlan,
  forStudent,
} = require('../src/controllers/eventController');

function createMockPkgMeta() {
  const tier1 = {
    _id: 'pkg-t1',
    identifier: 'core-skills',
    name: 'Core Skills Package – Tier 1',
    tier: 1,
    isFullAccess: false,
  };
  const tier2 = {
    _id: 'pkg-t2',
    identifier: 'advanced-skills',
    name: 'Advanced Skills Package – Tier 2',
    tier: 2,
    isFullAccess: false,
  };
  const tier3 = {
    _id: 'pkg-t3',
    identifier: 'full-lms',
    name: 'Full LMS Package – Tier 3',
    tier: 3,
    isFullAccess: true,
  };

  const allPackages = [tier1, tier2, tier3];
  const packageByIdMap = new Map(allPackages.map((p) => [p._id, p]));
  const c1 = { _id: 'c-python', title: 'Python' };
  const c2 = { _id: 'c-stats', title: 'Statistics' };
  const c3 = { _id: 'c-genai', title: 'Generative AI' };
  const packageCoursesMap = new Map([
    [tier1._id, [c1]],
    [tier2._id, [c1, c2]],
    [tier3._id, [c1, c2, c3]],
  ]);

  return {
    allPackages,
    packageByIdMap,
    packageCoursesMap,
    tier1Pkg: tier1,
    tier2Pkg: tier2,
    tier3Pkg: tier3,
    tier1CourseIds: new Set(['c-python']),
    tier2DistinctCourseIds: new Set(['c-stats']),
    tier3DistinctCourseIds: new Set(['c-genai']),
    publishedCourses: [c1, c2, c3],
    batchInfos: allPackages.map((p) => ({
      packageId: p._id,
      identifier: p.identifier,
      name: p.name,
      tier: p.tier,
      isFullAccess: p.isFullAccess,
      courses: packageCoursesMap.get(p._id),
    })),
  };
}

test('classifies individual learners across mixed batches when All Batches target + Tier 1/2/3 non-eligible batches are selected', () => {
  const pkgMeta = createMockPkgMeta();
  const [tier1Batch, tier2Batch, tier3Batch] = pkgMeta.batchInfos;

  // 1. Paid, activated Full LMS Tier 3 learner -> Eligible
  const tier3PaidHealth = buildLearnerAccessHealth({
    learner: { _id: 'u1', name: 'Asha', email: 'asha@example.com', fullAccess: true },
    act: { isActivated: true, status: 'activated', paymentStatus: 'verified', pinCategory: 'C', packageIdentifier: 'full-lms' },
    pkgMeta,
    publishedCourses: pkgMeta.publishedCourses,
  });

  // 2. Assigned to Tier 3, payment still pending -> Non-Eligible (Upgrade)
  const tier3PendingHealth = buildLearnerAccessHealth({
    learner: { _id: 'u2', name: 'Bala', email: 'bala@example.com', fullAccess: false },
    act: { isActivated: false, status: 'payment_pending', paymentStatus: 'pending', pinCategory: 'C', packageIdentifier: 'full-lms' },
    pkgMeta,
    publishedCourses: pkgMeta.publishedCourses,
  });

  // 3. Paid Tier 2 learner -> Non-Eligible (Upgrade) when Tier 2 is in Section B
  const tier2PaidHealth = buildLearnerAccessHealth({
    learner: { _id: 'u3', name: 'Chitra', email: 'chitra@example.com', fullAccess: false },
    act: { isActivated: true, status: 'activated', paymentStatus: 'verified', pinCategory: 'A', packageIdentifier: 'advanced-skills' },
    pkgMeta,
    publishedCourses: pkgMeta.publishedCourses,
  });

  // 4. Paid Tier 1 learner -> Non-Eligible (Upgrade)
  const tier1PaidHealth = buildLearnerAccessHealth({
    learner: { _id: 'u4', name: 'Dev', email: 'dev@example.com', fullAccess: false },
    studentEnts: [{ status: 'active', packageTier: 'basic_lms', packageIdentifier: 'core-skills', courseIds: ['c-python'] }],
    pkgMeta,
    publishedCourses: pkgMeta.publishedCourses,
  });

  // 5. Tier 1 learner with active coupon/PIN BUT unpaid installment balance -> Non-Eligible (Upgrade)
  const tier1UnpaidInstallmentHealth = buildLearnerAccessHealth({
    learner: { _id: 'u5', name: 'Esha', email: 'esha@example.com', fullAccess: false },
    studentEnts: [{ status: 'active', packageTier: 'basic_lms', packageIdentifier: 'core-skills', courseIds: ['c-python'] }],
    studentInstallments: [{ status: 'pending', amount: 5000, paidAmount: 0 }],
    pkgMeta,
    publishedCourses: pkgMeta.publishedCourses,
  });

  // 6. Registered-only user with no package/payment -> Excluded from both Group A & Group B
  const registeredOnlyHealth = buildLearnerAccessHealth({
    learner: { _id: 'u6', name: 'Farhan', email: 'farhan@example.com', fullAccess: false },
    pkgMeta,
    publishedCourses: pkgMeta.publishedCourses,
  });

  const promoBatches = [tier1Batch, tier2Batch, tier3Batch];

  assert.equal(classifyLearnerForEvent({ health: tier3PaidHealth, batchInfos: [], promoBatchInfos: promoBatches }).group, 'eligible');
  assert.equal(tier3PaidHealth.packageName, 'Full LMS Package – Tier 3');
  assert.equal(tier3PaidHealth.paymentStatus, 'Verified');

  const pendingDecision = classifyLearnerForEvent({ health: tier3PendingHealth, batchInfos: [], promoBatchInfos: promoBatches });
  assert.equal(pendingDecision.group, 'upgrade');
  assert.equal(tier3PendingHealth.packageName, 'Full LMS Package – Tier 3');
  assert.equal(tier3PendingHealth.paymentStatus, 'Pending');
  assert.match(pendingDecision.ineligibilityReason, /pending/i);

  const tier2Decision = classifyLearnerForEvent({ health: tier2PaidHealth, batchInfos: [], promoBatchInfos: promoBatches });
  assert.equal(tier2Decision.group, 'upgrade');
  assert.match(tier2Decision.ineligibilityReason, /Advanced Skills Package/i);

  assert.equal(classifyLearnerForEvent({ health: tier1PaidHealth, batchInfos: [], promoBatchInfos: promoBatches }).group, 'upgrade');

  const unpaidDecision = classifyLearnerForEvent({ health: tier1UnpaidInstallmentHealth, batchInfos: [], promoBatchInfos: promoBatches });
  assert.equal(unpaidDecision.group, 'upgrade');
  assert.equal(tier1UnpaidInstallmentHealth.paymentStatus, 'Partial / Balance Due');
  assert.match(unpaidDecision.ineligibilityReason, /incomplete|installment|balance/i);

  assert.equal(classifyLearnerForEvent({ health: registeredOnlyHealth, batchInfos: [], promoBatchInfos: promoBatches }).group, 'none');
});

test('buildEventEmail respects 24-hour joinUrl visibility window and includes description/mode/location', () => {
  const now = new Date('2026-12-25T10:00:00.000Z');
  const eventFar = {
    title: 'National Level Placement Drive',
    type: 'placement',
    mode: 'online',
    summary: 'Annual recruiter showcase',
    descriptionHtml: '<p>Prepare your <strong>resume</strong>.</p>',
    startsAt: new Date(now.getTime() + 48 * 3600 * 1000),
    location: 'Google Meet',
    joinUrl: 'https://meet.google.com/secret-room-id',
  };

  const farEmail = buildEventEmail({
    to: 'asha@example.com',
    name: 'Asha',
    platformName: 'Analytics Avenue LMS',
    event: eventFar,
    audienceLabel: 'Full LMS Package – Tier 3',
    link: 'https://lms.example.com/events?id=1',
    now,
  });

  assert.equal(farEmail.includesJoinUrl, false);
  assert.equal(farEmail.text.includes('https://meet.google.com/secret-room-id'), false);
  assert.equal(farEmail.html.includes('https://meet.google.com/secret-room-id'), false);
  assert.equal(farEmail.text.includes('Prepare your resume.'), true);

  const eventSoon = { ...eventFar, startsAt: new Date(now.getTime() + 6 * 3600 * 1000) };
  const soonEmail = buildEventEmail({
    to: 'asha@example.com',
    name: 'Asha',
    platformName: 'Analytics Avenue LMS',
    event: eventSoon,
    audienceLabel: 'Full LMS Package – Tier 3',
    link: 'https://lms.example.com/events?id=1',
    now,
  });

  assert.equal(soonEmail.includesJoinUrl, true);
  assert.equal(soonEmail.text.includes('https://meet.google.com/secret-room-id'), true);
  assert.equal(soonEmail.html.includes('https://meet.google.com/secret-room-id'), true);
});

test('buildEventUpgradeEmail uses exact Access Required wording with zero meeting links or event access', () => {
  const email = buildEventUpgradeEmail({ to: 'noneligible@example.com' });

  assert.equal(email.subject, UPGRADE_EMAIL_SUBJECT);
  assert.equal(email.subject, 'Access Required – National Level Placement Drive');
  assert.equal(email.text.includes('Dear Student,'), true);
  assert.equal(email.text.includes('You currently do not have access to attend the National Level Placement Drive.'), true);
  assert.equal(email.text.includes('To participate in this placement drive, you need to upgrade your LMS package and complete the required payment.'), true);
  assert.equal(email.text.includes('Analytics Avenue Team'), true);
  assert.equal(/meet\.google|zoom\.us|joinUrl|events\?id=/i.test(email.text + email.html), false);
});

test('computeEventDispatchPlan and countValidDispatchEmails strictly prevent sending both templates to the same user or email', () => {
  const plan = computeEventDispatchPlan({
    learners: [{ _id: 'u1', email: 'shared@example.com' }],
    promoLearners: [
      { _id: 'u1', email: 'shared@example.com' },
      { _id: 'u2', email: 'SHARED@example.com' },
      { _id: 'u3', email: 'upgrade@example.com' },
    ],
  });

  assert.equal(plan.targetLearners.length, 1);
  assert.equal(plan.targetPromoLearners.map((u) => u._id).join(','), 'u3');
  assert.equal(countValidDispatchEmails(plan.promoEmailRecipients, { excludedEmails: plan.allEligibleEmailSet }), 1);
});

test('forStudent strips joinUrl cleanly when learner is not eligible', () => {
  const now = new Date('2026-12-25T10:00:00.000Z');
  const event = {
    _id: 'ev1',
    title: 'National Level Placement Drive',
    startsAt: new Date(now.getTime() + 2 * 3600 * 1000),
    endsAt: new Date(now.getTime() + 4 * 3600 * 1000),
    joinUrl: 'https://meet.google.com/private-link',
  };

  const restrictedView = forStudent(event, now, {
    isRestricted: true,
    hasAccess: false,
    isPromoTarget: true,
    requiresUpgrade: true,
  });

  assert.equal(restrictedView.joinUrl, undefined);
  assert.equal(restrictedView.joinAvailable, false);
  assert.equal(restrictedView.hasAccess, false);
  assert.equal(restrictedView.requiresUpgrade, true);
});
