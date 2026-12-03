const express = require('express');
const productController = require('../controllers/productController');
const { requireAuth, requireAdminOrModerator } = require('../middleware/authMiddleware');
const { upload } = require('../config/cloudinary');

const router = express.Router();

router.use(requireAuth, requireAdminOrModerator);

router.get('/categories', productController.getCategories);
router.get('/', productController.listProducts);
router.get('/:id', productController.getProductById);
router.post('/', upload.array('images', 10), productController.createProduct);
router.put('/:id', upload.array('images', 10), productController.updateProduct);
router.post('/:id/ad-spend', productController.addAdSpend);
router.delete('/:id', productController.deleteProduct);

module.exports = router;
