const express = require('express');
const productController = require('../controllers/productController');
const {
  requireAuth,
  requireAdminOrModerator,
  requireAdminOrModeratorOrSupplier,
} = require('../middleware/authMiddleware');
const { upload } = require('../config/cloudinary');

const router = express.Router();

router.use(requireAuth, requireAdminOrModeratorOrSupplier);

router.get('/categories', productController.getCategories);
router.get('/barcode/:barcode', productController.getProductByBarcode);
router.get('/', productController.listProducts);
router.get('/:id', productController.getProductById);

router.post('/', requireAdminOrModerator, upload.array('images', 10), productController.createProduct);
router.put('/:id', requireAdminOrModerator, upload.array('images', 10), productController.updateProduct);
router.post('/:id/ad-spend', requireAdminOrModerator, productController.addAdSpend);
router.delete('/:id', requireAdminOrModerator, productController.deleteProduct);

module.exports = router;
