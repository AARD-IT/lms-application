const mongoose = require('mongoose');
const User = require('../models/User');
const Course = require('../models/Course');
const Package = require('../models/Package');
const DeviceActivation = require('../models/DeviceActivation');
const UserEntitlement = require('../models/UserEntitlement');
const CourseAccess = require('../models/CourseAccess');
const Enrollment = require('../models/Enrollment');
const packageService = require('./packageService');
const entitlementService = require('./entitlementService');
const { resolveCategoryByInput } = require('../constants');

/**
 * Resolves a single batch/package input (ObjectId, identifier, tier, or category)
 * against the existing active Package documents in MongoDB.
 */
async function resolveSingleBatchFromPackages(rawValue, allPackages, packageCoursesMap) {
  const clean = String(rawValue || '').trim();
  if (!clean) return null;

  let pkg = null;
  if (mongoose.isValidObjectId(clean)) {
    pkg = allPackages.find((p) => String(p._id) === clean);
  }
  if (!pkg) {
    const lower = clean.toLowerCase();
    pkg = allPackages.find((p) => String(p.identifier || '').toLowerCase() === lower);
  }
  if (!pkg) {
    const cat = resolveCategoryByInput(clean);
    if (cat?.packageIdentifier) {
      pkg = allPackages.find((p) => p.identifier === cat.packageIdentifier);
    }
  }
  if (!pkg && /^batch\s*([123])$/i.test(clean)) {
    const tierNum = Number(clean.match(/^batch\s*([123])$/i)[1]);
    pkg = allPackages.find((p) => Number(p.tier) === tierNum);
  }

  if (!pkg) {
    const err = new Error(`Selected target batch/category ("${clean}") was not found in active LMS packages.`);
    err.status = 400;
    err.code = 'INVALID_TARGET_BATCH';
    throw err;
  }

  const courses = packageCoursesMap.get(String(pkg._id)) || (await packageService.resolveCoursesForPackage(pkg));
  return {
    packageId: pkg._id,
    identifier: pkg.identifier,
    name: pkg.name,
    tier: pkg.tier,
    isFullAccess: Boolean(pkg.isFullAccess),
    courses,
  };
}

/**
 * Resolves zero, one, or multiple batch selections (accepting both arrays
 * `targetBatches`/`packageIds` and legacy single `targetBatch`/`packageId`) into
 * a deduplicated ordered array of resolved Package batch objects.
 */
async function resolveBatchSelections({ packageIds = [], targetBatches = [], packageId = null, targetBatch = '' } = {}) {
  const inputs = [];
  const pushVal = (v) => {
    if (v === undefined || v === null) return;
    if (Array.isArray(v)) {
      v.forEach(pushVal);
      return;
    }
    const clean = typeof v === 'object' ? String(v.identifier || v._id || v.id || '').trim() : String(v).trim();
    if (clean) inputs.push(clean);
  };

  pushVal(packageIds);
  pushVal(targetBatches);
  pushVal(packageId);
  pushVal(targetBatch);

  if (inputs.length === 0) return [];

  let allPackages = await Package.find({ status: 'active' })
    .populate('courses', '_id title slug published')
    .sort({ tier: 1 })
    .lean();
  if (allPackages.length === 0) {
    await packageService.ensureDefaultPackages();
    allPackages = await Package.find({ status: 'active' })
      .populate('courses', '_id title slug published')
      .sort({ tier: 1 })
      .lean();
  }

  const packageCoursesMap = new Map();
  const seenBatchIdentifiers = new Set();
  const resolved = [];

  for (const raw of inputs) {
    const item = await resolveSingleBatchFromPackages(raw, allPackages, packageCoursesMap);
    if (item && !seenBatchIdentifiers.has(item.identifier)) {
      seenBatchIdentifiers.add(item.identifier);
      resolved.push(item);
    }
  }

  // Keep consistent DB tier display order
  resolved.sort((a, b) => Number(a.tier || 0) - Number(b.tier || 0));
  return resolved;
}

/** Backward-compatible single-batch wrapper */
async function resolveBatchSelection({ packageId = null, targetBatch = '' } = {}) {
  const list = await resolveBatchSelections({ packageId, targetBatch });
  return list[0] || null;
}

/**
 * Resolves an optional Course document by ID.
 */
