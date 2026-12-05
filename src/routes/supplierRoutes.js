const express = require('express');
const supplierController = require('../controllers/supplierController');
const {
  requireAuth,
  requireAdmin,
  requireAdminOrModerator,
  requireSupplier,
} = require('../middleware/authMiddleware');

const router = express.Router();

router.use(requireAuth);

router.get('/me/summary', requireSupplier, supplierController.getMySupplierSummary);
router.get('/options', requireAdminOrModerator, supplierController.listSupplierOptions);

router.get('/', requireAdmin, supplierController.listSuppliers);
router.post('/', requireAdmin, supplierController.createSupplier);
router.get('/:id', requireAdmin, supplierController.getSupplierDetail);

module.exports = router;
