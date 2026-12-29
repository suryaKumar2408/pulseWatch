'use strict';

const { Router } = require('express');

const logger = require('../lib/logger');
const { requireAuth } = require('../middleware/auth');
const { createError } = require('../middleware/errorHandler');
const { createMonitorSchema, updateMonitorSchema, listMonitorsSchema } = require('../lib/validators/monitor');
const { listChecksSchema } = require('../lib/validators/check');
const { listIncidentsSchema } = require('../lib/validators/incident');
const { listNotificationsSchema } = require('../lib/validators/notification');
const { analyticsQuerySchema } = require('../lib/validators/analytics');
const { getMonitorAnalytics } = require('../analytics/analyticsService');
const { maskWebhookRecipient } = require('../notifications/notificationService');
const { registerMaintenanceWindowRoutes } = require('./maintenanceWindowRoutes');
const { assertUrlSafe } = require('../lib/assertUrlSafe');
const { validateRequest, idParamsSchema } = require('../middleware/validateRequest');
const { createRedisRateLimiter } = require('../middleware/rateLimiter');
const { enforceMinimumMonitorInterval } = require('../middleware/monitorIntervalLimit');
const { safeFetch, SafeFetchError } = require('../net/safeFetch');
const { getCertificateInfo, notApplicableCertificateInfo } = require('../net/certificateInfo');
const { getRedis } = require('../lib/redis');
const { enqueueSslCheck } = require('../queue');
const { evaluateRules } = require('../rules/evaluateRules');
const { presets } = require('../clients/monitorPresets');
const { z } = require('zod');
const limits = require('../config/limits');
const { workspaceRequestRateLimiter, monitorCreateExpressRateLimiter } = require('../middleware/rateLimiter');
const {
  requireWorkspaceScope,
  requireWorkspacePermission,
} = require('../workspaces/middleware');
const {
  assertWorkspaceCapacity,
  createWithinWorkspaceLimit,
  assertMinimumMonitorInterval,
} = require('../workspaces/limits');

const router = Router();

// All monitor routes require authentication.
// req.user.id is set by requireAuth and scopes every query.
router.use(requireAuth, requireWorkspaceScope, workspaceRequestRateLimiter);
router.workspaceScoped = true;

const testMonitorSchema = z.object({
  preset: z.enum(Object.keys(presets)),
  url: z.string().url().max(2048).refine((value) => {
    try {
      return ['http:', 'https:'].includes(new URL(value).protocol);
    } catch {
      return false;
    }
  }),
  method: z.enum(['GET', 'HEAD']).default('GET'),
  timeoutSeconds: z.number().int().min(1).max(30).optional(),
  expectedCodes: z.array(z.number().int().min(100).max(599)).min(1).max(20).optional(),
  options: z.record(z.unknown()).default({}),
}).strict();

const monitorTestRateLimiter = createRedisRateLimiter({
  keyPrefix: 'monitor-test',
  windowMs: 60 * 1000,
  max: 10,
  keyGenerator: (req) => `${req.workspaceId}:${req.user.id}`,
});

router.post(
  '/test',
  requireWorkspacePermission('monitor:manage'),
  monitorTestRateLimiter,
  validateRequest({ body: testMonitorSchema }),
  async (req, res) => {
    const {
      preset: presetId,
      url,
      method,
      timeoutSeconds,
      expectedCodes,
      options,
    } = testMonitorSchema.parse(req.body);
    const preset = presets[presetId];
    const validatedOptions = preset.options.parse(options);
    if (preset.requiresHttps && new URL(url).protocol !== 'https:') {
      throw createError('This preset requires an HTTPS URL', 400, 'VALIDATION_ERROR');
    }

    const startedAt = Date.now();
    if (presetId === 'ssl_expiring') {
      const target = new URL(url);
      const certificateInfo = await getCertificateInfo(
        target.hostname,
        Number(target.port || 443),
      );
      return res.json({
        data: {
          passed: certificateInfo.valid,
          message: certificateInfo.valid
            ? `SSL certificate is valid for ${certificateInfo.daysRemaining} more days.`
            : certificateInfo.error || 'SSL certificate is invalid.',
          statusCode: null,
          responseTimeMs: Date.now() - startedAt,
          sslDaysRemaining: certificateInfo.daysRemaining,
          sslStatus: certificateInfo.status,
        },
      });
    }

    const defaultTimeoutMs = presetId === 'slow_response'
      ? Math.min(30_000, validatedOptions.milliseconds + 1_000)
      : 5000;
    const timeoutMs = timeoutSeconds !== undefined
      ? Math.min(30_000, timeoutSeconds * 1000)
      : defaultTimeoutMs;
    let response;
    try {
      response = await safeFetch(url, { method, timeoutMs, maxResponseBytes: 1024 * 1024 });
    } catch (error) {
      if (!(error instanceof SafeFetchError)) throw error;
      return res.json({
        data: {
          passed: false,
          message: error.message,
          statusCode: null,
          responseTimeMs: Date.now() - startedAt,
        },
      });
    }

    const rules = presetId === 'website_is_up' && expectedCodes?.length
      ? [{ type: 'status_code_in', value: expectedCodes }]
      : preset.buildRules(validatedOptions);

    const evaluation = evaluateRules({
      statusCode: response.status,
      latencyMs: Date.now() - startedAt,
      bodyText: response.bodyText,
    }, rules);
    const firstResult = evaluation.results[0];
    const message = presetId === 'website_is_up'
      ? (evaluation.passed
        ? `Website responded with HTTP ${response.status}.`
        : `Website responded with HTTP ${response.status}; expected ${(expectedCodes?.length ? expectedCodes : [200]).join(', ')}.`)
      : firstResult?.message || (evaluation.passed
        ? 'Website responded successfully.'
        : 'The monitor check did not pass.');
    return res.json({
      data: {
        passed: evaluation.passed,
        message,
        statusCode: response.status,
        responseTimeMs: Date.now() - startedAt,
      },
    });
  },
);

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Fetches a monitor owned by the requesting user, or throws 404.
 */
