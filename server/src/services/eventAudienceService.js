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
 * Resolves a batch/package selection input (ObjectId, identifier, tier, or category)
 * against the existing active Package documents in MongoDB.
 */
async function resolveBatchSelection({ packageId = null, targetBatch = '' } = {}) {
  await packageService.ensureDefaultPackages();

  const rawBatch = String(targetBatch || '').trim();
  const rawPkgId = packageId ? String(packageId).trim() : '';

  if (!rawBatch && !rawPkgId) return null;

  let pkg = null;
  if (rawPkgId && mongoose.isValidObjectId(rawPkgId)) {
    pkg = await Package.findOne({ _id: rawPkgId, status: 'active' })
      .populate('courses', '_id title slug published')
      .lean();
  }

  if (!pkg && rawBatch) {
    if (mongoose.isValidObjectId(rawBatch)) {
      pkg = await Package.findOne({ _id: rawBatch, status: 'active' })
        .populate('courses', '_id title slug published')
        .lean();
    }
    if (!pkg) {
      pkg = await Package.findOne({ identifier: rawBatch.toLowerCase(), status: 'active' })
        .populate('courses', '_id title slug published')
        .lean();
    }
    if (!pkg) {
      const cat = resolveCategoryByInput(rawBatch);
      if (cat?.packageIdentifier) {
        pkg = await Package.findOne({ identifier: cat.packageIdentifier, status: 'active' })
          .populate('courses', '_id title slug published')
          .lean();
      }
    }
    if (!pkg && /^batch\s*([123])$/i.test(rawBatch)) {
      const tierNum = Number(rawBatch.match(/^batch\s*([123])$/i)[1]);
      pkg = await Package.findOne({ tier: tierNum, status: 'active' })
        .populate('courses', '_id title slug published')
        .lean();
    }
  }

  if (!pkg) {
    const err = new Error('Selected target batch/category was not found in active LMS packages.');
    err.status = 400;
    err.code = 'INVALID_TARGET_BATCH';
    throw err;
  }

  const resolvedCourses = await packageService.resolveCoursesForPackage(pkg);
  return {
    packageId: pkg._id,
    identifier: pkg.identifier,
    name: pkg.name,
    tier: pkg.tier,
    isFullAccess: Boolean(pkg.isFullAccess),
    courses: resolvedCourses,
  };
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

  // Check active PIN activation package
  const pinAct = effectiveAccess.pinState?.isActive ? effectiveAccess.pinState.activation : null;
  const pinPkgId = String(pinAct?.packageIdentifier || '').toLowerCase();
  const pinCategory = String(pinAct?.pinCategory || '').toUpperCase();

  // Check active coupon/manual/payment entitlements
  const liveCouponEntitlements = effectiveAccess.couponEntitlements?.filter(
    (e) => e.status === 'active' && (!e.expiresAt || new Date(e.expiresAt) > new Date())
  ) || [];

  const holdsExactTier1 =
    pinPkgId === 'core-skills' ||
    pinCategory === 'B' ||
    liveCouponEntitlements.some(
      (e) => e.packageIdentifier === 'core-skills' || e.packageTier === 'basic_lms'
    );

  const holdsExactTier2 =
    pinPkgId === 'advanced-skills' ||
    pinCategory === 'A' ||
    liveCouponEntitlements.some(
      (e) => e.packageIdentifier === 'advanced-skills' || e.packageTier === 'partial_lms'
    );

  const holdsExactTier3 =
    Boolean(effectiveAccess.hasFullCourseAccess) ||
    Boolean(learner.fullAccess) ||
    pinPkgId === 'full-lms' ||
    pinCategory === 'C' ||
    liveCouponEntitlements.some(
      (e) => e.packageIdentifier === 'full-lms' || e.packageTier === 'full_lms'
    );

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
    liveCouponEntitlements.some(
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
 * Computes deduplicated eligible active learners for any combination of Batch & Course:
 * - Scenario A (Batch only): learners eligible for that Batch/Package
 * - Scenario B (Course only): learners with live access/enrolment to that Course
 * - Scenario C (Batch + Course): intersection (Batch ∩ Course)
 * - Scenario D (Neither): all active non-admin learners
 */
async function resolveEventRecipients({ packageId = null, targetBatch = '', courseId = null } = {}) {
  const [batchInfo, courseInfo] = await Promise.all([
    resolveBatchSelection({ packageId, targetBatch }),
    resolveCourseSelection(courseId),
  ]);

  const activeLearners = await User.find({
    role: { $ne: 'admin' },
    status: { $nin: ['suspended', 'deleted'] },
  })
    .select('_id name email status fullAccess role')
    .lean();

  // Build audience label cleanly
  let audienceLabel = 'All eligible learners';
  if (batchInfo && courseInfo) {
    audienceLabel = `${batchInfo.name} ∩ ${courseInfo.title}`;
  } else if (batchInfo) {
    audienceLabel = batchInfo.name;
  } else if (courseInfo) {
    audienceLabel = courseInfo.title;
  }

  // Scenario D: Neither batch nor course selected -> preserve existing default behavior
  if (!batchInfo && !courseInfo) {
    return {
      batchInfo: null,
      courseInfo: null,
      audienceLabel,
      learners: activeLearners,
      recipientIds: activeLearners.map((u) => u._id),
    };
  }

  // Preload active packages to compute clean Tier 1 / Tier 2 / Tier 3 course sets dynamically
  const allPackages = await packageService.getAllPackages();
  const packageByIdMap = new Map(allPackages.map((p) => [String(p._id), p]));

  const tier1Pkg = allPackages.find((p) => p.identifier === 'core-skills' || p.tier === 1);
  const tier2Pkg = allPackages.find((p) => p.identifier === 'advanced-skills' || p.tier === 2);
  const tier3Pkg = allPackages.find((p) => p.identifier === 'full-lms' || p.tier === 3);

  const tier1CourseIds = new Set(
    ((tier1Pkg && (await packageService.resolveCoursesForPackage(tier1Pkg))) || []).map((c) => String(c._id))
  );
  const tier2CourseIds = new Set(
    ((tier2Pkg && (await packageService.resolveCoursesForPackage(tier2Pkg))) || []).map((c) => String(c._id))
  );
  const tier3CourseIds = new Set(
    ((tier3Pkg && (await packageService.resolveCoursesForPackage(tier3Pkg))) || []).map((c) => String(c._id))
  );

  // Courses introduced in Tier 2 beyond Tier 1 (e.g. Statistics, Workshop)
  const tier2DistinctCourseIds = new Set(
    Array.from(tier2CourseIds).filter((cid) => !tier1CourseIds.has(cid))
  );
  // Courses introduced in Tier 3 beyond Tier 1 & Tier 2 (e.g. Generative AI, Data Science)
  const tier3DistinctCourseIds = new Set(
    Array.from(tier3CourseIds).filter((cid) => !tier1CourseIds.has(cid) && !tier2CourseIds.has(cid))
  );

  const targetCourseIdStr = courseInfo ? String(courseInfo._id) : null;

  // Bulk-fetch raw access sources once for all active learners? Wait: entitlementService
  // is clean per-learner (~75 learners -> <15ms if batched or Promise.all chunked).
  const matchingLearners = [];
  const seenIds = new Set();

  // Evaluate in batches of 20 to avoid connection pool spikes
  const CHUNK_SIZE = 20;
  for (let i = 0; i < activeLearners.length; i += CHUNK_SIZE) {
    const chunk = activeLearners.slice(i, i + CHUNK_SIZE);
    const resolvedChunk = await Promise.all(
      chunk.map(async (learner) => {
        const effective = await entitlementService.resolveEffectiveStudentAccess(learner);
        return { learner, effective };
      })
    );

    for (const { learner, effective } of resolvedChunk) {
      const sid = String(learner._id);
      if (seenIds.has(sid)) continue;

      if (batchInfo) {
        const inBatch = learnerMatchesBatch({
          learner,
          effectiveAccess: effective,
          batchInfo,
          packageByIdMap,
          tier1CourseIds,
          tier2DistinctCourseIds,
          tier3DistinctCourseIds,
        });
        if (!inBatch) continue;
      }

      if (targetCourseIdStr) {
        if (!effective.allowedCourseIdSet?.has(targetCourseIdStr)) continue;
      }

      seenIds.add(sid);
      matchingLearners.push(learner);
    }
  }

  return {
    batchInfo,
    courseInfo,
    audienceLabel,
    learners: matchingLearners,
    recipientIds: matchingLearners.map((u) => u._id),
  };
}

/**
 * Returns the existing database-configured batches/packages for the Event form dropdown
 * alongside summary course mappings.
 */
async function listEventAudiences() {
  const packages = await packageService.getAllPackages();
  const batches = [];

  for (const pkg of packages) {
    const resolvedCourses = await packageService.resolveCoursesForPackage(pkg);
    const resolution = await resolveEventRecipients({ packageId: pkg._id, targetBatch: pkg.identifier });
    batches.push({
      _id: pkg._id,
      identifier: pkg.identifier,
      tier: pkg.tier,
      name: pkg.name,
      description: pkg.description || '',
      isFullAccess: Boolean(pkg.isFullAccess),
      courses: resolvedCourses.map((c) => ({ _id: c._id, title: c.title, slug: c.slug })),
      eligibleLearnerCount: resolution.recipientIds.length,
    });
  }

  return {
    batches,
    defaultLabel: 'All eligible learners',
  };
}

module.exports = {
  resolveBatchSelection,
  resolveCourseSelection,
  resolveEventRecipients,
  listEventAudiences,
};
