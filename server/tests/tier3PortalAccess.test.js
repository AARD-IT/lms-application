const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const { COUPON_PACKAGE_TIERS, PORTAL_BENEFIT_LABELS } = require('../src/constants');
const { resolveCouponPortalAccess, grantCouponEntitlement, resolveEffectiveStudentAccess } = require('../src/services/entitlementService');
const { buildProgramDetails, extractProgramSnapshot } = require('../src/services/couponService');
const { requirePortalAccess } = require('../src/middleware/portalAccess');
const Course = require('../src/models/Course');
const CourseAccess = require('../src/models/CourseAccess');
const DeviceActivation = require('../src/models/DeviceActivation');
const Enrollment = require('../src/models/Enrollment');
const UserEntitlement = require('../src/models/UserEntitlement');

test('COUPON_PACKAGE_TIERS grants both portals for Tier 3 (full_lms) only by default', () => {
  assert.deepEqual(COUPON_PACKAGE_TIERS.full_lms.portalAccess, { jobPortal: true, projectPortal: true });
  assert.deepEqual(COUPON_PACKAGE_TIERS.partial_lms.portalAccess, { jobPortal: false, projectPortal: false });
  assert.deepEqual(COUPON_PACKAGE_TIERS.basic_lms.portalAccess, { jobPortal: false, projectPortal: false });
});

test('resolveCouponPortalAccess enables both portals for Tier 3 or grantsFullAccess and respects checkboxes for Tier 1/2/custom', () => {
  assert.deepEqual(resolveCouponPortalAccess({ couponTier: 'full_lms', hasAiJobPortal: false, hasProjectPortal: false }), {
    jobPortal: true,
    projectPortal: true,
  });
  assert.deepEqual(resolveCouponPortalAccess({ couponTier: '', grantsFullAccess: true }), {
    jobPortal: true,
    projectPortal: true,
  });
  assert.deepEqual(resolveCouponPortalAccess({ couponTier: 'basic_lms', hasAiJobPortal: false, hasProjectPortal: false }), {
    jobPortal: false,
    projectPortal: false,
  });
  assert.deepEqual(resolveCouponPortalAccess({ couponTier: 'partial_lms', hasAiJobPortal: true, hasProjectPortal: false }), {
    jobPortal: true,
    projectPortal: false,
  });
  assert.deepEqual(resolveCouponPortalAccess({ couponTier: '', grantsFullAccess: false, hasAiJobPortal: true, hasProjectPortal: true }), {
    jobPortal: true,
    projectPortal: true,
  });
});

test('buildProgramDetails and extractProgramSnapshot include portal flags and benefit labels automatically for Tier 3', () => {
  const tier3Coupon = {
    couponTier: 'full_lms',
    programName: 'Full LMS Tier 3',
    programBenefits: ['All 7 courses'],
    grantCourseIds: [],
    grantsFullAccess: false,
    hasAiJobPortal: false,
    hasProjectPortal: false,
  };
  const details = buildProgramDetails(tier3Coupon, []);
  assert.equal(details.hasAiJobPortal, true);
  assert.equal(details.hasProjectPortal, true);
  assert.deepEqual(details.portalAccess, { jobPortal: true, projectPortal: true });
  assert.ok(details.programBenefits.includes(PORTAL_BENEFIT_LABELS.AI_JOB_PORTAL));
  assert.ok(details.programBenefits.includes(PORTAL_BENEFIT_LABELS.PROJECT_PORTAL));

  const snapshot = extractProgramSnapshot(tier3Coupon, []);
  assert.deepEqual(snapshot.portalAccess, { jobPortal: true, projectPortal: true });
  assert.ok(snapshot.programBenefits.includes(PORTAL_BENEFIT_LABELS.AI_JOB_PORTAL));
  assert.ok(snapshot.programBenefits.includes(PORTAL_BENEFIT_LABELS.PROJECT_PORTAL));
});