async function resolveCourseSelection(courseId) {
  if (!courseId) return null;
  const cleanId = String(courseId).trim();
  if (!cleanId) return null;
  if (!mongoose.isValidObjectId(cleanId)) {
    const err = new Error('Selected course ID is invalid.');
    err.status = 400;
    err.code = 'INVALID_COURSE_ID';
    throw err;
  }
  const course = await Course.findById(cleanId).select('_id title slug published').lean();
  if (!course) {
    const err = new Error('Selected course was not found.');
    err.status = 404;
    err.code = 'COURSE_NOT_FOUND';
    throw err;
  }
  return course;
}

/**
 * Summarises a learner's highest active LMS package entitlement and flags whether
 * they already hold Full LMS / unrestricted course access.
 */
function summarizeLearnerPackage(learner, effectiveAccess) {
  const pinAct = effectiveAccess?.pinState?.isActive ? effectiveAccess.pinState.activation : null;
  const pinPkgId = String(pinAct?.packageIdentifier || '').toLowerCase();
  const pinCategory = String(pinAct?.pinCategory || '').toUpperCase();
  const liveEntitlements = (effectiveAccess?.activeEntitlements || effectiveAccess?.couponEntitlements || []).filter(
    (e) => e.status === 'active' && (!e.expiresAt || new Date(e.expiresAt) > new Date())
  );

  const holdsExactTier3 = Boolean(
    effectiveAccess?.hasFullCourseAccess ||
      learner?.fullAccess ||
      pinPkgId === 'full-lms' ||
      pinCategory === 'C' ||
      liveEntitlements.some((e) => e.packageIdentifier === 'full-lms' || e.packageTier === 'full_lms')
  );
  const holdsExactTier2 =
    pinPkgId === 'advanced-skills' ||
    pinCategory === 'A' ||
    liveEntitlements.some((e) => e.packageIdentifier === 'advanced-skills' || e.packageTier === 'partial_lms');
  const holdsExactTier1 =
    pinPkgId === 'core-skills' ||
    pinCategory === 'B' ||
    liveEntitlements.some((e) => e.packageIdentifier === 'core-skills' || e.packageTier === 'basic_lms');

  let currentPackageName = '';
  if (holdsExactTier3) currentPackageName = 'Full LMS Package – Tier 3';
  else if (holdsExactTier2) currentPackageName = 'Advanced Skills Package – Tier 2';
  else if (holdsExactTier1) currentPackageName = 'Core Skills Package – Tier 1';
  else if (liveEntitlements[0]?.packageName) currentPackageName = liveEntitlements[0].packageName;

  return {
    pinAct,
    pinPkgId,
    pinCategory,
    liveEntitlements,
    holdsExactTier1,
    holdsExactTier2,
    holdsExactTier3,
    currentPackageName,
  };
}

/**
 * Checks whether a learner's resolved entitlements belong to a specific DB Package tier.
 * Uses actual LMS Package, DeviceActivation, UserEntitlement, Enrollment, CourseAccess,
 * and Full Access records — never learner profile text fields.
 */
function learnerMatchesBatch({
  learner,
  effectiveAccess,
  batchInfo,
  packageByIdMap,
  tier1CourseIds,
  tier2DistinctCourseIds,
  tier3DistinctCourseIds,
}) {
  if (!batchInfo || !effectiveAccess) return true;

  const pkgIdentifier = String(batchInfo.identifier || '').toLowerCase();
  const pkgIdStr = String(batchInfo.packageId || '');
  const pkgTier = Number(batchInfo.tier || 0);

  const {
    pinAct,
    pinPkgId,
    liveEntitlements,
    holdsExactTier1,
    holdsExactTier2,
    holdsExactTier3,
  } = summarizeLearnerPackage(learner, effectiveAccess);

  const allowedSet = effectiveAccess.allowedCourseIdSet || new Set();
  const hasTier3Course = Array.from(tier3DistinctCourseIds).some((cid) => allowedSet.has(cid));
  const hasTier2DistinctCourse = Array.from(tier2DistinctCourseIds).some((cid) => allowedSet.has(cid));
  const hasTier1Course = Array.from(tier1CourseIds).some((cid) => allowedSet.has(cid));

  // Full LMS Package – Tier 3 (includes Generative AI & Data Science)
  if (pkgIdentifier === 'full-lms' || pkgTier === 3 || batchInfo.isFullAccess) {
    return holdsExactTier3 || hasTier3Course;
  }

  // Advanced Skills Package – Tier 2 (Python, SQL, Power BI, Statistics, Workshop)
  if (pkgIdentifier === 'advanced-skills' || pkgTier === 2) {
    return holdsExactTier2 || (!holdsExactTier3 && !hasTier3Course && hasTier2DistinctCourse);
  }

  // Core Skills Package – Tier 1 (Python, SQL, Power BI)
  if (pkgIdentifier === 'core-skills' || pkgTier === 1) {
    return (
      holdsExactTier1 ||
      (!holdsExactTier2 && !holdsExactTier3 && !hasTier2DistinctCourse && !hasTier3Course && hasTier1Course)
    );
  }

  // Custom package fallback (if future packages are added in DB)
  const matchesEntitlementPkg =
    (pinAct && (String(pinAct.packageId || '') === pkgIdStr || pinPkgId === pkgIdentifier)) ||
    liveEntitlements.some(
      (e) => String(e.packageId || '') === pkgIdStr || String(e.packageIdentifier || '').toLowerCase() === pkgIdentifier
    );
  if (matchesEntitlementPkg) return true;

  const pkgCourseIds = new Set((batchInfo.courses || []).map((c) => String(c._id)));
  const pkgRef = packageByIdMap?.get(pkgIdStr);
  if (pkgRef?.courses) {
    for (const c of pkgRef.courses) pkgCourseIds.add(String(c._id || c));
  }
  return Array.from(pkgCourseIds).some((cid) => allowedSet.has(cid));
}

