const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { SESSION_TTL_MS, SESSION_STALE_MS } = require('../constants');

const JWT_SECRET = process.env.JWT_SECRET || 'fallback-dev-secret-key-change-in-prod';

/**
 * Why a user who presented a valid token is still refused, or null if they
 * may proceed: account deleted/suspended, password changed, session logged out,
 * session expired, or superseded by a login on another device.
 */
function rejectionFor(user, decoded) {
  if (user.status === 'deleted') {
    return {
      error: 'Account no longer exists.',
      code: 'ACCOUNT_DELETED',
    };
  }
  if (user.status === 'suspended') {
    return {
      error: 'Your account is suspended. Please contact support.',
      code: 'ACCOUNT_SUSPENDED',
    };
  }
  if (user.passwordChangedAt && decoded.iat) {
    // A JWT's iat has one-second resolution; allow that much slack so the
    // token issued in the same second as the change still works.
    if (decoded.iat * 1000 < user.passwordChangedAt.getTime() - 1000) {
      return {
        error: 'Your password was changed. Please sign in again.',
        code: 'PASSWORD_CHANGED',
      };
    }
  }
  if (decoded.sessionId) {
    if (!user.currentSessionId) {
      return {
        error: 'Your session has ended. Please sign in again.',
        code: 'SESSION_EXPIRED',
      };
    }
    if (decoded.sessionId !== user.currentSessionId) {
      return {
        error: 'You have been logged out because your account was logged in on another device.',
        code: 'SESSION_TERMINATED',
      };
    }
  } else if (user.currentSessionId) {
    return {
      error: 'Your session has expired. Please sign in again.',
      code: 'SESSION_EXPIRED',
    };
  }
  if (user.sessionExpiresAt && new Date(user.sessionExpiresAt).getTime() <= Date.now()) {
    return {
      error: 'Your session has expired. Please sign in again.',
      code: 'SESSION_EXPIRED',
    };
  }
  return null;
}

/**
 * Evaluates whether a learner currently holds an active, non-expired, non-stale session.
 */
function isUserSessionCurrentlyActive(user, hasLiveSocket = false, now = new Date()) {
  if (!user || !user.currentSessionId) return false;
  if (user.sessionExpiresAt && new Date(user.sessionExpiresAt).getTime() <= now.getTime()) {
    return false;
  }
  if (hasLiveSocket) return true;
  const lastSeen = user.lastActivityAt || user.lastLoginAt;
  if (!lastSeen) return false;
  return now.getTime() - new Date(lastSeen).getTime() <= SESSION_STALE_MS;
}

/**
 * Builds an atomic MongoDB filter for claiming single-device login/activation ownership.
 * Rejects concurrent attempts from other devices when a live/fresh session is active.
 */
function buildSessionClaimFilter(userId, clientDeviceId = null, now = new Date()) {
  const staleCutoff = new Date(now.getTime() - SESSION_STALE_MS);
  return {
    _id: userId,
    $or: [
      { currentSessionId: null },
      { currentSessionId: { $exists: false } },
      ...(clientDeviceId ? [{ activeDeviceId: clientDeviceId }] : []),
      { sessionExpiresAt: { $lte: now } },
      {
        $and: [
          { $or: [{ lastActivityAt: null }, { lastActivityAt: { $exists: false } }] },
          {
            $or: [
              { lastLoginAt: null },
              { lastLoginAt: { $exists: false } },
              { lastLoginAt: { $lte: staleCutoff } },
            ],
          },
        ],
      },
      { lastActivityAt: { $lte: staleCutoff } },
    ],
  };
}

async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    let token = null;

    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.split(' ')[1];
    } else if (req.query.token) {
      token = req.query.token;
    }

    if (!token) {
      return res.status(401).json({ error: 'No token provided' });
    }

    const decoded = jwt.verify(token, JWT_SECRET);
    
    // Fetch fresh user from DB to ensure they still exist
    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(401).json({ error: 'User no longer exists' });
    }

    const rejection = rejectionFor(user, decoded);
    if (rejection) {
      return res.status(401).json({
        error: typeof rejection === 'string' ? rejection : rejection.error,
        code: rejection.code || 'UNAUTHORIZED',
      });
    }

    req.user = user;
    req.sessionId = decoded.sessionId;
    req.deviceActivationId = decoded.deviceActivationId || req.headers['x-device-id'] || null;

    // Refresh lastActivityAt throttled so unexpected disconnects eventually expire cleanly
    // while active browser tabs stay alive via heartbeat/requests.
    const now = new Date();
    if (
      decoded.sessionId &&
      (!user.lastActivityAt || now.getTime() - new Date(user.lastActivityAt).getTime() > 20000)
    ) {
      user.lastActivityAt = now;
      User.updateOne(
        { _id: user._id, currentSessionId: decoded.sessionId },
        { $set: { lastActivityAt: now } }
      ).catch(() => {});
    }

    // Also attach to req.student for backwards compatibility with existing mock auth endpoints
    req.student = user;
    
    next();
  } catch (err) {
    if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
    next(err);
  }
}

/**
 * Like requireAuth, but never rejects: attaches req.user when a valid token
 * is present and simply leaves it undefined otherwise. Lets public pages
 * (the course catalogue) stay browsable while still returning per-student
 * access/progress info to whoever happens to be signed in.
 */
async function optionalAuth(req, _res, next) {
  try {
    const authHeader = req.headers.authorization;
    let token = null;

    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.split(' ')[1];
    } else if (req.query.token) {
      token = req.query.token;
    }

    if (!token) return next();

    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await User.findById(decoded.id);
    if (user && !rejectionFor(user, decoded)) {
      req.user = user;
      req.sessionId = decoded.sessionId;
      req.student = user;
    }
    next();
  } catch (err) {
    // An invalid/expired token on a public route just means "browse as a guest".
    next();
  }
}

function requireAdmin(req, res, next) {
  // Must be called AFTER requireAuth
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }

  next();
}

/**
 * Super-admin only: money, access, content, settings and the team. A
 * Support/Reviewer account gets read access to learners and payments, the
 * review queue, certificates and notifications — never these.
 * Must be called AFTER requireAuth.
 */
function requireSuperAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
  if (req.user.staffRole() !== 'super_admin') {
    return res.status(403).json({ error: 'Only a Super Admin can do this' });
  }
  next();
}

module.exports = {
  requireAuth,
  optionalAuth,
  requireAdmin,
  requireSuperAdmin,
  rejectionFor,
  isUserSessionCurrentlyActive,
  buildSessionClaimFilter,
};
