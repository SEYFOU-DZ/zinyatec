const { z } = require('zod');
const Product = require('../models/Product');
const Sale = require('../models/Sale');
const { CATEGORY_KEYS } = require('../config/categories');
const ecotrackService = require('../services/ecotrackService');

const createSaleSchema = z.object({
  productId: z.string().min(1, 'Product ID is required'),
  size: z.string().trim().min(1, 'Size is required'),
  color: z.string().trim().min(1, 'Color is required'),
  quantity: z.coerce.number().int().min(1).max(1000).default(1),
  customerInfo: z.object({
    name: z.string().trim().min(2, 'Customer name is required').max(120),
    phone: z.string().trim().min(8, 'Valid phone number is required').max(40),
    wilayaId: z.coerce.number().int().min(1, 'Wilaya is required').max(100),
    wilaya: z.string().trim().min(1, 'Wilaya name is required').max(80),
    commune: z.string().trim().min(1, 'Commune is required').max(100),
    address: z.string().trim().min(3, 'Address is required').max(240),
    stopDesk: z.boolean().optional().default(false),
  }),
});

const createSale = async (req, res, next) => {
  try {
    const parsed = createSaleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: parsed.error.issues.map((i) => i.message).join(', '),
      });
    }

    const { productId, size, color, quantity, customerInfo } = parsed.data;
    const product = await Product.findById(productId);
    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    if (product.stock > 0 && product.stock < quantity) {
      return res.status(400).json({
        success: false,
        message: `Insufficient stock. Available: ${product.stock}`,
      });
    }

    const unitPrice = product.price;
    const totalAmount = Number((unitPrice * quantity).toFixed(2));
    const commissionAmount = Number(((totalAmount * product.profitPercentage) / 100).toFixed(2));

    let ecotrackTrackingId = null;
    let ecotrackStatus = null;

    if (ecotrackService.isEcotrackConfigured()) {
      const dispatch = await ecotrackService.createOrder({
        reference: `ZIN-${Date.now()}`,
        nomClient: customerInfo.name,
        telephone: customerInfo.phone,
        adresse: customerInfo.address,
        commune: customerInfo.commune,
        codeWilaya: customerInfo.wilayaId,
        montant: totalAmount,
        produit: `${product.name} (${size} / ${color})`,
        quantite: quantity,
        stopDesk: customerInfo.stopDesk ? 1 : 0,
      });
      ecotrackTrackingId = dispatch.tracking;
      ecotrackStatus = 'created';
    }

    if (product.stock >= quantity) {
      product.stock -= quantity;
      await product.save();
    }

    const sale = await Sale.create({
      product: product._id,
      productName: product.name,
      category: product.category,
      size,
      color,
      quantity,
      unitPrice,
      totalAmount,
      profitPercentage: product.profitPercentage,
      commissionAmount,
      status: 'in_delivery',
      customerInfo,
      ecotrackTrackingId,
      ecotrackStatus,
      soldBy: req.user._id,
    });

    res.status(201).json({
      success: true,
      sale,
    });
  } catch (err) {
    next(err);
  }
};

const listSales = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 15));
    const status = (req.query.status || '').toString().trim();
    const category = (req.query.category || '').toString().trim();
    const q = (req.query.q || '').toString().trim();

    const filter = {};
    if (status && ['in_delivery', 'delivered', 'cancelled'].includes(status)) {
      filter.status = status;
    }
    if (category && category !== 'all' && CATEGORY_KEYS.includes(category)) {
      filter.category = category;
    }
    if (q) {
      filter.$or = [
        { productName: { $regex: q, $options: 'i' } },
        { size: { $regex: q, $options: 'i' } },
        { color: { $regex: q, $options: 'i' } },
        { 'customerInfo.name': { $regex: q, $options: 'i' } },
        { ecotrackTrackingId: { $regex: q, $options: 'i' } },
      ];
    }

    const [total, sales] = await Promise.all([
      Sale.countDocuments(filter),
      Sale.find(filter)
        .populate('soldBy', 'username')
        .populate('product', 'images price profitPercentage')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
    ]);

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

/**
 * Returns per-product sales summary with exact breakdown of Size + Color sold.
 */
const getProductSalesBreakdown = async (req, res, next) => {
  try {
    const breakdown = await Sale.aggregate([
      { $match: { status: { $ne: 'cancelled' } } },
      {
        $group: {
          _id: {
            product: '$product',
            size: '$size',
            color: '$color',
            status: '$status',
          },
          productName: { $first: '$productName' },
          category: { $first: '$category' },
          quantity: { $sum: '$quantity' },
          totalAmount: { $sum: '$totalAmount' },
          commissionAmount: { $sum: '$commissionAmount' },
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
            $sum: { $cond: [{ $eq: ['$_id.status', 'in_delivery'] }, '$quantity', 0] },
          },
          realizedRevenue: {
            $sum: { $cond: [{ $eq: ['$_id.status', 'delivered'] }, '$totalAmount', 0] },
          },
          realizedProfit: {
            $sum: { $cond: [{ $eq: ['$_id.status', 'delivered'] }, '$commissionAmount', 0] },
          },
          inDeliveryRevenue: {
            $sum: { $cond: [{ $eq: ['$_id.status', 'in_delivery'] }, '$totalAmount', 0] },
          },
          inDeliveryProfit: {
            $sum: { $cond: [{ $eq: ['$_id.status', 'in_delivery'] }, '$commissionAmount', 0] },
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
  status: z.enum(['in_delivery', 'delivered', 'cancelled']),
});

const updateSaleStatus = async (req, res, next) => {
  try {
    const parsed = updateSaleStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, message: 'Invalid status value.' });
    }

    const sale = await Sale.findById(req.params.id);
    if (!sale) {
      return res.status(404).json({ success: false, message: 'Sale record not found.' });
    }

    const prevStatus = sale.status;
    const nextStatus = parsed.data.status;

    if (prevStatus === nextStatus) {
      return res.json({ success: true, sale });
    }

    if (nextStatus === 'cancelled' && prevStatus !== 'cancelled') {
      await Product.findByIdAndUpdate(sale.product, { $inc: { stock: sale.quantity } });
      if (sale.ecotrackTrackingId) {
        await ecotrackService.deleteOrder(sale.ecotrackTrackingId);
        sale.ecotrackStatus = 'cancelled';
      }
    } else if (prevStatus === 'cancelled' && nextStatus !== 'cancelled') {
      await Product.findByIdAndUpdate(sale.product, { $inc: { stock: -sale.quantity } });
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
  createSale,
  listSales,
  getProductSalesBreakdown,
  updateSaleStatus,
  listEcotrackWilayas,
  listEcotrackCommunes,
};
