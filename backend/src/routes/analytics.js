'use strict';

const { Router } = require('express');
const { workspaceRequestRateLimiter } = require('../middleware/rateLimiter');
const { requireAuth } = require('../middleware/auth');
const { analyticsQuerySchema } = require('../lib/validators/analytics');
const { getUserAnalytics } = require('../analytics/analyticsService');
const { validateRequest } = require('../middleware/validateRequest');
const {
  requireWorkspaceScope,
  requireWorkspacePermission,
} = require('../workspaces/middleware');

const router = Router();

router.use(requireAuth, requireWorkspaceScope, workspaceRequestRateLimiter);
router.workspaceScoped = true;

// ── GET /api/v1/analytics ─────────────────────────────────────────────────────
// Returns aggregated monitoring analytics across all monitors for the authenticated user

router.get('/', requireWorkspacePermission('analytics:read'), validateRequest({ query: analyticsQuerySchema }), async (req, res) => {
  const { period, from, to } = analyticsQuerySchema.parse(req.query);

  const db = req.db;

  const analytics = await getUserAnalytics(db, {
    userId: req.user.id,
    workspaceId: req.workspaceId,
    period,
    from,
    to,
  });

  return res.json({
    data: analytics,
  });
});

module.exports = router;
