const Package = require('../models/Package');
const Course = require('../models/Course');
const CourseAccess = require('../models/CourseAccess');
const DeviceActivation = require('../models/DeviceActivation');
const { FIXED_PIN_CATEGORIES, COUPON_PACKAGE_TIERS, resolveCategoryByInput, resolveCouponTierByInput } = require('../constants');

/**
 * Predefined package definitions matching Class A / Class B / Full LMS requirements:
 * - Class B / Tier 1 (PIN 7314): Core Skills Package (Python for Data Analytics, SQL, Power BI)
 * - Class A / Tier 2 (PIN 8625): Advanced Skills Package (Python, SQL, Power BI, Statistics, Workshop)
 * - Full LMS / Tier 3 (PIN 4957): Full LMS Package (All Tier 2 + Data Science + Generative AI / full LMS)
 */
const DEFAULT_PACKAGE_DEFINITIONS = [
  {
    category: 'B',
    name: 'Core Skills Package – Tier 1',
    slug: 'core-skills-package',
    identifier: 'core-skills',
    tier: 1,
    description:
      'Foundational skills in Python for Data Analytics, SQL Database Management, and Power BI Data Visualization.',
    matchKeywords: ['sql', 'python', 'power bi', 'power-bi'],
    isFullAccess: false,
    price: 15000,
    features: [
      'Python for Data Analytics',
      'SQL – Database Management & Querying',
      'Power BI – Data Visualization & Business Intelligence',
      'Hands-on exercises and interview question banks',
      'Verified completion certificate',
    ],
  },
  {
    category: 'A',
    name: 'Advanced Skills Package – Tier 2',
    slug: 'advanced-skills-package',
    identifier: 'advanced-skills',
    tier: 2,
    description:
      'Python for Data Analytics, SQL Database Management, Power BI Data Visualization, Statistics for Data Analytics, and Professional Skills & Technology Workshop.',
    matchKeywords: [
      'sql',
      'python',
      'power bi',
      'power-bi',
      'statistics',
      'professional skills',
      'technology workshop',
      'workshop',
    ],
    isFullAccess: false,
    price: 25000,
    features: [
      'Python for Data Analytics',
      'SQL – Database Management & Querying',
      'Power BI – Data Visualization & Business Intelligence',
      'Statistics for Data Analytics',
      'Professional Skills & Technology Workshop',
      'Advanced practical assignments, case studies & interview preparation',
      'Direct mentor support and verified completion certificates',
    ],
  },
  {
    category: 'C',
    name: 'Full LMS Package – Tier 3',
    slug: 'full-lms-package',
    identifier: 'full-lms',
    tier: 3,
    description:
      'Complete LMS access including Python, SQL, Power BI, Statistics, Workshop, Data Science, and Generative AI with full platform access.',
    matchKeywords: [],
    isFullAccess: true,
    price: 60000,
    features: [
      'Python for Data Analytics',
      'SQL – Database Management & Querying',
      'Power BI – Data Visualization & Business Intelligence',
      'Statistics for Data Analytics',
      'Professional Skills & Technology Workshop',
      'Data Science & Predictive Modeling',
      'Generative AI & Prompt Engineering Masterclass',
      'All published courses across the entire LMS',
      'All study materials, PDFs, documents, and datasets',
      'Continuous access to new lessons and updates',
      'Priority assessment reviews and certifications',
    ],
  },
];

/**
 * Ensures the three database-driven package configurations exist.
 * Dynamically associates actual database course IDs based on course titles and slugs.
 */