async function requireMonitorOwnership(db, monitorId, userId, workspaceId) {
  const monitor = await db.monitor.findFirst({
    where: { id: monitorId, userId },
  });
  if (!monitor || (monitor.workspaceId && monitor.workspaceId !== workspaceId)) {
    throw createError('Monitor not found', 404, 'NOT_FOUND');
  }
  return monitor;
}

async function assertMonitorSecret(db, secretId, userId, kind, label) {
  if (secretId == null) return;
  const secret = await db.secret.findFirst({
    where: { id: secretId, userId, kind },
    select: { id: true },
  });
  if (!secret) throw createError(`Monitor ${label} secret not found`, 400, 'VALIDATION_ERROR');
}

async function assertNotificationChannels(db, channelIds, userId) {
  if (channelIds === undefined) return;
  const uniqueIds = [...new Set(channelIds)];
  const owned = await db.notificationChannelEndpoint.findMany({
    where: { id: { in: uniqueIds }, userId },
    select: { id: true },
  });
  if (owned.length !== uniqueIds.length) {
    throw createError('One or more notification channels were not found', 400, 'VALIDATION_ERROR');
  }
}

function isHttpsUrl(url) {
  return typeof url === 'string' && url.toLowerCase().startsWith('https://');
}

function scheduleImmediateSslCheck(monitor, options = {}) {
  if (!monitor || !monitor.enabled || !isHttpsUrl(monitor.url)) return;
  try {
    if (!getRedis()) return;
  } catch {
    return;
  }
  Promise.resolve()
    .then(() => enqueueSslCheck(monitor.id, { force: Boolean(options.force) }))
    .catch((err) => {
      logger.warn(
        { monitorId: monitor.id, err: err?.message },
        'Could not enqueue immediate SSL certificate check; scheduler will retry',
      );
    });
}

// ── POST /api/v1/monitors ─────────────────────────────────────────────────────

router.post('/', monitorCreateExpressRateLimiter, requireWorkspacePermission('monitor:manage'), enforceMinimumMonitorInterval, validateRequest({ body: createMonitorSchema }), async (req, res) => {
  const data = createMonitorSchema.parse(req.body);

  assertMinimumMonitorInterval(data.intervalSeconds, limits.minimumMonitorIntervalSeconds);
  await assertWorkspaceCapacity(req.db, {
    model: 'monitor',
    limit: limits.monitorsPerWorkspace,
    errorCode: 'MAX_MONITORS_REACHED',
    message: 'This workspace has reached its monitor limit',
  });
  await assertUrlSafe(data.url);

  const db = req.db;
  const client = await db.client.findFirst({
    where: { id: data.clientId },
    select: { id: true },
  });
  if (!client) throw createError('Client not found', 404, 'NOT_FOUND');
  const clientId = client.id;
  await assertMonitorSecret(db, data.authSecretId, req.user.id, 'MONITOR_AUTH_TOKEN', 'auth');
  await assertMonitorSecret(db, data.headerSecretId, req.user.id, 'MONITOR_CUSTOM_HEADER', 'header');
  await assertNotificationChannels(db, data.notificationChannelIds, req.user.id);
  const monitor = await createWithinWorkspaceLimit(db, {
    model: 'monitor',
    limit: limits.monitorsPerWorkspace,
    errorCode: 'MAX_MONITORS_REACHED',
    message: 'This workspace has reached its monitor limit',
  }, (transactionDb) => transactionDb.monitor.create({
    data: {
      ...data,
      clientId,
      userId: req.user.id,
      ...(isHttpsUrl(data.url) ? {} : { certificateInfo: notApplicableCertificateInfo() }),
      ...(data.notificationChannelIds !== undefined
        ? {
          notificationChannelIds: [...new Set(data.notificationChannelIds)],
          notificationChannelsConfigured: true,
        }
        : {}),
    },
  }));

  scheduleImmediateSslCheck(monitor, { force: true });

  logger.info({ monitorId: monitor.id, userId: req.user.id }, 'Monitor created');

  return res.status(201).json({ data: monitor });
});

