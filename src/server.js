require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');

const connectDB = require('./config/db');
const sanitizeInputs = require('./middleware/sanitizeMiddleware');
const { notFoundHandler, errorHandler } = require('./middleware/errorMiddleware');

const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');
const supplierRoutes = require('./routes/supplierRoutes');
const productRoutes = require('./routes/productRoutes');
const saleRoutes = require('./routes/saleRoutes');
const analyticsRoutes = require('./routes/analyticsRoutes');

const app = express();

// Trust proxy if behind reverse proxy (Nginx / Render / Railway / Vercel)
app.set('trust proxy', 1);

// 1. Security HTTP headers
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

// 2. Strict CORS configuration: ONLY allow FRONTEND_URL from .env
const allowedOrigin = process.env.FRONTEND_URL;
app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests only if origin matches FRONTEND_URL
      // (In server-to-server or health check without Origin header, block or allow?
      // To be strict for browser API calls, allow exact match with FRONTEND_URL;
      // allow undefined origin only in non-browser health checks if needed, or strictly check)
      if (!origin) {
        return callback(null, true);
      }
      if (allowedOrigin && origin === allowedOrigin) {
        return callback(null, true);
      }
      return callback(new Error(`CORS blocked for origin: ${origin}`));
    },
    credentials: true, // Required to receive & set HttpOnly cookies
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);

// 3. Global API Rate Limiting
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 500,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many requests from this IP, please try again later.',
  },
});
app.use('/api', apiLimiter);

// 4. Body & Cookie Parsers + NoSQL Injection Sanitization
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(cookieParser());
app.use(sanitizeInputs);

// 5. Health Check
app.get('/api/health', (_req, res) => {
  res.json({ success: true, service: 'zinyatec-api', status: 'ok' });
});

// 6. API Routes
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/suppliers', supplierRoutes);
app.use('/api/products', productRoutes);
app.use('/api/sales', saleRoutes);
app.use('/api/analytics', analyticsRoutes);

// 7. Error Handling
app.use(notFoundHandler);
app.use(errorHandler);

const PORT = process.env.PORT || 5000;

connectDB().then(() => {
  app.listen(PORT, () => {
    console.log(`[Server] zinyatec API running on port ${PORT}`);
    console.log(`[Server] Allowed CORS origin: ${allowedOrigin || 'NOT SET'}`);
  });
});