async function ensureDefaultPackages() {
  try {
    const allCourses = await Course.find({}).select('_id title slug published');
    const publishedCourses = allCourses.filter((c) => c.published !== false);

    for (const def of DEFAULT_PACKAGE_DEFINITIONS) {
      let matchedCourseIds = [];

      if (def.isFullAccess) {
        matchedCourseIds = publishedCourses.map((c) => c._id);
      } else {
        matchedCourseIds = allCourses
          .filter((course) => {
            const titleLower = (course.title || '').toLowerCase();
            const slugLower = (course.slug || '').toLowerCase();
            const matchesKeyword = def.matchKeywords.some(
              (kw) => titleLower.includes(kw) || slugLower.includes(kw)
            );
            if (!matchesKeyword) return false;

            // Tier 1: strictly core skills only (SQL, Python, Power BI)
            if (def.identifier === 'core-skills' || def.tier === 1) {
              const isExcludedFromTier1 =
                titleLower.includes('statistics') ||
                slugLower.includes('statistics') ||
                titleLower.includes('workshop') ||
                slugLower.includes('workshop') ||
                titleLower.includes('data science') ||
                slugLower.includes('data-science') ||
                titleLower.includes('generative ai') ||
                slugLower.includes('generative-ai') ||
                titleLower.includes('prompt engineering');
              if (isExcludedFromTier1) return false;
            }

            // Tier 2: strictly exclude Data Science, Generative AI, and Prompt Engineering
            if (def.identifier === 'advanced-skills' || def.tier === 2) {
              const isExcludedFromTier2 =
                titleLower.includes('data science') ||
                slugLower.includes('data-science') ||
                titleLower.includes('generative ai') ||
                slugLower.includes('generative-ai') ||
                titleLower.includes('prompt engineering');
              if (isExcludedFromTier2) return false;
            }

            return true;
          })
          .map((c) => c._id);
      }

      const existing = await Package.findOne({ identifier: def.identifier });
      if (!existing) {
        await Package.create({
          name: def.name,
          slug: def.slug,
          identifier: def.identifier,
          tier: def.tier,
          description: def.description,
          courses: matchedCourseIds,
          isFullAccess: def.isFullAccess,
          status: 'active',
          price: def.price,
          features: def.features,
        });
      } else {
        // Sync package updates: name, description, price, features, tier, and mapped courses
        existing.name = def.name;
        existing.description = def.description;
        existing.price = def.price;
        existing.features = def.features;
        existing.tier = def.tier;
        existing.courses = matchedCourseIds;
        existing.isFullAccess = def.isFullAccess;
        await existing.save();

        if (def.identifier === 'advanced-skills') {
          // Synchronize any existing DeviceActivation records assigned to Tier 2
          await DeviceActivation.updateMany(
            { $or: [{ packageIdentifier: 'advanced-skills' }, { packageId: existing._id }] },
            {
              $set: {
                authorizedCourses: matchedCourseIds,
                packageName: def.name,
              },
            }
          );

          // Clean up any CourseAccess records that were granted strictly via Tier 2 package
          // for courses no longer in Tier 2 (e.g. Data Science, Generative AI), while preserving
          // any manual, payment, or complimentary grants.
          await CourseAccess.deleteMany({
            packageId: existing._id,
            source: 'package',
            courseId: { $nin: matchedCourseIds },
          });
        }

        if (def.isFullAccess || def.identifier === 'full-lms') {
          // Synchronize any existing DeviceActivation records assigned to Tier 3
          await DeviceActivation.updateMany(
            { $or: [{ packageIdentifier: 'full-lms' }, { packageId: existing._id }] },
            {
              $set: {
                authorizedCourses: matchedCourseIds,
                packageName: def.name,
              },
            }
          );
        }
      }
    }
  } catch (err) {
    console.error('Failed to ensure default packages:', err.message);
  }
}

/**
 * Get all packages with populated course details.
 */
async function getAllPackages() {
  await ensureDefaultPackages();
  return Package.find({ status: 'active' })
    .populate('courses', 'title slug category thumbnail price level hours published')
    .sort({ tier: 1 });
}

/**
 * Get a package by ID or identifier.
 */
async function getPackageByIdOrIdentifier(idOrIdentifier) {
  await ensureDefaultPackages();
  let pkg;
  if (/^[0-9a-fA-F]{24}$/.test(idOrIdentifier)) {
    pkg = await Package.findById(idOrIdentifier).populate(
      'courses',
      'title slug category thumbnail price level hours published'
    );
  }
  if (!pkg) {
    pkg = await Package.findOne({ identifier: idOrIdentifier.toLowerCase() }).populate(
      'courses',
      'title slug category thumbnail price level hours published'
    );
  }
  return pkg;
}

/**
 * Dynamically resolves the list of course ObjectIds and Course objects included in a package.
 * For Full LMS package, dynamically queries all current published courses so new courses are automatically included.
 */
async function resolveCoursesForPackage(packageDoc) {
  if (!packageDoc) return [];

  if (packageDoc.isFullAccess || packageDoc.identifier === 'full-lms' || packageDoc.tier === 3) {
    const publishedCourses = await Course.find({ published: { $ne: false } }).select(
      '_id title slug category price thumbnail'
    );
    return publishedCourses;
  }

  const courseIds = (packageDoc.courses || []).map((c) => (c._id ? c._id : c));
  let courses = await Course.find({ _id: { $in: courseIds } }).select(
    '_id title slug category price thumbnail'
  );

  // Safeguard: For Tier 2, ensure Data Science, Generative AI, and Prompt Engineering are never included
  if (packageDoc.identifier === 'advanced-skills' || packageDoc.tier === 2) {
    courses = courses.filter((c) => {
      const titleLower = (c.title || '').toLowerCase();
      const slugLower = (c.slug || '').toLowerCase();
      return (
        !titleLower.includes('data science') &&
        !slugLower.includes('data-science') &&
        !titleLower.includes('generative ai') &&
        !slugLower.includes('generative-ai') &&
        !titleLower.includes('prompt engineering')
      );
    });
  }

  // Safeguard: For Tier 1, ensure only Core Skills (SQL, Python, Power BI)
  if (packageDoc.identifier === 'core-skills' || packageDoc.tier === 1) {
    courses = courses.filter((c) => {
      const titleLower = (c.title || '').toLowerCase();
      const slugLower = (c.slug || '').toLowerCase();
      return (
        !titleLower.includes('statistics') &&
        !slugLower.includes('statistics') &&
        !titleLower.includes('workshop') &&
        !slugLower.includes('workshop') &&
        !titleLower.includes('data science') &&
        !slugLower.includes('data-science') &&
        !titleLower.includes('generative ai') &&
        !slugLower.includes('generative-ai') &&
        !titleLower.includes('prompt engineering')
      );
    });
  }

  return courses;
}

