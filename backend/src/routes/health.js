'use strict';

const { Router } = require('express');
const { pingDb } = require('../lib/db');
const { pingRedis } = require('../lib/redis');
const { validateRequest } = require('../middleware/validateRequest');

const router = Router();

async function checkDependencies() {
  const [database, redis] = await Promise.allSettled([pingDb(), pingRedis()]);
  return {
    database: database.status === 'fulfilled' && database.value === true,
    redis: redis.status === 'fulfilled' && redis.value === true,
  };
}

function livenessHandler(_req, res) {
  return res.status(200).json({ status: 'ok' });
}

async function readinessHandler(_req, res) {
  const dependencies = await checkDependencies();
  const ready = dependencies.database && dependencies.redis;
  return res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not_ready' });
}

/**
 * GET /api/health/live
 * Liveness probe: returns 200 as long as the Express process is running.
 */
router.get('/live', validateRequest(), (_req, res) => {
  return res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

/**
 * GET /api/health/ready
 * Readiness probe: returns 200 if dependencies (database, Redis) are ready for traffic, 503 otherwise.
 */
router.get('/ready', validateRequest(), async (_req, res) => {
  const dependencies = await checkDependencies();
  const ready = dependencies.database && dependencies.redis;

  return res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'not_ready',
    database: dependencies.database ? 'ok' : 'unavailable',
    redis: dependencies.redis ? 'ok' : 'unavailable',
    timestamp: new Date().toISOString(),
  });
});

/**
 * GET /api/health
 * Full diagnostic health check.
 */
router.get('/', validateRequest(), async (req, res) => {
  const dependencies = await checkDependencies();

  const healthy = dependencies.database && dependencies.redis;
  const status = healthy ? 'ok' : 'degraded';

  const body = {
    status,
    version: process.env.npm_package_version || '1.0.0',
    timestamp: new Date().toISOString(),
    services: {
      database: dependencies.database ? 'ok' : 'unavailable',
      redis: dependencies.redis ? 'ok' : 'unavailable',
    },
    requestId: req.id,
  };

  return res.status(healthy ? 200 : 503).json(body);
});

router.livenessHandler = livenessHandler;
router.readinessHandler = readinessHandler;

module.exports = router;
