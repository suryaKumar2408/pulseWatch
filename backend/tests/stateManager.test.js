'use strict';

const {
  FAILURE_THRESHOLD,
  MonitorStatus,
  computeNextState,
  processCheckResult,
} = require('../src/lib/stateManager');
const createMockDb = require('./helpers/mockDb');

describe('Monitor Health State Management', () => {
  // ── Pure State Machine: computeNextState ───────────────────────────────────

  describe('computeNextState (pure state transitions)', () => {
    it('transitions UP to DEGRADED and sends one alert after three slow checks', () => {
      let state = {
        status: MonitorStatus.UP,
        consecutiveFailures: 0,
        consecutiveSuccesses: 4,
        consecutiveDegradedChecks: 0,
        degradedAlerted: false,
      };

      const first = computeNextState(state, { success: true, degraded: true, responseTimeMs: 1200 });
      expect(first.status).toBe(MonitorStatus.DEGRADED);
      expect(first.consecutiveFailures).toBe(0);
      expect(first.consecutiveDegradedChecks).toBe(1);
      expect(first.degradedAlert).toBe(false);
      expect(first.transition).toEqual(expect.objectContaining({ from: MonitorStatus.UP, to: MonitorStatus.DEGRADED }));
      state = first;

      const second = computeNextState(state, { success: true, degraded: true, responseTimeMs: 1300 });
      expect(second.consecutiveDegradedChecks).toBe(2);
      expect(second.degradedAlert).toBe(false);
      state = second;

      const third = computeNextState(state, { success: true, degraded: true, responseTimeMs: 1400 });
      expect(third.status).toBe(MonitorStatus.DEGRADED);
      expect(third.consecutiveDegradedChecks).toBe(3);
      expect(third.degradedAlert).toBe(true);
      expect(third.degradedAlerted).toBe(true);

      const fourth = computeNextState(third, { success: true, degraded: true, responseTimeMs: 1500 });
      expect(fourth.degradedAlert).toBe(false);

      const recovered = computeNextState(fourth, { success: true, degraded: false, responseTimeMs: 45 });
      expect(recovered.status).toBe(MonitorStatus.UP);
      expect(recovered.consecutiveDegradedChecks).toBe(0);
      expect(recovered.degradedAlerted).toBe(false);
      expect(recovered.degradedRecovery).toBe(true);
      expect(recovered.transition).toEqual(expect.objectContaining({ from: MonitorStatus.DEGRADED, to: MonitorStatus.UP }));
    });

    it('transitions UP to DOWN to UP while retaining the three-failure threshold', () => {
      let state = { status: MonitorStatus.UP, consecutiveFailures: 0 };
      state = computeNextState(state, { success: false });
      state = computeNextState(state, { success: false });
      const down = computeNextState(state, { success: false });

      expect(down.status).toBe(MonitorStatus.DOWN);
      expect(down.transition).toEqual(expect.objectContaining({ from: MonitorStatus.UP, to: MonitorStatus.DOWN }));

      const recovered = computeNextState(down, { success: true });
      expect(recovered.status).toBe(MonitorStatus.UP);
      expect(recovered.transition).toEqual(expect.objectContaining({ from: MonitorStatus.DOWN, to: MonitorStatus.UP }));
    });

    it('transitions DEGRADED to DOWN only after consecutive non-latency failures', () => {
      let state = {
        status: MonitorStatus.DEGRADED,
        consecutiveFailures: 0,
        consecutiveDegradedChecks: 3,
        degradedAlerted: true,
      };
      state = computeNextState(state, { success: false, errorMessage: 'HTTP failure' });
      expect(state.status).toBe(MonitorStatus.DEGRADED);
      expect(state.consecutiveFailures).toBe(1);
      state = computeNextState(state, { success: false, errorMessage: 'HTTP failure' });
      expect(state.status).toBe(MonitorStatus.DEGRADED);
      const down = computeNextState(state, { success: false, errorMessage: 'HTTP failure' });

      expect(down.status).toBe(MonitorStatus.DOWN);
      expect(down.transition).toEqual(expect.objectContaining({ from: MonitorStatus.DEGRADED, to: MonitorStatus.DOWN }));
      expect(down.degradedAlerted).toBe(false);
    });

    it('does not flap DOWN after an isolated failure that recovers before the threshold', () => {
      const up = { status: MonitorStatus.UP, consecutiveFailures: 0 };
      const oneFailure = computeNextState(up, { success: false });
      const recovered = computeNextState(oneFailure, { success: true });

      expect(oneFailure.status).toBe(MonitorStatus.UP);
      expect(recovered.status).toBe(MonitorStatus.UP);
      expect(recovered.consecutiveFailures).toBe(0);
      expect(recovered.hasTransition).toBe(false);
    });

    describe('Initial state (UNKNOWN)', () => {
      it('transitions UNKNOWN → UP on first successful check', () => {
        const current = {
          status: MonitorStatus.UNKNOWN,
          consecutiveFailures: 0,
          consecutiveSuccesses: 0,
        };
        const check = {
          success: true,
          statusCode: 200,
          responseTimeMs: 45,
          checkedAt: new Date('2026-03-01T12:00:00Z'),
        };

        const next = computeNextState(current, check);

        expect(next.status).toBe(MonitorStatus.UP);
        expect(next.consecutiveSuccesses).toBe(1);
        expect(next.consecutiveFailures).toBe(0);
        expect(next.lastResponseTimeMs).toBe(45);
        expect(next.hasTransition).toBe(true);
        expect(next.transition).toEqual({
          from: MonitorStatus.UNKNOWN,
          to: MonitorStatus.UP,
          timestamp: new Date('2026-03-01T12:00:00Z'),
        });
      });

      it('retains UNKNOWN on 1st failure (does not mark DOWN)', () => {
        const current = {
          status: MonitorStatus.UNKNOWN,
          consecutiveFailures: 0,
          consecutiveSuccesses: 0,
        };
        const check = {
          success: false,
          statusCode: 500,
          errorMessage: 'Server Error',
        };

        const next = computeNextState(current, check);

        expect(next.status).toBe(MonitorStatus.UNKNOWN);
        expect(next.consecutiveFailures).toBe(1);
        expect(next.consecutiveSuccesses).toBe(0);
        expect(next.hasTransition).toBe(false);
        expect(next.transition).toBeNull();
      });

      it('retains UNKNOWN on 2nd consecutive failure (does not mark DOWN)', () => {
        const current = {
          status: MonitorStatus.UNKNOWN,
          consecutiveFailures: 1,
          consecutiveSuccesses: 0,
        };
        const check = {
          success: false,
          statusCode: null,
          errorMessage: 'Timeout',
        };

        const next = computeNextState(current, check);

        expect(next.status).toBe(MonitorStatus.UNKNOWN);
        expect(next.consecutiveFailures).toBe(2);
        expect(next.consecutiveSuccesses).toBe(0);
        expect(next.hasTransition).toBe(false);
        expect(next.transition).toBeNull();
      });

      it('transitions UNKNOWN → DOWN on 3rd consecutive failure', () => {
        const current = {
          status: MonitorStatus.UNKNOWN,
          consecutiveFailures: 2,
          consecutiveSuccesses: 0,
        };
        const check = {
          success: false,
          statusCode: 502,
          errorMessage: 'Bad Gateway',
          checkedAt: new Date('2026-03-01T12:03:00Z'),
        };

        const next = computeNextState(current, check);

        expect(next.status).toBe(MonitorStatus.DOWN);
        expect(next.consecutiveFailures).toBe(3);
        expect(next.consecutiveSuccesses).toBe(0);
        expect(next.hasTransition).toBe(true);
        expect(next.transition).toEqual({
          from: MonitorStatus.UNKNOWN,
          to: MonitorStatus.DOWN,
          timestamp: new Date('2026-03-01T12:03:00Z'),
        });
      });
    });

    describe('Transitions from UP', () => {
      const upMonitor = {
        status: MonitorStatus.UP,
        consecutiveSuccesses: 5,
        consecutiveFailures: 0,
        lastResponseTimeMs: 30,
      };

      it('retains UP and increments consecutiveSuccesses on continued success (no transition)', () => {
        const check = {
          success: true,
          statusCode: 200,
          responseTimeMs: 25,
        };

        const next = computeNextState(upMonitor, check);

        expect(next.status).toBe(MonitorStatus.UP);
        expect(next.consecutiveSuccesses).toBe(6);
        expect(next.consecutiveFailures).toBe(0);
        expect(next.lastResponseTimeMs).toBe(25);
        expect(next.hasTransition).toBe(false);
        expect(next.transition).toBeNull();
      });

      it('retains UP on 1st failure and resets consecutiveSuccesses to 0', () => {
        const check = {
          success: false,
          statusCode: 500,
          errorMessage: 'Internal Server Error',
        };

        const next = computeNextState(upMonitor, check);

        expect(next.status).toBe(MonitorStatus.UP);
        expect(next.consecutiveFailures).toBe(1);
        expect(next.consecutiveSuccesses).toBe(0);
        expect(next.hasTransition).toBe(false);
        expect(next.transition).toBeNull();
      });

      it('retains UP on 2nd consecutive failure (does not mark DOWN)', () => {
        const current = {
          status: MonitorStatus.UP,
          consecutiveFailures: 1,
          consecutiveSuccesses: 0,
        };
        const check = {
          success: false,
          statusCode: null,
          errorMessage: 'Connection refused',
        };

        const next = computeNextState(current, check);

        expect(next.status).toBe(MonitorStatus.UP);
        expect(next.consecutiveFailures).toBe(2);
        expect(next.consecutiveSuccesses).toBe(0);
        expect(next.hasTransition).toBe(false);
        expect(next.transition).toBeNull();
      });

      it('transitions UP → DOWN on 3rd consecutive failure', () => {
        const current = {
          status: MonitorStatus.UP,
          consecutiveFailures: 2,
          consecutiveSuccesses: 0,
        };
        const check = {
          success: false,
          statusCode: 503,
          errorMessage: 'Service Unavailable',
          checkedAt: new Date('2026-03-01T12:05:00Z'),
        };

        const next = computeNextState(current, check);

        expect(next.status).toBe(MonitorStatus.DOWN);
        expect(next.consecutiveFailures).toBe(3);
        expect(next.consecutiveSuccesses).toBe(0);
        expect(next.hasTransition).toBe(true);
        expect(next.transition).toEqual({
          from: MonitorStatus.UP,
          to: MonitorStatus.DOWN,
          timestamp: new Date('2026-03-01T12:05:00Z'),
        });
      });

      it('resets consecutiveFailures back to 0 if a success occurs after 1 or 2 failures', () => {
        const current = {
          status: MonitorStatus.UP,
          consecutiveFailures: 2,
          consecutiveSuccesses: 0,
        };
        const check = {
          success: true,
          statusCode: 200,
          responseTimeMs: 35,
        };

        const next = computeNextState(current, check);

        expect(next.status).toBe(MonitorStatus.UP);
        expect(next.consecutiveFailures).toBe(0);
        expect(next.consecutiveSuccesses).toBe(1);
        expect(next.hasTransition).toBe(false);
        expect(next.transition).toBeNull();
      });
    });

    describe('Transitions while DOWN', () => {
      const downMonitor = {
        status: MonitorStatus.DOWN,
        consecutiveFailures: 3,
        consecutiveSuccesses: 0,
        lastResponseTimeMs: null,
      };

      it('retains DOWN on repeated failures without creating repeated transitions (4th failure)', () => {
        const check = {
          success: false,
          statusCode: 500,
          errorMessage: 'Still down',
        };

        const next = computeNextState(downMonitor, check);

        expect(next.status).toBe(MonitorStatus.DOWN);
        expect(next.consecutiveFailures).toBe(4);
        expect(next.consecutiveSuccesses).toBe(0);
        expect(next.hasTransition).toBe(false);
        expect(next.transition).toBeNull();
      });

      it('retains DOWN on 10th failure without repeated transition', () => {
        const current = {
          status: MonitorStatus.DOWN,
          consecutiveFailures: 9,
          consecutiveSuccesses: 0,
        };
        const check = {
          success: false,
          statusCode: 504,
          errorMessage: 'Gateway Timeout',
        };

        const next = computeNextState(current, check);

        expect(next.status).toBe(MonitorStatus.DOWN);
        expect(next.consecutiveFailures).toBe(10);
        expect(next.consecutiveSuccesses).toBe(0);
        expect(next.hasTransition).toBe(false);
        expect(next.transition).toBeNull();
      });

      it('transitions DOWN → UP immediately on 1st successful check', () => {
        const check = {
          success: true,
          statusCode: 200,
          responseTimeMs: 50,
          checkedAt: new Date('2026-03-01T12:10:00Z'),
        };

        const next = computeNextState(downMonitor, check);

        expect(next.status).toBe(MonitorStatus.UP);
        expect(next.consecutiveSuccesses).toBe(1);
        expect(next.consecutiveFailures).toBe(0);
        expect(next.lastResponseTimeMs).toBe(50);
        expect(next.hasTransition).toBe(true);
        expect(next.transition).toEqual({
          from: MonitorStatus.DOWN,
          to: MonitorStatus.UP,
          timestamp: new Date('2026-03-01T12:10:00Z'),
        });
      });
    });

    describe('Custom failure thresholds and edge cases', () => {
      it('respects a custom failure threshold (e.g. 5 failures)', () => {
        const current = {
          status: MonitorStatus.UP,
          consecutiveFailures: 3,
          consecutiveSuccesses: 0,
        };
        const check = { success: false, statusCode: 500 };

        // With threshold 5: 4th failure should keep status UP
        const next4 = computeNextState(current, check, { failureThreshold: 5 });
        expect(next4.status).toBe(MonitorStatus.UP);
        expect(next4.consecutiveFailures).toBe(4);
        expect(next4.hasTransition).toBe(false);

        // 5th failure triggers transition to DOWN
        const next5 = computeNextState(next4, check, { failureThreshold: 5 });
        expect(next5.status).toBe(MonitorStatus.DOWN);
        expect(next5.consecutiveFailures).toBe(5);
        expect(next5.hasTransition).toBe(true);
      });

      it('safely handles empty current state objects with defaults', () => {
        const next = computeNextState({}, { success: true, statusCode: 200 });
        expect(next.status).toBe(MonitorStatus.UP);
        expect(next.consecutiveSuccesses).toBe(1);
        expect(next.consecutiveFailures).toBe(0);
        expect(next.hasTransition).toBe(true);
        expect(next.transition.from).toBe(MonitorStatus.UNKNOWN);
        expect(next.transition.to).toBe(MonitorStatus.UP);
      });
    });
  });

  // ── Database Processing & Concurrency: processCheckResult ──────────────────

  describe('processCheckResult (database integration and concurrency safety)', () => {
    let mockDb;

    beforeEach(() => {
      mockDb = createMockDb();
    });

    const BASE_MONITOR = {
      id: 'monitor-123',
      userId: 'user-001',
      name: 'Production API',
      url: 'https://api.example.com/health',
      status: MonitorStatus.UP,
      consecutiveFailures: 0,
      consecutiveSuccesses: 10,
      lastCheckedAt: new Date('2026-03-01T12:00:00Z'),
      lastResponseTimeMs: 40,
    };

    it('processes a successful check in a ReadCommitted transaction with a monitor row lock', async () => {
      mockDb.monitor.findUnique.mockResolvedValue(BASE_MONITOR);
      mockDb.checkResult.create.mockImplementation(({ data }) => Promise.resolve({ id: 'chk-1', ...data }));
      mockDb.monitor.update.mockImplementation(({ data }) => Promise.resolve({ ...BASE_MONITOR, ...data }));

      const checkResult = {
        success: true,
        statusCode: 200,
        responseTimeMs: 38,
        checkedAt: new Date('2026-03-01T12:01:00Z'),
      };

      const outcome = await processCheckResult('monitor-123', checkResult, { db: mockDb });

      expect(mockDb.$transaction).toHaveBeenCalledWith(
        expect.any(Function),
        expect.objectContaining({ isolationLevel: 'ReadCommitted' }),
      );
      expect(mockDb.$queryRaw).toHaveBeenCalledTimes(1);

      // Verifies CheckResult was created
      expect(mockDb.checkResult.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          monitorId: 'monitor-123',
          userId: 'user-001',
          success: true,
          statusCode: 200,
          responseTimeMs: 38,
        }),
      });

      // Verifies Monitor was updated with reset failures and incremented successes
      expect(mockDb.monitor.update).toHaveBeenCalledWith({
        where: { id: 'monitor-123' },
        data: expect.objectContaining({
          status: MonitorStatus.UP,
          consecutiveFailures: 0,
          consecutiveSuccesses: 11,
          lastResponseTimeMs: 38,
        }),
      });

      expect(outcome.previousStatus).toBe(MonitorStatus.UP);
      expect(outcome.currentStatus).toBe(MonitorStatus.UP);
      expect(outcome.hasTransition).toBe(false);
      expect(outcome.ignoredAsStale).toBe(false);
    });

    it('persists DEGRADED and a redacted snippet without creating an incident', async () => {
      mockDb.monitor.findUnique.mockResolvedValue(BASE_MONITOR);
      mockDb.monitor.update.mockImplementation(({ data }) => Promise.resolve({ ...BASE_MONITOR, ...data }));

      const outcome = await processCheckResult('monitor-123', {
        success: true,
        degraded: true,
        statusCode: 200,
        responseTimeMs: 1200,
        responseSnippet: 'token=super-secret-token-value user@example.com',
        checkedAt: new Date('2026-03-01T12:01:00Z'),
      }, { db: mockDb });

      expect(mockDb.checkResult.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          success: true,
          responseSnippet: 'token=[REDACTED] [REDACTED]',
        }),
      });
      expect(mockDb.monitor.update).toHaveBeenCalledWith({
        where: { id: 'monitor-123' },
        data: expect.objectContaining({
          status: MonitorStatus.DEGRADED,
          consecutiveFailures: 0,
          consecutiveDegradedChecks: 1,
        }),
      });
      expect(mockDb.incident.create).not.toHaveBeenCalled();
      expect(outcome.currentStatus).toBe(MonitorStatus.DEGRADED);
      expect(outcome.hasTransition).toBe(true);
    });

    it('suppresses degraded alerts and incidents while a maintenance window is active', async () => {
      const monitor = {
        ...BASE_MONITOR,
        status: MonitorStatus.DEGRADED,
        consecutiveDegradedChecks: 2,
        degradedAlerted: false,
        clientId: 'client-123',
      };
      mockDb.monitor.findUnique.mockResolvedValue(monitor);
      mockDb.monitor.update.mockImplementation(({ data }) => Promise.resolve({ ...monitor, ...data }));
      mockDb.maintenanceWindow.findMany.mockResolvedValue([{
        id: 'window-1',
        startAt: new Date('2026-03-01T12:00:00Z'),
        endAt: new Date('2026-03-01T13:00:00Z'),
        reason: 'Planned work',
      }]);

      const outcome = await processCheckResult('monitor-123', {
        success: true,
        degraded: true,
        checkedAt: new Date('2026-03-01T12:30:00Z'),
      }, { db: mockDb });

      expect(outcome.underMaintenance).toBe(true);
      expect(outcome.degradedAlert).toBe(false);
      expect(mockDb.monitor.update).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ degradedAlerted: false }),
      }));
      expect(mockDb.incident.create).not.toHaveBeenCalled();
    });

    it('does not open a down incident when the failure threshold is reached during maintenance', async () => {
      const monitor = {
        ...BASE_MONITOR,
        status: MonitorStatus.UP,
        consecutiveFailures: 2,
        clientId: 'client-123',
      };
      mockDb.monitor.findUnique.mockResolvedValue(monitor);
      mockDb.monitor.update.mockImplementation(({ data }) => Promise.resolve({ ...monitor, ...data }));
      mockDb.maintenanceWindow.findMany.mockResolvedValue([{
        startAt: new Date('2026-03-01T12:00:00Z'),
        endAt: new Date('2026-03-01T13:00:00Z'),
      }]);

      const outcome = await processCheckResult('monitor-123', {
        success: false,
        checkedAt: new Date('2026-03-01T12:30:00Z'),
      }, { db: mockDb });

      expect(outcome.currentStatus).toBe(MonitorStatus.DOWN);
      expect(outcome.underMaintenance).toBe(true);
      expect(outcome.incident).toBeNull();
      expect(mockDb.incident.create).not.toHaveBeenCalled();
    });

    it('opens an outage when the monitor remains down after maintenance ends', async () => {
      const maintenanceEnd = new Date('2026-03-01T13:00:00Z');
      const monitor = {
        ...BASE_MONITOR,
        status: MonitorStatus.DOWN,
        consecutiveFailures: 3,
        lastCheckedAt: new Date('2026-03-01T12:59:00Z'),
        clientId: 'client-123',
      };
      mockDb.monitor.findUnique.mockResolvedValue(monitor);
      mockDb.monitor.update.mockImplementation(({ data }) => Promise.resolve({ ...monitor, ...data }));
      mockDb.maintenanceWindow.findMany.mockImplementation(async ({ where }) => (
        where.endAt.lte ? [{ startAt: new Date('2026-03-01T12:00:00Z'), endAt: maintenanceEnd }] : []
      ));

      const outcome = await processCheckResult('monitor-123', {
        success: false,
        errorMessage: 'Still unavailable',
        checkedAt: new Date('2026-03-01T13:01:00Z'),
      }, { db: mockDb });

      expect(mockDb.incident.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          status: 'OPEN',
          startedAt: maintenanceEnd,
        }),
      });
      expect(outcome.maintenanceOutage.transition.timestamp).toEqual(maintenanceEnd);
    });

    it('returns a one-time degraded alert and a recovery signal from persisted state', async () => {
      let monitor = { ...BASE_MONITOR };
      mockDb.monitor.findUnique.mockImplementation(async () => monitor);
      mockDb.monitor.update.mockImplementation(async ({ data }) => {
        monitor = { ...monitor, ...data };
        return monitor;
      });

      const outcomes = [];
      for (let index = 1; index <= 3; index++) {
        outcomes.push(await processCheckResult('monitor-123', {
          success: true,
          degraded: true,
          responseTimeMs: 1200,
          checkedAt: new Date(`2026-03-01T12:0${index}:00Z`),
        }, { db: mockDb }));
      }

      expect(outcomes.map((outcome) => outcome.degradedAlert)).toEqual([false, false, true]);
      expect(outcomes[2].currentStatus).toBe(MonitorStatus.DEGRADED);

      const recovered = await processCheckResult('monitor-123', {
        success: true,
        degraded: false,
        responseTimeMs: 40,
        checkedAt: new Date('2026-03-01T12:04:00Z'),
      }, { db: mockDb });

      expect(recovered.currentStatus).toBe(MonitorStatus.UP);
      expect(recovered.degradedRecovery).toBe(true);
      expect(monitor.degradedAlerted).toBe(false);
      expect(mockDb.incident.create).not.toHaveBeenCalled();
    });

    it('detects and applies the 3-failure threshold transition UP → DOWN', async () => {
      const monitorWithTwoFailures = {
        ...BASE_MONITOR,
        status: MonitorStatus.UP,
        consecutiveFailures: 2,
        consecutiveSuccesses: 0,
        lastCheckedAt: new Date('2026-03-01T12:02:00Z'),
      };

      mockDb.monitor.findUnique.mockResolvedValue(monitorWithTwoFailures);
      mockDb.checkResult.create.mockImplementation(({ data }) => Promise.resolve({ id: 'chk-3', ...data }));
      mockDb.monitor.update.mockImplementation(({ data }) => Promise.resolve({ ...monitorWithTwoFailures, ...data }));

      const thirdFailure = {
        success: false,
        statusCode: 503,
        errorMessage: 'Service Unavailable',
        checkedAt: new Date('2026-03-01T12:03:00Z'),
      };

      const outcome = await processCheckResult('monitor-123', thirdFailure, { db: mockDb });

      expect(mockDb.monitor.update).toHaveBeenCalledWith({
        where: { id: 'monitor-123' },
        data: expect.objectContaining({
          status: MonitorStatus.DOWN,
          consecutiveFailures: 3,
          consecutiveSuccesses: 0,
        }),
      });

      expect(outcome.previousStatus).toBe(MonitorStatus.UP);
      expect(outcome.currentStatus).toBe(MonitorStatus.DOWN);
      expect(outcome.hasTransition).toBe(true);
      expect(outcome.transition).toEqual({
        from: MonitorStatus.UP,
        to: MonitorStatus.DOWN,
        timestamp: new Date('2026-03-01T12:03:00Z'),
      });
    });

    it('recovers from DOWN → UP on first successful check', async () => {
      const downMonitor = {
        ...BASE_MONITOR,
        status: MonitorStatus.DOWN,
        consecutiveFailures: 5,
        consecutiveSuccesses: 0,
        lastCheckedAt: new Date('2026-03-01T12:05:00Z'),
      };

      mockDb.monitor.findUnique.mockResolvedValue(downMonitor);
      mockDb.checkResult.create.mockImplementation(({ data }) => Promise.resolve({ id: 'chk-rec', ...data }));
      mockDb.monitor.update.mockImplementation(({ data }) => Promise.resolve({ ...downMonitor, ...data }));

      const recoveryCheck = {
        success: true,
        statusCode: 200,
        responseTimeMs: 42,
        checkedAt: new Date('2026-03-01T12:06:00Z'),
      };

      const outcome = await processCheckResult('monitor-123', recoveryCheck, { db: mockDb });

      expect(mockDb.monitor.update).toHaveBeenCalledWith({
        where: { id: 'monitor-123' },
        data: expect.objectContaining({
          status: MonitorStatus.UP,
          consecutiveFailures: 0,
          consecutiveSuccesses: 1,
          lastResponseTimeMs: 42,
        }),
      });

      expect(outcome.previousStatus).toBe(MonitorStatus.DOWN);
      expect(outcome.currentStatus).toBe(MonitorStatus.UP);
      expect(outcome.hasTransition).toBe(true);
      expect(outcome.transition).toEqual({
        from: MonitorStatus.DOWN,
        to: MonitorStatus.UP,
        timestamp: new Date('2026-03-01T12:06:00Z'),
      });
    });

    it('ignores stale/out-of-order checks and preserves monitor state', async () => {
      const monitorWithFreshCheck = {
        ...BASE_MONITOR,
        status: MonitorStatus.UP,
        lastCheckedAt: new Date('2026-03-01T12:10:00Z'),
      };

      mockDb.monitor.findUnique.mockResolvedValue(monitorWithFreshCheck);
      mockDb.checkResult.create.mockImplementation(({ data }) => Promise.resolve({ id: 'chk-stale', ...data }));

      // Check timestamp is older than lastCheckedAt (e.g. out-of-order delivery)
      const staleCheck = {
        success: false,
        statusCode: 500,
        checkedAt: new Date('2026-03-01T12:05:00Z'),
      };

      const outcome = await processCheckResult('monitor-123', staleCheck, { db: mockDb });

      // CheckResult is still recorded in history for telemetry
      expect(mockDb.checkResult.create).toHaveBeenCalled();

      // Monitor health state is NOT updated
      expect(mockDb.monitor.update).not.toHaveBeenCalled();

      expect(outcome.ignoredAsStale).toBe(true);
      expect(outcome.hasTransition).toBe(false);
      expect(outcome.currentStatus).toBe(MonitorStatus.UP);
    });

    it('throws when monitorId or checkResult are invalid', async () => {
      await expect(processCheckResult('', { success: true }, { db: mockDb })).rejects.toThrow('monitorId is required');
      await expect(processCheckResult('monitor-123', null, { db: mockDb })).rejects.toThrow('checkResult is required');
    });

    it('throws when monitor is not found in database', async () => {
      mockDb.monitor.findUnique.mockResolvedValue(null);

      await expect(
        processCheckResult('non-existent', { success: true }, { db: mockDb })
      ).rejects.toThrow('Monitor not found');
    });

    it('serializes concurrent checks for the same monitor without P2034 conflicts or lost updates', async () => {
      let persistedMonitor = {
        ...BASE_MONITOR,
        status: MonitorStatus.UP,
        consecutiveFailures: 0,
        consecutiveSuccesses: 0,
        lastCheckedAt: new Date('2026-03-01T12:00:00Z'),
      };
      const incidents = [];
      let lockQueue = Promise.resolve();

      const concurrentDb = createMockDb();
      concurrentDb.$transaction.mockImplementation(async (callback, options) => {
        expect(options.isolationLevel).toBe('ReadCommitted');
        let releaseRowLock;
        const waitForLock = lockQueue;
        lockQueue = new Promise((resolve) => { releaseRowLock = resolve; });

        const tx = createMockDb();
        tx.$queryRaw.mockImplementation(async () => {
          await waitForLock;
          return [{ id: persistedMonitor.id }];
        });
        tx.monitor.findUnique.mockImplementation(async () => ({ ...persistedMonitor }));
        tx.monitor.update.mockImplementation(async ({ data }) => {
          // Small async yield simulates real DB write latency while holding row lock.
          await new Promise((resolve) => setTimeout(resolve, 5));
          persistedMonitor = { ...persistedMonitor, ...data };
          return { ...persistedMonitor };
        });
        tx.incident.findFirst.mockImplementation(async ({ where }) => (
          incidents.find((inc) => inc.monitorId === where.monitorId && inc.status === where.status) || null
        ));
        tx.incident.create.mockImplementation(async ({ data }) => {
          const created = { id: `inc-${incidents.length + 1}`, ...data };
          incidents.push(created);
          return created;
        });

        try {
          return await callback(tx);
        } finally {
          releaseRowLock();
        }
      });

      const outcomes = await Promise.all([
        processCheckResult('monitor-123', {
          success: false,
          statusCode: 503,
          errorMessage: 'Failure 1',
          checkedAt: new Date('2026-03-01T12:01:00Z'),
        }, { db: concurrentDb }),
        processCheckResult('monitor-123', {
          success: false,
          statusCode: 503,
          errorMessage: 'Failure 2',
          checkedAt: new Date('2026-03-01T12:02:00Z'),
        }, { db: concurrentDb }),
        processCheckResult('monitor-123', {
          success: false,
          statusCode: 503,
          errorMessage: 'Failure 3',
          checkedAt: new Date('2026-03-01T12:03:00Z'),
        }, { db: concurrentDb }),
      ]);

      expect(persistedMonitor.status).toBe(MonitorStatus.DOWN);
      expect(persistedMonitor.consecutiveFailures).toBe(3);
      expect(incidents).toHaveLength(1);
      expect(outcomes.filter((o) => o.hasTransition && o.transition.to === MonitorStatus.DOWN)).toHaveLength(1);
    });
  });
});