/**
 * Dynamically resolves courses from the database for a given Fixed Category (A, B, or C).
 * Course IDs are never hardcoded; matching uses normalized titles/slugs against DB Course docs.
 */
async function resolveCoursesForCategory(categoryOrIdentifier) {
  const catConfig = resolveCategoryByInput(categoryOrIdentifier);
  if (!catConfig) return [];

  if (catConfig.isFullAccess || catConfig.category === 'C') {
    return Course.find({ published: { $ne: false } }).select('_id title slug category price thumbnail');
  }

  const def = DEFAULT_PACKAGE_DEFINITIONS.find((d) => d.identifier === catConfig.packageIdentifier);
  if (!def) return [];

  const allCourses = await Course.find({ published: { $ne: false } }).select(
    '_id title slug category price thumbnail'
  );

  return allCourses.filter((course) => {
    const titleLower = (course.title || '').toLowerCase();
    const slugLower = (course.slug || '').toLowerCase();
    const matchesKeyword = def.matchKeywords.some(
      (kw) => titleLower.includes(kw) || slugLower.includes(kw)
    );
    if (!matchesKeyword) return false;

    if (catConfig.tier === 1) {
      const isExcludedFromTier1 =
        titleLower.includes('statistics') ||
        slugLower.includes('statistics') ||
        titleLower.includes('workshop') ||
        slugLower.includes('workshop') ||
        titleLower.includes('data science') ||
        slugLower.includes('data-science') ||
        titleLower.includes('generative ai') ||
        slugLower.includes('generative-ai') ||
        titleLower.includes('prompt engineering');
      if (isExcludedFromTier1) return false;
    }

    if (catConfig.tier === 2) {
      const isExcludedFromTier2 =
        titleLower.includes('data science') ||
        slugLower.includes('data-science') ||
        titleLower.includes('generative ai') ||
        slugLower.includes('generative-ai') ||
        titleLower.includes('prompt engineering');
      if (isExcludedFromTier2) return false;
    }

    return true;
  });
}

/**
 * Dynamically resolves published database courses for a coupon package tier:
 * - basic_lms: Python, Power BI, SQL
 * - partial_lms: Python, Power BI, SQL, Statistics, Workshop
 * - full_lms: Python, Power BI, SQL, Statistics, Workshop, Data Science, Generative AI
 * (Job Portal and Project Portal remain restricted for all three coupon tiers.)
 */
async function resolveCoursesForCouponTier(tierInput) {
  const tierDef = resolveCouponTierByInput(tierInput);
  if (!tierDef) return [];

  const allCourses = await Course.find({ published: { $ne: false } }).select(
    '_id title slug category price thumbnail'
  );

  return allCourses.filter((course) => {
    const titleLower = String(course.title || '').toLowerCase();
    const slugLower = String(course.slug || '').toLowerCase();
    const has = (kw) => titleLower.includes(kw) || slugLower.includes(kw);

    const isCore = has('python') || has('power bi') || has('power-bi') || has('sql');
    const isIntermediate = has('statistics') || has('workshop') || has('professional skills');
    const isAdvanced =
      has('data science') || has('data-science') || has('generative ai') || has('generative-ai');

    if (tierDef.key === COUPON_PACKAGE_TIERS.basic_lms.key) {
      return isCore && !isIntermediate && !isAdvanced;
    }
    if (tierDef.key === COUPON_PACKAGE_TIERS.partial_lms.key) {
      return (isCore || isIntermediate) && !isAdvanced;
    }
    if (tierDef.key === COUPON_PACKAGE_TIERS.full_lms.key) {
      return isCore || isIntermediate || isAdvanced;
    }
    return false;
  });
}

/**
 * Admin updates package course inclusions.
 * Fixed 3-category packages (Category A/B/C) are protected from silent modification.
 */
async function updatePackageCourses(packageId, courseIds, adminUser) {
  const pkg = await Package.findById(packageId);
  if (!pkg) {
    throw new Error('Package not found');
  }

  if (['core-skills', 'advanced-skills', 'full-lms'].includes(pkg.identifier)) {
    const err = new Error(
      'Course mappings for fixed Categories A, B, and C are centrally locked and cannot be modified.'
    );
    err.status = 403;
    throw err;
  }

  // Validate all course IDs exist
  const existingCourses = await Course.find({ _id: { $in: courseIds } }).select('_id');
  if (existingCourses.length !== courseIds.length) {
    throw new Error('One or more selected course IDs do not exist');
  }

  pkg.courses = courseIds;
  if (adminUser) pkg.updatedBy = adminUser._id;
  await pkg.save();

  return Package.findById(pkg._id).populate(
    'courses',
    'title slug category thumbnail price level hours published'
  );
}

module.exports = {
  ensureDefaultPackages,
  getAllPackages,
  getPackageByIdOrIdentifier,
  resolveCoursesForPackage,
  resolveCoursesForCategory,
  resolveCoursesForCouponTier,
  updatePackageCourses,
  DEFAULT_PACKAGE_DEFINITIONS,
};
