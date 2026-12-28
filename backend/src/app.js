'use strict';

// Patch Express to forward async errors to the centralized error handler.
// Must be required before any route definitions.
require('express-async-errors');

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const pinoHttp = require('pino-http');

const config = require('./config');
const logger = require('./lib/logger');
const requestIdMiddleware = require('./middleware/requestId');
const { globalRateLimiter } = require('./middleware/rateLimiter');
const { errorHandler, createError } = require('./middleware/errorHandler');

const healthRouter    = require('./routes/health');
const authRouter      = require('./routes/auth');
const monitorsRouter    = require('./routes/monitors');
const incidentsRouter   = require('./routes/incidents');
const notificationsRouter = require('./routes/notifications');
const analyticsRouter     = require('./routes/analytics');
const secretsRouter       = require('./routes/secrets');
const workspacesRouter    = require('./routes/workspaces');
const clientsRouter       = require('./routes/clients');
const publicStatusRouter  = require('./routes/publicStatus');
const monthlyReportsRouter = require('./routes/monthlyReports');
const onboardingRouter = require('./routes/onboarding');
const feedbackRouter = require('./routes/feedback');
const adminRouter = require('./routes/admin');

const routeMounts = [
  { path: '/api/health', router: healthRouter },
  { path: '/api/v1/auth', router: authRouter },
  { path: '/api/v1/monitors', router: monitorsRouter },
  { path: '/api/v1/incidents', router: incidentsRouter },
  { path: '/api/v1/notifications', router: notificationsRouter },
  { path: '/api/v1/analytics', router: analyticsRouter },
  { path: '/api/v1/secrets', router: secretsRouter },
  { path: '/api/v1/workspaces', router: workspacesRouter },
  { path: '/api/clients', router: clientsRouter },
  { path: '/api/reports', router: monthlyReportsRouter },
  { path: '/api/v1/onboarding', router: onboardingRouter },
  { path: '/api/v1/feedback', router: feedbackRouter },
  { path: '/api/v1/admin', router: adminRouter },
  { path: '/api/public/status', router: publicStatusRouter },
];

/**
 * Creates and configures the Express application.
 * Exported as a factory to allow clean instantiation in tests.
 */
function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  // Assign IDs before any middleware can reject a request.
  app.use(requestIdMiddleware);

  // Log every request with its ID, including middleware rejections.
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => req.id,
      redact: ['req.headers.authorization', 'req.headers.cookie'],
      autoLogging: {
        ignore: (req) =>
          config.NODE_ENV === 'production' && req.url === '/api/health',
      },
      customLogLevel: (_req, res) => {
        if (res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
    })
  );

  // ── Security headers ────────────────────────────────────────────────────
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          fontSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameSrc: ["'none'"],
        },
      },
      frameguard: { action: 'deny' },
      hidePoweredBy: true,
      hsts: {
        maxAge: 31536000,
        includeSubDomains: true,
        preload: true,
      },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    })
  );

  // ── CORS ────────────────────────────────────────────────────────────────
  const allowedOrigins = config.CORS_ORIGIN.split(',').map((origin) => origin.trim());
  app.use(
    cors({
      origin: (origin, callback) => {
        // Requests without an Origin header are not browser cross-origin requests.
        if (!origin) return callback(null, true);
        if (allowedOrigins.includes(origin)) return callback(null, true);
        callback(createError('Origin is not allowed', 403, 'CORS_ORIGIN_DENIED'));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
    })
  );

  // ── Rate limiting ────────────────────────────────────────────────────────
  app.use('/api', globalRateLimiter);

  // ── Body parsing ─────────────────────────────────────────────────────────
  app.use(express.json({ limit: '512kb' }));
  app.use(express.urlencoded({ extended: false, limit: '512kb' }));

  // ── Routes ───────────────────────────────────────────────────────────────
  app.use(routeMounts[0].path, routeMounts[0].router);
  app.get('/health', healthRouter.livenessHandler);
  app.get('/ready', healthRouter.readinessHandler);

  routeMounts.slice(1).forEach(({ path, router }) => app.use(path, router));

  // ── 404 handler ──────────────────────────────────────────────────────────
  app.use((_req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'The requested resource does not exist',
      },
    });
  });

  // ── Centralized error handler ────────────────────────────────────────────
  // Must be the last middleware registered
  app.use(errorHandler);

  return app;
}

createApp.routeMounts = routeMounts;
createApp.SESSION_COOKIE_PATH = authRouter.SESSION_COOKIE_PATH;

module.exports = createApp;
