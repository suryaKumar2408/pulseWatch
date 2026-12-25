'use strict';

const {
  processMonitorCheckJob,
  enqueueHealthCheck,
  DEFAULT_CONCURRENCY,
  DEFAULT_JOB_OPTIONS,
  QUEUE_NAME,
} = require('../src/queue');
const createMockDb = require('./helpers/mockDb');
const { MonitorStatus } = require('../src/lib/stateManager');
const { checkMonitor } = require('../src/lib/checker');

describe('Background Health Check Processing & Worker', () => {
  let mockDb;
  let mockCheckMonitor;
  let mockProcessCheckResult;
  let mockValidateUrlSsrf;

  const MONITOR_ID = 'mon-worker-001';
  const ACTIVE_MONITOR = {
    id: MONITOR_ID,
    userId: 'user-001',
    name: 'Main Website',
    url: 'https://example.com',
    method: 'GET',
    timeoutSeconds: 10,
    expectedCodes: [200],
    enabled: true,
    status: MonitorStatus.UP,
    consecutiveFailures: 0,
    consecutiveSuccesses: 5,
    lastCheckedAt: new Date('2026-03-01T12:00:00Z'),
    lastResponseTimeMs: 40,
  };

  beforeEach(() => {
    mockDb = createMockDb();

    mockCheckMonitor = jest.fn().mockResolvedValue({
      success: true,
      statusCode: 200,
      responseTimeMs: 35,
      errorCode: null,
      errorMessage: null,
    });

    mockProcessCheckResult = jest.fn().mockResolvedValue({
      monitor: ACTIVE_MONITOR,
      previousStatus: MonitorStatus.UP,
      currentStatus: MonitorStatus.UP,
      transition: null,
      hasTransition: false,
      checkResult: { id: 'chk-1', success: true },
      ignoredAsStale: false,
    });

    mockValidateUrlSsrf = jest.fn().mockResolvedValue({ safe: true });
  });

  // ── Successful Execution ───────────────────────────────────────────────────

  describe('Standard execution', () => {
    it('evaluates rules through safeFetch, decrypts a custom header, and stores only a redacted snippet', async () => {
      const { SecretString } = require('../src/lib/secretVault');
      const monitor = {
        ...ACTIVE_MONITOR,
        headerSecretId: 'secret-header-1',
        rules: [{ type: 'latency_under', value: 0 }],
      };
      mockDb.monitor.findUnique.mockResolvedValue(monitor);
      mockDb.secret.findFirst.mockResolvedValue({ id: 'secret-header-1', kind: 'MONITOR_CUSTOM_HEADER' });
      const headerSecret = new SecretString(JSON.stringify({
        name: 'X-API-Key',
        value: 'vault-header-value',
      }));
      const decryptSecret = jest.fn(() => headerSecret);
      const safeFetch = jest.fn().mockResolvedValue({
        status: 200,
        bodyText: `Bearer response-token opaque-token-abcdefgh1234567890123456 email user@example.com phone +1 415-555-0132 api_key=my-private-key {"token":"json-secret-value"} header="vault-header-value" ${'x'.repeat(1200)}`,
      });
      const notifier = jest.fn().mockResolvedValue({ delivered: true });
      mockProcessCheckResult.mockResolvedValue({
        monitor,
        previousStatus: MonitorStatus.UP,
        currentStatus: MonitorStatus.DEGRADED,
        transition: null,
        hasTransition: false,
        degradedAlert: true,
        checkResult: { id: 'check-degraded', success: true },
      });

      await processMonitorCheckJob(
        { data: { monitorId: MONITOR_ID }, id: 'job-rules' },
        {
          db: mockDb,
          checkMonitor,
          safeFetch,
          decryptSecret,
          processCheckResult: mockProcessCheckResult,
          dispatchStateChangeNotification: notifier,
        },
      );

      expect(mockDb.secret.findFirst).toHaveBeenCalledWith({
        where: {
          id: 'secret-header-1',
          userId: monitor.userId,
          kind: 'MONITOR_CUSTOM_HEADER',
        },
      });
      expect(decryptSecret).toHaveBeenCalled();
      expect(safeFetch).toHaveBeenCalledWith(
        monitor.url,
        expect.objectContaining({
          headers: expect.objectContaining({ 'X-API-Key': 'vault-header-value' }),
          sensitiveHeaders: ['X-API-Key'],
        }),
      );
      const checkResult = mockProcessCheckResult.mock.calls[0][1];
      expect(checkResult).toEqual(expect.objectContaining({
        success: true,
        degraded: true,
        statusCode: 200,
        responseSnippet: expect.any(String),
      }));
      expect(Buffer.byteLength(checkResult.responseSnippet, 'utf8')).toBeLessThanOrEqual(1024);
      expect(checkResult.responseSnippet).not.toMatch(/response-token|opaque-token-abcdefgh|user@example\.com|415-555-0132|my-private-key|json-secret-value|vault-header-value/);
      expect(mockProcessCheckResult.mock.calls[0][1]).not.toHaveProperty('headers');
      expect(notifier).toHaveBeenCalledWith(expect.objectContaining({
        degradedAlert: true,
        transition: expect.objectContaining({ from: MonitorStatus.DEGRADED, to: MonitorStatus.DEGRADED }),
      }));
    });

    it('times out a hanging safeFetch so its worker job completes', async () => {
      const monitor = { ...ACTIVE_MONITOR, timeoutSeconds: 0.03 };
      mockDb.monitor.findUnique.mockResolvedValue(monitor);
      const safeFetch = jest.fn((_url, options) => new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        }, { once: true });
      }));
      const startedAt = Date.now();

      await processMonitorCheckJob(
        { data: { monitorId: MONITOR_ID }, id: 'job-hanging' },
        {
          db: mockDb,
          checkMonitor,
          safeFetch,
          processCheckResult: mockProcessCheckResult,
        },
      );

      expect(Date.now() - startedAt).toBeLessThan(250);
      expect(safeFetch).toHaveBeenCalled();
      expect(mockProcessCheckResult).toHaveBeenCalledWith(
        MONITOR_ID,
        expect.objectContaining({ success: false, errorCode: 'TIMEOUT' }),
        expect.objectContaining({ db: mockDb }),
      );
    });

    it('executes check, updates state, and persists check result', async () => {
      mockDb.monitor.findUnique.mockResolvedValue(ACTIVE_MONITOR);

      const job = { data: { monitorId: MONITOR_ID }, id: 'job-1' };
      const outcome = await processMonitorCheckJob(job, {
        db: mockDb,
        checkMonitor: mockCheckMonitor,
        processCheckResult: mockProcessCheckResult,
        validateUrlSsrf: mockValidateUrlSsrf,
      });

      expect(mockDb.monitor.findUnique).toHaveBeenCalledWith({ where: { id: MONITOR_ID } });
      expect(mockValidateUrlSsrf).not.toHaveBeenCalled();
      expect(mockCheckMonitor).toHaveBeenCalledWith(ACTIVE_MONITOR);
      expect(mockProcessCheckResult).toHaveBeenCalledWith(
        MONITOR_ID,
        expect.objectContaining({ success: true, statusCode: 200 }),
        expect.objectContaining({ db: mockDb }),
      );

      expect(outcome).toEqual(
        expect.objectContaining({
          outcome: 'PROCESSED',
          monitorId: MONITOR_ID,
          success: true,
          statusCode: 200,
          status: MonitorStatus.UP,
          hasTransition: false,
        }),
      );
    });

    it('suppresses state-change notifications while the state manager reports maintenance', async () => {
      mockDb.monitor.findUnique.mockResolvedValue(ACTIVE_MONITOR);
      mockProcessCheckResult.mockResolvedValue({
        monitor: ACTIVE_MONITOR,
        previousStatus: MonitorStatus.UP,
        currentStatus: MonitorStatus.DOWN,
        transition: { from: MonitorStatus.UP, to: MonitorStatus.DOWN, timestamp: new Date() },
        hasTransition: true,
        underMaintenance: true,
      });
      const notifier = jest.fn();

      await processMonitorCheckJob(
        { data: { monitorId: MONITOR_ID }, id: 'job-maintenance' },
        {
          db: mockDb,
          checkMonitor: mockCheckMonitor,
          processCheckResult: mockProcessCheckResult,
          dispatchStateChangeNotification: notifier,
        },
      );

      expect(notifier).not.toHaveBeenCalled();
    });

    it('dispatches the deferred outage notification when maintenance ends with the monitor down', async () => {
      mockDb.monitor.findUnique.mockResolvedValue(ACTIVE_MONITOR);
      const maintenanceEnd = new Date('2026-03-01T13:00:00Z');
      mockProcessCheckResult.mockResolvedValue({
        monitor: ACTIVE_MONITOR,
        previousStatus: MonitorStatus.DOWN,
        currentStatus: MonitorStatus.DOWN,
        transition: null,
        hasTransition: false,
        maintenanceOutage: {
          transition: { from: MonitorStatus.UP, to: MonitorStatus.DOWN, timestamp: maintenanceEnd },
        },
      });
      const notifier = jest.fn().mockResolvedValue({ delivered: true });

      await processMonitorCheckJob(
        { data: { monitorId: MONITOR_ID }, id: 'job-after-maintenance' },
        {
          db: mockDb,
          checkMonitor: mockCheckMonitor,
          processCheckResult: mockProcessCheckResult,
          dispatchStateChangeNotification: notifier,
        },
      );

      expect(notifier).toHaveBeenCalledWith(expect.objectContaining({
        transition: expect.objectContaining({ to: MonitorStatus.DOWN, timestamp: maintenanceEnd }),
      }));
    });

    it('decrypts a monitor auth token only for the worker check and passes it as a masked value', async () => {
      const { createVault, SecretString } = require('../src/lib/secretVault');
      const vault = createVault({
        keys: { test: Buffer.alloc(32, 1) },
        currentKeyId: 'test',
      });
      const monitor = { ...ACTIVE_MONITOR, authSecretId: 'secret-auth-1' };
      mockDb.monitor.findUnique.mockResolvedValue(monitor);
      mockDb.secret.findFirst.mockResolvedValue({
        id: 'secret-auth-1',
        userId: monitor.userId,
        kind: 'MONITOR_AUTH_TOKEN',
        ...vault.encrypt('worker-only-token'),
      });

      await processMonitorCheckJob(
        { data: { monitorId: MONITOR_ID }, id: 'job-auth' },
        {
          db: mockDb,
          checkMonitor: mockCheckMonitor,
          processCheckResult: mockProcessCheckResult,
          decryptSecret: (record) => vault.decrypt(record),
        },
      );

      expect(mockDb.secret.findFirst).toHaveBeenCalledWith({
        where: {
          id: 'secret-auth-1',
          userId: monitor.userId,
          kind: 'MONITOR_AUTH_TOKEN',
        },
      });
      const options = mockCheckMonitor.mock.calls[0][1];
      expect(options.authorizationToken).toBeInstanceOf(SecretString);
      expect(String(options.authorizationToken)).toBe('[REDACTED]');
      expect(options.authorizationToken.withValue((value) => value)).toBe('worker-only-token');
    });
  });

  // ── Separation of Monitoring Failure vs Infrastructure Failure ──────────────

  describe('Separation of concerns: target monitoring failures vs worker failures', () => {
    it('treats target failure (500 Internal Server Error) as a successful job execution', async () => {
      mockDb.monitor.findUnique.mockResolvedValue(ACTIVE_MONITOR);

      // Target responds with HTTP 500
      mockCheckMonitor.mockResolvedValue({
        success: false,
        statusCode: 500,
        responseTimeMs: 120,
        errorCode: 'HTTP_ERROR',
        errorMessage: 'Received HTTP 500; expected one of [200]',
      });

      mockProcessCheckResult.mockResolvedValue({
        monitor: { ...ACTIVE_MONITOR, consecutiveFailures: 1 },
        previousStatus: MonitorStatus.UP,
        currentStatus: MonitorStatus.UP,
        transition: null,
        hasTransition: false,
        checkResult: { id: 'chk-fail-1', success: false },
      });

      const job = { data: { monitorId: MONITOR_ID }, id: 'job-500' };

      // Job MUST NOT throw an error — it completes normally
      const outcome = await processMonitorCheckJob(job, {
        db: mockDb,
        checkMonitor: mockCheckMonitor,
        processCheckResult: mockProcessCheckResult,
        validateUrlSsrf: mockValidateUrlSsrf,
      });

      expect(outcome.outcome).toBe('PROCESSED');
      expect(outcome.success).toBe(false);
      expect(outcome.statusCode).toBe(500);
      expect(outcome.errorCode).toBe('HTTP_ERROR');
    });

    it('treats target timeout as a successful job execution that records TIMEOUT', async () => {
      mockDb.monitor.findUnique.mockResolvedValue(ACTIVE_MONITOR);

      mockCheckMonitor.mockResolvedValue({
        success: false,
        statusCode: null,
        responseTimeMs: 10000,
        errorCode: 'TIMEOUT',
        errorMessage: 'Request timed out before a response was received',
      });

      mockProcessCheckResult.mockResolvedValue({
        monitor: { ...ACTIVE_MONITOR, status: MonitorStatus.DOWN, consecutiveFailures: 3 },
        previousStatus: MonitorStatus.UP,
        currentStatus: MonitorStatus.DOWN,
        transition: { from: MonitorStatus.UP, to: MonitorStatus.DOWN },
        hasTransition: true,
        checkResult: { id: 'chk-timeout-1', success: false },
      });

      const job = { data: { monitorId: MONITOR_ID }, id: 'job-timeout' };
      const outcome = await processMonitorCheckJob(job, {
        db: mockDb,
        checkMonitor: mockCheckMonitor,
        processCheckResult: mockProcessCheckResult,
        validateUrlSsrf: mockValidateUrlSsrf,
      });

      expect(outcome.success).toBe(false);
      expect(outcome.errorCode).toBe('TIMEOUT');
      expect(outcome.status).toBe(MonitorStatus.DOWN);
      expect(outcome.hasTransition).toBe(true);
    });

    it('re-throws database / infrastructure errors so BullMQ can retry the job', async () => {
      mockDb.monitor.findUnique.mockRejectedValue(new Error('Connection terminated unexpectedly'));

      const job = { data: { monitorId: MONITOR_ID }, id: 'job-db-crash' };

      await expect(
        processMonitorCheckJob(job, {
          db: mockDb,
          checkMonitor: mockCheckMonitor,
          processCheckResult: mockProcessCheckResult,
          validateUrlSsrf: mockValidateUrlSsrf,
        }),
      ).rejects.toThrow('Connection terminated unexpectedly');

      // HTTP check should not have run because DB failed
      expect(mockCheckMonitor).not.toHaveBeenCalled();
    });

    it('re-throws state persistence failure so BullMQ can retry the job', async () => {
      mockDb.monitor.findUnique.mockResolvedValue(ACTIVE_MONITOR);
      mockProcessCheckResult.mockRejectedValue(new Error('Deadlock detected in transaction'));

      const job = { data: { monitorId: MONITOR_ID }, id: 'job-deadlock' };

      await expect(
        processMonitorCheckJob(job, {
          db: mockDb,
          checkMonitor: mockCheckMonitor,
          processCheckResult: mockProcessCheckResult,
          validateUrlSsrf: mockValidateUrlSsrf,
        }),
      ).rejects.toThrow('Deadlock detected in transaction');
    });
  });

  // ── Lifecycle and Skip Conditions ──────────────────────────────────────────

  describe('Lifecycle conditions: disabled, deleted, and SSRF blocked monitors', () => {
    it('skips execution when monitor is disabled without running HTTP checks', async () => {
      const disabledMonitor = { ...ACTIVE_MONITOR, enabled: false };
      mockDb.monitor.findUnique.mockResolvedValue(disabledMonitor);

      const job = { data: { monitorId: MONITOR_ID }, id: 'job-disabled' };
      const outcome = await processMonitorCheckJob(job, {
        db: mockDb,
        checkMonitor: mockCheckMonitor,
        processCheckResult: mockProcessCheckResult,
        validateUrlSsrf: mockValidateUrlSsrf,
      });

      expect(outcome).toEqual({
        skipped: true,
        reason: 'MONITOR_DISABLED',
        monitorId: MONITOR_ID,
      });
      expect(mockCheckMonitor).not.toHaveBeenCalled();
      expect(mockProcessCheckResult).not.toHaveBeenCalled();
    });

    it('skips execution when monitor is not found (deleted) without throwing', async () => {
      mockDb.monitor.findUnique.mockResolvedValue(null);

      const job = { data: { monitorId: 'non-existent' }, id: 'job-deleted' };
      const outcome = await processMonitorCheckJob(job, {
        db: mockDb,
        checkMonitor: mockCheckMonitor,
        processCheckResult: mockProcessCheckResult,
        validateUrlSsrf: mockValidateUrlSsrf,
      });

      expect(outcome).toEqual({
        skipped: true,
        reason: 'MONITOR_NOT_FOUND',
        monitorId: 'non-existent',
      });
      expect(mockCheckMonitor).not.toHaveBeenCalled();
      expect(mockProcessCheckResult).not.toHaveBeenCalled();
    });

    it('persists SSRF-blocked results returned by the safe checker', async () => {
      mockDb.monitor.findUnique.mockResolvedValue(ACTIVE_MONITOR);
      mockCheckMonitor.mockResolvedValue({
        success: false,
        statusCode: null,
        responseTimeMs: null,
        errorCode: 'SSRF_BLOCKED',
        errorMessage: 'Target URL blocked by security policy',
      });

      mockProcessCheckResult.mockResolvedValue({
        monitor: ACTIVE_MONITOR,
        currentStatus: MonitorStatus.DOWN,
        hasTransition: true,
      });

      const job = { data: { monitorId: MONITOR_ID }, id: 'job-ssrf' };
      const outcome = await processMonitorCheckJob(job, {
        db: mockDb,
        checkMonitor: mockCheckMonitor,
        processCheckResult: mockProcessCheckResult,
        validateUrlSsrf: mockValidateUrlSsrf,
      });

      expect(mockCheckMonitor).toHaveBeenCalledWith(ACTIVE_MONITOR);

      expect(mockProcessCheckResult).toHaveBeenCalledWith(
        MONITOR_ID,
        expect.objectContaining({
          success: false,
          errorCode: 'SSRF_BLOCKED',
          errorMessage: 'Target URL blocked by security policy',
        }),
        expect.any(Object),
      );

      expect(outcome.outcome).toBe('PROCESSED');
      expect(outcome.errorCode).toBe('SSRF_BLOCKED');
    });

    it('throws when job data lacks monitorId', async () => {
      const invalidJob = { data: {}, id: 'job-invalid' };

      await expect(
        processMonitorCheckJob(invalidJob, {
          db: mockDb,
          checkMonitor: mockCheckMonitor,
          processCheckResult: mockProcessCheckResult,
          validateUrlSsrf: mockValidateUrlSsrf,
        }),
      ).rejects.toThrow('Invalid job: missing monitorId');
    });
  });

  // ── Concurrency & Resource Control ─────────────────────────────────────────

  describe('Controlled concurrency and duplicate processing', () => {
    it('verifies default worker concurrency is set to 10', () => {
      expect(DEFAULT_CONCURRENCY).toBe(10);
      expect(QUEUE_NAME).toBe('health-checks');
      expect(DEFAULT_JOB_OPTIONS.attempts).toBe(3);
      expect(DEFAULT_JOB_OPTIONS.backoff.type).toBe('exponential');
    });

    it('processes multiple targets concurrently within bounded limits', async () => {
      const monitors = Array.from({ length: 8 }, (_, i) => ({
        ...ACTIVE_MONITOR,
        id: `monitor-batch-${i}`,
        url: `https://api-${i}.example.com`,
      }));

      mockDb.monitor.findUnique.mockImplementation(({ where }) => {
        const found = monitors.find((m) => m.id === where.id);
        return Promise.resolve(found);
      });

      let activeWorkers = 0;
      let maxObservedConcurrency = 0;

      // Simulate a realistic asynchronous HTTP check with delay
      mockCheckMonitor.mockImplementation(async () => {
        activeWorkers++;
        if (activeWorkers > maxObservedConcurrency) {
          maxObservedConcurrency = activeWorkers;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
        activeWorkers--;
        return {
          success: true,
          statusCode: 200,
          responseTimeMs: 20,
          errorCode: null,
          errorMessage: null,
        };
      });

      // Process 8 check jobs concurrently
      const jobs = monitors.map((m) => ({ data: { monitorId: m.id }, id: `job-${m.id}` }));
      const results = await Promise.all(
        jobs.map((job) =>
          processMonitorCheckJob(job, {
            db: mockDb,
            checkMonitor: mockCheckMonitor,
            processCheckResult: mockProcessCheckResult,
            validateUrlSsrf: mockValidateUrlSsrf,
          }),
        ),
      );

      expect(results).toHaveLength(8);
      results.forEach((r) => expect(r.outcome).toBe('PROCESSED'));
      expect(maxObservedConcurrency).toBeGreaterThan(1);
    });

    it('serializes duplicate checks on the same monitor via state manager row locking', async () => {
      mockDb.monitor.findUnique.mockResolvedValue(ACTIVE_MONITOR);

      // Two identical jobs for the same monitor submitted concurrently
      const job1 = { data: { monitorId: MONITOR_ID }, id: 'job-dup-1' };
      const job2 = { data: { monitorId: MONITOR_ID }, id: 'job-dup-2' };

      const [res1, res2] = await Promise.all([
        processMonitorCheckJob(job1, {
          db: mockDb,
          checkMonitor: mockCheckMonitor,
          processCheckResult: mockProcessCheckResult,
          validateUrlSsrf: mockValidateUrlSsrf,
        }),
        processMonitorCheckJob(job2, {
          db: mockDb,
          checkMonitor: mockCheckMonitor,
          processCheckResult: mockProcessCheckResult,
          validateUrlSsrf: mockValidateUrlSsrf,
        }),
      ]);

      expect(res1.outcome).toBe('PROCESSED');
      expect(res2.outcome).toBe('PROCESSED');
      expect(mockProcessCheckResult).toHaveBeenCalledTimes(2);
    });
  });

  // ── Queue Enqueue Helper ───────────────────────────────────────────────────

  describe('enqueueHealthCheck', () => {
    it('enqueues a job into the queue with correct name and payload', async () => {
      const mockQueue = {
        add: jest.fn().mockResolvedValue({ id: 'job-enq-1' }),
      };

      const job = await enqueueHealthCheck(MONITOR_ID, { queue: mockQueue });

      expect(mockQueue.add).toHaveBeenCalledWith(
        'check-monitor',
        { monitorId: MONITOR_ID },
        expect.objectContaining({ jobId: undefined }),
      );
      expect(job.id).toBe('job-enq-1');
    });

    it('sets a deterministic jobId when deduplicate is requested', async () => {
      const mockQueue = {
        add: jest.fn().mockResolvedValue({ id: `check:${MONITOR_ID}` }),
      };

      await enqueueHealthCheck(MONITOR_ID, { deduplicate: true, queue: mockQueue });

      expect(mockQueue.add).toHaveBeenCalledWith(
        'check-monitor',
        { monitorId: MONITOR_ID },
        expect.objectContaining({ jobId: `check:${MONITOR_ID}` }),
      );
    });

    it('throws if monitorId is missing or empty', async () => {
      await expect(enqueueHealthCheck('')).rejects.toThrow('monitorId is required');
      await expect(enqueueHealthCheck(null)).rejects.toThrow('monitorId is required');
    });

    it('skips duplicate concurrent jobs for the same monitor using the Redis lock and releases it afterwards', async () => {
      const locks = new Map();
      const fakeRedis = {
        set: jest.fn(async (key, token, _px, _ttl, nx) => {
          if (nx === 'NX' && locks.has(key)) return null;
          locks.set(key, token);
          return 'OK';
        }),
        eval: jest.fn(async (_script, _numKeys, key, token) => {
          if (locks.get(key) === token) {
            locks.delete(key);
            return 1;
          }
          return 0;
        }),
      };

      let releaseSlowCheck;
      const slowCheck = jest.fn(() => new Promise((resolve) => {
        releaseSlowCheck = () => resolve({
          success: true,
          statusCode: 200,
          responseTimeMs: 30,
          errorCode: null,
          errorMessage: null,
        });
      }));
      mockDb.monitor.findUnique.mockResolvedValue(ACTIVE_MONITOR);

      const deps = {
        db: mockDb,
        checkMonitor: slowCheck,
        processCheckResult: mockProcessCheckResult,
        getRedisClient: () => fakeRedis,
      };

      const firstJob = processMonitorCheckJob({ data: { monitorId: MONITOR_ID }, id: 'job-1' }, deps);
      await new Promise((resolve) => setImmediate(resolve));

      const duplicateOutcome = await processMonitorCheckJob({ data: { monitorId: MONITOR_ID }, id: 'job-2' }, deps);
      expect(duplicateOutcome).toEqual({
        skipped: true,
        reason: 'MONITOR_CHECK_IN_PROGRESS',
        monitorId: MONITOR_ID,
      });

      releaseSlowCheck();
      const firstOutcome = await firstJob;
      expect(firstOutcome.outcome).toBe('PROCESSED');
      expect(locks.size).toBe(0);

      slowCheck.mockResolvedValueOnce({
        success: true,
        statusCode: 200,
        responseTimeMs: 25,
        errorCode: null,
        errorMessage: null,
      });
      const thirdOutcome = await processMonitorCheckJob({ data: { monitorId: MONITOR_ID }, id: 'job-3' }, deps);
      expect(thirdOutcome.outcome).toBe('PROCESSED');
    });
  });

  // ── Queue & Worker Factory & Lifecycle ────────────────────────────────────

  describe('Queue & Worker Factory Lifecycle', () => {
    it('initializes and closes queue cleanly', async () => {
      const { getHealthCheckQueue, closeHealthCheckQueue } = require('../src/queue');
      const queue = getHealthCheckQueue({ connection: { host: 'localhost', port: 6379 } });
      expect(queue).toBeDefined();
      expect(queue.name).toBe('health-checks');

      await closeHealthCheckQueue();
    });

    it('instantiates BullMQ worker with configured concurrency', async () => {
      const { createHealthCheckWorker } = require('../src/queue');
      const worker = createHealthCheckWorker({
        concurrency: 5,
        connection: { host: 'localhost', port: 6379 },
      });

      expect(worker).toBeDefined();
      expect(worker.opts.concurrency).toBe(5);

      await worker.close();
    });
  });
});
