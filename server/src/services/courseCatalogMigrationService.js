const Course = require('../models/Course');
const Setting = require('../models/Setting');

const MIGRATION_SETTING_KEY = 'migration_course_catalog_2027_v1';

const COURSE_CONTENT_UPDATES = [
  {
    key: 'python',
    title: 'Python for Data Science',
    description:
      'Build a strong foundation in Python, covering basic, advanced and AI-driven concepts, EDA, machine learning libraries and analytical techniques essential for end-to-end automation from Kishore, a Data Scientist with 11+ years of experience across Manufacturing, BFSI, Retail and Supply Chain industries.',
    matchers: [
      (c) => /^python-for-data-science$/i.test(c.slug || ''),
      (c) => /python/i.test(c.title || '') || /python/i.test(c.slug || ''),
    ],
  },
  {
    key: 'sql',
    title: 'SQL for Data Engineering',
    description:
      'Master SQL and Data Engineering with Nishant, a Data Engineer with 10+ years of experience in product-based companies, covering the complete data engineering lifecycle and most important SQL concepts for interviews.',
    matchers: [
      (c) => /^sql-for-data-engineering$/i.test(c.slug || ''),
      (c) => /\bsql\b/i.test(c.title || '') || /\bsql\b/i.test(c.slug || ''),
    ],
  },
  {
    key: 'powerbi',
    title: 'Power BI for Visualization',
    description:
      'Learn Business Intelligence and Data Visualization from Prasanna, a BI Specialist with 5+ years of industry experience, implementing business dashboards with meaningful insights, KPIs and actionable metrics.',
    matchers: [
      (c) => /^power-bi-for-visualization$/i.test(c.slug || ''),
      (c) => /power\s*bi/i.test(c.title || '') || /power-?bi/i.test(c.slug || ''),
    ],
  },
  {
    key: 'genai',
    title: 'GenAI – Agentic AI',
    description:
      'Explore Generative AI and AI-powered automation, mastering 10 essential concepts, applications and frequently asked interview topics to automate real-world business operations.',
    matchers: [
      (c) => /^genai-agentic-ai$/i.test(c.slug || ''),
      (c) => /gen\s*ai|generative\s*ai|agentic/i.test(c.title || '') || /genai|generative-ai|agentic/i.test(c.slug || ''),
    ],
  },
  {
    key: 'datascience',
    title: 'Data Science and Machine Learning',
    description:
      'Develop strong Machine Learning expertise by practising six essential industrial modelling techniques, hyperparameter tuning and model evaluation metrics across five different industry domains, guided by Kishor, a Data Scientist with 11+ years of industrial experience.',
    matchers: [
      (c) => /^data-science-and-machine-learning$/i.test(c.slug || ''),
      (c) =>
        (/data\s*science|machine\s*learning/i.test(c.title || '') ||
          /data-science|machine-learning/i.test(c.slug || '')) &&
        !/python/i.test(c.title || ''),
    ],
  },
  {
    key: 'statistics',
    title: 'Statistics for AI',
    description:
      'Strengthen your foundation in Statistics for AI and Data Science, mastering the most important theoretical and practical concepts frequently tested in technical interviews.',
    matchers: [
      (c) => /^statistics-for-ai$/i.test(c.slug || ''),
      (c) => /statistics|\bstats\b/i.test(c.title || '') || /statistics|stats/i.test(c.slug || ''),
    ],
  },
];

/**
 * Matches existing Course records safely (preserving _id, slug, prices, thumbnails,
 * videos, lessons, and enrollments) and updates only their title & description.
 */
async function applyCourseCatalogUpdates() {
  const courses = await Course.find().sort({ createdAt: 1 });
  const matchedCourseIds = new Set();
  const updated = [];
  const unmatchedSpecs = [];

  for (const spec of COURSE_CONTENT_UPDATES) {
    let target = null;
    for (const matcher of spec.matchers) {
      target = courses.find((c) => !matchedCourseIds.has(String(c._id)) && matcher(c));
      if (target) break;
    }

    if (!target) {
      unmatchedSpecs.push(spec.title);
      continue;
    }

    matchedCourseIds.add(String(target._id));
    const prevTitle = target.title;
    target.title = spec.title;
    target.description = spec.description;
    // Clear short legacy pitch so cards render the full updated description cleanly.
    if (target.summary) {
      target.summary = '';
    }
    await target.save();
    updated.push({
      id: String(target._id),
      previousTitle: prevTitle,
      title: target.title,
    });
  }

  return { updated, unmatchedSpecs };
}

/**
 * Runs the one-time catalog content update on startup if not yet applied,
 * leaving subsequent Admin -> Courses edits untouched on future restarts.
 */
async function ensureCourseCatalogContent({ force = false } = {}) {
  if (!force) {
    const existingFlag = await Setting.findOne({ key: MIGRATION_SETTING_KEY }).lean();
    if (existingFlag?.data?.applied) {
      return { skipped: true, updated: [], unmatchedSpecs: [] };
    }
  }

  const result = await applyCourseCatalogUpdates();
  await Setting.findOneAndUpdate(
    { key: MIGRATION_SETTING_KEY },
    {
      $set: {
        data: {
          applied: true,
          appliedAt: new Date().toISOString(),
          updatedCount: result.updated.length,
          unmatchedSpecs: result.unmatchedSpecs,
        },
      },
    },
    { upsert: true, new: true }
  );

  return { skipped: false, ...result };
}

module.exports = {
  COURSE_CONTENT_UPDATES,
  applyCourseCatalogUpdates,
  ensureCourseCatalogContent,
};
