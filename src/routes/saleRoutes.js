const express = require('express');
const saleController = require('../controllers/saleController');
const { requireAuth, requireAdminOrModerator } = require('../middleware/authMiddleware');

const router = express.Router();

router.use(requireAuth, requireAdminOrModerator);

router.get('/', saleController.listSales);
router.get('/breakdown', saleController.getProductSalesBreakdown);
router.get('/ecotrack/wilayas', saleController.listEcotrackWilayas);
router.get('/ecotrack/communes', saleController.listEcotrackCommunes);
router.post('/', saleController.createSale);
router.patch('/:id/status', saleController.updateSaleStatus);

module.exports = router;