/**
 * Builds package tier course sets and ID lookup map from active Package records.
 */
async function buildPackageTargetingMeta() {
  let allPackages = await Package.find({ status: 'active' })
    .populate('courses', '_id title slug published')
    .sort({ tier: 1 })
    .lean();

  if (allPackages.length === 0) {
    await packageService.ensureDefaultPackages();
    allPackages = await Package.find({ status: 'active' })
      .populate('courses', '_id title slug published')
      .sort({ tier: 1 })
      .lean();
  }

  const packageByIdMap = new Map(allPackages.map((p) => [String(p._id), p]));
  const tier1Pkg = allPackages.find((p) => p.identifier === 'core-skills' || p.tier === 1);
  const tier2Pkg = allPackages.find((p) => p.identifier === 'advanced-skills' || p.tier === 2);
  const tier3Pkg = allPackages.find((p) => p.identifier === 'full-lms' || p.tier === 3);

  const packageCoursesMap = new Map();
  for (const pkg of allPackages) {
    const resolved = await packageService.resolveCoursesForPackage(pkg);
    packageCoursesMap.set(String(pkg._id), resolved);
  }

  const tier1CourseIds = new Set(
    ((tier1Pkg && packageCoursesMap.get(String(tier1Pkg._id))) || []).map((c) => String(c._id))
  );
  const tier2CourseIds = new Set(
    ((tier2Pkg && packageCoursesMap.get(String(tier2Pkg._id))) || []).map((c) => String(c._id))
  );
  const tier3CourseIds = new Set(
    ((tier3Pkg && packageCoursesMap.get(String(tier3Pkg._id))) || []).map((c) => String(c._id))
  );

  const tier2DistinctCourseIds = new Set(
    Array.from(tier2CourseIds).filter((cid) => !tier1CourseIds.has(cid))
  );
  const tier3DistinctCourseIds = new Set(
    Array.from(tier3CourseIds).filter((cid) => !tier1CourseIds.has(cid) && !tier2CourseIds.has(cid))
  );

  return {
    allPackages,
    packageByIdMap,
    packageCoursesMap,
    tier1Pkg,
    tier2Pkg,
    tier3Pkg,
    tier1CourseIds,
    tier2DistinctCourseIds,
    tier3DistinctCourseIds,
  };
}

/**
 * Shared effective-access assembler used by both bulk audience resolution and per-request event access checks.
 */
