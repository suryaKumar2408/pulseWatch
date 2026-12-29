'use strict';

/**
 * Health Check Background Worker
 *
 * Pulls health check jobs from the queue and executes them with controlled concurrency.
 *
 * Separation of concerns:
 *  - Monitoring failures (target down, 500, timeout) are business telemetry:
 *    they are saved as CheckResults and update monitor health counters. The job completes successfully.
 *  - Background processing failures (database down, Redis disconnect, unhandled exceptions)
 *    are infrastructure errors: they throw and trigger BullMQ's automatic retry mechanism with backoff.
 */

const crypto = require('crypto');
const { Queue, Worker } = require('bullmq');
const { QUEUE_NAME, SSL_JOB_NAME, DEFAULT_JOB_OPTIONS } = require('./healthCheckQueue');
const { getRedis, getRedisConnectionOptions } = require('../lib/redis');
const { getDb } = require('../lib/db');
const { checkMonitor } = require('../lib/checker');
const { processCheckResult } = require('../lib/stateManager');
const { dispatchStateChangeNotification } = require('../notifications/notificationService');
const { checkMonitorCertificate } = require('../lib/certificateMonitor');
const config = require('../config');
const logger = require('../lib/logger');
const { getVault, SecretString } = require('../lib/secretVault');

const DEFAULT_CONCURRENCY = 10;
const DEAD_LETTER_QUEUE_NAME = 'health-checks-dead-letter';
const MONITOR_LOCK_PREFIX = 'lock:monitor-check:';
const SSL_LOCK_PREFIX = 'lock:ssl-check:';
const RELEASE_MONITOR_LOCK_LUA = [
  "if redis.call('GET', KEYS[1]) == ARGV[1] then",
  "  return redis.call('DEL', KEYS[1])",
  'end',
  'return 0',
].join('\n');

async function acquireMonitorCheckLock(monitorId, ttlMs, dependencies = {}, prefix = MONITOR_LOCK_PREFIX) {
  if (dependencies.useRedisLock === false) return { acquired: true, release: async () => {} };
  const getClient = dependencies.getRedisClient ?? (
    dependencies.db || dependencies.checkMonitor || dependencies.processCheckResult
      ? null
      : getRedis
  );
  if (!getClient) return { acquired: true, release: async () => {} };

  let redis;
  try {
    redis = getClient();
  } catch {
    return { acquired: true, release: async () => {} };
  }
  if (!redis || typeof redis.set !== 'function') {
    return { acquired: true, release: async () => {} };
  }

  const lockKey = `${prefix}${monitorId}`;
  const lockToken = crypto.randomUUID();
  try {
    const result = await redis.set(lockKey, lockToken, 'PX', ttlMs, 'NX');
    if (result !== 'OK') return { acquired: false, release: async () => {} };
  } catch (err) {
    logger.warn({ monitorId, errorCode: err?.code || err?.name }, 'Monitor check lock unavailable; proceeding with DB row lock');
    return { acquired: true, release: async () => {} };
  }

  return {
    acquired: true,
    release: async () => {
      try {
        if (typeof redis.eval === 'function') {
          await redis.eval(RELEASE_MONITOR_LOCK_LUA, 1, lockKey, lockToken);
        }
      } catch {
        // Lock expires automatically via TTL.
      }
    },
  };
}

/**
 * Core job processing logic.
 * Exported independently with dependency injection so it can be thoroughly unit-tested
 * without requiring live Redis or network dependencies.
 *
 * @param {object} job BullMQ job object
 * @param {object} [dependencies] Injected dependencies for testing
 * @returns {Promise<object>} Processing outcome
 */
