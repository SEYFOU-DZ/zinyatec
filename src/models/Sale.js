const mongoose = require('mongoose');
const { CATEGORY_KEYS } = require('../config/categories');

const saleItemSchema = new mongoose.Schema(
  {
    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      required: true,
    },
    supplier: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    supplierName: {
      type: String,
      default: '',
    },
    productName: {
      type: String,
      required: true,
    },
    barcode: {
      type: String,
      default: null,
    },
    category: {
      type: String,
      enum: CATEGORY_KEYS,
      required: true,
    },
    size: {
      type: String,
      required: true,
      trim: true,
    },
    color: {
      type: String,
      required: true,
      trim: true,
    },
    quantity: {
      type: Number,
      required: true,
      min: 1,
    },
    unitPrice: {
      type: Number,
      required: true,
      min: 0,
    },
    lineTotal: {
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
  },
  { _id: false }
);

const saleSchema = new mongoose.Schema(
  {
    batchId: {
      type: String,
      default: null,
      index: true,
    },
    supplier: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    suppliers: {
      type: [mongoose.Schema.Types.ObjectId],
      ref: 'User',
      default: [],
      index: true,
    },
    deliveryFee: {
      type: Number,
      default: 0,
      min: 0,
    },
    grandTotal: {
      type: Number,
      default: 0,
      min: 0,
    },
    source: {
      type: String,
      enum: ['admin', 'supplier', 'api'],
      default: 'admin',
      index: true,
    },
    items: {
      type: [saleItemSchema],
      default: [],
    },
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
    status: {
      type: String,
      enum: ['pending_admin', 'awaiting_delivery', 'in_delivery', 'delivered', 'cancelled'],
      default: 'pending_admin',
      index: true,
    },
    customerInfo: {
      name: { type: String, trim: true, default: '' },
      phone: { type: String, trim: true, default: '' },
      wilayaId: { type: Number, default: null },
      wilaya: { type: String, trim: true, default: '' },
      commune: { type: String, trim: true, default: '' },
      address: { type: String, trim: true, default: '' },
      stopDesk: { type: Boolean, default: false },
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
    ecotrackLastSyncAt: {
      type: Date,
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
