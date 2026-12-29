'use strict';

const { Router } = require('express');
const { z } = require('zod');
const { requireAuth } = require('../middleware/auth');
const { createError } = require('../middleware/errorHandler');
const { validateRequest } = require('../middleware/validateRequest');
const {
  createClientSchema,
  updateClientSchema,
  clientIdParamsSchema,
} = require('../lib/validators/client');
const { createMonitorSchema } = require('../lib/validators/monitor');
const logger = require('../lib/logger');
const { assertUrlSafe } = require('../lib/assertUrlSafe');
const { getDb } = require('../lib/db');
const { getRedis } = require('../lib/redis');
const { enqueueSslCheck } = require('../queue');
const { notApplicableCertificateInfo } = require('../net/certificateInfo');
const limits = require('../config/limits');
const { workspaceRequestRateLimiter, monitorCreateExpressRateLimiter } = require('../middleware/rateLimiter');
const { presets } = require('../clients/monitorPresets');
const { summarizeClient } = require('../clients/summarizeClient');
const {
  createStatusPageSchema,
  updateStatusPageSchema,
  statusPageSlugAvailabilityQuerySchema,
} = require('../lib/validators/statusPage');
const {
  requireWorkspaceScope,
  requireWorkspacePermission,
} = require('../workspaces/middleware');
const { registerMaintenanceWindowRoutes } = require('./maintenanceWindowRoutes');
const {
  assertWorkspaceCapacity,
  createWithinWorkspaceLimit,
  assertMinimumMonitorInterval,
} = require('../workspaces/limits');

const router = Router();
router.use(requireAuth, requireWorkspaceScope, workspaceRequestRateLimiter);
router.workspaceScoped = true;

const deleteClientQuerySchema = z.object({
  deleteMonitors: z.enum(['true', 'false']).optional(),
}).strict();

const quickAddSchema = z.object({
  preset: z.enum(Object.keys(presets)),
  url: z.string().url().refine(
    (value) => value.toLowerCase().startsWith('http://')
      || value.toLowerCase().startsWith('https://'),
  ),
  options: z.record(z.unknown()).default({}),
}).strict();

router.get(
  '/',
  requireWorkspacePermission('client:read'),
  validateRequest(),
  async (req, res) => {
    const clients = await req.db.client.findMany({
      orderBy: { name: 'asc' },
      include: {
        monitors: {
          select: {
            id: true,
            url: true,
            status: true,
            certificateInfo: true,
            _count: { select: { incidents: { where: { status: 'OPEN' } } } },
          },
        },
      },
    });

    return res.json({
      data: clients.map(summarizeClient),
    });
  },
);

router.post(
  '/',
  requireWorkspacePermission('client:manage'),
  validateRequest({ body: createClientSchema }),
  async (req, res) => {
    const data = createClientSchema.parse(req.body);
    const client = await createWithinWorkspaceLimit(req.db, {
      model: 'client',
      limit: limits.clientsPerWorkspace,
      errorCode: 'MAX_CLIENTS_REACHED',
      message: 'This workspace has reached its client limit',
    }, (transactionDb) => transactionDb.client.create({ data }));
    return res.status(201).json({ data: client });
  },
);

router.get(
  '/:id',
  requireWorkspacePermission('client:read'),
  validateRequest({ params: clientIdParamsSchema }),
  async (req, res) => {
    const client = await req.db.client.findFirst({ where: { id: req.params.id } });
    if (!client) throw createError('Client not found', 404, 'NOT_FOUND');
    return res.json({ data: client });
  },
);

router.patch(
  '/:id',
  requireWorkspacePermission('client:manage'),
  validateRequest({ params: clientIdParamsSchema, body: updateClientSchema }),
  async (req, res) => {
    const existing = await req.db.client.findFirst({ where: { id: req.params.id } });
    if (!existing) throw createError('Client not found', 404, 'NOT_FOUND');
    const data = updateClientSchema.parse(req.body);
    const client = await req.db.client.update({
      where: { id: existing.id },
      data,
    });
    return res.json({ data: client });
  },
);

router.post(
  '/:id/status-page',
  requireWorkspacePermission('client:manage'),
  validateRequest({ params: clientIdParamsSchema, body: createStatusPageSchema }),
  async (req, res) => {
    const client = await req.db.client.findFirst({ where: { id: req.params.id } });
    if (!client) throw createError('Client not found', 404, 'NOT_FOUND');

    const existing = await req.db.statusPage.findFirst({ where: { clientId: client.id } });
    if (existing) {
      throw createError('This client already has a status page', 409, 'STATUS_PAGE_EXISTS');
    }

    const data = createStatusPageSchema.parse(req.body);
    try {
      const statusPage = await req.db.statusPage.create({
        data: { ...data, clientId: client.id },
      });
      await getRedis().del(`public-status:${statusPage.slug}`);
      return res.status(201).json({ data: statusPage });
    } catch (error) {
      if (error.code === 'P2002') {
        throw createError('A status page already exists for this client or slug', 409, 'STATUS_PAGE_CONFLICT');
      }
      throw error;
    }
  },
);

router.get(
  '/:id/status-page/slug-availability',
  requireWorkspacePermission('client:manage'),
  validateRequest({
    params: clientIdParamsSchema,
    query: statusPageSlugAvailabilityQuerySchema,
  }),
  async (req, res) => {
    const client = await req.db.client.findFirst({ where: { id: req.params.id } });
    if (!client) throw createError('Client not found', 404, 'NOT_FOUND');
    const existing = await getDb().statusPage.findFirst({
      where: { slug: req.query.slug },
      select: { clientId: true },
    });
    return res.json({ data: { available: !existing || existing.clientId === client.id } });
  },
);

