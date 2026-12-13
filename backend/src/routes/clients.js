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
const { assertUrlSafe } = require('../lib/assertUrlSafe');
const { presets } = require('../clients/monitorPresets');
const { summarizeClient } = require('../clients/summarizeClient');
const {
  requireWorkspaceScope,
  requireWorkspacePermission,
} = require('../workspaces/middleware');

const router = Router();
router.use(requireAuth, requireWorkspaceScope);
router.workspaceScoped = true;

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
    const client = await req.db.client.create({ data });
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

router.delete(
  '/:id',
  requireWorkspacePermission('client:manage'),
  validateRequest({ params: clientIdParamsSchema }),
  async (req, res) => {
    const client = await req.db.client.findFirst({ where: { id: req.params.id } });
    if (!client) throw createError('Client not found', 404, 'NOT_FOUND');
    const monitorCount = await req.db.monitor.count({ where: { clientId: client.id } });
    if (monitorCount > 0) {
      throw createError('A client with monitors cannot be deleted', 409, 'CLIENT_HAS_MONITORS');
    }
    await req.db.client.delete({ where: { id: client.id } });
    return res.status(204).send();
  },
);

router.post(
  '/:id/monitors/quick-add',
  requireWorkspacePermission('monitor:manage'),
  validateRequest({ params: clientIdParamsSchema, body: quickAddSchema }),
  async (req, res) => {
    const client = await req.db.client.findFirst({ where: { id: req.params.id } });
    if (!client) throw createError('Client not found', 404, 'NOT_FOUND');

    const { preset: presetId, url, options } = quickAddSchema.parse(req.body);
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
    const monitor = await req.db.monitor.create({
      data: { ...monitorData, userId: req.user.id },
    });
    return res.status(201).json({ data: monitor });
  },
);

module.exports = router;
