const express = require('express');
const externalController = require('../controllers/externalController');

const router = express.Router();

router.use(externalController.authenticateSupplierApiKey);

router.get('/products', externalController.listMyProducts);
router.get('/wilayas', externalController.listWilayas);
router.get('/communes', externalController.listCommunes);
router.post('/orders', externalController.createExternalOrder);

module.exports = router;
