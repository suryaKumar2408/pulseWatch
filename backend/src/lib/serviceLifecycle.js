'use strict';

function createGracefulShutdown(tasks, logger) {
  let shutdownPromise;

  return function shutdown(signal) {
    if (shutdownPromise) return shutdownPromise;

    shutdownPromise = (async () => {
      logger.info({ signal }, 'Service shutdown started');
      let failed = false;

      for (const task of tasks) {
        try {
          await task.close();
          logger.info({ task: task.name }, 'Shutdown task completed');
        } catch {
          failed = true;
          logger.error({ task: task.name }, 'Shutdown task failed');
        }
      }

      if (failed) throw new Error('One or more shutdown tasks failed');
    })();

    return shutdownPromise;
  };
}

function installShutdownHandlers(shutdown, logger, processRef = process) {
  let terminating = false;

  const terminate = (signal) => {
    if (terminating) return;
    terminating = true;
    const timer = setTimeout(() => {
      logger.error('Forced exit after shutdown timeout');
      processRef.exit(1);
    }, 40_000);
    timer.unref();

    shutdown(signal)
      .then(() => processRef.exit(['SIGTERM', 'SIGINT'].includes(signal) ? 0 : 1))
      .catch(() => processRef.exit(1))
      .finally(() => clearTimeout(timer));
  };

  processRef.once('SIGTERM', () => terminate('SIGTERM'));
  processRef.once('SIGINT', () => terminate('SIGINT'));
  processRef.once('unhandledRejection', () => terminate('unhandledRejection'));
  processRef.once('uncaughtException', () => terminate('uncaughtException'));
}

module.exports = { createGracefulShutdown, installShutdownHandlers };