function assembleEffectiveAccess({
  learner,
  act,
  studentEnts,
  studentGrants,
  studentEnrs,
  pkgMeta,
  publishedCourses,
  now = new Date(),
}) {
  const { allPackages, packageByIdMap, packageCoursesMap, tier1Pkg, tier2Pkg, tier3Pkg } = pkgMeta;
  const suspendedCourseIdSet = new Set();
  for (const g of studentGrants) {
    if (g.suspended && g.courseId) suspendedCourseIdSet.add(String(g.courseId));
  }

  const allowedCourseIdSet = new Set();
  const pinIsActive = Boolean(
    act &&
      act.isActivated &&
      act.status === 'activated' &&
      act.paymentStatus === 'verified'
  );

  if (pinIsActive) {
    if (act.programBenefitsSnapshot?.couponCode && !act.pinCategory) {
      for (const cid of act.authorizedCourses || []) {
        if (!suspendedCourseIdSet.has(String(cid))) allowedCourseIdSet.add(String(cid));
      }
    } else {
      const catKey = act.pinCategory === 'C' ? tier3Pkg?._id : act.pinCategory === 'A' ? tier2Pkg?._id : tier1Pkg?._id;
      const pkgRef =
        (act.packageId && packageByIdMap.get(String(act.packageId))) ||
        allPackages.find((p) => p.identifier === String(act.packageIdentifier || '').toLowerCase()) ||
        (catKey && packageByIdMap.get(String(catKey)));
      const resolvedPkgCourses = (pkgRef && packageCoursesMap.get(String(pkgRef._id))) || [];
      for (const cid of act.authorizedCourses || []) {
        if (!suspendedCourseIdSet.has(String(cid))) allowedCourseIdSet.add(String(cid));
      }
      for (const c of resolvedPkgCourses) {
        if (!suspendedCourseIdSet.has(String(c._id))) allowedCourseIdSet.add(String(c._id));
      }
    }
  }

  for (const ent of studentEnts) {
    if (ent.expiresAt && new Date(ent.expiresAt) <= now) continue;
    if (ent.status !== 'active') continue;
    for (const cid of ent.courseIds || []) {
      const cStr = String(cid);
      if (!suspendedCourseIdSet.has(cStr)) allowedCourseIdSet.add(cStr);
    }
  }

  for (const g of studentGrants) {
    if (g.suspended || !entitlementService.isLiveGrant(g, now)) continue;
    if (g.source === 'package') {
      if (pinIsActive && g.courseId) allowedCourseIdSet.add(String(g.courseId));
      continue;
    }
    if (g.source === 'coupon') continue;
    if (g.courseId) allowedCourseIdSet.add(String(g.courseId));
  }

  for (const enr of studentEnrs) {
    const cStr = String(enr.courseId);
    if (!suspendedCourseIdSet.has(cStr)) allowedCourseIdSet.add(cStr);
  }

  if (learner?.fullAccess) {
    for (const c of publishedCourses) {
      const cStr = String(c._id);
      if (!suspendedCourseIdSet.has(cStr)) allowedCourseIdSet.add(cStr);
    }
  }

  return {
    allowedCourseIdSet,
    hasFullCourseAccess: Boolean(learner?.fullAccess),
    pinState: { isActive: pinIsActive, activation: act },
    activeEntitlements: studentEnts,
    couponEntitlements: studentEnts.filter((e) => e.source === 'coupon'),
  };
}

/**
 * Loads all active learners, packages, courses, and entitlement sources in bulk queries
 * so audience listing and dual-group resolution complete in <1s.
 */
