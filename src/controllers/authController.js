const bcrypt = require('bcryptjs');
const { z } = require('zod');
const User = require('../models/User');
const {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
  hashToken,
  setAuthCookies,
  clearAuthCookies,
} = require('../utils/tokens');

const authSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 characters')
    .max(32, 'Username cannot exceed 32 characters')
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Username can only contain letters, numbers, _, ., -'),
  password: z
    .string()
    .min(6, 'Password must be at least 6 characters')
    .max(128, 'Password is too long'),
});

const register = async (req, res, next) => {
  try {
    const parsed = authSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: parsed.error.issues.map((i) => i.message).join(', '),
      });
    }

    const username = parsed.data.username.toLowerCase();
    const existing = await User.findOne({ username });
    if (existing) {
      return res.status(409).json({
        success: false,
        message: 'Username is already taken.',
      });
    }

    const passwordHash = await bcrypt.hash(parsed.data.password, 12);

    // Strictly enforce isAdmin: false and isModerator: false on registration
    const user = new User({
      username,
      passwordHash,
      isAdmin: false,
      isModerator: false,
    });

    const accessToken = signAccessToken(user);
    const refreshToken = signRefreshToken(user);
    user.refreshTokenHash = hashToken(refreshToken);
    user.lastLoginAt = new Date();
    await user.save();

    setAuthCookies(res, accessToken, refreshToken);

    res.status(201).json({
      success: true,
      user: user.toSafeObject(),
    });
  } catch (err) {
    next(err);
  }
};

const login = async (req, res, next) => {
  try {
    const parsed = authSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: 'Invalid username or password format.',
      });
    }

    const username = parsed.data.username.toLowerCase();
    const user = await User.findOne({ username }).select('+passwordHash');

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid username or password.',
      });
    }

    const isMatch = await bcrypt.compare(parsed.data.password, user.passwordHash);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid username or password.',
      });
    }

    const accessToken = signAccessToken(user);
    const refreshToken = signRefreshToken(user);

    user.refreshTokenHash = hashToken(refreshToken);
    user.lastLoginAt = new Date();
    await user.save();

    setAuthCookies(res, accessToken, refreshToken);

    res.json({
      success: true,
      user: user.toSafeObject(),
    });
  } catch (err) {
    next(err);
  }
};

const refresh = async (req, res, next) => {
  try {
    const incomingRefreshToken = req.cookies?.refreshToken;
    if (!incomingRefreshToken) {
      clearAuthCookies(res);
      return res.status(401).json({
        success: false,
        code: 'NO_REFRESH_TOKEN',
        message: 'Refresh token missing.',
      });
    }

    let decoded;
    try {
      decoded = verifyRefreshToken(incomingRefreshToken);
    } catch (_err) {
      clearAuthCookies(res);
      return res.status(401).json({
        success: false,
        code: 'INVALID_REFRESH_TOKEN',
        message: 'Invalid or expired refresh token.',
      });
    }

    const user = await User.findById(decoded.sub).select('+refreshTokenHash');
    if (!user || !user.refreshTokenHash) {
      clearAuthCookies(res);
      return res.status(401).json({
        success: false,
        code: 'SESSION_REVOKED',
        message: 'Session has been revoked.',
      });
    }

    const incomingHash = hashToken(incomingRefreshToken);
    if (incomingHash !== user.refreshTokenHash) {
      // Possible token reuse attack — revoke stored refresh token
      user.refreshTokenHash = null;
      await user.save();
      clearAuthCookies(res);
      return res.status(401).json({
        success: false,
        code: 'TOKEN_REUSE_DETECTED',
        message: 'Security alert: session invalidated. Please log in again.',
      });
    }

    // Rotate both access and refresh tokens
    const newAccessToken = signAccessToken(user);
    const newRefreshToken = signRefreshToken(user);
    user.refreshTokenHash = hashToken(newRefreshToken);
    await user.save();

    setAuthCookies(res, newAccessToken, newRefreshToken);

    res.json({
      success: true,
      user: user.toSafeObject(),
    });
  } catch (err) {
    next(err);
  }
};

const logout = async (req, res, next) => {
  try {
    const incomingRefreshToken = req.cookies?.refreshToken;
    if (incomingRefreshToken) {
      try {
        const decoded = verifyRefreshToken(incomingRefreshToken);
        await User.findByIdAndUpdate(decoded.sub, { refreshTokenHash: null });
      } catch (_err) {
        // Ignore expired/invalid token on logout
      }
    }
    if (req.user) {
      await User.findByIdAndUpdate(req.user._id, { refreshTokenHash: null });
    }
    clearAuthCookies(res);
    res.json({ success: true, message: 'Logged out successfully.' });
  } catch (err) {
    next(err);
  }
};

const me = async (req, res) => {
  res.json({
    success: true,
    user: req.user.toSafeObject(),
  });
};

module.exports = {
  register,
  login,
  refresh,
  logout,
  me,
};