async function processMonitorCheckJob(job, dependencies = {}) {
  const { monitorId } = job.data;
  if (!monitorId) {
    throw new Error('Invalid job: missing monitorId');
  }

  const db           = dependencies.db ?? getDb();
  const checkFn      = dependencies.checkMonitor ?? checkMonitor;
  const stateFn      = dependencies.processCheckResult ?? processCheckResult;

  // Prevent the same monitor from being checked twice at once across bucket boundaries or workers.
  const lock = await acquireMonitorCheckLock(monitorId, 60_000, dependencies);
  if (!lock.acquired) {
    logger.debug({ monitorId, jobId: job.id }, 'Health check skipped: check already in progress');
    return { skipped: true, reason: 'MONITOR_CHECK_IN_PROGRESS', monitorId };
  }

  try {
  // 1. Fetch fresh monitor configuration
  const monitor = await db.monitor.findUnique({
    where: { id: monitorId },
  });

  // If the monitor was deleted while queued, complete without failure
  if (!monitor) {
    logger.warn({ monitorId, jobId: job.id }, 'Health check skipped: monitor not found (deleted)');
    return { skipped: true, reason: 'MONITOR_NOT_FOUND', monitorId };
  }

  // If the monitor was disabled while queued, skip execution
  if (!monitor.enabled) {
    logger.info({ monitorId, jobId: job.id }, 'Health check skipped: monitor is disabled');
    return { skipped: true, reason: 'MONITOR_DISABLED', monitorId };
  }

  // safeFetch enforces the destination policy immediately before connecting.
  let checkOptions = {};
  if (monitor.authSecretId && monitor.headerSecretId) {
    throw new Error('Only one monitor credential may be configured');
  }
  const credential = monitor.authSecretId
    ? {
      id: monitor.authSecretId,
      kind: 'MONITOR_AUTH_TOKEN',
      option: 'authorizationToken',
    }
    : monitor.headerSecretId
      ? {
        id: monitor.headerSecretId,
        kind: 'MONITOR_CUSTOM_HEADER',
        option: 'customHeader',
      }
      : null;

  if (credential) {
    const secretScope = monitor.workspaceId
      ? { workspaceId: monitor.workspaceId }
      : { userId: monitor.userId };
    const secret = await db.secret.findFirst({
      where: {
        id: credential.id,
        ...secretScope,
        kind: credential.kind,
      },
    });
    if (!secret) throw new Error('Configured monitor credential is unavailable');
    const decryptSecret = dependencies.decryptSecret ?? ((record) => getVault().decrypt(record));
    const decrypted = decryptSecret(secret);
    if (!(decrypted instanceof SecretString)) {
      throw new Error('Configured monitor credential could not be decrypted');
    }
    checkOptions[credential.option] = decrypted;
  }
  if (dependencies.safeFetch) checkOptions._safeFetch = dependencies.safeFetch;

  const configuredTimeout = Number(monitor.timeoutSeconds ?? 30);
  const timeoutMs = Number.isFinite(configuredTimeout) && configuredTimeout > 0
    ? Math.max(1, configuredTimeout * 1000)
    : 30_000;
  const controller = new AbortController();
  const hasCheckOptions = Object.keys(checkOptions).length > 0;
  let timeoutHandle;
  const checkPromise = Promise.resolve().then(() => (
    hasCheckOptions
      ? checkFn(monitor, { ...checkOptions, signal: controller.signal })
      : checkFn(monitor)
  ));
  const timeoutPromise = new Promise((resolve) => {
    timeoutHandle = setTimeout(() => {
      controller.abort();
      resolve({
        success: false,
        statusCode: null,
        responseTimeMs: timeoutMs,
        errorCode: 'TIMEOUT',
        errorMessage: 'Request timed out before a response was received',
        responseSnippet: null,
      });
    }, timeoutMs);
  });
  let checkResult;
  try {
    checkResult = await Promise.race([checkPromise, timeoutPromise]);
  } finally {
    clearTimeout(timeoutHandle);
  }

  // 3. Update monitor state and persist check result in PostgreSQL
  // Note: Database errors will throw here and trigger BullMQ job retry
  const stateOutcome = await stateFn(monitor.id, checkResult, { db });

  // 4. Trigger notification on state transition (outage or recovery)
  let notificationOutcome = null;
  const outageTransition = stateOutcome.hasTransition
    && (stateOutcome.transition?.to === 'DOWN' || stateOutcome.transition?.from === 'DOWN');
  const outageAfterMaintenance = Boolean(stateOutcome.maintenanceOutage);
  const degradedRecovery = stateOutcome.hasTransition
    && stateOutcome.transition?.from === 'DEGRADED'
    && stateOutcome.transition?.to === 'UP'
    && stateOutcome.degradedRecovery;
  if (!stateOutcome.underMaintenance && (outageTransition || outageAfterMaintenance || degradedRecovery || stateOutcome.degradedAlert)) {
    const notifyFn = dependencies.dispatchStateChangeNotification ?? dispatchStateChangeNotification;
    try {
      notificationOutcome = await notifyFn({
        monitor:     stateOutcome.monitor ?? monitor,
        transition:  stateOutcome.transition ?? stateOutcome.maintenanceOutage?.transition ?? {
          from: 'DEGRADED',
          to: 'DEGRADED',
          timestamp: checkResult.checkedAt ?? new Date(),
        },
        incident:    stateOutcome.incident,
        checkResult,
        degradedAlert: Boolean(stateOutcome.degradedAlert),
        db,
        registry:    dependencies.registry,
      });
    } catch (notifErr) {
      // Fault isolation: notification errors must NEVER break monitoring or fail the job
      logger.error(
        { err: notifErr.message, monitorId: monitor.id },
        'Notification dispatch unexpected error — monitoring unaffected',
      );
    }
  }

  let certificateOutcome = null;
  try {
    certificateOutcome = await checkMonitorCertificate(monitor, {
      db,
      now: dependencies.now,
      getCertificateInfo: dependencies.getCertificateInfo,
      dispatchCertificateNotification: dependencies.dispatchCertificateNotification,
      registry: dependencies.registry,
      suppressNotifications: Boolean(stateOutcome.underMaintenance),
    });
  } catch (certErr) {
    logger.error(
      { err: certErr?.message, monitorId: monitor.id },
      'SSL certificate check unexpected error — uptime monitoring unaffected',
    );
    certificateOutcome = { checked: false, error: 'CERTIFICATE_CHECK_ERROR' };
  }

  logger.debug(
    {
      monitorId:      monitor.id,
      success:        checkResult.success,
      statusCode:     checkResult.statusCode,
      responseTimeMs: checkResult.responseTimeMs,
      currentStatus:  stateOutcome.currentStatus,
      hasTransition:  stateOutcome.hasTransition,
    },
    'Health check job completed',
  );

  return {
    outcome:        'PROCESSED',
    monitorId:      monitor.id,
    success:        checkResult.success,
    statusCode:     checkResult.statusCode,
    responseTimeMs: checkResult.responseTimeMs,
    errorCode:      checkResult.errorCode,
    status:         stateOutcome.currentStatus,
    previousStatus: stateOutcome.previousStatus,
    hasTransition:  stateOutcome.hasTransition,
    transition:     stateOutcome.transition,
    incident:       stateOutcome.incident ?? null,
    notification:   notificationOutcome ?? null,
    certificate:    certificateOutcome,
    ignoredAsStale: stateOutcome.ignoredAsStale ?? false,
  };
  } finally {
    await lock.release();
  }
}

