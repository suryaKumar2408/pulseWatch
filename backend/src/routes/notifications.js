'use strict';

const { Router } = require('express');
const { workspaceRequestRateLimiter } = require('../middleware/rateLimiter');
const { getVault, MASKED_SECRET } = require('../lib/secretVault');
const { requireAuth } = require('../middleware/auth');
const { createError } = require('../middleware/errorHandler');
const { listNotificationsSchema } = require('../lib/validators/notification');
const config = require('../config');
const {
  retryNotification,
  maskWebhookRecipient,
  formatIstTimestamp,
} = require('../notifications/notificationService');
const {
  defaultCodeStore,
  buildTelegramConnectUrl,
  normalizeBotUsername,
  sanitizeTelegramError,
} = require('../notifications/telegramBotService');
const { defaultRegistry } = require('../notifications/providers');
const { validateSlackHook, validateWebhookUrl } = require('../notifications/providers');
const {
  createNotificationChannelSchema,
  updateNotificationChannelSchema,
} = require('../lib/validators/notification');
const { validateRequest, idParamsSchema } = require('../middleware/validateRequest');
const {
  requireWorkspaceScope,
  requireWorkspacePermission,
  assertWorkspacePermission,
} = require('../workspaces/middleware');

const router = Router();

router.use(requireAuth, requireWorkspaceScope, workspaceRequestRateLimiter);
router.workspaceScoped = true;

const CHANNEL_SECRET_KINDS = Object.freeze({
  SLACK: { target: 'SLACK_WEBHOOK_URL' },
  WEBHOOK: { target: 'NOTIFICATION_WEBHOOK_URL', signing: 'SIGNING_SECRET' },
});

function channelResponse(channel) {
  return {
    id: channel.id,
    name: channel.name,
    channel: channel.channel,
    recipient: ['EMAIL', 'TELEGRAM'].includes(channel.channel)
      ? channel.recipient
      : MASKED_SECRET,
    targetSecretId: channel.targetSecretId || null,
    signingSecretId: channel.signingSecretId || null,
    targetConfigured: Boolean(channel.targetSecretId),
    signingSecretConfigured: Boolean(channel.signingSecretId),
    createdAt: channel.createdAt,
    updatedAt: channel.updatedAt,
  };
}

async function assertOwnedSecret(db, secretId, userId, kind) {
  const secret = await db.secret.findFirst({
    where: { id: secretId, userId, kind },
  });
  if (!secret) throw createError('Notification channel secret not found', 400, 'VALIDATION_ERROR');
  return secret;
}

async function readSecret(db, secretId, userId) {
  const record = await db.secret.findFirst({ where: { id: secretId, userId } });
  if (!record) throw createError('Notification channel secret not found', 400, 'VALIDATION_ERROR');
  return getVault().decrypt(record);
}

function getTelegramConfig() {
  const botToken = config.TELEGRAM_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '';
  const botUsername = normalizeBotUsername(
    config.TELEGRAM_BOT_USERNAME || process.env.TELEGRAM_BOT_USERNAME || '',
  );
  return { botToken, botUsername, configured: Boolean(botToken && botUsername) };
}

router.get('/telegram/status', requireWorkspacePermission('channel:read'), validateRequest(), async (req, res) => {
  const { configured, botUsername } = getTelegramConfig();
  const channel = await req.db.notificationChannelEndpoint.findFirst({
    where: { workspaceId: req.workspaceId, channel: 'TELEGRAM' },
  });
  return res.json({
    data: {
      configured,
      botUsername: configured ? botUsername : null,
      connected: Boolean(channel),
      channel: channel ? channelResponse(channel) : null,
    },
  });
});

router.post('/telegram/connect', requireWorkspacePermission('channel:update'), validateRequest(), async (req, res) => {
  const { configured, botUsername } = getTelegramConfig();
  if (!configured) {
    throw createError(
      'Telegram alerts are not configured on the server',
      503,
      'TELEGRAM_NOT_CONFIGURED',
    );
  }
  const { code, expiresAt } = await defaultCodeStore.createCode({
    workspaceId: req.workspaceId,
    userId: req.user.id,
  });
  const url = buildTelegramConnectUrl(botUsername, code);
  return res.status(201).json({
    data: {
      code,
      url,
      expiresAt,
    },
  });
});