// ── GET /api/v1/monitors ──────────────────────────────────────────────────────

router.get('/', requireWorkspacePermission('monitor:read'), validateRequest({ query: listMonitorsSchema }), async (req, res) => {
  const { page, limit, status, enabled, clientId, sort, order } = listMonitorsSchema.parse(req.query);

  const where = { userId: req.user.id };
  if (status !== undefined) where.status = status;
  if (enabled !== undefined) where.enabled = enabled;
  if (clientId !== undefined) where.clientId = clientId;

  const skip = (page - 1) * limit;

  const db = req.db;
  const [monitors, total] = await Promise.all([
    db.monitor.findMany({
      where,
      orderBy: { [sort]: order },
      skip,
      take: limit,
    }),
    db.monitor.count({ where }),
  ]);

  return res.json({
    data: monitors,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  });
});

// ── GET /api/v1/monitors/:id ──────────────────────────────────────────────────

router.get('/:id', requireWorkspacePermission('monitor:read'), validateRequest({ params: idParamsSchema }), async (req, res) => {
  const db = req.db;
  const monitor = await requireMonitorOwnership(db, req.params.id, req.user.id, req.workspaceId);
  return res.json({ data: monitor });
});

// ── GET /api/v1/monitors/:id/checks (and /history) ─────────────────────────────

async function handleGetChecks(req, res) {
  const { page, limit, success, from, to, order } = listChecksSchema.parse(req.query);

  const db = req.db;
  // Ensure the monitor exists and is owned by the authenticated user
  const monitor = await requireMonitorOwnership(db, req.params.id, req.user.id, req.workspaceId);

  const where = {
    monitorId: monitor.id,
  };

  if (success !== undefined) {
    where.success = success;
  }

  if (from || to) {
    where.checkedAt = {};
    if (from) where.checkedAt.gte = from;
    if (to) where.checkedAt.lte = to;
  }

  const skip = (page - 1) * limit;

  const [checks, total] = await Promise.all([
    db.checkResult.findMany({
      where,
      orderBy: { checkedAt: order },
      skip,
      take: limit,
    }),
    db.checkResult.count({ where }),
  ]);

  return res.json({
    data: checks,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  });
}

router.get('/:id/checks', requireWorkspacePermission('monitor:read'), validateRequest({ params: idParamsSchema, query: listChecksSchema }), handleGetChecks);
router.get('/:id/history', requireWorkspacePermission('monitor:read'), validateRequest({ params: idParamsSchema, query: listChecksSchema }), handleGetChecks);

// ── GET /api/v1/monitors/:id/incidents ────────────────────────────────────────

router.get('/:id/incidents', requireWorkspacePermission('monitor:read'), validateRequest({ params: idParamsSchema, query: listIncidentsSchema }), async (req, res) => {
  const { page, limit, status, order } = listIncidentsSchema.parse(req.query);

  const db = req.db;
  // Ensure the monitor exists and is owned by the authenticated user
  const monitor = await requireMonitorOwnership(db, req.params.id, req.user.id, req.workspaceId);

  const where = {
    monitorId: monitor.id,
  };

  if (status !== undefined) {
    where.status = status;
  }

  const skip = (page - 1) * limit;

  const [incidents, total] = await Promise.all([
    db.incident.findMany({
      where,
      orderBy: { startedAt: order },
      skip,
      take: limit,
    }),
    db.incident.count({ where }),
  ]);

  return res.json({
    data: incidents,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  });
});

// ── GET /api/v1/monitors/:id/notifications ────────────────────────────────────

router.get('/:id/notifications', requireWorkspacePermission('monitor:read'), validateRequest({ params: idParamsSchema, query: listNotificationsSchema }), async (req, res) => {
  const { page, limit, status, event, order } = listNotificationsSchema.parse(req.query);

  const db = req.db;
  // Ownership verification
  const monitor = await requireMonitorOwnership(db, req.params.id, req.user.id, req.workspaceId);

  const where = {
    monitorId: monitor.id,
  };

  if (status !== undefined) where.status = status;
  if (event !== undefined)  where.event  = event;

  const skip = (page - 1) * limit;

  const [notifications, total] = await Promise.all([
    db.notification.findMany({
      where,
      orderBy: { createdAt: order },
      skip,
      take: limit,
    }),
    db.notification.count({ where }),
  ]);

  return res.json({
    data: notifications.map(maskWebhookRecipient),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  });
});

