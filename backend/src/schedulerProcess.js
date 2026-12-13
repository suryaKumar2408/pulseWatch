'use strict';

const config = require('./config');
const logger = require('./lib/logger');
const { disconnectDb } = require('./lib/db');
const { disconnectRedis } = require('./lib/redis');
const { closeHealthCheckQueue } = require('./queue');
const { getMonitorScheduler } = require('./scheduler/monitorScheduler');
const { getMonthlyReportScheduler } = require('./scheduler/monthlyReportScheduler');
const { createGracefulShutdown, installShutdownHandlers } = require('./lib/serviceLifecycle');

function startSchedulerProcess(options = {}) {
  const createScheduler = options.createScheduler ?? getMonitorScheduler;
  const scheduler = createScheduler({
    tickIntervalMs: options.tickIntervalMs ?? config.SCHEDULER_TICK_INTERVAL_MS,
  });
  const reportScheduler = (options.createReportScheduler ?? getMonthlyReportScheduler)({
    tickIntervalMs: options.reportTickIntervalMs,
  });
  scheduler.start();
  reportScheduler.start();

  const log = options.logger ?? logger;
  const shutdown = createGracefulShutdown([
    { name: 'scheduler', close: () => scheduler.stop() },
    { name: 'monthly reports', close: () => reportScheduler.stop() },
    { name: 'queue', close: options.closeQueue ?? closeHealthCheckQueue },
    { name: 'database', close: options.disconnectDb ?? disconnectDb },
    { name: 'redis', close: options.disconnectRedis ?? disconnectRedis },
  ], log);

  log.info('Monitor scheduler process started');
  return { scheduler, shutdown };
}

if (require.main === module) {
  const runtime = startSchedulerProcess();
  installShutdownHandlers(runtime.shutdown, logger);
}

module.exports = { startSchedulerProcess };
