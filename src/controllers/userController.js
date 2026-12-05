const { z } = require('zod');
const User = require('../models/User');

const listUsers = async (req, res, next) => {
  try {
    const q = (req.query.q || '').toString().trim();
    const filter = q ? { username: { $regex: q, $options: 'i' } } : {};

    const users = await User.find(filter)
      .sort({ createdAt: -1 })
      .lean();

    res.json({
      success: true,
      users: users.map((u) => ({
        id: u._id,
        username: u.username,
        isAdmin: Boolean(u.isAdmin),
        isModerator: Boolean(u.isModerator),
        isSupplier: Boolean(u.isSupplier),
        supplierInfo: u.supplierInfo || { name: '', phone: '', address: '', notes: '' },
        lastLoginAt: u.lastLoginAt,
        createdAt: u.createdAt,
      })),
    });
  } catch (err) {
    next(err);
  }
};

const roleUpdateSchema = z.object({
  isAdmin: z.boolean().optional(),
  isModerator: z.boolean().optional(),
  isSupplier: z.boolean().optional(),
});

const updateUserRole = async (req, res, next) => {
  try {
    const parsed = roleUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: 'Invalid role payload.',
      });
    }

    const targetUser = await User.findById(req.params.id);
    if (!targetUser) {
      return res.status(404).json({
        success: false,
        message: 'User not found.',
      });
    }

    // Prevent an Admin from accidentally removing their own Admin privileges
    if (
      targetUser._id.toString() === req.user._id.toString() &&
      parsed.data.isAdmin === false
    ) {
      return res.status(400).json({
        success: false,
        message: 'You cannot revoke your own administrator role.',
      });
    }

    if (typeof parsed.data.isAdmin === 'boolean') {
      targetUser.isAdmin = parsed.data.isAdmin;
    }
    if (typeof parsed.data.isModerator === 'boolean') {
      targetUser.isModerator = parsed.data.isModerator;
    }
    if (typeof parsed.data.isSupplier === 'boolean') {
      targetUser.isSupplier = parsed.data.isSupplier;
    }

    await targetUser.save();

    res.json({
      success: true,
      user: targetUser.toSafeObject(),
    });
  } catch (err) {
    next(err);
  }
};

module.exports = {
  listUsers,
  updateUserRole,
};