// ── GET /api/v1/monitors/:id/analytics ────────────────────────────────────────

router.get('/:id/analytics', requireWorkspacePermission('monitor:read'), validateRequest({ params: idParamsSchema, query: analyticsQuerySchema }), async (req, res) => {
  const { period, from, to } = analyticsQuerySchema.parse(req.query);

  const db = req.db;
  // Ownership check
  const monitor = await requireMonitorOwnership(db, req.params.id, req.user.id, req.workspaceId);

  const analytics = await getMonitorAnalytics(db, {
    monitorId: monitor.id,
    clientId: monitor.clientId,
    period,
    from,
    to,
  });

  return res.json({
    data: analytics,
  });
});

// ── PATCH /api/v1/monitors/:id ────────────────────────────────────────────────

router.patch('/:id', requireWorkspacePermission('monitor:manage'), enforceMinimumMonitorInterval, validateRequest({ params: idParamsSchema, body: updateMonitorSchema }), async (req, res) => {
  const data = updateMonitorSchema.parse(req.body);

  // Validate new URL if being changed
  if (data.url !== undefined) {
    await assertUrlSafe(data.url);
  }

  const db = req.db;

  // Ownership check — ensures we update only records owned by this user
  const existing = await requireMonitorOwnership(db, req.params.id, req.user.id, req.workspaceId);
  if (data.clientId !== undefined) {
    const client = await db.client.findFirst({
      where: { id: data.clientId },
      select: { id: true },
    });
    if (!client) throw createError('Client not found', 404, 'NOT_FOUND');
  }
  const authSecretId = data.authSecretId === undefined
    ? existing.authSecretId
    : data.authSecretId;
  const headerSecretId = data.headerSecretId === undefined
    ? existing.headerSecretId
    : data.headerSecretId;
  if (authSecretId != null && headerSecretId != null) {
    throw createError(
      'Configure either a bearer token or a custom header, not both',
      400,
      'VALIDATION_ERROR',
    );
  }
  await assertMonitorSecret(db, authSecretId, req.user.id, 'MONITOR_AUTH_TOKEN', 'auth');
  await assertMonitorSecret(db, headerSecretId, req.user.id, 'MONITOR_CUSTOM_HEADER', 'header');
  await assertNotificationChannels(db, data.notificationChannelIds, req.user.id);

  // Validate cross-field constraints between incoming updates and existing values
  const effectiveTimeout = data.timeoutSeconds ?? existing.timeoutSeconds;
  const effectiveInterval = data.intervalSeconds ?? existing.intervalSeconds;
  assertMinimumMonitorInterval(effectiveInterval, limits.minimumMonitorIntervalSeconds);
  if (effectiveTimeout >= effectiveInterval) {
    throw createError(
      'Timeout must be less than the monitoring interval',
      400,
      'VALIDATION_ERROR'
    );
  }

  const urlChanged = data.url !== undefined && data.url !== existing.url;
  const monitor = await db.monitor.update({
    where: { id: req.params.id },
    data: {
      ...data,
      ...(urlChanged
        ? {
          certificateCheckedAt: null,
          certificateInfo: isHttpsUrl(data.url) ? null : notApplicableCertificateInfo(),
          certificateAlertState: null,
        }
        : {}),
      ...(data.notificationChannelIds !== undefined
        ? {
          notificationChannelIds: [...new Set(data.notificationChannelIds)],
          notificationChannelsConfigured: true,
        }
        : {}),
    },
  });

  if (urlChanged) {
    scheduleImmediateSslCheck(monitor, { force: true });
  }

  logger.info({ monitorId: monitor.id, userId: req.user.id }, 'Monitor updated');

  return res.json({ data: monitor });
});

// ── DELETE /api/v1/monitors/:id ───────────────────────────────────────────────

router.delete('/:id', requireWorkspacePermission('monitor:manage'), validateRequest({ params: idParamsSchema }), async (req, res) => {
  const db = req.db;

  // Ownership check before deletion
  await requireMonitorOwnership(db, req.params.id, req.user.id, req.workspaceId);

  await db.monitor.delete({ where: { id: req.params.id } });

  logger.info({ monitorId: req.params.id, userId: req.user.id }, 'Monitor deleted');

  return res.status(204).send();
});

registerMaintenanceWindowRoutes(router, {
  resource: 'Monitor',
  model: 'monitor',
  targetField: 'monitorId',
  readPermission: 'monitor:read',
  managePermission: 'monitor:manage',
});

module.exports = router;
