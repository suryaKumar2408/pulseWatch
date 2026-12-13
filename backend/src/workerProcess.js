'use strict';

const logger = require('./lib/logger');
const { disconnectDb } = require('./lib/db');
const { disconnectRedis } = require('./lib/redis');
const { closeHealthCheckQueue } = require('./queue');
const { createHealthCheckWorker } = require('./queue/healthCheckWorker');
const { createWorkspaceDeletionWorker } = require('./workspaces/workspaceDeletionWorker');
const { closeWorkspaceDeletionQueue } = require('./workspaces/workspaceDeletionQueue');
const { createGracefulShutdown, installShutdownHandlers } = require('./lib/serviceLifecycle');

function startWorkerProcess(options = {}) {
  const createWorker = options.createWorker ?? createHealthCheckWorker;
  const worker = createWorker();
  const workspaceDeletionWorker = (options.createWorkspaceDeletionWorker
    ?? createWorkspaceDeletionWorker)();
  const log = options.logger ?? logger;
  const closeWorker = async () => {
    try {
      await worker.close();
    } finally {
      if (worker.deadLetterQueue) await worker.deadLetterQueue.close();
    }
  };
  const shutdown = createGracefulShutdown([
    { name: 'worker', close: closeWorker },
    { name: 'workspace deletion worker', close: () => workspaceDeletionWorker.close() },
    { name: 'queue', close: options.closeQueue ?? closeHealthCheckQueue },
    { name: 'workspace deletion queue', close: options.closeWorkspaceDeletionQueue ?? closeWorkspaceDeletionQueue },
    { name: 'database', close: options.disconnectDb ?? disconnectDb },
    { name: 'redis', close: options.disconnectRedis ?? disconnectRedis },
  ], log);

  log.info('Health check worker process started');
  return { worker, shutdown };
}

if (require.main === module) {
  const runtime = startWorkerProcess();
  installShutdownHandlers(runtime.shutdown, logger);
}

module.exports = { startWorkerProcess };