router.post('/telegram/test', requireWorkspacePermission('channel:update'), validateRequest(), async (req, res) => {
  const { configured, botToken } = getTelegramConfig();
  if (!configured) {
    throw createError(
      'Telegram alerts are not configured on the server',
      503,
      'TELEGRAM_NOT_CONFIGURED',
    );
  }
  const channel = await req.db.notificationChannelEndpoint.findFirst({
    where: { workspaceId: req.workspaceId, channel: 'TELEGRAM' },
  });
  if (!channel) {
    throw createError('Telegram is not connected for this workspace', 404, 'TELEGRAM_NOT_CONNECTED');
  }
  try {
    await defaultRegistry.get('TELEGRAM').send({
      recipient: channel.recipient,
      subject: '[Test Alert] Downhint Telegram connected',
      body: `Test alert from Downhint.\nTime: ${formatIstTimestamp(new Date())}`,
      metadata: { event: 'TEST' },
    });
  } catch (err) {
    const safeMsg = sanitizeTelegramError(err, botToken);
    throw createError(
      `Telegram test alert failed: ${safeMsg}`,
      502,
      'NOTIFICATION_TEST_FAILED',
    );
  }
  return res.json({ data: { delivered: true } });
});

router.delete('/telegram', requireWorkspacePermission('channel:update'), validateRequest(), async (req, res) => {
  const channels = await req.db.notificationChannelEndpoint.findMany({
    where: { workspaceId: req.workspaceId, channel: 'TELEGRAM' },
    select: { id: true },
  });
  if (channels.length > 0) {
    await req.db.notificationChannelEndpoint.deleteMany({
      where: {
        workspaceId: req.workspaceId,
        channel: 'TELEGRAM',
      },
    });
  }
  return res.status(204).send();
});

router.get('/channels', requireWorkspacePermission('channel:read'), validateRequest(), async (req, res) => {
  const channels = await req.db.notificationChannelEndpoint.findMany({
    where: { userId: req.user.id },
    orderBy: { createdAt: 'desc' },
  });
  return res.json({ data: channels.map(channelResponse) });
});

router.post('/channels', requireWorkspacePermission('channel:update'), validateRequest({ body: createNotificationChannelSchema }), async (req, res) => {
  const data = createNotificationChannelSchema.parse(req.body);
  const db = req.db;
  const secretKinds = CHANNEL_SECRET_KINDS[data.channel];
  if (secretKinds?.target) {
    const target = await assertOwnedSecret(db, data.targetSecretId, req.user.id, secretKinds.target);
    try {
      const targetUrl = getVault().decrypt(target);
      if (data.channel === 'SLACK') validateSlackHook(targetUrl);
      else {
        targetUrl.withValue((value) => {
          if (new URL(value).protocol !== 'https:') throw new Error('HTTPS required');
        });
        validateWebhookUrl(targetUrl);
      }
    } catch {
      throw createError('Notification channel URL is invalid', 400, 'VALIDATION_ERROR');
    }
  }
  if (secretKinds?.signing) {
    await assertOwnedSecret(db, data.signingSecretId, req.user.id, secretKinds.signing);
  }

  const channel = await db.notificationChannelEndpoint.create({
    data: {
      userId: req.user.id,
      name: data.name,
      channel: data.channel,
      recipient: data.recipient,
      targetSecretId: data.targetSecretId,
      signingSecretId: data.signingSecretId,
    },
  });
  return res.status(201).json({ data: channelResponse(channel) });
});

router.patch(
  '/channels/:id',
  requireWorkspacePermission('channel:update'),
  validateRequest({ params: idParamsSchema, body: updateNotificationChannelSchema }),
  async (req, res) => {
    const db = req.db;
    const channel = await db.notificationChannelEndpoint.findFirst({
      where: { id: req.params.id, userId: req.user.id },
    });
    if (!channel || (channel.workspaceId && channel.workspaceId !== req.workspaceId)) {
      throw createError('Notification channel not found', 404, 'NOT_FOUND');
    }

    const data = updateNotificationChannelSchema.parse(req.body);
    const candidate = {
      channel: channel.channel,
      name: data.name ?? channel.name,
    };
    if (['EMAIL', 'TELEGRAM'].includes(channel.channel)) {
      candidate.recipient = data.recipient ?? channel.recipient;
    } else {
      candidate.targetSecretId = channel.targetSecretId;
      if (channel.channel === 'WEBHOOK') {
        candidate.signingSecretId = channel.signingSecretId;
      }
    }
    const validated = createNotificationChannelSchema.parse(candidate);
    const secretKinds = CHANNEL_SECRET_KINDS[channel.channel];
    if (data.webhookUrl !== undefined && !secretKinds?.target) {
      throw createError('This channel does not support a webhook URL', 400, 'VALIDATION_ERROR');
    }
    if (data.signingSecret !== undefined && !secretKinds?.signing) {
      throw createError('This channel does not support a signing secret', 400, 'VALIDATION_ERROR');
    }

    let targetSecret;
    if (data.webhookUrl !== undefined) {
      targetSecret = await assertOwnedSecret(db, channel.targetSecretId, req.user.id, secretKinds.target);
      try {
        if (channel.channel === 'SLACK') validateSlackHook(data.webhookUrl);
        else {
          if (new URL(data.webhookUrl).protocol !== 'https:') throw new Error('HTTPS required');
          validateWebhookUrl(data.webhookUrl);
        }
      } catch {
        throw createError('Notification channel URL is invalid', 400, 'VALIDATION_ERROR');
      }
    }
    let signingSecret;
    if (data.signingSecret !== undefined) {
      signingSecret = await assertOwnedSecret(
        db,
        channel.signingSecretId,
        req.user.id,
        secretKinds.signing,
      );
    }

    const update = { name: validated.name };
    if (validated.recipient !== undefined) update.recipient = validated.recipient;
    const updated = await db.$transaction(async (transactionDb) => {
      if (targetSecret) {
        await transactionDb.secret.update({
          where: { id: targetSecret.id },
          data: getVault().encrypt(data.webhookUrl),
        });
      }
      if (signingSecret) {
        await transactionDb.secret.update({
          where: { id: signingSecret.id },
          data: getVault().encrypt(data.signingSecret),
        });
      }
      return transactionDb.notificationChannelEndpoint.update({
        where: { id: channel.id },
        data: update,
      });
    });
    return res.json({ data: channelResponse(updated) });
  },
);

