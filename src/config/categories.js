// Category definitions with smart category-specific size/variant presets

const CATEGORIES = {
  clothing: {
    key: 'clothing',
    sizes: ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'],
  },
  shoes: {
    key: 'shoes',
    sizes: ['36', '37', '38', '39', '40', '41', '42', '43', '44', '45'],
  },
  electronics: {
    key: 'electronics',
    sizes: ['Standard', '64GB', '128GB', '256GB', '512GB', '1TB'],
  },
  appliances: {
    key: 'appliances',
    sizes: ['Compact', 'Standard', 'Large', 'XL', '100L', '200L', '300L+'],
  },
  accessories: {
    key: 'accessories',
    sizes: ['One Size', 'Small', 'Medium', 'Large', '38mm', '42mm', '46mm'],
  },
  beauty: {
    key: 'beauty',
    sizes: ['30ml', '50ml', '100ml', '200ml', '500ml', 'Set'],
  },
  home_decor: {
    key: 'home_decor',
    sizes: ['Small', 'Medium', 'Large', 'XL', 'Standard'],
  },
  other: {
    key: 'other',
    sizes: ['Standard', 'One Size', 'Small', 'Medium', 'Large'],
  },
};

const CATEGORY_KEYS = Object.keys(CATEGORIES);

module.exports = {
  CATEGORIES,
  CATEGORY_KEYS,
};
