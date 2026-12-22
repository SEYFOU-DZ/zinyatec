const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    username: {
      type: String,
      required: [true, 'Username is required'],
      unique: true,
      trim: true,
      lowercase: true,
      minlength: [3, 'Username must be at least 3 characters'],
      maxlength: [32, 'Username cannot exceed 32 characters'],
      match: [/^[a-zA-Z0-9_.-]+$/, 'Username can only contain letters, numbers, underscores, dots, and hyphens'],
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    isAdmin: {
      type: Boolean,
      default: false,
    },
    isModerator: {
      type: Boolean,
      default: false,
    },
    isSupplier: {
      type: Boolean,
      default: false,
      index: true,
    },
    supplierInfo: {
      name: { type: String, trim: true, default: '' },
      phone: { type: String, trim: true, default: '' },
      address: { type: String, trim: true, default: '' },
      notes: { type: String, trim: true, default: '' },
    },
    apiKeyHash: {
      type: String,
      default: null,
      select: false,
      index: { unique: true, sparse: true },
    },
    apiKeyPrefix: {
      type: String,
      default: null,
    },
    refreshTokenHash: {
      type: String,
      default: null,
      select: false,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

userSchema.methods.toSafeObject = function () {
  return {
    id: this._id,
    username: this.username,
    isAdmin: this.isAdmin,
    isModerator: this.isModerator,
    isSupplier: Boolean(this.isSupplier),
    supplierInfo: this.supplierInfo || { name: '', phone: '', address: '', notes: '' },
    apiKeyPrefix: this.apiKeyPrefix || null,
    lastLoginAt: this.lastLoginAt,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

module.exports = mongoose.model('User', userSchema);
