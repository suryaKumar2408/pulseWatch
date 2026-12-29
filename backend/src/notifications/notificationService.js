'use strict';

/**
 * Notification Service
 *
 * Coordinates delivery of alerts for monitoring state change events (outages and recoveries).
 *
 * Guarantees:
 *  - Does not repeatedly notify for ongoing outages.
 *  - Records all notification attempts and outcomes (PENDING, DELIVERED, FAILED) in PostgreSQL.
 *  - Fault isolation: Notification delivery failures NEVER throw to the monitoring worker
 *    and NEVER disrupt health check processing or incident tracking.
 *  - Recoverability: Failed notifications can be retried automatically or via API.
 */

const { getDb } = require('../lib/db');
const { defaultRegistry } = require('./providers');
const logger = require('../lib/logger');
const { MASKED_SECRET, getVault } = require('../lib/secretVault');
const { redactResponseSnippet } = require('../lib/redact');
const { explainFailure } = require('../lib/explainFailure');

const NOTIFICATION_COOLDOWN_MS = 5 * 60 * 1000;

const NotificationEvents = Object.freeze({
  MONITOR_DOWN:      'MONITOR_DOWN',
  MONITOR_RECOVERED: 'MONITOR_RECOVERED',
  MONITOR_DEGRADED:  'MONITOR_DEGRADED',
  MONITOR_CERTIFICATE: 'MONITOR_CERTIFICATE',
});

function maskWebhookRecipient(notification) {
  if (!notification) return notification;
  const isWebhook = ['WEBHOOK', 'SLACK'].includes(notification.channel);
  const isEmail = notification.channel === 'EMAIL';
  if (!isWebhook && !isEmail) return notification;
  const sanitized = {
    ...notification,
    recipient: isWebhook ? MASKED_SECRET : notification.channel,
  };
  if (isWebhook && typeof sanitized.error === 'string' && notification.recipient) {
    sanitized.error = sanitized.error.split(notification.recipient).join(MASKED_SECRET);
  } else if (isEmail && typeof sanitized.error === 'string') {
    sanitized.error = redactResponseSnippet(sanitized.error, 500);
  }
  return sanitized;
}

function safeAlertText(value, maxBytes = 500) {
  return redactResponseSnippet(String(value ?? ''), maxBytes) || '';
}

function sanitizeAlertUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  try {
    const parsed = new URL(rawUrl);
    parsed.username = '';
    parsed.password = '';
    return parsed.toString();
  } catch {
    return safeAlertText(rawUrl, 300);
  }
}

function formatIstTimestamp(dateInput) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput || Date.now());
  if (Number.isNaN(date.getTime())) return 'unknown time';
  const formatted = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(date);
  return `${formatted} IST`;
}

/**
 * Formats subject and body for a state change alert.
 */