test('requirePortalAccess allows active Tier 3 student, refuses student without access, and refuses expired coupon entitlement', async () => {
  const courseId = new mongoose.Types.ObjectId();
  const activeStudent = { _id: new mongoose.Types.ObjectId(), email: 'tier3@example.com', role: 'student', status: 'active', fullAccess: false };
  const expiredStudent = { _id: new mongoose.Types.ObjectId(), email: 'expired@example.com', role: 'student', status: 'active', fullAccess: false };
  const noAccessStudent = { _id: new mongoose.Types.ObjectId(), email: 'basic@example.com', role: 'student', status: 'active', fullAccess: false };

  const entitlementsByUser = new Map([
    [
      String(activeStudent._id),
      [
        {
          _id: new mongoose.Types.ObjectId(),
          studentId: activeStudent._id,
          source: 'coupon',
          status: 'active',
          packageTier: 'full_lms',
          courseIds: [courseId],
          portalAccess: { jobPortal: true, projectPortal: true },
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          grantedAt: new Date(),
        },
      ],
    ],
    [
      String(expiredStudent._id),
      [
        {
          _id: new mongoose.Types.ObjectId(),
          studentId: expiredStudent._id,
          source: 'coupon',
          status: 'active',
          packageTier: 'full_lms',
          courseIds: [courseId],
          portalAccess: { jobPortal: true, projectPortal: true },
          expiresAt: new Date(Date.now() - 60 * 1000),
          grantedAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
        },
      ],
    ],
    [
      String(noAccessStudent._id),
      [
        {
          _id: new mongoose.Types.ObjectId(),
          studentId: noAccessStudent._id,
          source: 'coupon',
          status: 'active',
          packageTier: 'basic_lms',
          courseIds: [courseId],
          portalAccess: { jobPortal: false, projectPortal: false },
          expiresAt: null,
          grantedAt: new Date(),
        },
      ],
    ],
  ]);

  const orig = {
    daFindOne: DeviceActivation.findOne,
    ueFind: UserEntitlement.find,
    caFind: CourseAccess.find,
    enrFind: Enrollment.find,
    cFind: Course.find,
  };
  const emptyChain = (val) => {
    const q = { lean: async () => val, select: () => q, sort: () => q };
    return q;
  };
  DeviceActivation.findOne = () => emptyChain(null);
  UserEntitlement.find = ({ studentId }) => emptyChain(entitlementsByUser.get(String(studentId)) || []);
  CourseAccess.find = () => emptyChain([]);
  Enrollment.find = () => emptyChain([]);
  Course.find = () => emptyChain([{ _id: courseId }]);

  const runGuard = async (portalKey, user) => {
    let nextCalled = false;
    let statusCode = 200;
    let body = null;
    const req = { user };
    const res = {
      status(c) { statusCode = c; return this; },
      json(p) { body = p; return this; },
    };
    await requirePortalAccess(portalKey)(req, res, () => { nextCalled = true; });
    return { nextCalled, statusCode, body, req };
  };

  try {
    // Active Tier 3 student allowed on both portals
    const jobOk = await runGuard('jobPortal', activeStudent);
    const projOk = await runGuard('projectPortal', activeStudent);
    assert.equal(jobOk.nextCalled, true);
    assert.equal(projOk.nextCalled, true);

    // Basic student without portal ticks is refused on both portals
    const jobDenied = await runGuard('jobPortal', noAccessStudent);
    const projDenied = await runGuard('projectPortal', noAccessStudent);
    assert.equal(jobDenied.nextCalled, false);
    assert.equal(jobDenied.statusCode, 403);
    assert.equal(jobDenied.body.code, 'PORTAL_ACCESS_REQUIRED');
    assert.equal(projDenied.statusCode, 403);

    // Expired Tier 3 coupon student is refused with PORTAL_ACCESS_EXPIRED
    const jobExpired = await runGuard('jobPortal', expiredStudent);
    const projExpired = await runGuard('projectPortal', expiredStudent);
    assert.equal(jobExpired.nextCalled, false);
    assert.equal(jobExpired.statusCode, 403);
    assert.equal(jobExpired.body.code, 'PORTAL_ACCESS_EXPIRED');
    assert.equal(projExpired.statusCode, 403);
  } finally {
    DeviceActivation.findOne = orig.daFindOne;
    UserEntitlement.find = orig.ueFind;
    CourseAccess.find = orig.caFind;
    Enrollment.find = orig.enrFind;
    Course.find = orig.cFind;
  }
});

test('grantCouponEntitlement stores portalAccess=true for Tier 3 and respects accessDurationDays (blank=lifetime)', async () => {
  const courseId = new mongoose.Types.ObjectId();
  const student = { _id: new mongoose.Types.ObjectId(), email: 'redeem@example.com', role: 'student' };
  const couponId = new mongoose.Types.ObjectId();
  const orig = {
    ueUpsert: UserEntitlement.findOneAndUpdate,
    caFindOne: CourseAccess.findOne,
    caCreate: CourseAccess.create,
    cFind: Course.find,
    pkgFind: require('../src/models/Package').findOne,
  };
  let savedPayload = null;
  UserEntitlement.findOneAndUpdate = async (_f, update) => {
    savedPayload = update.$set;
    return { _id: new mongoose.Types.ObjectId(), ...update.$set };
  };
  CourseAccess.findOne = async () => null;
  CourseAccess.create = async () => ({});
  Course.find = () => {
    const rows = [{ _id: courseId, title: 'Data Science and Machine Learning', slug: 'data-science-and-machine-learning' }];
    const q = {
      select: () => q,
      lean: async () => rows,
      sort: () => q,
      then: (res, rej) => Promise.resolve(rows).then(res, rej),
    };
    return q;
  };
  require('../src/models/Package').findOne = () => ({ populate: async () => null, lean: async () => null });

  try {
    // Lifetime (accessDurationDays: null)
    const entLife = await grantCouponEntitlement({
      student,
      coupon: { _id: couponId, code: 'FULLLIFE', couponTier: 'full_lms', accessDurationDays: null },
    });
    assert.deepEqual(entLife.portalAccess, { jobPortal: true, projectPortal: true });
    assert.equal(savedPayload.expiresAt, null);

    // Timed (30 days)
    await grantCouponEntitlement({
      student,
      coupon: { _id: couponId, code: 'FULL30', couponTier: 'full_lms', accessDurationDays: 30 },
    });
    assert.deepEqual(savedPayload.portalAccess, { jobPortal: true, projectPortal: true });
    assert.ok(savedPayload.expiresAt instanceof Date);
    const daysDiff = (savedPayload.expiresAt.getTime() - Date.now()) / (24 * 60 * 60 * 1000);
    assert.ok(daysDiff > 29 && daysDiff < 31);
  } finally {
    UserEntitlement.findOneAndUpdate = orig.ueUpsert;
    CourseAccess.findOne = orig.caFindOne;
    CourseAccess.create = orig.caCreate;
    Course.find = orig.cFind;
    require('../src/models/Package').findOne = orig.pkgFind;
  }
});