router.post(
  '/channels/:id/test',
  requireWorkspacePermission('channel:update'),
  validateRequest({ params: idParamsSchema }),
  async (req, res) => {
    const db = req.db;
    const channel = await db.notificationChannelEndpoint.findFirst({
      where: { id: req.params.id, userId: req.user.id },
    });
    if (!channel || (channel.workspaceId && channel.workspaceId !== req.workspaceId)) {
      throw createError('Notification channel not found', 404, 'NOT_FOUND');
    }

    let recipient = channel.recipient;
    let signingSecret;
    if (channel.targetSecretId) {
      recipient = await readSecret(db, channel.targetSecretId, req.user.id);
    }
    if (channel.signingSecretId) {
      signingSecret = await readSecret(db, channel.signingSecretId, req.user.id);
    }

    try {
      await defaultRegistry.get(channel.channel).send({
        recipient,
        signingSecret,
        subject: 'PulseWatch test message',
        body: `Test message for notification channel "${channel.name}".`,
        metadata: { event: 'TEST' },
      });
    } catch {
      throw createError('Notification test delivery failed', 502, 'NOTIFICATION_TEST_FAILED');
    }
    return res.json({ data: { delivered: true } });
  },
);

router.delete(
  '/channels/:id',
  validateRequest({ params: idParamsSchema }),
  async (req, res) => {
    const db = req.db;
    const channel = await db.notificationChannelEndpoint.findFirst({
      where: { id: req.params.id, userId: req.user.id },
      select: { id: true, workspaceId: true },
    });
    if (!channel || (channel.workspaceId && channel.workspaceId !== req.workspaceId)) {
      throw createError('Notification channel not found', 404, 'NOT_FOUND');
    }
    assertWorkspacePermission(req, 'channel:update');
    await db.notificationChannelEndpoint.delete({ where: { id: channel.id } });
    return res.status(204).send();
  },
);

// ── GET /api/v1/notifications ─────────────────────────────────────────────────
// Returns notifications across all monitors belonging to the authenticated user

router.get('/', requireWorkspacePermission('notification:read'), validateRequest({ query: listNotificationsSchema }), async (req, res) => {
  const { page, limit, status, event, order } = listNotificationsSchema.parse(req.query);

  const db = req.db;

  const where = {
    userId: req.user.id,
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
      include: {
        monitor: {
          select: {
            id: true,
            clientId: true,
            name: true,
            url: true,
          },
        },
      },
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

// ── POST /api/v1/notifications/:id/retry ──────────────────────────────────────
// Re-triggers delivery for a failed notification

router.post('/:id/retry', requireWorkspacePermission('notification:retry'), validateRequest({ params: idParamsSchema }), async (req, res) => {
  const db = req.db;

  const notification = await db.notification.findUnique({
    where: { id: req.params.id },
  });

  if (!notification || notification.workspaceId !== req.workspaceId) {
    throw createError('Notification not found', 404, 'NOT_FOUND');
  }

  if (notification.status === 'DELIVERED') {
    throw createError(
      'Notification has already been delivered',
      400,
      'NOTIFICATION_ALREADY_DELIVERED'
    );
  }

  const result = await retryNotification(notification.id, { db });

  return res.json({
    data: maskWebhookRecipient(result.notification),
    delivered: result.delivered,
  });
});

module.exports = router;