async function loadBulkEventTargetingContext() {
  const now = new Date();
  const [pkgMeta, activeLearners, publishedCourses, activations, entitlements, grants, completedEnrollments] =
    await Promise.all([
      buildPackageTargetingMeta(),
      User.find({
        role: { $ne: 'admin' },
        status: { $nin: ['suspended', 'deleted'] },
      })
        .select('_id name email status fullAccess role')
        .lean(),
      Course.find({ published: { $ne: false } }).select('_id title slug published').lean(),
      DeviceActivation.find({ status: { $ne: 'revoked' } })
        .select(
          'studentId email isActivated status paymentStatus pinCategory packageIdentifier packageId authorizedCourses programBenefitsSnapshot'
        )
        .lean(),
      UserEntitlement.find({ status: 'active' })
        .select('studentId status source packageTier packageIdentifier packageName packageId couponCode courseIds expiresAt')
        .lean(),
      CourseAccess.find({}).select('studentId courseId active suspended source expiresAt').lean(),
      Enrollment.find({ status: 'completed', courseId: { $ne: null } }).select('studentId courseId').lean(),
    ]);

  const activationByStudent = new Map();
  const activationByEmail = new Map();
  for (const act of activations) {
    if (act.studentId) activationByStudent.set(String(act.studentId), act);
    if (act.email) activationByEmail.set(String(act.email).trim().toLowerCase(), act);
  }

  const entitlementsByStudent = new Map();
  for (const ent of entitlements) {
    if (ent.expiresAt && new Date(ent.expiresAt) <= now) continue;
    const sid = String(ent.studentId || '');
    if (!sid) continue;
    if (!entitlementsByStudent.has(sid)) entitlementsByStudent.set(sid, []);
    entitlementsByStudent.get(sid).push(ent);
  }

  const grantsByStudent = new Map();
  for (const grant of grants) {
    const sid = String(grant.studentId || '');
    if (!sid) continue;
    if (!grantsByStudent.has(sid)) grantsByStudent.set(sid, []);
    grantsByStudent.get(sid).push(grant);
  }

  const enrollmentsByStudent = new Map();
  for (const enr of completedEnrollments) {
    const sid = String(enr.studentId || '');
    if (!sid || !enr.courseId) continue;
    if (!enrollmentsByStudent.has(sid)) enrollmentsByStudent.set(sid, []);
    enrollmentsByStudent.get(sid).push(enr);
  }

  const learnerStates = activeLearners.map((learner) => {
    const sid = String(learner._id);
    const emailKey = String(learner.email || '').trim().toLowerCase();
    const act = activationByStudent.get(sid) || (emailKey ? activationByEmail.get(emailKey) : null) || null;
    const studentEnts = entitlementsByStudent.get(sid) || [];
    const studentGrants = grantsByStudent.get(sid) || [];
    const studentEnrs = enrollmentsByStudent.get(sid) || [];

    return {
      learner,
      effectiveAccess: assembleEffectiveAccess({
        learner,
        act,
        studentEnts,
        studentGrants,
        studentEnrs,
        pkgMeta,
        publishedCourses,
        now,
      }),
    };
  });

  return {
    ...pkgMeta,
    activeLearners,
    learnerStates,
  };
}

function resolveBatchInfosSyncFromEvent(event, pkgMeta) {
  const seen = new Set();
  const list = [];
  const pushPkg = (ref, fallbackIdent) => {
    let pkg = null;
    const idStr = ref && typeof ref === 'object' ? String(ref._id || ref.id || '') : String(ref || '').trim();
    if (idStr && mongoose.isValidObjectId(idStr)) {
      pkg = pkgMeta.packageByIdMap.get(idStr);
    }
    if (!pkg && fallbackIdent) {
      const lower = String(fallbackIdent).trim().toLowerCase();
      pkg = pkgMeta.allPackages.find((p) => String(p.identifier || '').toLowerCase() === lower);
    }
    if (pkg && !seen.has(pkg.identifier)) {
      seen.add(pkg.identifier);
      list.push({
        packageId: pkg._id,
        identifier: pkg.identifier,
        name: pkg.name,
        tier: pkg.tier,
        isFullAccess: Boolean(pkg.isFullAccess),
        courses: pkgMeta.packageCoursesMap.get(String(pkg._id)) || [],
      });
    }
  };

  if (Array.isArray(event?.packageIds)) {
    event.packageIds.forEach((p, idx) => pushPkg(p, event?.targetBatches?.[idx]));
  }
  if (Array.isArray(event?.targetBatches)) {
    event.targetBatches.forEach((ident) => pushPkg(null, ident));
  }
  if (event?.packageId || event?.targetBatch) {
    pushPkg(event.packageId, event.targetBatch);
  }
  return list;
}

function resolvePromoBatchInfosSyncFromEvent(event, pkgMeta) {
  const seen = new Set();
  const list = [];
  const pushPkg = (ref, fallbackIdent) => {
    let pkg = null;
    const idStr = ref && typeof ref === 'object' ? String(ref._id || ref.id || '') : String(ref || '').trim();
    if (idStr && mongoose.isValidObjectId(idStr)) {
      pkg = pkgMeta.packageByIdMap.get(idStr);
    }
    if (!pkg && fallbackIdent) {
      const lower = String(fallbackIdent).trim().toLowerCase();
      pkg = pkgMeta.allPackages.find((p) => String(p.identifier || '').toLowerCase() === lower);
    }
    if (pkg && !seen.has(pkg.identifier)) {
      seen.add(pkg.identifier);
      list.push({
        packageId: pkg._id,
        identifier: pkg.identifier,
        name: pkg.name,
        tier: pkg.tier,
        isFullAccess: Boolean(pkg.isFullAccess),
        courses: pkgMeta.packageCoursesMap.get(String(pkg._id)) || [],
      });
    }
  };

  if (Array.isArray(event?.promoPackageIds)) {
    event.promoPackageIds.forEach((p, idx) => pushPkg(p, event?.promoBatches?.[idx]));
  }
  if (Array.isArray(event?.promoBatches)) {
    event.promoBatches.forEach((ident) => pushPkg(null, ident));
  }
  return list;
}

