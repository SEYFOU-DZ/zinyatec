const crypto = require('crypto');
const { z } = require('zod');
const mongoose = require('mongoose');
const Product = require('../models/Product');
const Sale = require('../models/Sale');
const User = require('../models/User');
const { CATEGORIES, CATEGORY_KEYS } = require('../config/categories');
const {
  isCloudinaryConfigured,
  uploadBufferToCloudinary,
  deleteFromCloudinary,
} = require('../config/cloudinary');

const generateBarcode = () => `ZYN-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

const isSupplierOnly = (user) => Boolean(user && user.isSupplier && !user.isAdmin && !user.isModerator);

const parseJsonField = (val, fallback) => {
  if (val === undefined || val === null || val === '') return fallback;
  if (typeof val !== 'string') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
};

const getCategories = (_req, res) => {
  res.json({
    success: true,
    categories: CATEGORIES,
  });
};

const listProducts = async (req, res, next) => {
  try {
    const supplierOnly = isSupplierOnly(req.user);
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 12));
    const category = (req.query.category || '').toString().trim();
    const supplierId = (req.query.supplierId || '').toString().trim();
    const q = (req.query.q || '').toString().trim();
    const sortBy = (req.query.sort || 'newest').toString();

    const filter = {};
    if (supplierOnly) {
      filter.supplier = req.user._id;
    } else if (supplierId && mongoose.Types.ObjectId.isValid(supplierId)) {
      filter.supplier = new mongoose.Types.ObjectId(supplierId);
    }

    if (category && category !== 'all' && CATEGORY_KEYS.includes(category)) {
      filter.category = category;
    }
    if (q) {
      filter.$or = [
        { name: { $regex: q, $options: 'i' } },
        { description: { $regex: q, $options: 'i' } },
        { supplierName: { $regex: q, $options: 'i' } },
        { barcode: { $regex: q, $options: 'i' } },
      ];
    }

    let sortObj = { createdAt: -1 };
    if (sortBy === 'price_asc') sortObj = { price: 1 };
    else if (sortBy === 'price_desc') sortObj = { price: -1 };
    else if (sortBy === 'profit_desc' && !supplierOnly) sortObj = { profitPercentage: -1 };

    const categoryMatch = supplierOnly ? [{ $match: { supplier: req.user._id } }] : [];

    let productQuery = Product.find(filter).sort(sortObj).skip((page - 1) * limit).limit(limit);
    if (!supplierOnly) {
      productQuery = productQuery.populate('supplier', 'username supplierInfo');
    }

    const [total, products, categoryCounts] = await Promise.all([
      Product.countDocuments(filter),
      productQuery.lean(),
      Product.aggregate([...categoryMatch, { $group: { _id: '$category', count: { $sum: 1 } } }]),
    ]);

    const productIds = products.map((p) => p._id);
    const salesAgg = await Sale.aggregate([
      {
        $match: {
          status: { $ne: 'cancelled' },
          $or: [{ 'items.product': { $in: productIds } }, { product: { $in: productIds } }],
        },
      },
      { $unwind: { path: '$items', preserveNullAndEmptyArrays: true } },
      {
        $addFields: {
          effectiveProduct: { $ifNull: ['$items.product', '$product'] },
        },
      },
      { $match: { effectiveProduct: { $in: productIds } } },
      {
        $group: {
          _id: { product: '$effectiveProduct', status: '$status' },
          units: { $sum: { $ifNull: ['$items.quantity', '$quantity'] } },
          revenue: { $sum: { $ifNull: ['$items.lineTotal', '$totalAmount'] } },
          commission: { $sum: { $ifNull: ['$items.commissionAmount', '$commissionAmount'] } },
        },
      },
    ]);

    const statsMap = {};
    for (const row of salesAgg) {
      const pid = row._id.product.toString();
      if (!statsMap[pid]) {
        statsMap[pid] = {
          deliveredUnits: 0,
          inDeliveryUnits: 0,
          deliveredCommission: 0,
          inDeliveryCommission: 0,
          earned: 0,
        };
      }
      if (row._id.status === 'delivered') {
        statsMap[pid].deliveredUnits += row.units;
        statsMap[pid].deliveredCommission += row.commission;
        statsMap[pid].earned = Number((statsMap[pid].earned + (row.revenue - row.commission)).toFixed(2));
      } else if (row._id.status === 'in_delivery' || row._id.status === 'awaiting_delivery') {
        statsMap[pid].inDeliveryUnits += row.units;
        statsMap[pid].inDeliveryCommission += row.commission;
      }
    }

    const enriched = products.map((p) => {
      const st = statsMap[p._id.toString()] || {
        deliveredUnits: 0,
        inDeliveryUnits: 0,
        deliveredCommission: 0,
        inDeliveryCommission: 0,
        earned: 0,
      };
      if (supplierOnly) {
        const { adSpend, adSpendLogs, profitPercentage, ...safeProduct } = p;
        return {
          ...safeProduct,
          stats: {
            deliveredUnits: st.deliveredUnits,
            inDeliveryUnits: st.inDeliveryUnits,
            earned: st.earned,
          },
        };
      }
      return {
        ...p,
        stats: st,
      };
    });

    const countsByCategory = {};
    for (const c of categoryCounts) {
      countsByCategory[c._id] = c.count;
    }

    res.json({
      success: true,
      products: enriched,
      countsByCategory,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (err) {
    next(err);
  }
};

const getProductById = async (req, res, next) => {
  try {
    const supplierOnly = isSupplierOnly(req.user);
    const product = await Product.findById(req.params.id)
      .populate('createdBy', 'username')
      .populate('supplier', 'username supplierInfo')
      .lean();
    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    if (supplierOnly && product.supplier?._id?.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const variantBreakdown = await Sale.aggregate([
      {
        $match: {
          status: { $ne: 'cancelled' },
          $or: [{ 'items.product': product._id }, { product: product._id }],
        },
      },
      { $unwind: { path: '$items', preserveNullAndEmptyArrays: true } },
      {
        $addFields: {
          effectiveProduct: { $ifNull: ['$items.product', '$product'] },
        },
      },
      { $match: { effectiveProduct: product._id } },
      {
        $group: {
          _id: {
            size: { $ifNull: ['$items.size', '$size'] },
            color: { $ifNull: ['$items.color', '$color'] },
            status: '$status',
          },
          quantity: { $sum: { $ifNull: ['$items.quantity', '$quantity'] } },
          totalAmount: { $sum: { $ifNull: ['$items.lineTotal', '$totalAmount'] } },
          commissionAmount: { $sum: { $ifNull: ['$items.commissionAmount', '$commissionAmount'] } },
        },
      },
      { $sort: { quantity: -1 } },
    ]);

    if (supplierOnly) {
      const { adSpend, adSpendLogs, profitPercentage, ...safeProduct } = product;
      return res.json({
        success: true,
        product: safeProduct,
        variantBreakdown: variantBreakdown.map((v) => ({
          size: v._id.size,
          color: v._id.color,
          status: v._id.status,
          quantity: v.quantity,
          earned: Number((v.totalAmount - v.commissionAmount).toFixed(2)),
        })),
      });
    }

    res.json({
      success: true,
      product,
      variantBreakdown: variantBreakdown.map((v) => ({
        size: v._id.size,
        color: v._id.color,
        status: v._id.status,
        quantity: v.quantity,
        totalAmount: v.totalAmount,
        commissionAmount: v.commissionAmount,
      })),
    });
  } catch (err) {
    next(err);
  }
};

const getProductByBarcode = async (req, res, next) => {
  try {
    const supplierOnly = isSupplierOnly(req.user);
    const barcode = (req.params.barcode || '').toString().trim().toUpperCase();
    if (!barcode) {
      return res.status(400).json({ success: false, message: 'Barcode is required.' });
    }

    const filter = { barcode };
    if (supplierOnly) {
      filter.supplier = req.user._id;
    }

    const product = await Product.findOne(filter)
      .populate('supplier', 'username supplierInfo')
      .lean();

    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found for this barcode.' });
    }

    if (supplierOnly) {
      const { adSpend, adSpendLogs, profitPercentage, ...safeProduct } = product;
      return res.json({ success: true, product: safeProduct });
    }

    res.json({ success: true, product });
  } catch (err) {
    next(err);
  }
};

const createProductSchema = z.object({
  name: z.string().trim().min(1, 'Product name is required').max(160),
  barcode: z.string().trim().max(64).optional().default(''),
  description: z.string().trim().max(2000).optional().default(''),
  category: z.enum(CATEGORY_KEYS),
  supplierId: z.string().trim().optional().default(''),
  supplierName: z.string().trim().max(100).optional().default(''),
  price: z.coerce.number().min(0, 'Price must be >= 0'),
  profitPercentage: z.coerce.number().min(0).max(100).optional().default(0),
  stock: z.coerce.number().int().min(0).optional().default(0),
  adSpend: z.coerce.number().min(0).optional().default(0),
});

const createProduct = async (req, res, next) => {
  try {
    const supplierOnly = isSupplierOnly(req.user);
    const parsed = createProductSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: parsed.error.issues.map((i) => i.message).join(', '),
      });
    }

    let supplierRef = null;
    let supplierName = parsed.data.supplierName;
    if (supplierOnly) {
      supplierRef = req.user._id;
      supplierName = req.user.supplierInfo?.name || req.user.username;
    } else if (parsed.data.supplierId && mongoose.Types.ObjectId.isValid(parsed.data.supplierId)) {
      const supUser = await User.findOne({ _id: parsed.data.supplierId, isSupplier: true }).lean();
      if (supUser) {
        supplierRef = supUser._id;
        if (!supplierName) {
          supplierName = supUser.supplierInfo?.name || supUser.username;
        }
      }
    }

    const sizes = parseJsonField(req.body.sizes, []);
    const colors = parseJsonField(req.body.colors, []);
    const mainImageIndex = Math.max(0, parseInt(req.body.mainImageIndex, 10) || 0);

    const uploadedImages = [];
    if (req.files && req.files.length > 0) {
      if (!isCloudinaryConfigured()) {
        return res.status(400).json({
          success: false,
          message:
            'Cloudinary credentials are not configured in backend .env yet. Please set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.',
        });
      }

      const uploads = await Promise.all(
        req.files.map((file) => uploadBufferToCloudinary(file.buffer, 'zinyatec/products'))
      );
      uploads.forEach((img, idx) => {
        uploadedImages.push({
          url: img.url,
          publicId: img.publicId,
          isMain: idx === mainImageIndex,
        });
      });
    }

    if (uploadedImages.length > 0 && !uploadedImages.some((i) => i.isMain)) {
      uploadedImages[0].isMain = true;
    }

    const adSpendVal = supplierOnly ? 0 : parsed.data.adSpend;
    const profitPctVal = supplierOnly ? 0 : parsed.data.profitPercentage;
    const barcodeVal = generateBarcode();

    const product = await Product.create({
      name: parsed.data.name,
      barcode: barcodeVal,
      description: parsed.data.description,
      category: parsed.data.category,
      price: parsed.data.price,
      stock: parsed.data.stock,
      supplier: supplierRef,
      supplierName,
      profitPercentage: profitPctVal,
      adSpend: adSpendVal,
      sizes: Array.isArray(sizes) ? sizes.filter(Boolean) : [],
      colors: Array.isArray(colors)
        ? colors
            .filter((c) => c && c.name)
            .map((c) => ({ name: String(c.name).trim(), hex: c.hex || '#71717A' }))
        : [],
      images: uploadedImages,
      adSpendLogs:
        adSpendVal > 0
          ? [{ amount: adSpendVal, note: 'Initial ad spend', addedBy: req.user._id }]
          : [],
      createdBy: req.user._id,
    });

    res.status(201).json({
      success: true,
      product,
    });
  } catch (err) {
    next(err);
  }
};

const updateProduct = async (req, res, next) => {
  try {
    const supplierOnly = isSupplierOnly(req.user);
    const product = await Product.findById(req.params.id);
    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    if (supplierOnly && product.supplier?.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const allowedFields = supplierOnly
      ? ['name', 'description', 'category', 'price', 'stock']
      : ['name', 'description', 'category', 'price', 'profitPercentage', 'stock'];

    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        if (field === 'price' || field === 'profitPercentage' || field === 'stock') {
          product[field] = Number(req.body[field]);
        } else {
          product[field] = req.body[field];
        }
      }
    }

    if (!supplierOnly && req.body.supplierId !== undefined) {
      const sid = req.body.supplierId.toString().trim();
      if (!sid) {
        product.supplier = null;
        product.supplierName = '';
      } else if (mongoose.Types.ObjectId.isValid(sid)) {
        const supUser = await User.findOne({ _id: sid, isSupplier: true }).lean();
        if (supUser) {
          product.supplier = supUser._id;
          product.supplierName = supUser.supplierInfo?.name || supUser.username;
        }
      }
    }

    if (req.body.sizes !== undefined) {
      const sizes = parseJsonField(req.body.sizes, []);
      if (Array.isArray(sizes)) product.sizes = sizes.filter(Boolean);
    }

    if (req.body.colors !== undefined) {
      const colors = parseJsonField(req.body.colors, []);
      if (Array.isArray(colors)) {
        product.colors = colors
          .filter((c) => c && c.name)
          .map((c) => ({ name: String(c.name).trim(), hex: c.hex || '#71717A' }));
      }
    }

    const removedPublicIds = parseJsonField(req.body.removedPublicIds, []);
    if (Array.isArray(removedPublicIds) && removedPublicIds.length > 0) {
      await Promise.all(removedPublicIds.map((pid) => deleteFromCloudinary(pid)));
      product.images = product.images.filter((img) => !removedPublicIds.includes(img.publicId));
    }

    if (req.files && req.files.length > 0) {
      if (!isCloudinaryConfigured()) {
        return res.status(400).json({
          success: false,
          message: 'Cloudinary credentials are not configured in backend .env.',
        });
      }
      const uploads = await Promise.all(
        req.files.map((file) => uploadBufferToCloudinary(file.buffer, 'zinyatec/products'))
      );
      uploads.forEach((img) => {
        product.images.push({
          url: img.url,
          publicId: img.publicId,
          isMain: false,
        });
      });
    }

    if (req.body.mainImageIndex !== undefined && product.images.length > 0) {
      const idx = Math.max(0, Math.min(product.images.length - 1, parseInt(req.body.mainImageIndex, 10) || 0));
      product.images.forEach((img, i) => {
        img.isMain = i === idx;
      });
    } else if (product.images.length > 0 && !product.images.some((i) => i.isMain)) {
      product.images[0].isMain = true;
    }

    await product.save();
    res.json({ success: true, product });
  } catch (err) {
    next(err);
  }
};

const addAdSpendSchema = z.object({
  amount: z.coerce.number().positive('Ad spend amount must be greater than 0'),
  note: z.string().trim().max(240).optional().default(''),
});

const addAdSpend = async (req, res, next) => {
  try {
    const parsed = addAdSpendSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: parsed.error.issues.map((i) => i.message).join(', '),
      });
    }

    const product = await Product.findById(req.params.id);
    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    product.adSpend = Number((product.adSpend + parsed.data.amount).toFixed(2));
    product.adSpendLogs.push({
      amount: parsed.data.amount,
      note: parsed.data.note,
      addedBy: req.user._id,
      date: new Date(),
    });

    await product.save();
    res.json({ success: true, product });
  } catch (err) {
    next(err);
  }
};

const deleteProduct = async (req, res, next) => {
  try {
    const supplierOnly = isSupplierOnly(req.user);
    const product = await Product.findById(req.params.id);
    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    if (supplierOnly && product.supplier?.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    if (product.images && product.images.length > 0) {
      await Promise.all(product.images.map((img) => deleteFromCloudinary(img.publicId)));
    }

    await Product.findByIdAndDelete(req.params.id);
    res.json({ success: true, message: 'Product deleted.' });
  } catch (err) {
    next(err);
  }
};

module.exports = {
  getCategories,
  listProducts,
  getProductById,
  getProductByBarcode,
  createProduct,
  updateProduct,
  addAdSpend,
  deleteProduct,
};