function formatNotificationContent({
  monitor,
  event,
  transition,
  incident,
  checkResult,
  certificateAlert,
  certificateInfo,
}) {
  const monitorName = safeAlertText(monitor.name || 'Unnamed Monitor', 100);
  const monitorUrl = sanitizeAlertUrl(monitor.url);
  const urlLine = monitorUrl ? `\nURL: ${monitorUrl}` : '';
  const timestamp = formatIstTimestamp(transition?.timestamp instanceof Date ? transition.timestamp : new Date());

  if (event === NotificationEvents.MONITOR_CERTIFICATE) {
    const alertText = certificateAlert.expired
      ? 'TLS certificate has expired'
      : certificateAlert.invalid
        ? 'has an invalid TLS certificate'
        : `TLS certificate expires in ${certificateAlert.daysRemaining} ${certificateAlert.daysRemaining === 1 ? 'day' : 'days'} (the ${certificateAlert.threshold}-day warning)`;
    const detail = certificateAlert.error
      ? `\nReason: ${safeAlertText(certificateAlert.error, 200)}`
      : '';
    return {
      subject: `[Certificate Alert] ${monitorName} ${alertText}`,
      body: `Monitor "${monitorName}" ${alertText}.${urlLine}\nValid until: ${certificateInfo?.expiresAt || certificateInfo?.validTo || 'unknown'}${detail}\nTime: ${timestamp}`,
    };
  }

  if (event === NotificationEvents.MONITOR_DOWN) {
    const reason = safeAlertText(checkResult?.errorMessage ?? incident?.cause ?? '3 consecutive check failures');
    const code = safeAlertText(checkResult?.errorCode ?? incident?.errorCode ?? 'UNKNOWN', 100);
    const guidance = explainFailure(checkResult ?? incident);

    return {
      subject: `[Outage Alert] ${monitorName} is DOWN`,
      body: `Monitor "${monitorName}" is DOWN.${urlLine}\nReason: ${reason} (${code})\nHint: ${guidance.summary}\nLikely cause: ${guidance.likelyCause}\nFirst steps: ${guidance.firstSteps}\nTime: ${timestamp}`,
    };
  }

  if (event === NotificationEvents.MONITOR_RECOVERED) {
    const duration = incident?.durationSeconds != null ? `${incident.durationSeconds}s` : 'unknown duration';
    const priorError = incident?.cause
      ? `\nPrevious error: ${safeAlertText(incident.cause, 200)}`
      : '';

    return {
      subject: `[Recovery] ${monitorName} is UP`,
      body: `Monitor "${monitorName}" has recovered.${urlLine}\nOutage duration: ${duration}${priorError}\nTime: ${timestamp}`,
    };
  }

  if (event === NotificationEvents.MONITOR_DEGRADED) {
    const reason = safeAlertText(checkResult?.errorMessage ?? 'Latency rule threshold exceeded');
    const guidance = explainFailure(checkResult);
    return {
      subject: `[Performance Alert] ${monitorName} is DEGRADED`,
      body: `Monitor "${monitorName}" is DEGRADED.${urlLine}\nReason: ${reason}\nHint: ${guidance.summary}\nLikely cause: ${guidance.likelyCause}\nFirst steps: ${guidance.firstSteps}\nTime: ${timestamp}`,
    };
  }

  return {
    subject: `[Alert] ${monitorName} status changed`,
    body: `Monitor "${monitorName}" status changed.${urlLine}\nTime: ${timestamp}`,
  };
}

/**
 * Dispatches a notification for a monitor state transition.
 * Safely handles and records delivery failures without throwing.
 *
 * @param {object} params
 * @param {object} params.monitor
 * @param {object} params.transition
 * @param {object} [params.incident]
 * @param {object} [params.checkResult]
 * @param {object} [params.user]
 * @param {object} [params.db]
 * @param {object} [params.registry]
 * @returns {Promise<object|null>} Result object containing notification record
 */