async function processSslCheckJob(job, dependencies = {}) {
  const { monitorId, force = false } = job.data || {};
  if (!monitorId) {
    throw new Error('Invalid SSL job: missing monitorId');
  }

  const db = dependencies.db ?? getDb();
  const lock = await acquireMonitorCheckLock(monitorId, 30_000, dependencies, SSL_LOCK_PREFIX);
  if (!lock.acquired) {
    logger.debug({ monitorId, jobId: job.id }, 'SSL check skipped: check already in progress');
    return { skipped: true, reason: 'SSL_CHECK_IN_PROGRESS', monitorId };
  }

  try {
    const monitor = await db.monitor.findUnique({ where: { id: monitorId } });
    if (!monitor) {
      return { skipped: true, reason: 'MONITOR_NOT_FOUND', monitorId };
    }
    if (!monitor.enabled) {
      return { skipped: true, reason: 'MONITOR_DISABLED', monitorId };
    }

    const certificateOutcome = await checkMonitorCertificate(monitor, {
      db,
      now: dependencies.now,
      force: Boolean(force),
      getCertificateInfo: dependencies.getCertificateInfo,
      dispatchCertificateNotification: dependencies.dispatchCertificateNotification,
      registry: dependencies.registry,
    });

    return {
      outcome: 'SSL_PROCESSED',
      monitorId,
      certificate: certificateOutcome,
    };
  } catch (err) {
    logger.error(
      { err: err?.message, monitorId, jobId: job.id },
      'SSL check job encountered an unexpected error',
    );
    return {
      outcome: 'SSL_ERROR',
      monitorId,
      error: 'CERTIFICATE_CHECK_ERROR',
    };
  } finally {
    await lock.release();
  }
}

