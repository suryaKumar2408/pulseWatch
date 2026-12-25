'use strict';

const config = require('./config');
const logger = require('./lib/logger');
const { disconnectDb } = require('./lib/db');
const { disconnectRedis } = require('./lib/redis');
const { createHealthCheckWorker, closeHealthCheckQueue } = require('./queue');
const { getMonitorScheduler } = require('./scheduler');
const { getMonthlyReportScheduler } = require('./scheduler/monthlyReportScheduler');
const { getRetentionScheduler } = require('./scheduler/retentionScheduler');
const { createWorkspaceDeletionWorker } = require('./workspaces/workspaceDeletionWorker');
const { closeWorkspaceDeletionQueue } = require('./workspaces/workspaceDeletionQueue');
const { startSingletonTelegramPoller } = require('./notifications/telegramBotService');
const createApp = require('./app');

const app = createApp();

const server = app.listen(config.PORT, () => {
  logger.info(
    { port: config.PORT, env: config.NODE_ENV },
    'PulseWatch backend started'
  );
});

// ── Background Processing Orchestration ────────────────────────────────────

let worker = null;
let scheduler = null;
let reportScheduler = null;
let retentionScheduler = null;
let workspaceDeletionWorker = null;
let telegramPoller = null;

if (config.NODE_ENV !== 'test') {
  if (config.ENABLE_BACKGROUND_WORKER) {
    worker = createHealthCheckWorker();
    workspaceDeletionWorker = createWorkspaceDeletionWorker();
    logger.info('Health check background worker initialized');
  }

  if (config.TELEGRAM_BOT_TOKEN && config.TELEGRAM_BOT_USERNAME) {
    telegramPoller = startSingletonTelegramPoller({
      botToken: config.TELEGRAM_BOT_TOKEN,
      botUsername: config.TELEGRAM_BOT_USERNAME,
    });
  }

  if (config.ENABLE_SCHEDULER) {
    scheduler = getMonitorScheduler({
      tickIntervalMs: config.SCHEDULER_TICK_INTERVAL_MS,
    });
    scheduler.start();
    reportScheduler = getMonthlyReportScheduler();
    reportScheduler.start();
    retentionScheduler = getRetentionScheduler({
      retentionDays: config.DATA_RETENTION_DAYS,
      batchSize: config.DATA_RETENTION_BATCH_SIZE,
      tickIntervalMs: config.DATA_RETENTION_TICK_INTERVAL_MS,
    });
    retentionScheduler.start();
    logger.info('Monitor scheduler initialized and started');
  }
}

// ── Graceful Shutdown ──────────────────────────────────────────────────────

let shuttingDown = false;

/**
 * Graceful shutdown sequence:
 * 1. Stop accepting HTTP requests.
 * 2. Stop scheduler to prevent new job dispatches.
 * 3. Drain active HTTP requests while the worker is still available.
 * 4. Close worker to let in-flight jobs finish.
 * 5. Close BullMQ queue and database/Redis pools.
 * 6. Exit cleanly.
 */
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.info({ signal }, 'Shutdown signal received, draining connections and background tasks…');
  let shutdownFailed = !['SIGTERM', 'SIGINT'].includes(signal);
  const forceExitTimer = setTimeout(() => {
    logger.error('Forced exit after shutdown timeout');
    process.exit(1);
  }, 40_000);
  forceExitTimer.unref();
  const httpClosed = new Promise((resolve) => {
    server.close((error) => {
      if (error) {
        shutdownFailed = true;
        logger.error({ err: error.message }, 'Error closing HTTP server');
      } else {
        logger.info('HTTP server closed');
      }
      resolve();
    });
  });

  // 1. Stop scheduler and Telegram poller
  if (telegramPoller) {
    try {
      await telegramPoller.stop();
    } catch {
      shutdownFailed = true;
      logger.error('Error stopping Telegram poller');
    }
  }
  if (scheduler) {
    try {
      await scheduler.stop();
      logger.info('Scheduler stopped');
    } catch (err) {
      shutdownFailed = true;
      logger.error({ err }, 'Error stopping scheduler');
    }
    if (reportScheduler) {
      try {
        await reportScheduler.stop();
        logger.info('Monthly report scheduler stopped');
      } catch (err) {
        shutdownFailed = true;
        logger.error({ err }, 'Error stopping monthly report scheduler');
      }
    }
    if (retentionScheduler) {
      try {
        await retentionScheduler.stop();
      } catch {
        shutdownFailed = true;
        logger.error('Error stopping data retention scheduler');
      }
    }
  }

  // 3. Finish accepted API requests before stopping job processing.
  await httpClosed;

  // 4. Close worker
  if (worker) {
    try {
      await worker.close();
      logger.info('Worker closed');
    } catch (err) {
      shutdownFailed = true;
      logger.error({ err }, 'Error closing worker');
    }
  }
  if (workspaceDeletionWorker) {
    try {
      await workspaceDeletionWorker.close();
    } catch {
      shutdownFailed = true;
      logger.error('Error closing workspace deletion worker');
    }
  }

  // 5. Close queue
  try {
    await closeHealthCheckQueue();
    await closeWorkspaceDeletionQueue();
    logger.info('Health check queue closed');
  } catch (err) {
    shutdownFailed = true;
    logger.error({ err }, 'Error closing queue');
  }

  // 6. Close database and Redis connections.
  const connectionResults = await Promise.allSettled([disconnectDb(), disconnectRedis()]);
  if (connectionResults.some((result) => result.status === 'rejected')) {
    shutdownFailed = true;
    logger.error('Error closing database or Redis connections');
  }
  logger.info('Shutdown complete');
  clearTimeout(forceExitTimer);
  process.exit(shutdownFailed ? 1 : 0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// Catch unhandled promise rejections — log and exit so the process manager can restart
process.on('unhandledRejection', (reason) => {
  logger.error({ reason }, 'Unhandled promise rejection');
  shutdown('unhandledRejection');
});

process.on('uncaughtException', (err) => {
  logger.error({ err }, 'Uncaught exception');
  shutdown('uncaughtException');
});

module.exports = server; // exported for testing
