'use strict';

const { Router } = require('express');
const { getDb } = require('../lib/db');
const { requireAuth } = require('../middleware/auth');
const { requirePlatformAdmin } = require('../middleware/platformAdmin');
const { validateRequest } = require('../middleware/validateRequest');
const { getPlatformMetrics } = require('../admin/platformMetrics');

const router = Router();
router.get('/metrics', requireAuth, requirePlatformAdmin, validateRequest(), async (_req, res) => {
  const metrics = await getPlatformMetrics(getDb());
  return res.json({ data: metrics });
});

module.exports = router;
