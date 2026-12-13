'use strict';

jest.mock('bullmq', () => {
  const { EventEmitter: MockEventEmitter } = jest.requireActual('events');
  return {
    Worker: class MockWorker extends MockEventEmitter {
    constructor(name, processor, options) {
      super();
      this.name = name;
      this.processor = processor;
      this.options = options;
    }
  },
    Queue: class MockQueue {},
  };
});

const { createHealthCheckWorker } = require('../src/queue/healthCheckWorker');

describe('health-check worker dead-letter handling', () => {
  it('persists exhausted jobs without copying error details into the dead-letter payload', async () => {
    const deadLetterQueue = { add: jest.fn().mockResolvedValue({ id: 'dead-letter-1' }) };
    const worker = createHealthCheckWorker({ connection: {}, deadLetterQueue });

    worker.emit('failed', {
      id: 'job-1',
      data: { monitorId: 'monitor-1' },
      attemptsMade: 3,
      opts: { attempts: 3 },
    }, new Error('sensitive connection detail'));
    await new Promise((resolve) => setImmediate(resolve));

    expect(deadLetterQueue.add).toHaveBeenCalledWith(
      'exhausted-check',
      expect.objectContaining({
        originalJobId: 'job-1',
        monitorId: 'monitor-1',
        attemptsMade: 3,
      }),
      expect.objectContaining({ jobId: 'failed-job-1' }),
    );
    expect(JSON.stringify(deadLetterQueue.add.mock.calls)).not.toContain('sensitive connection detail');
  });

  it('does not dead-letter a job that still has retry attempts', async () => {
    const deadLetterQueue = { add: jest.fn() };
    const worker = createHealthCheckWorker({ connection: {}, deadLetterQueue });

    worker.emit('failed', {
      id: 'job-2',
      data: { monitorId: 'monitor-1' },
      attemptsMade: 2,
      opts: { attempts: 3 },
    }, new Error('retryable failure'));
    await new Promise((resolve) => setImmediate(resolve));

    expect(deadLetterQueue.add).not.toHaveBeenCalled();
  });
});
