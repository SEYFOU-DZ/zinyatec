const bcrypt = require('bcryptjs');
const { z } = require('zod');
const User = require('../models/User');
const Product = require('../models/Product');
const Sale = require('../models/Sale');

const createSupplierSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 characters')
    .max(32)
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Username can only contain letters, numbers, _, ., -'),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
  name: z.string().trim().min(1, 'Supplier name is required').max(100),
  phone: z.string().trim().max(40).optional().default(''),
  address: z.string().trim().max(200).optional().default(''),
  notes: z.string().trim().max(400).optional().default(''),
});

const listSupplierOptions = async (_req, res, next) => {
  try {
    const suppliers = await User.find({ isSupplier: true })
      .select('username supplierInfo')
      .sort({ 'supplierInfo.name': 1, username: 1 })
      .lean();

    res.json({
      success: true,
      suppliers: suppliers.map((s) => ({
        id: s._id,
        username: s.username,
        name: s.supplierInfo?.name || s.username,
        phone: s.supplierInfo?.phone || '',
      })),
    });
  } catch (err) {
    next(err);
  }
};

const listSuppliers = async (req, res, next) => {
  try {
    const q = (req.query.q || '').toString().trim();
    const filter = { isSupplier: true };
    if (q) {
      filter.$or = [
        { username: { $regex: q, $options: 'i' } },
        { 'supplierInfo.name': { $regex: q, $options: 'i' } },
        { 'supplierInfo.phone': { $regex: q, $options: 'i' } },
      ];
    }

    const suppliers = await User.find(filter).sort({ createdAt: -1 }).lean();
    const supplierIds = suppliers.map((s) => s._id);

    const productAgg = await Product.aggregate([
      { $match: { supplier: { $in: supplierIds } } },
      {
        $group: {
          _id: '$supplier',
          productCount: { $sum: 1 },
          totalStock: { $sum: '$stock' },
        },
      },
    ]);

    const aggMap = {};
    for (const row of productAgg) {
      aggMap[row._id.toString()] = {
        productCount: row.productCount,
        totalStock: row.totalStock,
      };
    }

    res.json({
      success: true,
      suppliers: suppliers.map((s) => ({
        id: s._id,
        username: s.username,
        supplierInfo: s.supplierInfo || { name: '', phone: '', address: '', notes: '' },
        productCount: aggMap[s._id.toString()]?.productCount || 0,
        totalStock: aggMap[s._id.toString()]?.totalStock || 0,
        createdAt: s.createdAt,
        lastLoginAt: s.lastLoginAt,
      })),
    });
  } catch (err) {
    next(err);
  }
};

const createSupplier = async (req, res, next) => {
  try {
    const parsed = createSupplierSchema.safeParse(req.body);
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
    const user = await User.create({
      username,
      passwordHash,
      isAdmin: false,
      isModerator: false,
      isSupplier: true,
      supplierInfo: {
        name: parsed.data.name,
        phone: parsed.data.phone,
        address: parsed.data.address,
        notes: parsed.data.notes,
      },
    });

    res.status(201).json({
      success: true,
      supplier: user.toSafeObject(),
    });
  } catch (err) {
    next(err);
  }
};

const getSupplierDetail = async (req, res, next) => {
  try {
    const supplier = await User.findOne({ _id: req.params.id, isSupplier: true }).lean();
    if (!supplier) {
      return res.status(404).json({ success: false, message: 'Supplier not found.' });
    }

    const products = await Product.find({ supplier: supplier._id }).sort({ createdAt: -1 }).lean();
    const productIds = products.map((p) => p._id);

    const salesAgg = await Sale.aggregate([
      { $match: { product: { $in: productIds }, status: { $ne: 'cancelled' } } },
      {
        $group: {
          _id: { product: '$product', status: '$status' },
          units: { $sum: '$quantity' },
          revenue: { $sum: '$totalAmount' },
          commission: { $sum: '$commissionAmount' },
        },
      },
    ]);

    const statsMap = {};
    for (const row of salesAgg) {
      const pid = row._id.product.toString();
      if (!statsMap[pid]) {
        statsMap[pid] = { deliveredUnits: 0, inDeliveryUnits: 0, deliveredRevenue: 0 };
      }
      if (row._id.status === 'delivered') {
        statsMap[pid].deliveredUnits += row.units;
        statsMap[pid].deliveredRevenue += row.revenue;
      } else if (row._id.status === 'in_delivery') {
        statsMap[pid].inDeliveryUnits += row.units;
      }
    }

    res.json({
      success: true,
      supplier: {
        id: supplier._id,
        username: supplier.username,
        supplierInfo: supplier.supplierInfo || { name: '', phone: '', address: '', notes: '' },
        createdAt: supplier.createdAt,
        lastLoginAt: supplier.lastLoginAt,
      },
      products: products.map((p) => ({
        ...p,
        stats: statsMap[p._id.toString()] || { deliveredUnits: 0, inDeliveryUnits: 0, deliveredRevenue: 0 },
      })),
    });
  } catch (err) {
    next(err);
  }
};

const getMySupplierSummary = async (req, res, next) => {
  try {
    const products = await Product.find({ supplier: req.user._id })
      .select('name category price stock images sizes colors createdAt')
      .sort({ createdAt: -1 })
      .lean();

    const productIds = products.map((p) => p._id);

    const salesAgg = await Sale.aggregate([
      { $match: { product: { $in: productIds }, status: { $ne: 'cancelled' } } },
      {
        $group: {
          _id: { product: '$product', status: '$status' },
          units: { $sum: '$quantity' },
          totalAmount: { $sum: '$totalAmount' },
          commissionAmount: { $sum: '$commissionAmount' },
        },
      },
    ]);

    const statsMap = {};
    let totalSoldUnits = 0;
    let totalPendingUnits = 0;
    let totalEarned = 0;

    for (const row of salesAgg) {
      const pid = row._id.product.toString();
      if (!statsMap[pid]) {
        statsMap[pid] = { soldUnits: 0, pendingUnits: 0, earned: 0 };
      }
      const supplierShare = Number((row.totalAmount - row.commissionAmount).toFixed(2));
      if (row._id.status === 'delivered') {
        statsMap[pid].soldUnits += row.units;
        statsMap[pid].earned = Number((statsMap[pid].earned + supplierShare).toFixed(2));
        totalSoldUnits += row.units;
        totalEarned = Number((totalEarned + supplierShare).toFixed(2));
      } else if (row._id.status === 'in_delivery') {
        statsMap[pid].pendingUnits += row.units;
        totalPendingUnits += row.units;
      }
    }

    const totalStock = products.reduce((acc, p) => acc + (p.stock || 0), 0);

    res.json({
      success: true,
      kpis: {
        totalProducts: products.length,
        totalStock,
        totalSoldUnits,
        totalPendingUnits,
        totalEarned,
      },
      products: products.map((p) => ({
        ...p,
        stats: statsMap[p._id.toString()] || { soldUnits: 0, pendingUnits: 0, earned: 0 },
      })),
    });
  } catch (err) {
    next(err);
  }
};

module.exports = {
  listSupplierOptions,
  listSuppliers,
  createSupplier,
  getSupplierDetail,
  getMySupplierSummary,
};
