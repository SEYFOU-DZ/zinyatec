const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const User = require('../models/User');
const Product = require('../models/Product');
const Sale = require('../models/Sale');

const hashApiKey = (rawKey) => crypto.createHash('sha256').update(rawKey).digest('hex');

const issueNewApiKey = async (supplierUser) => {
  const rawKey = `zyn_sup_${crypto.randomBytes(24).toString('hex')}`;
  supplierUser.apiKeyHash = hashApiKey(rawKey);
  supplierUser.apiKeyPrefix = `${rawKey.slice(0, 14)}...${rawKey.slice(-4)}`;
  await supplierUser.save();
  return { apiKey: rawKey, apiKeyPrefix: supplierUser.apiKeyPrefix };
};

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

    const [productAgg, salesAgg] = await Promise.all([
      Product.aggregate([
        { $match: { supplier: { $in: supplierIds } } },
        {
          $group: {
            _id: '$supplier',
            productCount: { $sum: 1 },
            totalStock: { $sum: '$stock' },
            totalAdSpend: { $sum: '$adSpend' },
          },
        },
      ]),
      Sale.aggregate([
        {
          $match: {
            status: { $ne: 'cancelled' },
            $or: [{ 'items.supplier': { $in: supplierIds } }, { supplier: { $in: supplierIds } }],
          },
        },
        { $unwind: { path: '$items', preserveNullAndEmptyArrays: true } },
        {
          $addFields: {
            effectiveSupplier: { $ifNull: ['$items.supplier', '$supplier'] },
          },
        },
        { $match: { effectiveSupplier: { $in: supplierIds } } },
        {
          $group: {
            _id: { supplier: '$effectiveSupplier', status: '$status' },
            units: { $sum: { $ifNull: ['$items.quantity', '$quantity'] } },
            orders: { $sum: 1 },
            revenue: { $sum: { $ifNull: ['$items.lineTotal', '$totalAmount'] } },
            commission: { $sum: { $ifNull: ['$items.commissionAmount', '$commissionAmount'] } },
          },
        },
      ]),
    ]);

    const aggMap = {};
    for (const row of productAgg) {
      aggMap[row._id.toString()] = {
        productCount: row.productCount,
        totalStock: row.totalStock,
        totalAdSpend: Number((row.totalAdSpend || 0).toFixed(2)),
        soldUnits: 0,
        pendingOrders: 0,
        realizedRevenue: 0,
        realizedCommission: 0,
      };
    }

    for (const row of salesAgg) {
      const sid = row._id.supplier.toString();
      if (!aggMap[sid]) {
        aggMap[sid] = {
          productCount: 0,
          totalStock: 0,
          totalAdSpend: 0,
          soldUnits: 0,
          pendingOrders: 0,
          realizedRevenue: 0,
          realizedCommission: 0,
        };
      }
      if (row._id.status === 'delivered') {
        aggMap[sid].soldUnits += row.units;
        aggMap[sid].realizedRevenue = Number((aggMap[sid].realizedRevenue + row.revenue).toFixed(2));
        aggMap[sid].realizedCommission = Number((aggMap[sid].realizedCommission + row.commission).toFixed(2));
      } else if (row._id.status === 'pending_admin') {
        aggMap[sid].pendingOrders += row.orders;
      }
    }

    res.json({
      success: true,
      suppliers: suppliers.map((s) => {
        const stats = aggMap[s._id.toString()] || {
          productCount: 0,
          totalStock: 0,
          totalAdSpend: 0,
          soldUnits: 0,
          pendingOrders: 0,
          realizedRevenue: 0,
          realizedCommission: 0,
        };
        return {
          id: s._id,
          username: s.username,
          supplierInfo: s.supplierInfo || { name: '', phone: '', address: '', notes: '' },
          apiKeyPrefix: s.apiKeyPrefix || null,
          ...stats,
          createdAt: s.createdAt,
          lastLoginAt: s.lastLoginAt,
        };
      }),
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
    const user = new User({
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

    const { apiKey } = await issueNewApiKey(user);

    res.status(201).json({
      success: true,
      supplier: user.toSafeObject(),
      apiKey,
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
      {
        $match: {
          status: { $ne: 'cancelled' },
          $or: [{ 'items.supplier': supplier._id }, { supplier: supplier._id }],
        },
      },
      {
        $unwind: {
          path: '$items',
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $addFields: {
          effectiveSupplier: { $ifNull: ['$items.supplier', '$supplier'] },
        },
      },
      { $match: { effectiveSupplier: supplier._id } },
      {
        $group: {
          _id: {
            product: { $ifNull: ['$items.product', '$product'] },
            status: '$status',
          },
          units: { $sum: { $ifNull: ['$items.quantity', '$quantity'] } },
          revenue: { $sum: { $ifNull: ['$items.lineTotal', '$totalAmount'] } },
          commission: { $sum: { $ifNull: ['$items.commissionAmount', '$commissionAmount'] } },
        },
      },
    ]);

    const statsMap = {};
    let totalSoldUnits = 0;
    let totalInDeliveryUnits = 0;
    let totalRealizedRevenue = 0;
    let totalRealizedCommission = 0;

    for (const row of salesAgg) {
      const pid = row._id.product?.toString();
      if (!pid) continue;
      if (!statsMap[pid]) {
        statsMap[pid] = { deliveredUnits: 0, inDeliveryUnits: 0, pendingUnits: 0, deliveredRevenue: 0 };
      }
      if (row._id.status === 'delivered') {
        statsMap[pid].deliveredUnits += row.units;
        statsMap[pid].deliveredRevenue += row.revenue;
        totalSoldUnits += row.units;
        totalRealizedRevenue += row.revenue;
        totalRealizedCommission += row.commission;
      } else if (row._id.status === 'in_delivery' || row._id.status === 'awaiting_delivery') {
        statsMap[pid].inDeliveryUnits += row.units;
        totalInDeliveryUnits += row.units;
      } else if (row._id.status === 'pending_admin') {
        statsMap[pid].pendingUnits += row.units;
      }
    }

    const totalAdSpend = products.reduce((acc, p) => acc + (p.adSpend || 0), 0);

    res.json({
      success: true,
      supplier: {
        id: supplier._id,
        username: supplier.username,
        supplierInfo: supplier.supplierInfo || { name: '', phone: '', address: '', notes: '' },
        apiKeyPrefix: supplier.apiKeyPrefix || null,
        totalAdSpend: Number(totalAdSpend.toFixed(2)),
        totalSoldUnits,
        totalInDeliveryUnits,
        totalRealizedRevenue: Number(totalRealizedRevenue.toFixed(2)),
        totalRealizedCommission: Number(totalRealizedCommission.toFixed(2)),
        netProfit: Number((totalRealizedCommission - totalAdSpend).toFixed(2)),
        createdAt: supplier.createdAt,
        lastLoginAt: supplier.lastLoginAt,
      },
      products: products.map((p) => ({
        ...p,
        stats: statsMap[p._id.toString()] || {
          deliveredUnits: 0,
          inDeliveryUnits: 0,
          pendingUnits: 0,
          deliveredRevenue: 0,
        },
      })),
    });
  } catch (err) {
    next(err);
  }
};

const regenerateSupplierApiKey = async (req, res, next) => {
  try {
    const supplier = await User.findOne({ _id: req.params.id, isSupplier: true });
    if (!supplier) {
      return res.status(404).json({ success: false, message: 'Supplier not found.' });
    }
    const { apiKey, apiKeyPrefix } = await issueNewApiKey(supplier);
    res.json({ success: true, apiKey, apiKeyPrefix });
  } catch (err) {
    next(err);
  }
};

const regenerateMyApiKey = async (req, res, next) => {
  try {
    const supplier = await User.findById(req.user._id);
    if (!supplier || !supplier.isSupplier) {
      return res.status(403).json({ success: false, message: 'Supplier account required.' });
    }
    const { apiKey, apiKeyPrefix } = await issueNewApiKey(supplier);
    res.json({ success: true, apiKey, apiKeyPrefix });
  } catch (err) {
    next(err);
  }
};

const getMySupplierSummary = async (req, res, next) => {
  try {
    const [products, salesAgg, recentOrders, me] = await Promise.all([
      Product.find({ supplier: req.user._id })
        .select('name barcode category price stock images sizes colors createdAt')
        .sort({ createdAt: -1 })
        .lean(),
      Sale.aggregate([
        {
          $match: {
            status: { $ne: 'cancelled' },
            $or: [{ 'items.supplier': req.user._id }, { supplier: req.user._id }],
          },
        },
        {
          $unwind: {
            path: '$items',
            preserveNullAndEmptyArrays: true,
          },
        },
        {
          $addFields: {
            effectiveSupplier: { $ifNull: ['$items.supplier', '$supplier'] },
          },
        },
        { $match: { effectiveSupplier: req.user._id } },
        {
          $group: {
            _id: {
              product: { $ifNull: ['$items.product', '$product'] },
              status: '$status',
            },
            units: { $sum: { $ifNull: ['$items.quantity', '$quantity'] } },
            totalAmount: { $sum: { $ifNull: ['$items.lineTotal', '$totalAmount'] } },
            commissionAmount: { $sum: { $ifNull: ['$items.commissionAmount', '$commissionAmount'] } },
          },
        },
      ]),
      Sale.find({
        $or: [{ 'items.supplier': req.user._id }, { supplier: req.user._id }],
      })
        .select('-profitPercentage -commissionAmount -items.profitPercentage -items.commissionAmount')
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),
      User.findById(req.user._id).select('apiKeyPrefix').lean(),
    ]);

    const statsMap = {};
    let totalSoldUnits = 0;
    let totalPendingAdminUnits = 0;
    let totalInDeliveryUnits = 0;
    let totalEarned = 0;

    for (const row of salesAgg) {
      const pid = row._id.product?.toString();
      if (!pid) continue;
      if (!statsMap[pid]) {
        statsMap[pid] = { soldUnits: 0, pendingUnits: 0, earned: 0 };
      }
      const supplierShare = Number(((row.totalAmount || 0) - (row.commissionAmount || 0)).toFixed(2));
      if (row._id.status === 'delivered') {
        statsMap[pid].soldUnits += row.units;
        statsMap[pid].earned = Number((statsMap[pid].earned + supplierShare).toFixed(2));
        totalSoldUnits += row.units;
        totalEarned = Number((totalEarned + supplierShare).toFixed(2));
      } else if (row._id.status === 'pending_admin') {
        statsMap[pid].pendingUnits += row.units;
        totalPendingAdminUnits += row.units;
      } else if (row._id.status === 'awaiting_delivery' || row._id.status === 'in_delivery') {
        statsMap[pid].pendingUnits += row.units;
        totalInDeliveryUnits += row.units;
      }
    }

    const totalStock = products.reduce((acc, p) => acc + (p.stock || 0), 0);

    const { scopeSaleForSupplier } = require('./saleController');
    const scopedRecentOrders = recentOrders.map((o) =>
      scopeSaleForSupplier(o, req.user._id.toString())
    );

    res.json({
      success: true,
      apiKeyPrefix: me?.apiKeyPrefix || null,
      kpis: {
        totalProducts: products.length,
        totalStock,
        totalSoldUnits,
        totalPendingAdminUnits,
        totalPendingUnits: totalPendingAdminUnits + totalInDeliveryUnits,
        totalInDeliveryUnits,
        totalEarned,
      },
      products: products.map((p) => ({
        ...p,
        stats: statsMap[p._id.toString()] || { soldUnits: 0, pendingUnits: 0, earned: 0 },
      })),
      recentOrders: scopedRecentOrders,
    });
  } catch (err) {
    next(err);
  }
};

module.exports = {
  hashApiKey,
  listSupplierOptions,
  listSuppliers,
  createSupplier,
  getSupplierDetail,
  regenerateSupplierApiKey,
  regenerateMyApiKey,
  getMySupplierSummary,
};
