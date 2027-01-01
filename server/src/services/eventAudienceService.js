const mongoose = require('mongoose');
const User = require('../models/User');
const Course = require('../models/Course');
const Package = require('../models/Package');
const DeviceActivation = require('../models/DeviceActivation');
const UserEntitlement = require('../models/UserEntitlement');
const CourseAccess = require('../models/CourseAccess');
const Enrollment = require('../models/Enrollment');
const ExternalPaymentVerification = require('../models/ExternalPaymentVerification');
const PaymentInstallment = require('../models/PaymentInstallment');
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
 * Resolves a package tier / identifier / packageId string to a DB Package identifier.
 */
function resolvePackageIdentifierFromRef({ packageId, packageIdentifier, packageTier, pinCategory }, pkgMeta) {
  const allPackages = pkgMeta?.allPackages || [];
  const packageByIdMap = pkgMeta?.packageByIdMap || new Map();

  if (packageId) {
    const pkg = packageByIdMap.get(String(packageId));
    if (pkg?.identifier) return String(pkg.identifier).toLowerCase();
  }

  if (packageIdentifier) {
    const lower = String(packageIdentifier).trim().toLowerCase();
    const byIdent = allPackages.find((p) => String(p.identifier || '').toLowerCase() === lower);
    if (byIdent?.identifier) return String(byIdent.identifier).toLowerCase();
    const cat = resolveCategoryByInput(lower);
    if (cat?.packageIdentifier) return cat.packageIdentifier;
  }

  if (packageTier) {
    const t = String(packageTier).toLowerCase();
    const targetTierNum = t === 'full_lms' ? 3 : t === 'partial_lms' ? 2 : t === 'basic_lms' ? 1 : 0;
    if (targetTierNum > 0) {
      const byTier = allPackages.find((p) => Number(p.tier) === targetTierNum);
      if (byTier?.identifier) return String(byTier.identifier).toLowerCase();
    }
  }

  if (pinCategory) {
    const cat = resolveCategoryByInput(pinCategory);
    if (cat?.packageIdentifier) return cat.packageIdentifier;
  }

  return '';
}

/**
 * Summarises a learner's highest active LMS package entitlement and flags whether
 * they hold Full LMS / unrestricted access via verified, live records.
 */
