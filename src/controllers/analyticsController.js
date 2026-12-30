const Product = require('../models/Product');
const Sale = require('../models/Sale');

const getOverview = async (_req, res, next) => {
  try {
    const [
      totalProducts,
      adSpendAgg,
      salesTotalsAgg,
      categorySalesAgg,
      categoryProductsAgg,
      topProductsAgg,
      recentSales,
    ] = await Promise.all([
      Product.countDocuments(),
      Product.aggregate([{ $group: { _id: null, totalAdSpend: { $sum: '$adSpend' } } }]),
      Sale.aggregate([
        { $match: { status: { $ne: 'cancelled' } } },
        {
          $group: {
            _id: '$status',
            revenue: { $sum: '$totalAmount' },
            profit: { $sum: '$commissionAmount' },
            units: { $sum: '$quantity' },
            orders: { $sum: 1 },
          },
        },
      ]),
      Sale.aggregate([
        { $match: { status: { $ne: 'cancelled' } } },
        { $unwind: { path: '$items', preserveNullAndEmptyArrays: true } },
        {
          $group: {
            _id: {
              category: { $ifNull: ['$items.category', '$category'] },
              status: '$status',
            },
            units: { $sum: { $ifNull: ['$items.quantity', '$quantity'] } },
            revenue: { $sum: { $ifNull: ['$items.lineTotal', '$totalAmount'] } },
            profit: { $sum: { $ifNull: ['$items.commissionAmount', '$commissionAmount'] } },
          },
        },
      ]),
      Product.aggregate([
        {
          $group: {
            _id: '$category',
            productCount: { $sum: 1 },
            totalStock: { $sum: '$stock' },
            adSpend: { $sum: '$adSpend' },
          },
        },
      ]),
      Sale.aggregate([
        { $match: { status: { $ne: 'cancelled' } } },
        { $unwind: { path: '$items', preserveNullAndEmptyArrays: true } },
        {
          $group: {
            _id: { $ifNull: ['$items.product', '$product'] },
            productName: { $first: { $ifNull: ['$items.productName', '$productName'] } },
            category: { $first: { $ifNull: ['$items.category', '$category'] } },
            totalUnits: { $sum: { $ifNull: ['$items.quantity', '$quantity'] } },
            deliveredUnits: {
              $sum: {
                $cond: [{ $eq: ['$status', 'delivered'] }, { $ifNull: ['$items.quantity', '$quantity'] }, 0],
              },
            },
            inDeliveryUnits: {
              $sum: {
                $cond: [
                  { $in: ['$status', ['awaiting_delivery', 'in_delivery']] },
                  { $ifNull: ['$items.quantity', '$quantity'] },
                  0,
                ],
              },
            },
            realizedProfit: {
              $sum: {
                $cond: [
                  { $eq: ['$status', 'delivered'] },
                  { $ifNull: ['$items.commissionAmount', '$commissionAmount'] },
                  0,
                ],
              },
            },
            inDeliveryProfit: {
              $sum: {
                $cond: [
                  { $in: ['$status', ['awaiting_delivery', 'in_delivery']] },
                  { $ifNull: ['$items.commissionAmount', '$commissionAmount'] },
                  0,
                ],
              },
            },
            realizedRevenue: {
              $sum: {
                $cond: [
                  { $eq: ['$status', 'delivered'] },
                  { $ifNull: ['$items.lineTotal', '$totalAmount'] },
                  0,
                ],
              },
            },
          },
        },
        { $sort: { totalUnits: -1, realizedProfit: -1 } },
        { $limit: 5 },
      ]),
      Sale.find()
        .populate('soldBy', 'username')
        .sort({ createdAt: -1 })
        .limit(8)
        .lean(),
    ]);

    const totalAdSpend = adSpendAgg[0]?.totalAdSpend || 0;

    let realizedRevenue = 0;
    let realizedProfit = 0;
    let deliveredUnits = 0;
    let deliveredOrders = 0;
    let inDeliveryRevenue = 0;
    let inDeliveryProfit = 0;
    let inDeliveryUnits = 0;
    let inDeliveryOrders = 0;
    let pendingAdminOrders = 0;

    for (const row of salesTotalsAgg) {
      if (row._id === 'delivered') {
        realizedRevenue = row.revenue;
        realizedProfit = row.profit;
        deliveredUnits = row.units;
        deliveredOrders = row.orders;
      } else if (row._id === 'in_delivery' || row._id === 'awaiting_delivery') {
        inDeliveryRevenue += row.revenue;
        inDeliveryProfit += row.profit;
        inDeliveryUnits += row.units;
        inDeliveryOrders += row.orders;
      } else if (row._id === 'pending_admin') {
        pendingAdminOrders += row.orders;
      }
    }

    const netProfit = Number((realizedProfit - totalAdSpend).toFixed(2));

    const catMap = {};
    for (const c of categoryProductsAgg) {
      catMap[c._id] = {
        category: c._id,
        productCount: c.productCount,
        totalStock: c.totalStock,
        adSpend: c.adSpend,
        deliveredUnits: 0,
        inDeliveryUnits: 0,
        realizedRevenue: 0,
        realizedProfit: 0,
        inDeliveryRevenue: 0,
        inDeliveryProfit: 0,
      };
    }
    for (const s of categorySalesAgg) {
      const key = s._id.category;
      if (!catMap[key]) {
        catMap[key] = {
          category: key,
          productCount: 0,
          totalStock: 0,
          adSpend: 0,
          deliveredUnits: 0,
          inDeliveryUnits: 0,
          realizedRevenue: 0,
          realizedProfit: 0,
          inDeliveryRevenue: 0,
          inDeliveryProfit: 0,
        };
      }
      if (s._id.status === 'delivered') {
        catMap[key].deliveredUnits += s.units;
        catMap[key].realizedRevenue += s.revenue;
        catMap[key].realizedProfit += s.profit;
      } else if (s._id.status === 'in_delivery' || s._id.status === 'awaiting_delivery') {
        catMap[key].inDeliveryUnits += s.units;
        catMap[key].inDeliveryRevenue += s.revenue;
        catMap[key].inDeliveryProfit += s.profit;
      }
    }

    res.json({
      success: true,
      kpis: {
        totalProducts,
        realizedRevenue: Number(realizedRevenue.toFixed(2)),
        realizedProfit: Number(realizedProfit.toFixed(2)),
        deliveredUnits,
        deliveredOrders,
        inDeliveryRevenue: Number(inDeliveryRevenue.toFixed(2)),
        inDeliveryProfit: Number(inDeliveryProfit.toFixed(2)),
        inDeliveryUnits,
        inDeliveryOrders,
        pendingAdminOrders,
        totalAdSpend: Number(totalAdSpend.toFixed(2)),
        netProfit,
      },
      byCategory: Object.values(catMap),
      topProducts: topProductsAgg,
      recentSales,
    });
  } catch (err) {
    next(err);
  }
};

