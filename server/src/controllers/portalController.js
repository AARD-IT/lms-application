const { resolveEffectiveStudentAccess } = require('../services/entitlementService');

/**
 * GET /api/portals/access
 * Returns server-verified access status & expiry metadata for AI Job Portal and Project Portal.
 */
async function getPortalAccessSummary(req, res, next) {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    const effective = await resolveEffectiveStudentAccess(req.user);
    return res.json({
      portalAccess: effective.portalAccess,
      portalAccessMeta: effective.portalAccessMeta || {
        jobPortal: { allowed: Boolean(effective.portalAccess?.jobPortal), expiresAt: null, lifetime: Boolean(effective.portalAccess?.jobPortal) },
        projectPortal: { allowed: Boolean(effective.portalAccess?.projectPortal), expiresAt: null, lifetime: Boolean(effective.portalAccess?.projectPortal) },
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/portals/ai-job-portal/access (protected by requirePortalAccess('jobPortal'))
 */
async function verifyAiJobPortalAccess(req, res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  const meta = req.portalAccessMeta?.jobPortal || {};
  return res.json({
    allowed: true,
    portal: 'jobPortal',
    label: 'AI Job Portal',
    expiresAt: meta.expiresAt || null,
    lifetime: Boolean(meta.lifetime),
    source: meta.source || '',
  });
}

/**
 * GET /api/portals/project-portal/access (protected by requirePortalAccess('projectPortal'))
 */
async function verifyProjectPortalAccess(req, res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  const meta = req.portalAccessMeta?.projectPortal || {};
  return res.json({
    allowed: true,
    portal: 'projectPortal',
    label: 'Project Portal',
    expiresAt: meta.expiresAt || null,
    lifetime: Boolean(meta.lifetime),
    source: meta.source || '',
  });
}

module.exports = {
  getPortalAccessSummary,
  verifyAiJobPortalAccess,
  verifyProjectPortalAccess,
};
