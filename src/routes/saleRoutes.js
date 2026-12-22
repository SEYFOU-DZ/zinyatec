const express = require('express');
const saleController = require('../controllers/saleController');
const {
  requireAuth,
  requireAdminOrModerator,
  requireAdminOrModeratorOrSupplier,
} = require('../middleware/authMiddleware');

const router = express.Router();

router.use(requireAuth, requireAdminOrModeratorOrSupplier);

router.get('/ecotrack/wilayas', saleController.listEcotrackWilayas);
router.get('/ecotrack/communes', saleController.listEcotrackCommunes);
router.get('/', saleController.listSales);
router.post('/', saleController.createSale);

router.get('/breakdown', requireAdminOrModerator, saleController.getProductSalesBreakdown);
router.post('/ecotrack/sync', requireAdminOrModerator, saleController.syncEcotrackOrders);
router.patch('/:id/confirm', requireAdminOrModerator, saleController.confirmOrder);
router.patch('/:id/status', requireAdminOrModerator, saleController.updateSaleStatus);

module.exports = router;