/**
 * Evaluates event access & non-eligible promo membership for a single caller (`req.user`)
 * across one or more Event documents so restricted meeting links stay hidden server-side.
 */
async function evaluateUserEventsAccess(user, events = []) {
  const accessMap = new Map();
  if (!Array.isArray(events) || events.length === 0) return accessMap;

  const hasAnyRestricted = events.some((ev) => {
    const hasBatch =
      (Array.isArray(ev.targetBatches) && ev.targetBatches.length > 0) ||
      (Array.isArray(ev.packageIds) && ev.packageIds.length > 0) ||
      Boolean(ev.targetBatch) ||
      Boolean(ev.packageId);
    const hasCourse = Boolean(ev.courseId);
    return hasBatch || hasCourse;
  });

  if (!hasAnyRestricted) {
    for (const ev of events) {
      accessMap.set(String(ev._id), {
        isRestricted: false,
        hasAccess: true,
        isPromoTarget: false,
        requiresUpgrade: false,
        currentPackageName: '',
      });
    }
    return accessMap;
  }

  if (user?.role === 'admin') {
    for (const ev of events) {
      accessMap.set(String(ev._id), {
        isRestricted: true,
        hasAccess: true,
        isPromoTarget: false,
        requiresUpgrade: false,
        currentPackageName: 'Admin',
      });
    }
    return accessMap;
  }

  const pkgMeta = await buildPackageTargetingMeta();
  let effectiveAccess = null;
  let pkgSummary = null;
  const userInactive = !user || ['suspended', 'deleted'].includes(user.status);

  if (!userInactive) {
    const now = new Date();
    const emailKey = String(user.email || '').trim().toLowerCase();
    const [publishedCourses, actById, actByEmail, studentEnts, studentGrants, studentEnrs] = await Promise.all([
      Course.find({ published: { $ne: false } }).select('_id title slug published').lean(),
      DeviceActivation.findOne({ studentId: user._id, status: { $ne: 'revoked' } })
        .select(
          'studentId email isActivated status paymentStatus pinCategory packageIdentifier packageId authorizedCourses programBenefitsSnapshot'
        )
        .lean(),
      emailKey
        ? DeviceActivation.findOne({ email: emailKey, status: { $ne: 'revoked' } })
            .select(
              'studentId email isActivated status paymentStatus pinCategory packageIdentifier packageId authorizedCourses programBenefitsSnapshot'
            )
            .lean()
        : Promise.resolve(null),
      UserEntitlement.find({ studentId: user._id, status: 'active' })
        .select('studentId status source packageTier packageIdentifier packageName packageId couponCode courseIds expiresAt')
        .lean(),
      CourseAccess.find({ studentId: user._id }).select('studentId courseId active suspended source expiresAt').lean(),
      Enrollment.find({ studentId: user._id, status: 'completed', courseId: { $ne: null } })
        .select('studentId courseId')
        .lean(),
    ]);

    effectiveAccess = assembleEffectiveAccess({
      learner: user,
      act: actById || actByEmail || null,
      studentEnts,
      studentGrants,
      studentEnrs,
      pkgMeta,
      publishedCourses,
      now,
    });
    pkgSummary = summarizeLearnerPackage(user, effectiveAccess);
  }

  for (const ev of events) {
    const batchInfos = resolveBatchInfosSyncFromEvent(ev, pkgMeta);
    const promoBatchInfos = resolvePromoBatchInfosSyncFromEvent(ev, pkgMeta);
    const courseIdStr = ev.courseId ? String(ev.courseId?._id || ev.courseId) : null;
    const isRestricted = batchInfos.length > 0 || Boolean(courseIdStr);

    if (!isRestricted) {
      accessMap.set(String(ev._id), {
        isRestricted: false,
        hasAccess: true,
        isPromoTarget: false,
        requiresUpgrade: false,
        currentPackageName: pkgSummary?.currentPackageName || '',
      });
      continue;
    }

    if (userInactive || !effectiveAccess) {
      accessMap.set(String(ev._id), {
        isRestricted: true,
        hasAccess: false,
        isPromoTarget: false,
        requiresUpgrade: false,
        currentPackageName: '',
      });
      continue;
    }

    const batchOk =
      batchInfos.length === 0 ||
      batchInfos.some((batchInfo) =>
        learnerMatchesBatch({
          learner: user,
          effectiveAccess,
          batchInfo,
          packageByIdMap: pkgMeta.packageByIdMap,
          tier1CourseIds: pkgMeta.tier1CourseIds,
          tier2DistinctCourseIds: pkgMeta.tier2DistinctCourseIds,
          tier3DistinctCourseIds: pkgMeta.tier3DistinctCourseIds,
        })
      );

    const courseOk = !courseIdStr || effectiveAccess.allowedCourseIdSet.has(courseIdStr);
    const hasAccess = batchOk && courseOk;

    const isPromoTarget =
      !hasAccess &&
      !pkgSummary.holdsExactTier3 &&
      promoBatchInfos.some((promoBatch) =>
        learnerMatchesBatch({
          learner: user,
          effectiveAccess,
          batchInfo: promoBatch,
          packageByIdMap: pkgMeta.packageByIdMap,
          tier1CourseIds: pkgMeta.tier1CourseIds,
          tier2DistinctCourseIds: pkgMeta.tier2DistinctCourseIds,
          tier3DistinctCourseIds: pkgMeta.tier3DistinctCourseIds,
        })
      );

    accessMap.set(String(ev._id), {
      isRestricted: true,
      hasAccess,
      isPromoTarget,
      requiresUpgrade: !hasAccess,
      currentPackageName: pkgSummary.currentPackageName || '',
    });
  }

  return accessMap;
}