const getProductFinancials = async (_req, res, next) => {
  try {
    const [products, salesAgg] = await Promise.all([
      Product.find().sort({ createdAt: -1 }).lean(),
      Sale.aggregate([
        { $match: { status: { $ne: 'cancelled' } } },
        { $unwind: { path: '$items', preserveNullAndEmptyArrays: true } },
        {
          $group: {
            _id: {
              product: { $ifNull: ['$items.product', '$product'] },
              status: '$status',
            },
            units: { $sum: { $ifNull: ['$items.quantity', '$quantity'] } },
            revenue: { $sum: { $ifNull: ['$items.lineTotal', '$totalAmount'] } },
            profit: { $sum: { $ifNull: ['$items.commissionAmount', '$commissionAmount'] } },
          },
        },
      ]),
    ]);

    const salesMap = {};
    for (const row of salesAgg) {
      const pid = row._id.product.toString();
      if (!salesMap[pid]) {
        salesMap[pid] = {
          deliveredUnits: 0,
          inDeliveryUnits: 0,
          realizedRevenue: 0,
          realizedProfit: 0,
          inDeliveryRevenue: 0,
          inDeliveryProfit: 0,
        };
      }
      if (row._id.status === 'delivered') {
        salesMap[pid].deliveredUnits += row.units;
        salesMap[pid].realizedRevenue += row.revenue;
        salesMap[pid].realizedProfit += row.profit;
      } else if (row._id.status === 'in_delivery' || row._id.status === 'awaiting_delivery') {
        salesMap[pid].inDeliveryUnits += row.units;
        salesMap[pid].inDeliveryRevenue += row.revenue;
        salesMap[pid].inDeliveryProfit += row.profit;
      }
    }

    const financials = products.map((p) => {
      const s = salesMap[p._id.toString()] || {
        deliveredUnits: 0,
        inDeliveryUnits: 0,
        realizedRevenue: 0,
        realizedProfit: 0,
        inDeliveryRevenue: 0,
        inDeliveryProfit: 0,
      };
      const netProfit = Number((s.realizedProfit - (p.adSpend || 0)).toFixed(2));
      return {
        id: p._id,
        name: p.name,
        category: p.category,
        price: p.price,
        profitPercentage: p.profitPercentage,
        adSpend: p.adSpend || 0,
        stock: p.stock || 0,
        mainImage: p.images?.find((i) => i.isMain)?.url || p.images?.[0]?.url || null,
        ...s,
        netProfit,
      };
    });

    res.json({
      success: true,
      financials,
    });
  } catch (err) {
    next(err);
  }
};

module.exports = {
  getOverview,
  getProductFinancials,
};
