const mongoose = require('mongoose');
const { CATEGORY_KEYS } = require('../config/categories');

const saleSchema = new mongoose.Schema(
  {
    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      required: true,
      index: true,
    },
    productName: {
      type: String,
      required: true,
    },
    category: {
      type: String,
      enum: CATEGORY_KEYS,
      required: true,
      index: true,
    },
    size: {
      type: String,
      required: [true, 'Size is required'],
      trim: true,
    },
    color: {
      type: String,
      required: [true, 'Color is required'],
      trim: true,
    },
    quantity: {
      type: Number,
      required: true,
      min: [1, 'Quantity must be at least 1'],
      default: 1,
    },
    unitPrice: {
      type: Number,
      required: true,
      min: 0,
    },
    totalAmount: {
      type: Number,
      required: true,
      min: 0,
    },
    profitPercentage: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
    },
    commissionAmount: {
      type: Number,
      required: true,
      min: 0,
    },
    // EcoTrack-ready delivery lifecycle:
    // Money is NOT counted as realized until status === 'delivered'.
    // While 'in_delivery', money is tracked in pending / in-delivery totals.
    status: {
      type: String,
      enum: ['in_delivery', 'delivered', 'cancelled'],
      default: 'in_delivery',
      index: true,
    },
    customerInfo: {
      name: { type: String, trim: true, default: '' },
      phone: { type: String, trim: true, default: '' },
      wilaya: { type: String, trim: true, default: '' },
      address: { type: String, trim: true, default: '' },
    },
    ecotrackTrackingId: {
      type: String,
      default: null,
      index: true,
    },
    ecotrackStatus: {
      type: String,
      default: null,
    },
    deliveredAt: {
      type: Date,
      default: null,
    },
    soldBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model('Sale', saleSchema);
