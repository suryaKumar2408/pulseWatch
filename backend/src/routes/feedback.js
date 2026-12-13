'use strict';

const { Router } = require('express');
const { requireAuth } = require('../middleware/auth');
const { validateRequest } = require('../middleware/validateRequest');
const {
  feedbackRateLimiter,
  workspaceRequestRateLimiter,
} = require('../middleware/rateLimiter');
const { createFeedbackSchema } = require('../lib/validators/feedback');
const { requireWorkspaceScope } = require('../workspaces/middleware');

const router = Router();
router.use(requireAuth, requireWorkspaceScope, workspaceRequestRateLimiter);
router.workspaceScoped = true;

router.post('/', feedbackRateLimiter, validateRequest({ body: createFeedbackSchema }), async (req, res) => {
  const { message } = createFeedbackSchema.parse(req.body);
  const feedback = await req.db.feedback.create({
    data: { userId: req.user.id, message },
    select: { id: true, createdAt: true },
  });
  return res.status(201).json({ data: feedback });
});

module.exports = router;
