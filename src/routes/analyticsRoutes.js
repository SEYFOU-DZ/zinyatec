const express = require('express');
const analyticsController = require('../controllers/analyticsController');
const { requireAuth, requireAdminOrModerator } = require('../middleware/authMiddleware');

const router = express.Router();

router.use(requireAuth, requireAdminOrModerator);

router.get('/overview', analyticsController.getOverview);
router.get('/products', analyticsController.getProductFinancials);

module.exports = router;
