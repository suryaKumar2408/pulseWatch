'use strict';

const { Router } = require('express');
const { getDb } = require('../lib/db');
const { getRedis } = require('../lib/redis');
const { validateRequest } = require('../middleware/validateRequest');
const { statusPageSlugParamsSchema } = require('../lib/validators/statusPage');
const { createError } = require('../middleware/errorHandler');
const { toPublicStatusPage } = require('../statusPages/statusPageService');

const router = Router();
const CACHE_TTL_SECONDS = 30;

router.get('/:slug', validateRequest({ params: statusPageSlugParamsSchema }), async (req, res) => {
  const redis = getRedis();
  const cacheKey = `public-status:${req.params.slug}`;
  const cached = await redis.get(cacheKey);
  if (cached !== null) {
    return res.json({ data: JSON.parse(cached) });
  }

  const now = new Date();
  const page = await getDb().statusPage.findFirst({
    where: { slug: req.params.slug, published: true },
    select: {
      title: true,
      accentColor: true,
      client: {
        select: {
          monitors: {
            select: {
              name: true,
              status: true,
              checkResults: {
                where: { checkedAt: { gte: new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000) } },
                select: { success: true, checkedAt: true },
              },
              incidents: {
                where: { startedAt: { gte: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) } },
                select: { status: true, startedAt: true, resolvedAt: true },
              },
            },
          },
        },
      },
    },
  });
  if (!page) throw createError('Status page not found', 404, 'NOT_FOUND');

  const data = toPublicStatusPage(page, now);
  await redis.setex(cacheKey, CACHE_TTL_SECONDS, JSON.stringify(data));
  return res.json({ data });
});

module.exports = router;