/**
 * Computes two strictly separated deduplicated learner groups for an Event:
 * - Group A (`learners`/`recipientIds`): Eligible event-access recipients (targetBatches ∩ courseId,
 *   or all active learners if neither batch nor course is set).
 * - Group B (`promoLearners`/`promoRecipientIds`): Admin-selected non-eligible batches who do NOT
 *   qualify for Group A and do NOT already hold Full LMS / alternative valid event access.
 *
 * Priority rule: if a learner belongs to Group A, they are excluded from Group B even if also in a promo batch.
 */
async function resolveEventRecipients({
  packageIds = [],
  targetBatches = [],
  packageId = null,
  targetBatch = '',
  courseId = null,
  promoPackageIds = [],
  promoBatches = [],
} = {}) {
  const [batchInfos, promoBatchInfos, courseInfo] = await Promise.all([
    resolveBatchSelections({ packageIds, targetBatches, packageId, targetBatch }),
    resolveBatchSelections({ packageIds: promoPackageIds, targetBatches: promoBatches }),
    resolveCourseSelection(courseId),
  ]);

  let audienceLabel = 'All eligible learners';
  const batchSummary = batchInfos.map((b) => b.name).join(', ');
  if (batchInfos.length > 0 && courseInfo) {
    audienceLabel = `${batchInfos.map((b) => b.name).join(' + ')} ∩ ${courseInfo.title}`;
  } else if (batchInfos.length > 0) {
    audienceLabel = batchSummary;
  } else if (courseInfo) {
    audienceLabel = courseInfo.title;
  }

  const promoAudienceLabel = promoBatchInfos.map((b) => b.name).join(', ');

  if (batchInfos.length === 0 && !courseInfo) {
    const activeLearners = await User.find({
      role: { $ne: 'admin' },
      status: { $nin: ['suspended', 'deleted'] },
    })
      .select('_id name email status fullAccess role')
      .lean();
    return {
      batchInfo: null,
      batchInfos: [],
      promoBatchInfos,
      promoAudienceLabel,
      courseInfo: null,
      audienceLabel,
      learners: activeLearners,
      recipientIds: activeLearners.map((u) => u._id),
      // Unrestricted events already include everyone in Group A, so zero learners are ineligible.
      promoLearners: [],
      promoRecipientIds: [],
    };
  }

  const ctx = await loadBulkEventTargetingContext();
  const targetCourseIdStr = courseInfo ? String(courseInfo._id) : null;
  const matchingLearners = [];
  const seenEligibleIds = new Set();

  for (const { learner, effectiveAccess } of ctx.learnerStates) {
    const sid = String(learner._id);
    if (seenEligibleIds.has(sid)) continue;

    if (batchInfos.length > 0) {
      const inAnySelectedBatch = batchInfos.some((batchInfo) =>
        learnerMatchesBatch({
          learner,
          effectiveAccess,
          batchInfo,
          packageByIdMap: ctx.packageByIdMap,
          tier1CourseIds: ctx.tier1CourseIds,
          tier2DistinctCourseIds: ctx.tier2DistinctCourseIds,
          tier3DistinctCourseIds: ctx.tier3DistinctCourseIds,
        })
      );
      if (!inAnySelectedBatch) continue;
    }

    if (targetCourseIdStr && !effectiveAccess.allowedCourseIdSet.has(targetCourseIdStr)) {
      continue;
    }

    seenEligibleIds.add(sid);
    matchingLearners.push(learner);
  }

  const promoLearners = [];
  const seenPromoIds = new Set();

  if (promoBatchInfos.length > 0) {
    for (const { learner, effectiveAccess } of ctx.learnerStates) {
      const sid = String(learner._id);
      // Group A eligibility always takes priority: never send an upgrade prompt to an eligible learner.
      if (seenEligibleIds.has(sid) || seenPromoIds.has(sid)) continue;

      const summary = summarizeLearnerPackage(learner, effectiveAccess);
      // Never mark a Full LMS / fullAccess holder as ineligible for a learning event upgrade.
      if (summary.holdsExactTier3) continue;

      const inSelectedPromoBatch = promoBatchInfos.some((promoBatch) =>
        learnerMatchesBatch({
          learner,
          effectiveAccess,
          batchInfo: promoBatch,
          packageByIdMap: ctx.packageByIdMap,
          tier1CourseIds: ctx.tier1CourseIds,
          tier2DistinctCourseIds: ctx.tier2DistinctCourseIds,
          tier3DistinctCourseIds: ctx.tier3DistinctCourseIds,
        })
      );
      if (!inSelectedPromoBatch) continue;

      seenPromoIds.add(sid);
      promoLearners.push({
        ...learner,
        currentPackageName: summary.currentPackageName || promoBatchInfos[0]?.name || '',
      });
    }
  }

  return {
    batchInfo: batchInfos.length === 1 ? batchInfos[0] : null,
    batchInfos,
    promoBatchInfos,
    promoAudienceLabel,
    courseInfo,
    audienceLabel,
    learners: matchingLearners,
    recipientIds: matchingLearners.map((u) => u._id),
    promoLearners,
    promoRecipientIds: promoLearners.map((u) => u._id),
  };
}