/**
 * Creates and starts a BullMQ Worker instance with bounded concurrency.
 *
 * @param {object} [options]
 * @param {number} [options.concurrency] Max concurrent jobs (defaults to 10)
 * @param {object} [options.connection] Custom Redis connection options
 * @param {object} [options.dependencies] Injected dependencies for job processor
 * @returns {Worker}
 */
function createHealthCheckWorker(options = {}) {
  const concurrency = options.concurrency ?? config.WORKER_CONCURRENCY ?? DEFAULT_CONCURRENCY;
  const connection  = options.connection ?? getRedisConnectionOptions();
  const deadLetterQueue = options.deadLetterQueue ?? new Queue(
    DEAD_LETTER_QUEUE_NAME,
    { connection },
  );

  const worker = new Worker(
    QUEUE_NAME,
    (job) => (job.name === SSL_JOB_NAME
      ? processSslCheckJob(job, options.dependencies)
      : processMonitorCheckJob(job, options.dependencies)),
    {
      connection,
      concurrency,
    },
  );
  worker.deadLetterQueue = deadLetterQueue;

  worker.on('completed', (job, result) => {
    logger.debug({ jobId: job.id, monitorId: result?.monitorId }, 'Worker job completed');
  });

  worker.on('failed', (job, err) => {
    logger.error(
      {
        jobId:     job?.id,
        monitorId: job?.data?.monitorId,
        attempts:  job?.attemptsMade,
        errorCode: err?.code || err?.name || 'PROCESSING_FAILED',
      },
      'Worker job failed — scheduled for retry',
    );

    const attempts = Number(job?.opts?.attempts ?? DEFAULT_JOB_OPTIONS.attempts);
    if (!job || !Number.isInteger(attempts) || job.attemptsMade < attempts) return;

    deadLetterQueue.add(
      'exhausted-check',
      {
        originalJobId: String(job.id),
        monitorId: job.data?.monitorId,
        attemptsMade: job.attemptsMade,
        failedAt: new Date().toISOString(),
        errorCode: err?.code || err?.name || 'PROCESSING_FAILED',
      },
      {
        jobId: `failed-${job.id}`,
        removeOnComplete: false,
        removeOnFail: false,
      },
    ).then(() => {
      logger.error(
        { jobId: job.id, monitorId: job.data?.monitorId },
        'Health check job exhausted retries and was placed in the dead-letter queue',
      );
    }).catch((queueError) => {
      logger.error(
        { jobId: job.id, errorCode: queueError?.code || 'QUEUE_ERROR' },
        'Failed to persist exhausted health check job in the dead-letter queue',
      );
    });
  });

  worker.on('error', (err) => {
    logger.error({ err, queue: QUEUE_NAME }, 'Worker connection error');
  });

  return worker;
}

module.exports = {
  DEFAULT_CONCURRENCY,
  DEAD_LETTER_QUEUE_NAME,
  processMonitorCheckJob,
  processSslCheckJob,
  createHealthCheckWorker,
};
