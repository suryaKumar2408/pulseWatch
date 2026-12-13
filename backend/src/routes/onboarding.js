'use strict';

const { Router } = require('express');
const { requireAuth } = require('../middleware/auth');
const { validateRequest } = require('../middleware/validateRequest');
const { workspaceRequestRateLimiter } = require('../middleware/rateLimiter');
const { requireWorkspaceScope } = require('../workspaces/middleware');
const { getOnboardingChecklist } = require('../onboarding/onboardingService');

const router = Router();
router.use(requireAuth, requireWorkspaceScope, workspaceRequestRateLimiter);
router.workspaceScoped = true;

router.get('/', validateRequest(), async (req, res) => {
  const checklist = await getOnboardingChecklist(req.db, req.workspaceId);
  return res.json({ data: checklist });
});

router.post('/report-previewed', validateRequest(), async (req, res) => {
  await req.db.onboardingProgress.upsert({
    where: { workspaceId: req.workspaceId },
    create: { reportPreviewedAt: new Date() },
    update: { reportPreviewedAt: new Date() },
  });
  return res.status(204).send();
});

module.exports = router;
