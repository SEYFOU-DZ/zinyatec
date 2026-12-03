const express = require('express');
const userController = require('../controllers/userController');
const { requireAuth, requireAdmin } = require('../middleware/authMiddleware');

const router = express.Router();

// Strictly Admin-only routes
router.use(requireAuth, requireAdmin);

router.get('/', userController.listUsers);
router.patch('/:id/role', userController.updateUserRole);

module.exports = router;
