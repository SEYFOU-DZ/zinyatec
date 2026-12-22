const mongoose = require('mongoose');
const { CATEGORY_KEYS } = require('../config/categories');

const productImageSchema = new mongoose.Schema(
  {
    url: { type: String, required: true },
    publicId: { type: String, default: '' },
    isMain: { type: Boolean, default: false },
  },
  { _id: true }
);

const productColorSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    hex: { type: String, default: '#71717A', trim: true },
  },
  { _id: false }
);

const adSpendLogSchema = new mongoose.Schema(
  {
    amount: { type: Number, required: true, min: 0 },
    note: { type: String, trim: true, default: '' },
    addedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    date: { type: Date, default: Date.now },
  },
  { _id: true }
);

const productSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Product name is required'],
      trim: true,
      maxlength: 160,
    },
    barcode: {
      type: String,
      trim: true,
      uppercase: true,
      default: null,
      index: { unique: true, sparse: true },
    },
    description: {
      type: String,
      trim: true,
      default: '',
      maxlength: 2000,
    },
    category: {
      type: String,
      required: [true, 'Category is required'],
      enum: CATEGORY_KEYS,
      index: true,
    },
    supplier: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    supplierName: {
      type: String,
      trim: true,
      default: '',
      maxlength: 100,
    },
    price: {
      type: Number,
      required: [true, 'Selling price is required'],
      min: [0, 'Price cannot be negative'],
    },
    profitPercentage: {
      type: Number,
      required: [true, 'Profit percentage is required'],
      min: [0, 'Profit percentage cannot be less than 0'],
      max: [100, 'Profit percentage cannot exceed 100'],
    },
    images: {
      type: [productImageSchema],
      default: [],
    },
    sizes: {
      type: [String],
      default: [],
    },
    colors: {
      type: [productColorSchema],
      default: [],
    },
    stock: {
      type: Number,
      default: 0,
      min: 0,
    },
    adSpend: {
      type: Number,
      default: 0,
      min: 0,
    },
    adSpendLogs: {
      type: [adSpendLogSchema],
      default: [],
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
  },
  {
    timestamps: true,
  }
);

productSchema.index({ name: 'text', description: 'text', supplierName: 'text', barcode: 'text' });

module.exports = mongoose.model('Product', productSchema);
