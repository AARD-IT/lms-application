const { resolveEffectiveStudentAccess } = require('../services/entitlementService');

/**
 * Server-side authorization guard for the AI Job Portal and Project Portal.
 * Checks live entitlements (including expiry) — never relies on client-side UI hiding.
 */
function requirePortalAccess(portalKey) {
  const isJob = portalKey === 'jobPortal';
  const label = isJob ? 'AI Job Portal' : 'Project Portal';

  return async function portalAccessGuard(req, res, next) {
    try {
      if (!req.user?._id) {
        return res.status(401).json({
          error: 'Authentication required to access this portal.',
          code: 'AUTH_REQUIRED',
          portal: portalKey,
        });
      }

      if (req.user.status === 'suspended' || req.user.status === 'deleted') {
        return res.status(403).json({
          error: 'Your account is not active.',
          code: 'ACCOUNT_INACTIVE',
          portal: portalKey,
        });
      }

      const effective = await resolveEffectiveStudentAccess(req.user);
      const allowed = Boolean(effective.portalAccess?.[portalKey]);
      const meta = effective.portalAccessMeta?.[portalKey] || {};

      if (!allowed) {
        const isExpired = Boolean(meta.expired);
        return res.status(403).json({
          error: isExpired
            ? `Your ${label} access has expired.`
            : `You do not have access to the ${label}. Upgrade to Full LMS (Tier 3) or a plan that includes ${label}.`,
          code: isExpired ? 'PORTAL_ACCESS_EXPIRED' : 'PORTAL_ACCESS_REQUIRED',
          portal: portalKey,
          expired: isExpired,
          expiredAt: meta.expiredAt || null,
        });
      }

      req.portalAccess = effective.portalAccess;
      req.portalAccessMeta = effective.portalAccessMeta;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

module.exports = {
  requirePortalAccess,
};
