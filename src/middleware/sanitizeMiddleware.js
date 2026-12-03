/**
 * Recursively strips MongoDB operators ($...) and dotted keys from objects
 * to prevent NoSQL injection without mutating read-only Express 5 properties.
 */
const cleanObject = (obj) => {
  if (Array.isArray(obj)) {
    return obj.map(cleanObject);
  }
  if (obj !== null && typeof obj === 'object') {
    const cleaned = {};
    for (const key of Object.keys(obj)) {
      if (key.startsWith('$') || key.includes('.')) {
        continue;
      }
      cleaned[key] = cleanObject(obj[key]);
    }
    return cleaned;
  }
  return obj;
};

const sanitizeInputs = (req, _res, next) => {
  if (req.body && typeof req.body === 'object') {
    req.body = cleanObject(req.body);
  }
  if (req.params && typeof req.params === 'object') {
    req.params = cleanObject(req.params);
  }
  if (req.query && typeof req.query === 'object') {
    const cleanedQuery = cleanObject(req.query);
    for (const key of Object.keys(req.query)) {
      if (!(key in cleanedQuery)) {
        delete req.query[key];
      } else {
        req.query[key] = cleanedQuery[key];
      }
    }
  }
  next();
};

module.exports = sanitizeInputs;