function summarizeLearnerPackage(learner, effectiveAccess, pkgMeta = null) {
  const pinAct = effectiveAccess?.pinState?.isActive ? effectiveAccess.pinState.activation : null;
  const pinPkgId = String(pinAct?.packageIdentifier || '').toLowerCase();
  const pinCategory = String(pinAct?.pinCategory || '').toUpperCase();
  const now = new Date();
  const liveEntitlements = (effectiveAccess?.activeEntitlements || effectiveAccess?.couponEntitlements || []).filter(
    (e) => e.status === 'active' && (!e.expiresAt || new Date(e.expiresAt) > now)
  );

  const fullAccessPkgIdentifiers = new Set(
    (pkgMeta?.allPackages || []).filter((p) => p.isFullAccess).map((p) => String(p.identifier || '').toLowerCase())
  );

  const holdsExactTier3 = Boolean(
    effectiveAccess?.hasFullCourseAccess ||
      learner?.fullAccess ||
      fullAccessPkgIdentifiers.has(pinPkgId) ||
      pinPkgId === 'full-lms' ||
      pinCategory === 'C' ||
      liveEntitlements.some(
        (e) =>
          e.packageIdentifier === 'full-lms' ||
          e.packageTier === 'full_lms' ||
          fullAccessPkgIdentifiers.has(String(e.packageIdentifier || '').toLowerCase())
      )
  );
  const holdsExactTier2 =
    pinPkgId === 'advanced-skills' ||
    pinCategory === 'A' ||
    liveEntitlements.some((e) => e.packageIdentifier === 'advanced-skills' || e.packageTier === 'partial_lms');
  const holdsExactTier1 =
    pinPkgId === 'core-skills' ||
    pinCategory === 'B' ||
    liveEntitlements.some((e) => e.packageIdentifier === 'core-skills' || e.packageTier === 'basic_lms');

  const nameForTier = (tierNum, fallback) => {
    const match = (pkgMeta?.allPackages || []).find((p) => Number(p.tier) === tierNum);
    return match?.name || fallback;
  };

  let currentPackageName = '';
  if (holdsExactTier3) currentPackageName = nameForTier(3, 'Full LMS Package – Tier 3');
  else if (holdsExactTier2) currentPackageName = nameForTier(2, 'Advanced Skills Package – Tier 2');
  else if (holdsExactTier1) currentPackageName = nameForTier(1, 'Core Skills Package – Tier 1');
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
  const hasTier3Course = Array.from(tier3DistinctCourseIds || []).some((cid) => allowedSet.has(cid));
  const hasTier2DistinctCourse = Array.from(tier2DistinctCourseIds || []).some((cid) => allowedSet.has(cid));
  const hasTier1Course = Array.from(tier1CourseIds || []).some((cid) => allowedSet.has(cid));

  if (pkgIdentifier === 'full-lms' || pkgTier === 3 || batchInfo.isFullAccess) {
    return holdsExactTier3 || hasTier3Course;
  }

  if (pkgIdentifier === 'advanced-skills' || pkgTier === 2) {
    return holdsExactTier2 || (!holdsExactTier3 && !hasTier3Course && hasTier2DistinctCourse);
  }

  if (pkgIdentifier === 'core-skills' || pkgTier === 1) {
    return (
      holdsExactTier1 ||
      (!holdsExactTier2 && !holdsExactTier3 && !hasTier2DistinctCourse && !hasTier3Course && hasTier1Course)
    );
  }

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
  studentEnts = [],
  studentGrants = [],
  studentEnrs = [],
  pkgMeta,
  publishedCourses = [],
  now = new Date(),
}) {
  const { allPackages, packageByIdMap, packageCoursesMap, tier1Pkg, tier2Pkg, tier3Pkg } = pkgMeta;
  const suspendedCourseIdSet = new Set();
  for (const g of studentGrants) {
    if (g.suspended && g.courseId) suspendedCourseIdSet.add(String(g.courseId));
  }

  const activeEnts = studentEnts.filter(
    (ent) => ent.status === 'active' && (!ent.expiresAt || new Date(ent.expiresAt) > now)
  );
  const completedEnrs = studentEnrs.filter((enr) => enr.status === 'completed');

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

  for (const ent of activeEnts) {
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

  for (const enr of completedEnrs) {
    if (!enr.courseId) continue;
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
    activeEntitlements: activeEnts,
    couponEntitlements: activeEnts.filter((e) => e.source === 'coupon'),
  };
}

/**
 * Evaluates a learner's complete individual enrollment, payment, and access status
 * across packages, activations, entitlements, installments, and external payments.
 */
function buildLearnerAccessHealth({
  learner,
  act = null,
  studentEnts = [],
  studentGrants = [],
  studentEnrs = [],
  studentExternals = [],
  studentInstallments = [],
  pkgMeta,
  publishedCourses = [],
  now = new Date(),
}) {
  const effectiveAccess = assembleEffectiveAccess({
    learner,
    act,
    studentEnts,
    studentGrants,
    studentEnrs,
    pkgMeta,
    publishedCourses,
    now,
  });

  const summary = summarizeLearnerPackage(learner, effectiveAccess, pkgMeta);
  const completedEnrs = studentEnrs.filter((e) => e.status === 'completed');
  const liveCourseGrants = studentGrants.filter(
    (g) =>
      !g.suspended &&
      entitlementService.isLiveGrant(g, now) &&
      (g.source !== 'package' || effectiveAccess.pinState.isActive) &&
      g.source !== 'coupon'
  );

  const hasAdminFullAccess = Boolean(learner?.fullAccess);
  const hasAnyActiveAccess = Boolean(
    hasAdminFullAccess ||
      effectiveAccess.pinState.isActive ||
      effectiveAccess.activeEntitlements.length > 0 ||
      completedEnrs.length > 0 ||
      liveCourseGrants.length > 0 ||
      effectiveAccess.allowedCourseIdSet.size > 0
  );

  const hasVerifiedCompletedPackage =
    completedEnrs.length > 0 ||
    effectiveAccess.activeEntitlements.length > 0 ||
    hasAdminFullAccess;

  // Check unpaid/incomplete payment or activation blockers
  const hasPendingPinPayment =
    Boolean(
      act &&
        (act.paymentStatus === 'pending' ||
          (!act.isActivated && ['payment_pending', 'not_activated', 'expired', 'revoked'].includes(act.status)))
    ) && !hasVerifiedCompletedPackage;

  const hasPendingInstallment =
    !hasAdminFullAccess &&
    studentInstallments.some(
      (inst) => ['pending', 'partial'].includes(inst.status) && Number(inst.amount || 0) > Number(inst.paidAmount || 0)
    );

  const hasVerifiedFullEntitlement =
    hasAdminFullAccess ||
    effectiveAccess.activeEntitlements.some((e) => e.packageTier === 'full_lms' || e.packageIdentifier === 'full-lms');

  const unresolvedExternalBalance =
    !hasVerifiedFullEntitlement &&
    studentExternals.some(
      (ext) =>
        ext.status === 'verified' &&
        Number(ext.outstandingAmount || 0) > 0 &&
        !completedEnrs.some(
          (ce) =>
            Number(ce.amount || 0) > 0 &&
            new Date(ce.confirmedAt || ce.createdAt || 0) > new Date(ext.verifiedAt || ext.paymentDate || 0)
        )
    );

  const onlyPendingExternal =
    !hasAnyActiveAccess && studentExternals.some((ext) => ext.status === 'pending_verification');

  const hasPaymentBlock = Boolean(
    hasPendingPinPayment || hasPendingInstallment || unresolvedExternalBalance || onlyPendingExternal
  );
  const hasVerifiedPaidAccess = Boolean(hasAnyActiveAccess && !hasPaymentBlock);

  const activeBatchIdentifiers = new Set();
  const assignedBatchIdentifiers = new Set();

  for (const pkg of pkgMeta.allPackages || []) {
    const batchInfo = {
      packageId: pkg._id,
      identifier: pkg.identifier,
      name: pkg.name,
      tier: pkg.tier,
      isFullAccess: Boolean(pkg.isFullAccess),
      courses: pkgMeta.packageCoursesMap.get(String(pkg._id)) || [],
    };
    if (
      hasVerifiedPaidAccess &&
      learnerMatchesBatch({
        learner,
        effectiveAccess,
        batchInfo,
        packageByIdMap: pkgMeta.packageByIdMap,
        tier1CourseIds: pkgMeta.tier1CourseIds,
        tier2DistinctCourseIds: pkgMeta.tier2DistinctCourseIds,
        tier3DistinctCourseIds: pkgMeta.tier3DistinctCourseIds,
      })
    ) {
      const ident = String(pkg.identifier).toLowerCase();
      activeBatchIdentifiers.add(ident);
      assignedBatchIdentifiers.add(ident);
    }
  }

  // Record assigned/pending batches so non-eligible or unpaid members of a batch can still be classified accurately.
  if (act) {
    const ident = resolvePackageIdentifierFromRef(
      {
        packageId: act.packageId,
        packageIdentifier: act.packageIdentifier,
        pinCategory: act.pinCategory,
      },
      pkgMeta
    );
    if (ident) assignedBatchIdentifiers.add(ident);
  }
  for (const ent of studentEnts) {
    const ident = resolvePackageIdentifierFromRef(
      {
        packageId: ent.packageId,
        packageIdentifier: ent.packageIdentifier,
        packageTier: ent.packageTier,
      },
      pkgMeta
    );
    if (ident) assignedBatchIdentifiers.add(ident);
  }
  for (const enr of studentEnrs) {
    const ident = resolvePackageIdentifierFromRef(
      {
        packageId: enr.packageId,
        packageIdentifier: enr.packageIdentifier,
        packageTier: enr.programSnapshot?.couponTier,
      },
      pkgMeta
    );
    if (ident) assignedBatchIdentifiers.add(ident);
  }
  for (const ext of studentExternals) {
    const ident = resolvePackageIdentifierFromRef({ packageTier: ext.couponTier }, pkgMeta);
    if (ident) assignedBatchIdentifiers.add(ident);
  }

  const fullAccessPkgList = (pkgMeta.allPackages || []).filter((p) => p.isFullAccess);
  const hasFullAccessTier = Boolean(
    hasVerifiedPaidAccess &&
      (summary.holdsExactTier3 ||
        fullAccessPkgList.some((p) => activeBatchIdentifiers.has(String(p.identifier).toLowerCase())))
  );

  // Derive accurate display package/tier, enrollment, and payment statuses from DB records
  let packageName = summary.currentPackageName || '';
  if (!packageName && assignedBatchIdentifiers.size > 0) {
    const sortedAssigned = (pkgMeta.allPackages || [])
      .filter((p) => assignedBatchIdentifiers.has(String(p.identifier).toLowerCase()))
      .sort((a, b) => Number(b.tier || 0) - Number(a.tier || 0));
    if (sortedAssigned[0]?.name) packageName = sortedAssigned[0].name;
  }
  if (!packageName && (completedEnrs.length > 0 || liveCourseGrants.length > 0)) {
    packageName = 'Individual Course Access';
  }
  if (!packageName) {
    packageName = 'No Package Assigned';
  }

  const liveEntitlements = effectiveAccess.activeEntitlements || [];
  let enrollmentStatus = 'Not Enrolled';
  if (hasVerifiedPaidAccess && hasAdminFullAccess) {
    enrollmentStatus = 'Enrolled (Full Access)';
  } else if (hasVerifiedPaidAccess) {
    enrollmentStatus = 'Enrolled (Active)';
  } else if (act && act.paymentStatus === 'verified' && !act.isActivated) {
    enrollmentStatus = 'Awaiting Activation';
  } else if (
    hasPendingPinPayment ||
    onlyPendingExternal ||
    studentEnrs.some((e) => e.status === 'pending')
  ) {
    enrollmentStatus = 'Pending Activation / Payment';
  } else if (
    (act && ['expired', 'revoked'].includes(act.status)) ||
    studentEnts.some((e) => ['expired', 'revoked'].includes(e.status))
  ) {
    enrollmentStatus = 'Expired / Revoked';
  }

  let paymentStatus = 'Not Paid';
  if (hasPendingInstallment || unresolvedExternalBalance) {
    paymentStatus = 'Partial / Balance Due';
  } else if (
    act?.paymentStatus === 'verified' ||
    completedEnrs.some((e) => Number(e.amount || 0) > 0) ||
    liveEntitlements.some((e) => ['payment', 'coupon', 'pin'].includes(e.source)) ||
    studentExternals.some((x) => x.status === 'verified' && Number(x.outstandingAmount || 0) <= 0)
  ) {
    paymentStatus = 'Verified';
  } else if (hasAdminFullAccess || completedEnrs.length > 0 || liveCourseGrants.length > 0) {
    paymentStatus = 'Verified / Authorized';
  } else if (
    act?.paymentStatus === 'pending' ||
    onlyPendingExternal ||
    studentEnrs.some((e) => e.status === 'pending')
  ) {
    paymentStatus = 'Pending';
  } else if (studentEnrs.some((e) => e.status === 'failed' || e.status === 'refunded')) {
    paymentStatus = 'Failed / Refunded';
  }

  return {
    learner,
    act,
    studentEnts,
    effectiveAccess,
    summary,
    hasAnyActiveAccess,
    hasVerifiedPaidAccess,
    hasFullAccessTier,
    hasPaymentBlock,
    hasPendingPinPayment,
    hasPendingInstallment,
    unresolvedExternalBalance,
    onlyPendingExternal,
    activeBatchIdentifiers,
    assignedBatchIdentifiers,
    currentPackageName: summary.currentPackageName || '',
    packageName,
    enrollmentStatus,
    paymentStatus,
  };
}

/**
 * Single canonical classifier deciding whether an individual learner belongs to:
 * - 'eligible' (Group A: receives event announcement & authorized meeting link)
 * - 'upgrade'  (Group B: receives access-upgrade email ONLY, never event announcement or meeting link)
 * - 'none'     (neither notified nor exposed)
 *
 * Guarantees strict mutual exclusion: Group A ∩ Group B = ∅ and returns exact
 * database-derived access status / ineligibility reason.
 */
function classifyLearnerForEvent({
  health,
  batchInfos = [],
  promoBatchInfos = [],
  courseIdStr = null,
  courseTitle = '',
}) {
  const hasExplicitBatches = batchInfos.length > 0;
  const hasPromoBatches = promoBatchInfos.length > 0;
  const isRestricted = hasExplicitBatches || Boolean(courseIdStr) || hasPromoBatches;

  if (!isRestricted) {
    return {
      group: 'eligible',
      isRestricted: false,
      hasAccess: true,
      isPromoTarget: false,
      accessStatus: 'Eligible · Open Event',
      ineligibilityReason: '',
    };
  }

  const courseOk =
    !courseIdStr ||
    (health.hasVerifiedPaidAccess && health.effectiveAccess.allowedCourseIdSet.has(String(courseIdStr)));

  const inPromoBatch = promoBatchInfos.some((pb) => {
    const ident = String(pb.identifier || '').toLowerCase();
    return health.activeBatchIdentifiers.has(ident) || health.assignedBatchIdentifiers.has(ident);
  });

  let isEligible = false;

  if (hasExplicitBatches) {
    const matchesTargetBatch =
      health.hasVerifiedPaidAccess &&
      batchInfos.some((b) => {
        const ident = String(b.identifier || '').toLowerCase();
        return health.activeBatchIdentifiers.has(ident) || (Boolean(b.isFullAccess) && health.hasFullAccessTier);
      });
    isEligible = matchesTargetBatch && courseOk;
  } else {
    if (hasPromoBatches) {
      if (health.hasVerifiedPaidAccess && courseOk) {
        if (!inPromoBatch) {
          isEligible = true;
        } else {
          isEligible = Boolean(health.hasFullAccessTier);
        }
      }
    } else {
      isEligible = Boolean(health.hasVerifiedPaidAccess && courseOk);
    }
  }

  if (isEligible) {
    const accessStatus = hasExplicitBatches
      ? 'Eligible · Authorized Batch Access'
      : health.hasFullAccessTier
        ? 'Eligible · Full LMS Access'
        : 'Eligible · Active Verified Access';
    return {
      group: 'eligible',
      isRestricted: true,
      hasAccess: true,
      isPromoTarget: false,
      accessStatus,
      ineligibilityReason: '',
    };
  }

  let ineligibilityReason = '';
  const pkgLabel = health.packageName || 'Current package';
  if (health.hasPendingInstallment || health.unresolvedExternalBalance) {
    ineligibilityReason = 'Package payment incomplete — outstanding balance or pending installment remaining';
  } else if (health.onlyPendingExternal) {
    ineligibilityReason = 'External payment verification pending';
  } else if (health.act?.paymentStatus === 'pending') {
    ineligibilityReason = 'Payment status pending verification';
  } else if (health.act && health.act.paymentStatus === 'verified' && !health.act.isActivated) {
    ineligibilityReason = 'Account activation incomplete (PIN / package not yet activated)';
  } else if (
    (health.act && ['expired', 'revoked'].includes(health.act.status)) ||
    (!health.hasAnyActiveAccess && (health.studentEnts || []).some((e) => ['expired', 'revoked'].includes(e.status)))
  ) {
    ineligibilityReason = 'LMS package access expired or revoked';
  } else if (!health.hasAnyActiveAccess) {
    ineligibilityReason = 'No active verified LMS package or course enrollment';
  } else if (courseIdStr && !courseOk) {
    ineligibilityReason = courseTitle
      ? `Missing active enrollment in required course (${courseTitle})`
      : 'Missing required course enrollment';
  } else if (hasExplicitBatches) {
    const targetNames = batchInfos.map((b) => b.name).join(', ');
    ineligibilityReason = `${pkgLabel} is not included in eligible event batches (${targetNames})`;
  } else {
    ineligibilityReason = `${pkgLabel} requires upgrade to Full LMS / eligible tier`;
  }

  if (hasPromoBatches && inPromoBatch) {
    return {
      group: 'upgrade',
      isRestricted: true,
      hasAccess: false,
      isPromoTarget: true,
      accessStatus: 'Non-Eligible · Upgrade Required',
      ineligibilityReason,
    };
  }

  return {
    group: 'none',
    isRestricted: true,
    hasAccess: false,
    isPromoTarget: false,
    accessStatus: 'Not Targeted',
    ineligibilityReason,
  };
}

/**
 * Loads all active learners, packages, courses, entitlements, and payment records in bulk
 * queries so audience listing, preview counts, and event notifications complete in a single pass.
 */
async function loadBulkEventTargetingContext() {
  const now = new Date();
  const [
    pkgMeta,
    activeLearners,
    publishedCourses,
    activations,
    entitlements,
    grants,
    enrollments,
    externals,
    installments,
  ] = await Promise.all([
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
    UserEntitlement.find({})
      .select('studentId status source packageTier packageIdentifier packageName packageId couponCode courseIds expiresAt')
      .lean(),
    CourseAccess.find({}).select('studentId courseId active suspended source expiresAt').lean(),
    Enrollment.find({})
      .select('studentId courseId packageId packageIdentifier packageName status amount paidAmount confirmedAt createdAt programSnapshot.couponTier')
      .lean(),
    ExternalPaymentVerification.find({})
      .select('studentId studentEmail status couponTier outstandingAmount isUpgradePayment verifiedAt paymentDate')
      .lean(),
    PaymentInstallment.find({ status: { $in: ['pending', 'partial'] } })
      .select('studentId enrollmentId status amount paidAmount')
      .lean(),
  ]);

  const activationByStudent = new Map();
  const activationByEmail = new Map();
  for (const act of activations) {
    if (act.studentId) activationByStudent.set(String(act.studentId), act);
    if (act.email) activationByEmail.set(String(act.email).trim().toLowerCase(), act);
  }

  const pushBySid = (map, items, sidFn) => {
    for (const item of items) {
      const sid = String(sidFn(item) || '');
      if (!sid) continue;
      if (!map.has(sid)) map.set(sid, []);
      map.get(sid).push(item);
    }
  };

  const entitlementsByStudent = new Map();
  pushBySid(entitlementsByStudent, entitlements, (e) => e.studentId);

  const grantsByStudent = new Map();
  pushBySid(grantsByStudent, grants, (g) => g.studentId);

  const enrollmentsByStudent = new Map();
  pushBySid(enrollmentsByStudent, enrollments, (e) => e.studentId);

  const externalsByStudent = new Map();
  pushBySid(externalsByStudent, externals, (x) => x.studentId);

  const installmentsByStudent = new Map();
  pushBySid(installmentsByStudent, installments, (i) => i.studentId);

  const learnerStates = activeLearners.map((learner) => {
    const sid = String(learner._id);
    const emailKey = String(learner.email || '').trim().toLowerCase();
    const act = activationByStudent.get(sid) || (emailKey ? activationByEmail.get(emailKey) : null) || null;
    const health = buildLearnerAccessHealth({
      learner,
      act,
      studentEnts: entitlementsByStudent.get(sid) || [],
      studentGrants: grantsByStudent.get(sid) || [],
      studentEnrs: enrollmentsByStudent.get(sid) || [],
      studentExternals: externalsByStudent.get(sid) || [],
      studentInstallments: installmentsByStudent.get(sid) || [],
      pkgMeta,
      publishedCourses,
      now,
    });

    const learnerCourseIdSet = new Set();
    for (const cid of health.effectiveAccess?.allowedCourseIdSet || []) {
      learnerCourseIdSet.add(String(cid));
    }
    for (const enr of enrollmentsByStudent.get(sid) || []) {
      if (enr.courseId) learnerCourseIdSet.add(String(enr.courseId));
    }
    for (const grant of grantsByStudent.get(sid) || []) {
      if (grant.courseId && grant.active !== false && !grant.suspended) {
        learnerCourseIdSet.add(String(grant.courseId));
      }
    }

    return {
      learner,
      effectiveAccess: health.effectiveAccess,
      health,
      learnerCourseIdSet,
    };
  });

  return {
    ...pkgMeta,
    publishedCourses,
    activeLearners,
    learnerStates,
  };
}

/**
 * Resolves the effective Section A audience mode without silently turning
 * an explicit 'none' (manual-only) event into an open 'all' event.
 */
function normalizeEffectiveAudienceMode({ audienceMode, batchInfos = [], courseInfo = null, hasCourseId = false } = {}) {
  const raw = String(audienceMode || '').trim().toLowerCase();
  if (raw === 'none') return 'none';
  if (batchInfos.length > 0 || Boolean(courseInfo) || Boolean(hasCourseId)) return 'batches';
  return 'all';
}

/**
 * Normalizes Event.manuallyApprovedLearners (or raw studentId arrays) into a Map keyed by studentId string.
 */
function getActiveManualApprovalMap(manuallyApprovedLearners = []) {
  const map = new Map();
  if (!Array.isArray(manuallyApprovedLearners)) return map;
  for (const entry of manuallyApprovedLearners) {
    if (!entry) continue;
    const isObject =
      typeof entry === 'object' &&
      !(entry instanceof mongoose.Types.ObjectId) &&
      typeof entry.toHexString !== 'function' &&
      ('studentId' in entry || !mongoose.isValidObjectId(entry));
    const rawId = isObject ? (entry.studentId?._id || entry.studentId || entry._id || entry.id) : entry;
    const sid = String(rawId || '').trim();
    if (!sid) continue;
    map.set(sid, {
      studentId: sid,
      approvedBy: isObject ? entry.approvedBy || null : null,
      approvedByName: isObject ? String(entry.approvedByName || '') : '',
      approvedByEmail: isObject ? String(entry.approvedByEmail || '') : '',
      approvedAt: isObject && entry.approvedAt ? entry.approvedAt : null,
      wasEligibleAtApproval: isObject ? Boolean(entry.wasEligibleAtApproval) : false,
    });
  }
  return map;
}

function extractManualApprovedStudentIds(manuallyApprovedLearners = []) {
  return Array.from(getActiveManualApprovalMap(manuallyApprovedLearners).keys());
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
 * Evaluates event access & non-eligible upgrade membership for a single caller (`req.user`)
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
    const hasPromo =
      (Array.isArray(ev.promoBatches) && ev.promoBatches.length > 0) ||
      (Array.isArray(ev.promoPackageIds) && ev.promoPackageIds.length > 0);
    const hasCourse = Boolean(ev.courseId);
    const isManualOnly = String(ev.audienceMode || '').toLowerCase() === 'none';
    const hasManualApprovals = Array.isArray(ev.manuallyApprovedLearners) && ev.manuallyApprovedLearners.length > 0;
    return hasBatch || hasPromo || hasCourse || isManualOnly || hasManualApprovals;
  });

  if (!hasAnyRestricted) {
    for (const ev of events) {
      accessMap.set(String(ev._id), {
        isRestricted: false,
        hasAccess: true,
        isPromoTarget: false,
        requiresUpgrade: false,
        isManuallyApproved: false,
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
        isManuallyApproved: false,
        currentPackageName: 'Admin',
      });
    }
    return accessMap;
  }

  const pkgMeta = await buildPackageTargetingMeta();
  let health = null;
  const userInactive = !user || ['suspended', 'deleted'].includes(user.status);

  if (!userInactive) {
    const now = new Date();
    const emailKey = String(user.email || '').trim().toLowerCase();
    const [publishedCourses, actById, actByEmail, studentEnts, studentGrants, studentEnrs, studentExternals, studentInstallments] =
      await Promise.all([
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
        UserEntitlement.find({ studentId: user._id })
          .select('studentId status source packageTier packageIdentifier packageName packageId couponCode courseIds expiresAt')
          .lean(),
        CourseAccess.find({ studentId: user._id }).select('studentId courseId active suspended source expiresAt').lean(),
        Enrollment.find({ studentId: user._id })
          .select('studentId courseId packageId packageIdentifier packageName status amount paidAmount confirmedAt createdAt programSnapshot.couponTier')
          .lean(),
        ExternalPaymentVerification.find({ studentId: user._id })
          .select('studentId status couponTier outstandingAmount isUpgradePayment verifiedAt paymentDate')
          .lean(),
        PaymentInstallment.find({ studentId: user._id, status: { $in: ['pending', 'partial'] } })
          .select('studentId enrollmentId status amount paidAmount')
          .lean(),
      ]);

    health = buildLearnerAccessHealth({
      learner: user,
      act: actById || actByEmail || null,
      studentEnts,
      studentGrants,
      studentEnrs,
      studentExternals,
      studentInstallments,
      pkgMeta,
      publishedCourses,
      now,
    });
  }

  const userIdStr = user?._id ? String(user._id) : '';

  for (const ev of events) {
    const batchInfos = resolveBatchInfosSyncFromEvent(ev, pkgMeta);
    const promoBatchInfos = resolvePromoBatchInfosSyncFromEvent(ev, pkgMeta);
    const courseIdStr = ev.courseId ? String(ev.courseId?._id || ev.courseId) : null;
    const manualMap = getActiveManualApprovalMap(ev.manuallyApprovedLearners);
    const manualEntry = userIdStr ? manualMap.get(userIdStr) || null : null;
    const effectiveMode = normalizeEffectiveAudienceMode({
      audienceMode: ev.audienceMode,
      batchInfos,
      hasCourseId: Boolean(courseIdStr),
    });
    const isRestricted =
      effectiveMode === 'none' ||
      batchInfos.length > 0 ||
      promoBatchInfos.length > 0 ||
      Boolean(courseIdStr) ||
      manualMap.size > 0;

    if (!isRestricted) {
      accessMap.set(String(ev._id), {
        isRestricted: false,
        hasAccess: true,
        isPromoTarget: false,
        requiresUpgrade: false,
        isManuallyApproved: false,
        currentPackageName: health?.currentPackageName || '',
      });
      continue;
    }

    if (userInactive || !health) {
      accessMap.set(String(ev._id), {
        isRestricted: true,
        hasAccess: false,
        isPromoTarget: false,
        requiresUpgrade: false,
        isManuallyApproved: false,
        currentPackageName: '',
      });
      continue;
    }

    // Event-scoped manual approval ALWAYS grants access to this event (even if non-eligible or audienceMode === 'none').
    if (manualEntry) {
      accessMap.set(String(ev._id), {
        isRestricted: true,
        hasAccess: true,
        isPromoTarget: false,
        requiresUpgrade: false,
        isManuallyApproved: true,
        approvedAt: manualEntry.approvedAt || null,
        approvedByName: manualEntry.approvedByName || '',
        currentPackageName: health.currentPackageName || '',
      });
      continue;
    }

    if (effectiveMode === 'none') {
      const inPromoBatch = promoBatchInfos.some((pb) => {
        const ident = String(pb.identifier || '').toLowerCase();
        return health.activeBatchIdentifiers.has(ident) || health.assignedBatchIdentifiers.has(ident);
      });
      accessMap.set(String(ev._id), {
        isRestricted: true,
        hasAccess: false,
        isPromoTarget: inPromoBatch,
        requiresUpgrade: true,
        isManuallyApproved: false,
        currentPackageName: health.currentPackageName || '',
      });
      continue;
    }

    const decision = classifyLearnerForEvent({
      health,
      batchInfos,
      promoBatchInfos,
      courseIdStr,
    });

    accessMap.set(String(ev._id), {
      isRestricted: decision.isRestricted,
      hasAccess: decision.hasAccess,
      isPromoTarget: decision.isPromoTarget,
      requiresUpgrade: !decision.hasAccess,
      isManuallyApproved: false,
      currentPackageName: health.currentPackageName || '',
    });
  }

  return accessMap;
}