async function dispatchStateChangeNotification(params = {}) {
  const { monitor, transition, incident, checkResult, user, certificateAlert, certificateInfo } = params;

  if (!monitor || (!transition && !certificateAlert)) {
    return null;
  }

  // Determine if this transition warrants a notification
  let event = null;
  if (certificateAlert) {
    event = NotificationEvents.MONITOR_CERTIFICATE;
  } else if (params.degradedAlert) {
    event = NotificationEvents.MONITOR_DEGRADED;
  } else if (transition.to === 'DOWN') {
    event = NotificationEvents.MONITOR_DOWN;
  } else if (
    transition.from === 'DOWN'
    && ['UP', 'DEGRADED'].includes(transition.to)
  ) {
    event = NotificationEvents.MONITOR_RECOVERED;
  } else if (transition.from === 'DEGRADED' && transition.to === 'UP') {
    event = NotificationEvents.MONITOR_RECOVERED;
  } else {
    // Non-outage/recovery transitions (e.g. UNKNOWN -> UP, or UP -> UP) do not notify
    return null;
  }

  const db = params.db ?? getDb();
  const registry = params.registry ?? defaultRegistry;
  const { subject, body } = formatNotificationContent({
    monitor,
    event,
    transition,
    incident,
    checkResult,
    certificateAlert,
    certificateInfo,
  });

  const workspaceScope = monitor.workspaceId
    ? { workspaceId: monitor.workspaceId }
    : { userId: monitor.userId };
  let channels = await db.notificationChannelEndpoint.findMany({
    where: {
      ...workspaceScope,
      ...(monitor.notificationChannelsConfigured
        ? { id: { in: monitor.notificationChannelIds || [] } }
        : {}),
    },
  });
  if (!monitor.notificationChannelsConfigured && channels.length === 0) {
    let recipient = user?.email;
    if (!recipient && monitor.userId) {
      const dbUser = await db.user.findUnique({ where: { id: monitor.userId } });
      recipient = dbUser?.email;
    }
    channels = [{
      id: null,
      channel: 'EMAIL',
      recipient: recipient || `user-${monitor.userId}@pulsewatch.internal`,
      displayRecipient: recipient || `user-${monitor.userId}@pulsewatch.internal`,
    }];
  }

  if (channels.length === 0) return null;
  const outcomes = [];

  for (const channelConfig of channels) {
    const channel = channelConfig.channel;
    const createdAfter = new Date(Date.now() - NOTIFICATION_COOLDOWN_MS);
    const prior = event === NotificationEvents.MONITOR_CERTIFICATE ? null : await db.notification.findFirst({
      where: {
        monitorId: monitor.id,
        event,
        channel,
        channelEndpointId: channelConfig.id,
        createdAt: { gte: createdAfter },
      },
      select: { id: true },
    });
    if (prior) {
      outcomes.push({ delivered: false, deduplicated: true, notification: prior });
      continue;
    }

    if (incident?.id && event !== NotificationEvents.MONITOR_CERTIFICATE) {
      const priorForIncident = await db.notification.findFirst({
        where: {
          monitorId: monitor.id,
          incidentId: incident.id,
          event,
          channel,
          channelEndpointId: channelConfig.id,
        },
        select: { id: true },
      });
      if (priorForIncident) {
        outcomes.push({ delivered: false, deduplicated: true, notification: priorForIncident });
        continue;
      }
    }

    const safeRecipient = channel;
    let notificationRecord;
    try {
      notificationRecord = await db.notification.create({
        data: {
          workspaceId: monitor.workspaceId || `personal_${monitor.userId}`,
          userId: monitor.userId,
          monitorId: monitor.id,
          incidentId: incident?.id ?? null,
          channelEndpointId: channelConfig.id,
          event,
          channel,
          recipient: safeRecipient,
          subject,
          body,
          status: 'PENDING',
          attempts: 0,
        },
      });
    } catch (err) {
      logger.error({ monitorId: monitor.id }, 'Failed to create notification delivery log');
      outcomes.push({ delivered: false, error: 'Failed to create notification delivery log' });
      continue;
    }

    let recipient = channelConfig.recipient;
    let signingSecret;
    try {
      const vault = params.vault ?? getVault();
      if (channelConfig.targetSecretId) {
        const target = await db.secret.findFirst({
          where: { id: channelConfig.targetSecretId, ...workspaceScope },
        });
        if (!target) throw new Error('Configured channel target is unavailable');
        recipient = vault.decrypt(target);
      }
      if (channelConfig.signingSecretId) {
        const signingRecord = await db.secret.findFirst({
          where: { id: channelConfig.signingSecretId, ...workspaceScope },
        });
        if (!signingRecord) throw new Error('Configured channel signature is unavailable');
        signingSecret = vault.decrypt(signingRecord);
      }
    } catch {
      let failedRecord;
      try {
        failedRecord = await db.notification.update({
          where: { id: notificationRecord.id },
          data: {
            status: 'FAILED',
            error: 'Notification channel credentials are unavailable',
            attempts: { increment: 1 },
          },
        });
      } catch {
        failedRecord = notificationRecord;
      }
      outcomes.push({
        notification: failedRecord,
        delivered: false,
        error: 'Notification channel credentials are unavailable',
      });
      continue;
    }

    try {
      await registry.get(channel).send({
        recipient,
        signingSecret,
        subject,
        body,
        metadata: {
          notificationId: notificationRecord.id,
          monitorId: monitor.id,
          incidentId: incident?.id ?? null,
          event,
        },
      });
      const updated = await db.notification.update({
        where: { id: notificationRecord.id },
        data: { status: 'DELIVERED', sentAt: new Date(), attempts: { increment: 1 }, error: null },
      });
      logger.info({ notificationId: updated.id, monitorId: monitor.id, event, channel },
        'Notification successfully delivered');
      outcomes.push({ notification: updated, delivered: true });
    } catch (deliveryErr) {
      const safeError = channel === 'EMAIL' || channel === 'TELEGRAM'
        ? String(
          redactResponseSnippet(
            (deliveryErr?.message || 'Delivery error')
              .replace(/\bbot\d+:[A-Za-z0-9_-]+/gi, 'bot[REDACTED]'),
            500,
          ),
        )
        : 'Notification delivery failed';
      logger.error(
        {
          notificationId: notificationRecord.id,
          monitorId: monitor.id,
          channel,
          err: channel === 'TELEGRAM' ? safeError : 'Notification delivery failed',
        },
        'Notification delivery failed — recorded for recovery',
      );
      let updatedFailed;
      try {
        updatedFailed = await db.notification.update({
          where: { id: notificationRecord.id },
          data: { status: 'FAILED', error: safeError, attempts: { increment: 1 } },
        });
      } catch {
        updatedFailed = notificationRecord;
      }
      outcomes.push({ notification: updatedFailed, delivered: false, error: safeError });
    }
  }

  const first = outcomes[0] || {};
  return {
    ...first,
    delivered: outcomes.length > 0 && outcomes.every((outcome) => outcome.delivered),
    deduplicated: outcomes.length > 0 && outcomes.every((outcome) => outcome.deduplicated),
    notifications: outcomes.map((outcome) => outcome.notification).filter(Boolean),
  };
}

