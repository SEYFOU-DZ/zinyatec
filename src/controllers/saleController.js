const crypto = require('crypto');
const { z } = require('zod');
const mongoose = require('mongoose');
const Product = require('../models/Product');
const Sale = require('../models/Sale');
const { CATEGORY_KEYS } = require('../config/categories');
const ecotrackService = require('../services/ecotrackService');

const isSupplierOnly = (user) => Boolean(user && user.isSupplier && !user.isAdmin && !user.isModerator);

const orderItemSchema = z.object({
  productId: z.string().trim().optional().default(''),
  barcode: z.string().trim().optional().default(''),
  size: z.string().trim().min(1, 'Size is required'),
  color: z.string().trim().min(1, 'Color is required'),
  quantity: z.coerce.number().int().min(1).max(1000).default(1),
});

const customerInfoSchema = z.object({
  name: z.string().trim().min(2, 'Customer name is required').max(120),
  phone: z.string().trim().min(8, 'Valid phone number is required').max(40),
  wilayaId: z.coerce.number().int().min(1, 'Wilaya is required').max(100),
  wilaya: z.string().trim().min(1, 'Wilaya name is required').max(80),
  commune: z.string().trim().min(1, 'Commune is required').max(100),
  address: z.string().trim().min(3, 'Address is required').max(240),
  stopDesk: z.boolean().optional().default(false),
});

const createOrderSchema = z.object({
  items: z.array(orderItemSchema).min(1).optional(),
  productId: z.string().trim().optional(),
  barcode: z.string().trim().optional(),
  size: z.string().trim().optional(),
  color: z.string().trim().optional(),
  quantity: z.coerce.number().int().min(1).max(1000).optional(),
  customerInfo: customerInfoSchema,
});