/**
 * Computes two strictly separated deduplicated learner groups for an Event:
 * - Group A (`learners`/`recipientIds`): Eligible event-access recipients (Section A + Section C manual approvals).
 * - Group B (`promoLearners`/`promoRecipientIds`): Non-eligible students in selected
 *   Section B batches who must ONLY receive the Access Upgrade email, never the event announcement
 *   and NEVER if they are manually approved in Section C.
 *
 * Strictly prevents sending both templates or duplicate emails to the same user or email address.
 */
async function resolveEventRecipients({
  audienceMode = undefined,
  packageIds = [],
  targetBatches = [],
  packageId = null,
  targetBatch = '',
  courseId = null,
  promoPackageIds = [],
  promoBatches = [],
  manuallyApprovedLearners = [],
} = {}) {
  const isExplicitNone = String(audienceMode || '').trim().toLowerCase() === 'none';

  const [batchInfos, promoBatchInfos, courseInfo] = await Promise.all([
    isExplicitNone
      ? Promise.resolve([])
      : resolveBatchSelections({ packageIds, targetBatches, packageId, targetBatch }),
    resolveBatchSelections({ packageIds: promoPackageIds, targetBatches: promoBatches }),
    isExplicitNone ? Promise.resolve(null) : resolveCourseSelection(courseId),
  ]);

  const effectiveMode = normalizeEffectiveAudienceMode({
    audienceMode,
    batchInfos,
    courseInfo,
  });
  const manualApprovalMap = getActiveManualApprovalMap(manuallyApprovedLearners);

  let audienceLabel = 'All eligible learners';
  const batchSummary = batchInfos.map((b) => b.name).join(', ');
  if (effectiveMode === 'none') {
    audienceLabel =
      manualApprovalMap.size > 0
        ? `Manual selection (${manualApprovalMap.size} learner${manualApprovalMap.size === 1 ? '' : 's'})`
        : 'None (no batch audience)';
  } else if (batchInfos.length > 0 && courseInfo) {
    audienceLabel = `${batchInfos.map((b) => b.name).join(' + ')} ∩ ${courseInfo.title}`;
  } else if (batchInfos.length > 0) {
    audienceLabel = batchSummary;
  } else if (courseInfo) {
    audienceLabel = courseInfo.title;
  } else if (promoBatchInfos.length > 0) {
    audienceLabel = 'All eligible learners (verified access)';
  }

  const promoAudienceLabel = promoBatchInfos.map((b) => b.name).join(', ');
  const ctx = await loadBulkEventTargetingContext();
  const targetCourseIdStr = courseInfo ? String(courseInfo._id) : null;
  const targetCourseTitle = courseInfo?.title || '';

  const formatStudentRecord = (learner, health, decision, manualEntry = null, selectionSource = 'batch') => ({
    ...learner,
    studentId: String(learner._id),
    name: learner.name || '',
    email: learner.email || '',
    currentPackageName: health.currentPackageName || promoBatchInfos[0]?.name || '',
    packageName: health.packageName || 'No Package Assigned',
    enrollmentStatus: health.enrollmentStatus || 'Not Enrolled',
    paymentStatus: health.paymentStatus || 'Not Paid',
    accessStatus: decision.accessStatus || '',
    ineligibilityReason: decision.ineligibilityReason || '',
    isManuallyApproved: Boolean(manualEntry),
    approvedBy: manualEntry?.approvedBy || null,
    approvedByName: manualEntry?.approvedByName || '',
    approvedAt: manualEntry?.approvedAt || null,
    wasEligibleAtApproval: manualEntry ? Boolean(manualEntry.wasEligibleAtApproval) : false,
    selectionSource,
  });

  if (effectiveMode === 'all' && promoBatchInfos.length === 0 && manualApprovalMap.size === 0) {
    const seenOpenIds = new Set();
    const seenOpenEmails = new Set();
    const openLearners = [];
    for (const { learner, health } of ctx.learnerStates) {
      const sid = String(learner._id);
      const emailKey = String(learner.email || '').trim().toLowerCase();
      if (seenOpenIds.has(sid) || (emailKey && seenOpenEmails.has(emailKey))) continue;
      seenOpenIds.add(sid);
      if (emailKey) seenOpenEmails.add(emailKey);
      openLearners.push(
        formatStudentRecord(
          learner,
          health,
          { accessStatus: 'Eligible · Open Event', ineligibilityReason: '' },
          null,
          'batch'
        )
      );
    }
    return {
      audienceMode: effectiveMode,
      batchInfo: null,
      batchInfos: [],
      promoBatchInfos: [],
      promoAudienceLabel: '',
      courseInfo: null,
      audienceLabel,
      learners: openLearners,
      recipientIds: openLearners.map((u) => u._id),
      promoLearners: [],
      promoRecipientIds: [],
      eligibleByBatchCount: openLearners.length,
      manuallyApprovedCount: 0,
      manuallyApprovedOnlyCount: 0,
      upgradeNoticeCount: 0,
      totalUniqueRecipients: openLearners.length,
      overlapExcludedCount: 0,
    };
  }

  const matchingLearners = [];
  const promoLearners = [];
  const seenEligibleIds = new Set();
  const seenEligibleEmails = new Set();
  const seenPromoIds = new Set();
  const seenPromoEmails = new Set();
  const candidateUpgradeList = [];
  let overlapExcludedCount = 0;
  let eligibleByBatchCount = 0;
  let manuallyApprovedCount = 0;
  let manuallyApprovedOnlyCount = 0;

  for (const { learner, health } of ctx.learnerStates) {
    const sid = String(learner._id);
    const emailKey = String(learner.email || '').trim().toLowerCase();
    const manualEntry = manualApprovalMap.get(sid) || null;
    const inPromoBatch = promoBatchInfos.some((pb) => {
      const ident = String(pb.identifier || '').toLowerCase();
      return health.activeBatchIdentifiers.has(ident) || health.assignedBatchIdentifiers.has(ident);
    });

    let decision;
    if (effectiveMode === 'none') {
      decision = {
        group: inPromoBatch ? 'upgrade' : 'none',
        isRestricted: true,
        hasAccess: false,
        isPromoTarget: inPromoBatch,
        accessStatus: inPromoBatch ? 'Non-Eligible · Upgrade Required' : 'Not Targeted',
        ineligibilityReason: 'No batch audience selected for this event (manual selection only)',
      };
    } else {
      decision = classifyLearnerForEvent({
        health,
        batchInfos,
        promoBatchInfos,
        courseIdStr: targetCourseIdStr,
        courseTitle: targetCourseTitle,
      });
    }

    const isEligibleByRule = decision.group === 'eligible';

    if (isEligibleByRule || manualEntry) {
      if (isEligibleByRule) eligibleByBatchCount += 1;
      if (manualEntry) {
        manuallyApprovedCount += 1;
        if (!isEligibleByRule) {
          manuallyApprovedOnlyCount += 1;
          if (inPromoBatch) overlapExcludedCount += 1;
        }
      }

      if (!seenEligibleIds.has(sid) && !(emailKey && seenEligibleEmails.has(emailKey))) {
        seenEligibleIds.add(sid);
        if (emailKey) seenEligibleEmails.add(emailKey);
        const selectionSource =
          isEligibleByRule && manualEntry ? 'batch_and_manual' : manualEntry ? 'manual' : 'batch';
        const effectiveDecision = manualEntry
          ? {
              ...decision,
              group: 'eligible',
              hasAccess: true,
              isPromoTarget: false,
              accessStatus: isEligibleByRule
                ? `${decision.accessStatus} · Manually Approved`
                : 'Eligible · Manually Approved',
              ineligibilityReason: '',
            }
          : decision;
        matchingLearners.push(
          formatStudentRecord(learner, health, effectiveDecision, manualEntry, selectionSource)
        );
      }
    } else if (decision.group === 'upgrade') {
      candidateUpgradeList.push(formatStudentRecord(learner, health, decision, null, 'upgrade'));
    }
  }

  for (const learner of candidateUpgradeList) {
    const sid = String(learner._id);
    const emailKey = String(learner.email || '').trim().toLowerCase();
    if (seenEligibleIds.has(sid) || (emailKey && seenEligibleEmails.has(emailKey))) {
      overlapExcludedCount += 1;
      continue;
    }
    if (seenPromoIds.has(sid) || (emailKey && seenPromoEmails.has(emailKey))) continue;
    seenPromoIds.add(sid);
    if (emailKey) seenPromoEmails.add(emailKey);
    promoLearners.push(learner);
  }

  const totalUniqueRecipients = matchingLearners.length + promoLearners.length;

  return {
    audienceMode: effectiveMode,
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
    eligibleByBatchCount,
    manuallyApprovedCount,
    manuallyApprovedOnlyCount,
    upgradeNoticeCount: promoLearners.length,
    totalUniqueRecipients,
    overlapExcludedCount,
  };
}

