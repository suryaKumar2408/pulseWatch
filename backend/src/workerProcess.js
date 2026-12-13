'use strict';

const logger = require('./lib/logger');
const { disconnectDb } = require('./lib/db');
const { disconnectRedis } = require('./lib/redis');
const { closeHealthCheckQueue } = require('./queue');
const { createHealthCheckWorker } = require('./queue/healthCheckWorker');
const { createGracefulShutdown, installShutdownHandlers } = require('./lib/serviceLifecycle');

function startWorkerProcess(options = {}) {
  const createWorker = options.createWorker ?? createHealthCheckWorker;
  const worker = createWorker();
  const log = options.logger ?? logger;
  const shutdown = createGracefulShutdown([
    { name: 'worker', close: () => worker.close() },
    { name: 'queue', close: options.closeQueue ?? closeHealthCheckQueue },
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