function dispatchCertificateNotification(params = {}) {
  return dispatchStateChangeNotification({
    ...params,
    certificateAlert: params.alert,
    transition: { from: 'UP', to: 'UP', timestamp: new Date() },
  });
}

/**
 * Re-attempts delivery for a failed notification.
 *
 * @param {string} notificationId
 * @param {object} [options]
 * @param {object} [options.db]
 * @param {object} [options.registry]
 * @returns {Promise<object>}
 */
async function retryNotification(notificationId, options = {}) {
  const db       = options.db ?? getDb();
  const registry = options.registry ?? defaultRegistry;

  const notification = await db.notification.findUnique({
    where: { id: notificationId },
  });

  if (!notification) {
    throw new Error(`Notification not found: ${notificationId}`);
  }

  if (notification.status === 'DELIVERED') {
    return { notification, delivered: true, alreadyDelivered: true };
  }

  const provider = registry.get(notification.channel);
  let recipient = notification.recipient;
  let signingSecret;
  if (notification.channelEndpointId) {
    const channel = await db.notificationChannelEndpoint.findFirst({
      where: {
        id: notification.channelEndpointId,
        ...(notification.workspaceId
          ? { workspaceId: notification.workspaceId }
          : { userId: notification.userId }),
      },
    });
    if (!channel) throw new Error('Notification channel not found');
    recipient = channel.recipient;
    const vault = options.vault ?? getVault();
    if (channel.targetSecretId) {
      const target = await db.secret.findFirst({
        where: {
          id: channel.targetSecretId,
          ...(notification.workspaceId
            ? { workspaceId: notification.workspaceId }
            : { userId: notification.userId }),
        },
      });
      if (!target) throw new Error('Notification channel secret not found');
      recipient = vault.decrypt(target);
    }
    if (channel.signingSecretId) {
      const signing = await db.secret.findFirst({
        where: {
          id: channel.signingSecretId,
          ...(notification.workspaceId
            ? { workspaceId: notification.workspaceId }
            : { userId: notification.userId }),
        },
      });
      if (!signing) throw new Error('Notification channel secret not found');
      signingSecret = vault.decrypt(signing);
    }
  } else if (notification.channel === 'EMAIL') {
    const user = await db.user.findUnique({ where: { id: notification.userId } });
    recipient = user?.email;
  }

  try {
    await provider.send({
      recipient,
      signingSecret,
      subject:   notification.subject,
      body:      notification.body,
      metadata: {
        notificationId: notification.id,
        monitorId:      notification.monitorId,
        incidentId:     notification.incidentId,
        event:          notification.event,
        retry:          true,
      },
    });

    const updated = await db.notification.update({
      where: { id: notification.id },
      data: {
        status:   'DELIVERED',
        sentAt:   new Date(),
        attempts: { increment: 1 },
        error:    null,
      },
    });

    return { notification: updated, delivered: true };
  } catch (err) {
    const safeError = notification.channel === 'EMAIL'
      ? String(redactResponseSnippet(err.message || 'Retry delivery error', 500))
      : 'Notification delivery failed';
    const updated = await db.notification.update({
      where: { id: notification.id },
      data: {
        status:   'FAILED',
        error: safeError,
        attempts: { increment: 1 },
      },
    });

    return { notification: updated, delivered: false, error: safeError };
  }
}

module.exports = {
  NotificationEvents,
  formatIstTimestamp,
  formatNotificationContent,
  dispatchStateChangeNotification,
  dispatchCertificateNotification,
  retryNotification,
  maskWebhookRecipient,
};