/**
 * Lists all active learners with live Eligible / Non-eligible badges, batch/package,
 * payment status, access status, and manual approval state for Section C selection.
 */
async function listManualSelectionLearners({
  audienceMode = undefined,
  packageIds = [],
  targetBatches = [],
  packageId = null,
  targetBatch = '',
  courseId = null,
  promoPackageIds = [],
  promoBatches = [],
  manuallyApprovedLearners = [],
  eligibilityTab = 'all',
  search = '',
  batchFilter = '',
  courseFilter = '',
  page = 1,
  pageSize = 20,
} = {}) {
  const isExplicitNone = String(audienceMode || '').trim().toLowerCase() === 'none';

  const [batchInfos, promoBatchInfos, courseInfo, ctx] = await Promise.all([
    isExplicitNone
      ? Promise.resolve([])
      : resolveBatchSelections({ packageIds, targetBatches, packageId, targetBatch }),
    resolveBatchSelections({ packageIds: promoPackageIds, targetBatches: promoBatches }),
    isExplicitNone ? Promise.resolve(null) : resolveCourseSelection(courseId),
    loadBulkEventTargetingContext(),
  ]);

  const effectiveMode = normalizeEffectiveAudienceMode({
    audienceMode,
    batchInfos,
    courseInfo,
  });
  const manualApprovalMap = getActiveManualApprovalMap(manuallyApprovedLearners);
  const targetCourseIdStr = courseInfo ? String(courseInfo._id) : null;
  const targetCourseTitle = courseInfo?.title || '';

  const allRows = ctx.learnerStates.map(({ learner, health, learnerCourseIdSet }) => {
    const sid = String(learner._id);
    const manualEntry = manualApprovalMap.get(sid) || null;

    let decision;
    if (effectiveMode === 'none') {
      decision = {
        group: 'none',
        isRestricted: true,
        hasAccess: false,
        isPromoTarget: false,
        accessStatus: health.hasVerifiedPaidAccess
          ? 'Active LMS Access (Not in Event)'
          : health.hasAnyActiveAccess
            ? 'Partial / Limited Access'
            : 'No Active Access',
        ineligibilityReason: 'Section A is set to None — requires manual approval to attend',
      };
    } else {
      decision = classifyLearnerForEvent({
        health,
        batchInfos,
        promoBatchInfos,
        courseIdStr: targetCourseIdStr,
        courseTitle: targetCourseTitle,
      });
    }

    const isEligible = Boolean(decision.hasAccess);
    const batchIdentifiers = Array.from(
      new Set([...(health.activeBatchIdentifiers || []), ...(health.assignedBatchIdentifiers || [])])
    );

    return {
      studentId: sid,
      name: learner.name || '',
      email: learner.email || '',
      packageName: health.packageName || 'No Package Assigned',
      batchIdentifiers,
      courseIds: Array.from(learnerCourseIdSet || []),
      enrollmentStatus: health.enrollmentStatus || 'Not Enrolled',
      paymentStatus: health.paymentStatus || 'Not Paid',
      accessStatus: decision.accessStatus || (isEligible ? 'Eligible' : 'Not Eligible'),
      eligible: isEligible,
      eligibilityLabel: isEligible ? 'Eligible' : 'Non-eligible',
      ineligibilityReason: decision.ineligibilityReason || '',
      isManuallyApproved: Boolean(manualEntry),
      approvedBy: manualEntry?.approvedBy || null,
      approvedByName: manualEntry?.approvedByName || '',
      approvedByEmail: manualEntry?.approvedByEmail || '',
      approvedAt: manualEntry?.approvedAt || null,
      wasEligibleAtApproval: manualEntry ? Boolean(manualEntry.wasEligibleAtApproval) : false,
    };
  });

  // Sort alphabetically by name then email
  allRows.sort((a, b) => {
    const na = String(a.name || a.email || '').toLowerCase();
    const nb = String(b.name || b.email || '').toLowerCase();
    return na.localeCompare(nb);
  });

  const q = String(search || '').trim().toLowerCase();
  const bFilter = String(batchFilter || '').trim().toLowerCase();
  const cFilter = String(courseFilter || '').trim();

  const baseFiltered = allRows.filter((row) => {
    if (q) {
      const hay = `${row.name} ${row.email}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (bFilter && bFilter !== 'all') {
      if (bFilter === '__none__') {
        if (row.batchIdentifiers.length > 0) return false;
      } else if (!row.batchIdentifiers.includes(bFilter)) {
        return false;
      }
    }
    if (cFilter && cFilter !== 'all') {
      if (!row.courseIds.includes(cFilter)) return false;
    }
    return true;
  });

  const counts = {
    all: baseFiltered.length,
    eligible: baseFiltered.filter((r) => r.eligible).length,
    nonEligible: baseFiltered.filter((r) => !r.eligible).length,
  };

  const tabKey = String(eligibilityTab || 'all').trim().toLowerCase();
  const tabFiltered = baseFiltered.filter((row) => {
    if (tabKey === 'eligible') return row.eligible;
    if (tabKey === 'non_eligible' || tabKey === 'non-eligible' || tabKey === 'noneligible') return !row.eligible;
    return true;
  });

  const safePageSize = Math.min(Math.max(Number(pageSize) || 20, 1), 100);
  const total = tabFiltered.length;
  const totalPages = Math.max(1, Math.ceil(total / safePageSize));
  const safePage = Math.min(Math.max(Number(page) || 1, 1), totalPages);
  const start = (safePage - 1) * safePageSize;
  const pagedLearners = tabFiltered.slice(start, start + safePageSize);

  return {
    audienceMode: effectiveMode,
    learners: pagedLearners,
    total,
    page: safePage,
    pageSize: safePageSize,
    totalPages,
    counts,
    filteredIds: tabFiltered.map((r) => r.studentId),
    filteredItems: tabFiltered.map((r) => ({
      studentId: r.studentId,
      name: r.name,
      email: r.email,
      packageName: r.packageName,
      eligible: r.eligible,
      isManuallyApproved: r.isManuallyApproved,
    })),
    filterOptions: {
      batches: ctx.allPackages.map((p) => ({
        identifier: p.identifier,
        name: p.name,
        tier: p.tier,
      })),
      courses: (ctx.publishedCourses || []).map((c) => ({
        _id: String(c._id),
        title: c.title,
      })),
    },
  };
}

/**
 * Returns the existing database-configured batches/packages for the Event form dropdowns
 * alongside summary course mappings and verified vs assigned learner counts.
 */
async function listEventAudiences() {
  const ctx = await loadBulkEventTargetingContext();
  const batches = [];

  for (const pkg of ctx.allPackages) {
    const ident = String(pkg.identifier).toLowerCase();
    const resolvedCourses = ctx.packageCoursesMap.get(String(pkg._id)) || [];

    let eligibleLearnerCount = 0;
    let totalAssignedCount = 0;

    for (const { health } of ctx.learnerStates) {
      if (health.activeBatchIdentifiers.has(ident)) {
        eligibleLearnerCount += 1;
      }
      if (health.activeBatchIdentifiers.has(ident) || health.assignedBatchIdentifiers.has(ident)) {
        totalAssignedCount += 1;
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
      totalAssignedCount,
    });
  }

  return {
    batches,
    defaultLabel: 'All eligible batches',
  };
}

module.exports = {
  resolveBatchSelection,
  resolveBatchSelections,
  resolveCourseSelection,
  resolveEventRecipients,
  evaluateUserEventsAccess,
  listEventAudiences,
  listManualSelectionLearners,
  normalizeEffectiveAudienceMode,
  getActiveManualApprovalMap,
  extractManualApprovedStudentIds,
  // Exported for direct unit testing of individual classification rules
  buildLearnerAccessHealth,
  classifyLearnerForEvent,
  assembleEffectiveAccess,
  summarizeLearnerPackage,
  resolvePackageIdentifierFromRef,
};