/**
 * Returns the existing database-configured batches/packages for the Event form dropdown
 * alongside summary course mappings and eligible learner counts (computed in one bulk pass).
 */
async function listEventAudiences() {
  const ctx = await loadBulkEventTargetingContext();
  const batches = [];

  for (const pkg of ctx.allPackages) {
    const resolvedCourses = ctx.packageCoursesMap.get(String(pkg._id)) || [];
    const batchInfo = {
      packageId: pkg._id,
      identifier: pkg.identifier,
      name: pkg.name,
      tier: pkg.tier,
      isFullAccess: Boolean(pkg.isFullAccess),
      courses: resolvedCourses,
    };

    let eligibleLearnerCount = 0;
    for (const { learner, effectiveAccess } of ctx.learnerStates) {
      if (
        learnerMatchesBatch({
          learner,
          effectiveAccess,
          batchInfo,
          packageByIdMap: ctx.packageByIdMap,
          tier1CourseIds: ctx.tier1CourseIds,
          tier2DistinctCourseIds: ctx.tier2DistinctCourseIds,
          tier3DistinctCourseIds: ctx.tier3DistinctCourseIds,
        })
      ) {
        eligibleLearnerCount += 1;
      }
    }

    batches.push({
      _id: pkg._id,
      identifier: pkg.identifier,
      tier: pkg.tier,
      name: pkg.name,
      description: pkg.description || '',
      isFullAccess: Boolean(pkg.isFullAccess),
      courses: resolvedCourses.map((c) => ({ _id: c._id, title: c.title, slug: c.slug })),
      eligibleLearnerCount,
    });
  }

  return {
    batches,
    defaultLabel: 'All eligible learners',
  };
}

module.exports = {
  resolveBatchSelection,
  resolveBatchSelections,
  resolveCourseSelection,
  resolveEventRecipients,
  evaluateUserEventsAccess,
  listEventAudiences,
};
