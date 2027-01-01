/**
 * Validation and aggregation helpers for admin-controlled lesson study material counts.
 * Ensures non-negative integers on writes and safe 0 defaults when missing on legacy records.
 */

const NON_NEGATIVE_INTEGER_ERROR = 'Study material count must be a non-negative whole number (0 or greater).';

/**
 * Normalizes a stored count (null/undefined/invalid -> 0).
 */
function normalizeStudyMaterialCount(value) {
  if (value === null || value === undefined || value === '') return 0;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.floor(num);
}

/**
 * Returns true when a lesson has an explicit numeric studyMaterialCount saved by an admin.
 */
function hasExplicitStudyMaterialCount(lesson) {
  if (!lesson || lesson.studyMaterialCount === null || lesson.studyMaterialCount === undefined || lesson.studyMaterialCount === '') {
    return false;
  }
  const num = Number(lesson.studyMaterialCount);
  return Number.isInteger(num) && num >= 0;
}

/**
 * Strictly parses admin input for studyMaterialCount.
 * Rejects blanks (when required), negatives, decimals, and non-numeric values.
 */
function parseStudyMaterialCount(rawValue, { defaultValue = null, allowNull = false } = {}) {
  if (rawValue === null && allowNull) {
    return { valid: true, value: null };
  }
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    if (defaultValue !== null) {
      return { valid: true, value: defaultValue };
    }
    return { valid: false, error: NON_NEGATIVE_INTEGER_ERROR };
  }

  if (typeof rawValue === 'boolean') {
    return { valid: false, error: NON_NEGATIVE_INTEGER_ERROR };
  }

  const trimmed = String(rawValue).trim();
  if (!/^\d+$/.test(trimmed)) {
    return { valid: false, error: NON_NEGATIVE_INTEGER_ERROR };
  }

  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    return { valid: false, error: NON_NEGATIVE_INTEGER_ERROR };
  }

  return { valid: true, value: parsed };
}

/**
 * Computes a course's display study material count from its lessons' admin-configured counts,
 * falling back to `fallbackResourceCount` only for legacy courses where no lesson count has been set yet.
 */
function computeCourseStudyMaterialSummary(lessons = [], fallbackResourceCount = 0) {
  let configuredTotal = 0;
  let hasConfiguredCounts = false;

  for (const lesson of lessons || []) {
    if (hasExplicitStudyMaterialCount(lesson)) {
      hasConfiguredCounts = true;
    }
    configuredTotal += normalizeStudyMaterialCount(lesson?.studyMaterialCount);
  }

  const fallback = Math.max(0, Math.floor(Number(fallbackResourceCount) || 0));
  return {
    configuredTotal,
    hasConfiguredCounts,
    displayCount: hasConfiguredCounts ? configuredTotal : fallback,
  };
}

/**
 * Computes a course's display study material count from the admin-configured course total
 * (`course.studyMaterialCount`), falling back to `fallbackResourceCount` when no manual total is set.
 * Ignores legacy per-lesson `studyMaterialCount` values without deleting them.
 */
function resolveCourseStudyMaterialSummary(course, fallbackResourceCount = 0) {
  const fallback = Math.max(0, Math.floor(Number(fallbackResourceCount) || 0));
  const raw = course?.studyMaterialCount;
  if (raw !== null && raw !== undefined && raw !== '') {
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= 0) {
      return {
        manualCount: parsed,
        isManualCount: true,
        actualResourceCount: fallback,
        displayCount: parsed,
      };
    }
  }
  return {
    manualCount: null,
    isManualCount: false,
    actualResourceCount: fallback,
    displayCount: fallback,
  };
}

module.exports = {
  NON_NEGATIVE_INTEGER_ERROR,
  normalizeStudyMaterialCount,
  hasExplicitStudyMaterialCount,
  parseStudyMaterialCount,
  computeCourseStudyMaterialSummary,
  resolveCourseStudyMaterialSummary,
};