const createOrdersFromItems = async ({
  rawItems,
  customerInfo,
  actorUser,
  source,
  forcedSupplierId = null,
}) => {
  const supplierScoped = Boolean(forcedSupplierId);
  const resolved = [];
  const demandByProduct = new Map();

  for (const item of rawItems) {
    let product = null;
    if (item.productId && mongoose.Types.ObjectId.isValid(item.productId)) {
      product = await Product.findById(item.productId);
    } else if (item.barcode) {
      product = await Product.findOne({ barcode: item.barcode.trim().toUpperCase() });
    }

    if (!product) {
      const err = new Error(`Product not found (${item.barcode || item.productId || 'unknown'}).`);
      err.statusCode = 404;
      throw err;
    }

    if (supplierScoped && product.supplier?.toString() !== forcedSupplierId.toString()) {
      const err = new Error(`Product "${product.name}" does not belong to your account.`);
      err.statusCode = 403;
      throw err;
    }

    const pid = product._id.toString();
    demandByProduct.set(pid, (demandByProduct.get(pid) || 0) + item.quantity);

    resolved.push({
      product,
      size: item.size,
      color: item.color,
      quantity: item.quantity,
    });
  }

  for (const [pid, neededQty] of demandByProduct.entries()) {
    const product = resolved.find((r) => r.product._id.toString() === pid).product;
    if (product.stock < neededQty) {
      const err = new Error(`Insufficient stock for "${product.name}". Available: ${product.stock}, Requested: ${neededQty}`);
      err.statusCode = 400;
      throw err;
    }
  }

  const groups = new Map();
  for (const entry of resolved) {
    const key = entry.product.supplier ? entry.product.supplier.toString() : 'platform';
    if (!groups.has(key)) {
      groups.set(key, {
        supplierId: entry.product.supplier || null,
        entries: [],
      });
    }
    groups.get(key).entries.push(entry);
  }

  const shouldDispatchNow = source === 'admin';
  const batchId = groups.size > 1 ? `BCH-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}` : null;
  const createdSales = [];

  for (const group of groups.values()) {
    const itemsPayload = group.entries.map((e) => {
      const unitPrice = e.product.price;
      const lineTotal = Number((unitPrice * e.quantity).toFixed(2));
      const commissionAmount = Number(((lineTotal * (e.product.profitPercentage || 0)) / 100).toFixed(2));
      return {
        product: e.product._id,
        productName: e.product.name,
        barcode: e.product.barcode || null,
        category: e.product.category,
        size: e.size,
        color: e.color,
        quantity: e.quantity,
        unitPrice,
        lineTotal,
        profitPercentage: e.product.profitPercentage || 0,
        commissionAmount,
      };
    });

    const totalAmount = Number(itemsPayload.reduce((acc, i) => acc + i.lineTotal, 0).toFixed(2));
    const commissionAmount = Number(itemsPayload.reduce((acc, i) => acc + i.commissionAmount, 0).toFixed(2));
    const totalQuantity = itemsPayload.reduce((acc, i) => acc + i.quantity, 0);
    const avgProfitPct = totalAmount > 0 ? Number(((commissionAmount / totalAmount) * 100).toFixed(2)) : 0;
    const primary = itemsPayload[0];

    let ecotrackTrackingId = null;
    let ecotrackStatus = null;
    let status = 'pending_admin';

    if (shouldDispatchNow) {
      status = 'awaiting_delivery';
      if (ecotrackService.isEcotrackConfigured()) {
        const produitDesc = itemsPayload
          .map((i) => `${i.productName} (${i.size}/${i.color}) x${i.quantity}`)
          .join(' + ');
        const dispatch = await ecotrackService.createOrder({
          reference: `ZIN-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
          nomClient: customerInfo.name,
          telephone: customerInfo.phone,
          adresse: customerInfo.address,
          commune: customerInfo.commune,
          codeWilaya: customerInfo.wilayaId,
          montant: totalAmount,
          produit: produitDesc.slice(0, 240),
          quantite: totalQuantity,
          stopDesk: customerInfo.stopDesk ? 1 : 0,
        });
        ecotrackTrackingId = dispatch.tracking;
        ecotrackStatus = 'prete_a_expedier';
      }
    }

    const sale = await Sale.create({
      batchId,
      supplier: group.supplierId,
      source,
      items: itemsPayload,
      product: primary.product,
      productName: itemsPayload.length > 1
        ? `${primary.productName} +${itemsPayload.length - 1}`
        : primary.productName,
      category: primary.category,
      size: primary.size,
      color: primary.color,
      quantity: totalQuantity,
      unitPrice: primary.unitPrice,
      totalAmount,
      profitPercentage: avgProfitPct,
      commissionAmount,
      status,
      customerInfo,
      ecotrackTrackingId,
      ecotrackStatus,
      soldBy: actorUser._id,
    });

    createdSales.push(sale);
  }

  for (const [pid, neededQty] of demandByProduct.entries()) {
    await Product.findByIdAndUpdate(pid, { $inc: { stock: -neededQty } });
  }

  return { batchId, sales: createdSales };
};

const createSale = async (req, res, next) => {
  try {
    const parsed = createOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: parsed.error.issues.map((i) => i.message).join(', '),
      });
    }

    const supplierOnly = isSupplierOnly(req.user);
    const { items, productId, barcode, size, color, quantity, customerInfo } = parsed.data;

    let normalizedItems = [];
    if (Array.isArray(items) && items.length > 0) {
      normalizedItems = items;
    } else if ((productId || barcode) && size && color) {
      normalizedItems = [{ productId: productId || '', barcode: barcode || '', size, color, quantity: quantity || 1 }];
    } else {
      return res.status(400).json({ success: false, message: 'At least one order item is required.' });
    }

    const { batchId, sales } = await createOrdersFromItems({
      rawItems: normalizedItems,
      customerInfo,
      actorUser: req.user,
      source: supplierOnly ? 'supplier' : 'admin',
      forcedSupplierId: supplierOnly ? req.user._id : null,
    });

    res.status(201).json({
      success: true,
      batchId,
      sales,
      sale: sales[0],
    });
  } catch (err) {
    next(err);
  }
};

const confirmOrder = async (req, res, next) => {
  try {
    const sale = await Sale.findById(req.params.id);
    if (!sale) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }
    if (sale.status !== 'pending_admin') {
      return res.status(400).json({ success: false, message: 'Only pending orders can be confirmed.' });
    }

    const itemsList = Array.isArray(sale.items) && sale.items.length > 0
      ? sale.items
      : [{
          productName: sale.productName,
          size: sale.size,
          color: sale.color,
          quantity: sale.quantity,
        }];

    if (ecotrackService.isEcotrackConfigured()) {
      const produitDesc = itemsList
        .map((i) => `${i.productName} (${i.size}/${i.color}) x${i.quantity}`)
        .join(' + ');
      const dispatch = await ecotrackService.createOrder({
        reference: `ZIN-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
        nomClient: sale.customerInfo.name,
        telephone: sale.customerInfo.phone,
        adresse: sale.customerInfo.address,
        commune: sale.customerInfo.commune,
        codeWilaya: sale.customerInfo.wilayaId,
        montant: sale.totalAmount,
        produit: produitDesc.slice(0, 240),
        quantite: sale.quantity,
        stopDesk: sale.customerInfo.stopDesk ? 1 : 0,
      });
      sale.ecotrackTrackingId = dispatch.tracking;
      sale.ecotrackStatus = 'prete_a_expedier';
      sale.ecotrackLastSyncAt = new Date();
    }

    sale.status = 'awaiting_delivery';
    await sale.save();

    res.json({ success: true, sale });
  } catch (err) {
    next(err);
  }
};

const syncEcotrackOrders = async (_req, res, next) => {
  try {
    if (!ecotrackService.isEcotrackConfigured()) {
      return res.json({ success: true, syncedCount: 0, updatedCount: 0 });
    }

    const activeOrders = await Sale.find({
      ecotrackTrackingId: { $ne: null },
      status: { $in: ['awaiting_delivery', 'in_delivery'] },
    });

    if (activeOrders.length === 0) {
      return res.json({ success: true, syncedCount: 0, updatedCount: 0 });
    }

    const trackingIds = activeOrders.map((o) => o.ecotrackTrackingId);
    const statusMap = await ecotrackService.fetchOrderStatusesByTrackings(trackingIds);

    let updatedCount = 0;
    const now = new Date();

    for (const order of activeOrders) {
      const remote = statusMap[order.ecotrackTrackingId];
      if (!remote) continue;

      let changed = false;
      if (remote.ecotrackStatus && order.ecotrackStatus !== remote.ecotrackStatus) {
        order.ecotrackStatus = remote.ecotrackStatus;
        changed = true;
      }

      if (remote.localStatus && remote.localStatus !== order.status) {
        order.status = remote.localStatus;
        if (remote.localStatus === 'delivered') {
          order.deliveredAt = remote.livredAt ? new Date(remote.livredAt) : now;
        }
        changed = true;
      }

      order.ecotrackLastSyncAt = now;
      await order.save();
      if (changed) updatedCount += 1;
    }

    res.json({
      success: true,
      syncedCount: activeOrders.length,
      updatedCount,
    });
  } catch (err) {
    next(err);
  }
};

const listSales = async (req, res, next) => {
  try {
    const supplierOnly = isSupplierOnly(req.user);
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 15));
    const status = (req.query.status || '').toString().trim();
    const category = (req.query.category || '').toString().trim();
    const supplierId = (req.query.supplierId || '').toString().trim();
    const source = (req.query.source || '').toString().trim();
    const q = (req.query.q || '').toString().trim();

    const filter = {};
    if (supplierOnly) {
      filter.supplier = req.user._id;
    } else if (supplierId && mongoose.Types.ObjectId.isValid(supplierId)) {
      filter.supplier = new mongoose.Types.ObjectId(supplierId);
    }

    if (
      status &&
      ['pending_admin', 'awaiting_delivery', 'in_delivery', 'delivered', 'cancelled'].includes(status)
    ) {
      filter.status = status;
    }
    if (source && ['admin', 'supplier', 'api'].includes(source)) {
      filter.source = source;
    }
    if (category && category !== 'all' && CATEGORY_KEYS.includes(category)) {
      filter.category = category;
    }
    if (q) {
      filter.$or = [
        { productName: { $regex: q, $options: 'i' } },
        { 'items.productName': { $regex: q, $options: 'i' } },
        { 'items.barcode': { $regex: q, $options: 'i' } },
        { size: { $regex: q, $options: 'i' } },
        { color: { $regex: q, $options: 'i' } },
        { 'customerInfo.name': { $regex: q, $options: 'i' } },
        { 'customerInfo.phone': { $regex: q, $options: 'i' } },
        { ecotrackTrackingId: { $regex: q, $options: 'i' } },
        { batchId: { $regex: q, $options: 'i' } },
      ];
    }

    let query = Sale.find(filter)
      .populate('soldBy', 'username')
      .populate('supplier', 'username supplierInfo')
      .populate('product', 'images price profitPercentage barcode')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit);

    if (supplierOnly) {
      query = query.select('-profitPercentage -commissionAmount -items.profitPercentage -items.commissionAmount');
    }

    const [total, sales] = await Promise.all([Sale.countDocuments(filter), query.lean()]);

    res.json({
      success: true,
      sales,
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

const getProductSalesBreakdown = async (_req, res, next) => {
  try {
    const breakdown = await Sale.aggregate([
      { $match: { status: { $ne: 'cancelled' } } },
      { $unwind: { path: '$items', preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id: {
            product: { $ifNull: ['$items.product', '$product'] },
            size: { $ifNull: ['$items.size', '$size'] },
            color: { $ifNull: ['$items.color', '$color'] },
            status: '$status',
          },
          productName: { $first: { $ifNull: ['$items.productName', '$productName'] } },
          category: { $first: { $ifNull: ['$items.category', '$category'] } },
          quantity: { $sum: { $ifNull: ['$items.quantity', '$quantity'] } },
          totalAmount: { $sum: { $ifNull: ['$items.lineTotal', '$totalAmount'] } },
          commissionAmount: { $sum: { $ifNull: ['$items.commissionAmount', '$commissionAmount'] } },
        },
      },
      {
        $group: {
          _id: '$_id.product',
          productName: { $first: '$productName' },
          category: { $first: '$category' },
          totalUnits: { $sum: '$quantity' },
          deliveredUnits: {
            $sum: { $cond: [{ $eq: ['$_id.status', 'delivered'] }, '$quantity', 0] },
          },
          inDeliveryUnits: {
            $sum: {
              $cond: [
                { $in: ['$_id.status', ['awaiting_delivery', 'in_delivery', 'pending_admin']] },
                '$quantity',
                0,
              ],
            },
          },
          realizedRevenue: {
            $sum: { $cond: [{ $eq: ['$_id.status', 'delivered'] }, '$totalAmount', 0] },
          },
          realizedProfit: {
            $sum: { $cond: [{ $eq: ['$_id.status', 'delivered'] }, '$commissionAmount', 0] },
          },
          inDeliveryRevenue: {
            $sum: {
              $cond: [
                { $in: ['$_id.status', ['awaiting_delivery', 'in_delivery']] },
                '$totalAmount',
                0,
              ],
            },
          },
          inDeliveryProfit: {
            $sum: {
              $cond: [
                { $in: ['$_id.status', ['awaiting_delivery', 'in_delivery']] },
                '$commissionAmount',
                0,
              ],
            },
          },
          variants: {
            $push: {
              size: '$_id.size',
              color: '$_id.color',
              status: '$_id.status',
              quantity: '$quantity',
            },
          },
        },
      },
      { $sort: { totalUnits: -1 } },
    ]);

    res.json({
      success: true,
      breakdown,
    });
  } catch (err) {
    next(err);
  }
};

const updateSaleStatusSchema = z.object({
  status: z.enum(['pending_admin', 'awaiting_delivery', 'in_delivery', 'delivered', 'cancelled']),
});

const adjustOrderStock = async (sale, direction) => {
  const itemsList = Array.isArray(sale.items) && sale.items.length > 0
    ? sale.items
    : [{ product: sale.product, quantity: sale.quantity }];

  for (const item of itemsList) {
    await Product.findByIdAndUpdate(item.product, { $inc: { stock: direction * item.quantity } });
  }
};

const updateSaleStatus = async (req, res, next) => {
  try {
    const parsed = updateSaleStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, message: 'Invalid status value.' });
    }

    const sale = await Sale.findById(req.params.id);
    if (!sale) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    const prevStatus = sale.status;
    const nextStatus = parsed.data.status;

    if (prevStatus === nextStatus) {
      return res.json({ success: true, sale });
    }

    if (nextStatus === 'cancelled' && prevStatus !== 'cancelled') {
      await adjustOrderStock(sale, 1);
      if (sale.ecotrackTrackingId) {
        await ecotrackService.deleteOrder(sale.ecotrackTrackingId);
        sale.ecotrackStatus = 'cancelled';
      }
    } else if (prevStatus === 'cancelled' && nextStatus !== 'cancelled') {
      await adjustOrderStock(sale, -1);
    }

    sale.status = nextStatus;
    sale.deliveredAt = nextStatus === 'delivered' ? new Date() : null;
    await sale.save();

    res.json({ success: true, sale });
  } catch (err) {
    next(err);
  }
};

const listEcotrackWilayas = async (_req, res, next) => {
  try {
    if (!ecotrackService.isEcotrackConfigured()) {
      return res.json({ success: true, wilayas: [] });
    }
    const wilayas = await ecotrackService.getWilayas();
    res.json({ success: true, wilayas });
  } catch (err) {
    next(err);
  }
};

const listEcotrackCommunes = async (req, res, next) => {
  try {
    const wilayaId = Number(req.query.wilayaId);
    if (!Number.isInteger(wilayaId) || wilayaId < 1 || !ecotrackService.isEcotrackConfigured()) {
      return res.json({ success: true, communes: [] });
    }
    const communes = await ecotrackService.getCommunes(wilayaId);
    res.json({ success: true, communes });
  } catch (err) {
    next(err);
  }
};

module.exports = {
  createOrderSchema,
  createOrdersFromItems,
  createSale,
  confirmOrder,
  syncEcotrackOrders,
  listSales,
  getProductSalesBreakdown,
  updateSaleStatus,
  listEcotrackWilayas,
  listEcotrackCommunes,
};