router.get(
  '/:id/status-page',
  requireWorkspacePermission('client:read'),
  validateRequest({ params: clientIdParamsSchema }),
  async (req, res) => {
    const client = await req.db.client.findFirst({ where: { id: req.params.id } });
    if (!client) throw createError('Client not found', 404, 'NOT_FOUND');
    const statusPage = await req.db.statusPage.findFirst({ where: { clientId: client.id } });
    if (!statusPage) throw createError('Status page not found', 404, 'NOT_FOUND');
    res.set('Cache-Control', 'no-store');
    return res.json({ data: statusPage });
  },
);

router.patch(
  '/:id/status-page',
  requireWorkspacePermission('client:manage'),
  validateRequest({ params: clientIdParamsSchema, body: updateStatusPageSchema }),
  async (req, res) => {
    const client = await req.db.client.findFirst({ where: { id: req.params.id } });
    if (!client) throw createError('Client not found', 404, 'NOT_FOUND');
    const existing = await req.db.statusPage.findFirst({ where: { clientId: client.id } });
    if (!existing) throw createError('Status page not found', 404, 'NOT_FOUND');

    const data = updateStatusPageSchema.parse(req.body);
    try {
      const statusPage = await req.db.statusPage.update({
        where: { id: existing.id },
        data,
      });
      await getRedis().del(`public-status:${existing.slug}`);
      if (statusPage.slug !== existing.slug) {
        await getRedis().del(`public-status:${statusPage.slug}`);
      }
      return res.json({ data: statusPage });
    } catch (error) {
      if (error.code === 'P2002') {
        throw createError('A status page with this slug already exists', 409, 'STATUS_PAGE_CONFLICT');
      }
      throw error;
    }
  },
);

router.delete(
  '/:id',
  requireWorkspacePermission('client:manage'),
  validateRequest({ params: clientIdParamsSchema, query: deleteClientQuerySchema }),
  async (req, res) => {
    const { deleteMonitors } = deleteClientQuerySchema.parse(req.query);
    const client = await req.db.client.findFirst({ where: { id: req.params.id } });
    if (!client) throw createError('Client not found', 404, 'NOT_FOUND');

    const monitorCount = await req.db.monitor.count({ where: { clientId: client.id } });
    if (monitorCount > 0 && deleteMonitors !== 'true') {
      throw createError(
        'A client with monitors cannot be deleted unless its monitors are deleted too',
        409,
        'CLIENT_HAS_MONITORS',
      );
    }

    // Monitors are removed first because the database restricts deleting a client that still
    // has monitors. Their checks, incidents and notifications are removed by cascade.
    await req.db.$transaction(async (transactionDb) => {
      if (monitorCount > 0) {
        await transactionDb.monitor.deleteMany({ where: { clientId: client.id } });
      }
      await transactionDb.client.delete({ where: { id: client.id } });
    });

    logger.info(
      { clientId: client.id, userId: req.user.id, deletedMonitors: monitorCount },
      'Client deleted',
    );
    return res.status(204).send();
  },
);

router.post(
  '/:id/monitors/quick-add',
  monitorCreateExpressRateLimiter,
  requireWorkspacePermission('monitor:manage'),
  validateRequest({ params: clientIdParamsSchema, body: quickAddSchema }),
  async (req, res) => {
    const client = await req.db.client.findFirst({ where: { id: req.params.id } });
    if (!client) throw createError('Client not found', 404, 'NOT_FOUND');

    const { preset: presetId, url, options } = quickAddSchema.parse(req.body);
    assertMinimumMonitorInterval(60, limits.minimumMonitorIntervalSeconds);
    await assertWorkspaceCapacity(req.db, {
      model: 'monitor',
      limit: limits.monitorsPerWorkspace,
      errorCode: 'MAX_MONITORS_REACHED',
      message: 'This workspace has reached its monitor limit',
    });
    const preset = presets[presetId];
    const validatedOptions = preset.options.parse(options);
    if (preset.requiresHttps && new URL(url).protocol !== 'https:') {
      throw createError('This preset requires an HTTPS URL', 400, 'VALIDATION_ERROR');
    }
    await assertUrlSafe(url);

    const rules = preset.buildRules(validatedOptions);
    const name = `${preset.label} - ${new URL(url).hostname}`.slice(0, 100);
    const monitorData = createMonitorSchema.parse({
      name,
      url,
      clientId: client.id,
      rules,
    });
    const isHttps = url.toLowerCase().startsWith('https://');
    const monitor = await createWithinWorkspaceLimit(req.db, {
      model: 'monitor',
      limit: limits.monitorsPerWorkspace,
      errorCode: 'MAX_MONITORS_REACHED',
      message: 'This workspace has reached its monitor limit',
    }, (transactionDb) => transactionDb.monitor.create({
      data: {
        ...monitorData,
        userId: req.user.id,
        ...(isHttps ? {} : { certificateInfo: notApplicableCertificateInfo() }),
      },
    }));
    if (isHttps && monitor.enabled !== false) {
      try {
        if (getRedis()) {
          enqueueSslCheck(monitor.id, { force: true }).catch((err) => {
            logger.warn(
              { monitorId: monitor.id, err: err?.message },
              'Could not enqueue immediate SSL certificate check; scheduler will retry',
            );
          });
        }
      } catch {
        // Redis unavailable; scheduler will pick up unchecked monitor.
      }
    }
    return res.status(201).json({ data: monitor });
  },
);

registerMaintenanceWindowRoutes(router, {
  resource: 'Client',
  model: 'client',
  targetField: 'clientId',
  readPermission: 'client:read',
  managePermission: 'client:manage',
});

module.exports = router;
