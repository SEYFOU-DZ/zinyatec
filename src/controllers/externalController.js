const User = require('../models/User');
const Product = require('../models/Product');
const ecotrackService = require('../services/ecotrackService');
const { hashApiKey } = require('./supplierController');
const { createOrderSchema, createOrdersFromItems } = require('./saleController');

const authenticateSupplierApiKey = async (req, res, next) => {
  try {
    let rawKey = (req.headers['x-api-key'] || '').toString().trim();
    if (!rawKey) {
      const auth = (req.headers.authorization || '').toString().trim();
      if (auth.toLowerCase().startsWith('bearer ')) {
        rawKey = auth.slice(7).trim();
      }
    }

    if (!rawKey || !rawKey.startsWith('zyn_sup_')) {
      return res.status(401).json({
        success: false,
        code: 'INVALID_API_KEY',
        message: 'Valid supplier API key required in X-API-Key or Authorization Bearer header.',
      });
    }

    const keyHash = hashApiKey(rawKey);
    const supplier = await User.findOne({ apiKeyHash: keyHash, isSupplier: true });
    if (!supplier) {
      return res.status(401).json({
        success: false,
        code: 'INVALID_API_KEY',
        message: 'API key not found or revoked.',
      });
    }

    req.supplier = supplier;
    next();
  } catch (err) {
    next(err);
  }
};

const listMyProducts = async (req, res, next) => {
  try {
    const products = await Product.find({ supplier: req.supplier._id })
      .select('name barcode category price stock sizes colors images createdAt')
      .sort({ createdAt: -1 })
      .lean();

    res.json({
      success: true,
      products,
    });
  } catch (err) {
    next(err);
  }
};

const listWilayas = async (_req, res, next) => {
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

const listCommunes = async (req, res, next) => {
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

const createExternalOrder = async (req, res, next) => {
  try {
    const parsed = createOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: parsed.error.issues.map((i) => i.message).join(', '),
      });
    }

    const { items, productId, barcode, size, color, quantity, customerInfo } = parsed.data;
    let normalizedItems = [];
    if (Array.isArray(items) && items.length > 0) {
      normalizedItems = items;
    } else if ((productId || barcode) && size && color) {
      normalizedItems = [{ productId: productId || '', barcode: barcode || '', size, color, quantity: quantity || 1 }];
    } else {
      return res.status(400).json({ success: false, message: 'At least one order item is required.' });
    }

    const { sales } = await createOrdersFromItems({
      rawItems: normalizedItems,
      customerInfo,
      actorUser: req.supplier,
      source: 'api',
      forcedSupplierId: req.supplier._id,
    });

    const order = sales[0];
    res.status(201).json({
      success: true,
      order: {
        id: order._id,
        status: order.status,
        totalAmount: order.totalAmount,
        items: (order.items || []).map((i) => ({
          productName: i.productName,
          barcode: i.barcode,
          size: i.size,
          color: i.color,
          quantity: i.quantity,
          unitPrice: i.unitPrice,
          lineTotal: i.lineTotal,
        })),
        customerInfo: order.customerInfo,
        createdAt: order.createdAt,
      },
    });
  } catch (err) {
    next(err);
  }
};

module.exports = {
  authenticateSupplierApiKey,
  listMyProducts,
  listWilayas,
  listCommunes,
  createExternalOrder,
};
