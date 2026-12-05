const User = require('../models/User');
const { verifyAccessToken } = require('../utils/tokens');

/**
 * Ensures the request has a valid, non-expired accessToken cookie.
 * Attaches the fresh user document from MongoDB to req.user so role changes take effect immediately.
 */
const requireAuth = async (req, res, next) => {
  try {
    const token = req.cookies?.accessToken;
    if (!token) {
      return res.status(401).json({
        success: false,
        code: 'NO_TOKEN',
        message: 'Authentication required. Please log in.',
      });
    }

    let decoded;
    try {
      decoded = verifyAccessToken(token);
    } catch (err) {
      return res.status(401).json({
        success: false,
        code: err.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN',
        message: 'Session expired or invalid token.',
      });
    }

    const user = await User.findById(decoded.sub);
    if (!user) {
      return res.status(401).json({
        success: false,
        code: 'USER_NOT_FOUND',
        message: 'User account no longer exists.',
      });
    }

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
};

/**
 * Ensures the authenticated user is either an Admin or a Moderator.
 * Newly registered users have isAdmin=false and isModerator=false and are blocked here.
 */
const requireAdminOrModerator = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      code: 'UNAUTHORIZED',
      message: 'Authentication required.',
    });
  }

  if (!req.user.isAdmin && !req.user.isModerator) {
    return res.status(403).json({
      success: false,
      code: 'PENDING_ROLE',
      message: 'Access denied. Your account is awaiting Admin or Moderator approval.',
    });
  }

  next();
};

/**
 * Ensures the authenticated user is an Admin (isAdmin === true).
 */
const requireAdmin = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      code: 'UNAUTHORIZED',
      message: 'Authentication required.',
    });
  }

  if (!req.user.isAdmin) {
    return res.status(403).json({
      success: false,
      code: 'ADMIN_ONLY',
      message: 'Access denied. Administrator privileges required.',
    });
  }

  next();
};

const requireAdminOrModeratorOrSupplier = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      code: 'UNAUTHORIZED',
      message: 'Authentication required.',
    });
  }

  if (!req.user.isAdmin && !req.user.isModerator && !req.user.isSupplier) {
    return res.status(403).json({
      success: false,
      code: 'PENDING_ROLE',
      message: 'Access denied. Your account is awaiting approval.',
    });
  }

  next();
};

const requireSupplier = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      code: 'UNAUTHORIZED',
      message: 'Authentication required.',
    });
  }

  if (!req.user.isSupplier) {
    return res.status(403).json({
      success: false,
      code: 'SUPPLIER_ONLY',
      message: 'Access denied. Supplier privileges required.',
    });
  }

  next();
};

module.exports = {
  requireAuth,
  requireAdminOrModerator,
  requireAdminOrModeratorOrSupplier,
  requireSupplier,
  requireAdmin,
};
