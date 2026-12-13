'use strict';

const { startWorkerProcess } = require('../src/workerProcess');
const { startSchedulerProcess } = require('../src/schedulerProcess');

describe('background service process shutdown', () => {
  const logger = { info: jest.fn(), error: jest.fn() };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('drains worker, queue, and connections in order and only once', async () => {
    const calls = [];
    const runtime = startWorkerProcess({
      createWorker: () => ({ close: async () => calls.push('worker') }),
      closeQueue: async () => calls.push('queue'),
      disconnectDb: async () => calls.push('database'),
      disconnectRedis: async () => calls.push('redis'),
      logger,
    });

    await Promise.all([runtime.shutdown('SIGTERM'), runtime.shutdown('SIGTERM')]);

    expect(calls).toEqual(['worker', 'queue', 'database', 'redis']);
  });

  it('stops scheduler before closing shared dependencies', async () => {
    const calls = [];
    const runtime = startSchedulerProcess({
      createScheduler: () => ({
        start: () => calls.push('start'),
        stop: async () => calls.push('scheduler'),
      }),
      createReportScheduler: () => ({
        start: () => calls.push('report-start'),
        stop: async () => calls.push('reports'),
      }),
      closeQueue: async () => calls.push('queue'),
      disconnectDb: async () => calls.push('database'),
      disconnectRedis: async () => calls.push('redis'),
      logger,
    });

    await runtime.shutdown('SIGTERM');

    expect(calls).toEqual(['start', 'report-start', 'scheduler', 'reports', 'queue', 'database', 'redis']);
  });

  it('continues closing resources if an earlier shutdown task fails', async () => {
    const calls = [];
    const runtime = startWorkerProcess({
      createWorker: () => ({
        close: async () => {
          calls.push('worker');
          throw new Error('private worker detail');
        },
      }),
      closeQueue: async () => calls.push('queue'),
      disconnectDb: async () => calls.push('database'),
      disconnectRedis: async () => calls.push('redis'),
      logger,
    });

    await expect(runtime.shutdown('SIGTERM')).rejects.toThrow('shutdown tasks failed');
    expect(calls).toEqual(['worker', 'queue', 'database', 'redis']);
    expect(logger.error).toHaveBeenCalledWith(
      { task: 'worker' },
      'Shutdown task failed',
    );
  });
});
