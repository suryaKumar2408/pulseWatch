'use strict';

/**
 * Monitor Health State Manager
 *
 * Manages monitor health states and transitions:
 *  - Computes status transitions between UNKNOWN, UP, DEGRADED, and DOWN.
 *  - Maintains consecutive success and failure counters.
 *  - Enforces threshold rules (3 failures to mark DOWN; 1 success to recover).
 *  - Deduplicates state transitions (no repeated transitions while already DOWN or UP).
 *  - Ensures atomic, concurrency-safe persistence using ReadCommitted transactions
 *    with per-monitor SELECT ... FOR UPDATE row locking and out-of-order check detection.
 */

const { getDb } = require('./db');
const logger = require('./logger');
const { redactResponseSnippet } = require('./redact');

const FAILURE_THRESHOLD = 3;

function storedErrorMessage(message) {
  return message == null ? null : String(message).slice(0, 500);
}

function storedResponseSnippet(snippet) {
  return redactResponseSnippet(snippet);
}

const MonitorStatus = Object.freeze({
  UNKNOWN: 'UNKNOWN',
  UP:      'UP',
  DEGRADED: 'DEGRADED',
  DOWN:    'DOWN',
});

/**
 * Pure function: Computes the next health state and transitions without side-effects.
 *
 * Rules:
 *  1. Successful check resets failures and increments consecutiveSuccesses.
 *  2. A check that only fails a latency rule sets DEGRADED without counting downtime.
 *  3. Three consecutive degraded checks emit one degraded alert.
 *  4. Failed check resets successes and increments consecutiveFailures.
 *  5. First/second failure does NOT mark monitor DOWN.
 *  6. 3 consecutive failures transitions to DOWN.
 *  7. A successful check recovers DOWN or DEGRADED immediately.
 *  8. Repeated failures while DOWN do not emit repeated state transitions.
 *
 * @param {object} currentState
 * @param {string} [currentState.status]
 * @param {number} [currentState.consecutiveFailures]
 * @param {number} [currentState.consecutiveSuccesses]
 * @param {Date|null} [currentState.lastCheckedAt]
 * @param {number|null} [currentState.lastResponseTimeMs]
 * @param {object} checkResult
 * @param {boolean} checkResult.success
 * @param {number|null} [checkResult.statusCode]
 * @param {number|null} [checkResult.responseTimeMs]
 * @param {Date|string} [checkResult.checkedAt]
 * @param {string|null} [checkResult.errorMessage]
 * @param {object} [options]
 * @param {number} [options.failureThreshold] Defaults to 3
 * @returns {object} Next state and transition details
 */
function computeNextState(currentState = {}, checkResult = {}, options = {}) {
  const currentStatus        = currentState.status ?? MonitorStatus.UNKNOWN;
  const consecutiveFailures  = Number(currentState.consecutiveFailures) || 0;
  const consecutiveSuccesses = Number(currentState.consecutiveSuccesses) || 0;
  const consecutiveDegradedChecks = Number(currentState.consecutiveDegradedChecks) || 0;
  const degradedAlerted = Boolean(currentState.degradedAlerted);
  const failureThreshold     = options.failureThreshold ?? FAILURE_THRESHOLD;

  const isSuccess = Boolean(checkResult.success);
  const isDegraded = isSuccess && Boolean(checkResult.degraded);
  const checkedAt = checkResult.checkedAt instanceof Date
    ? checkResult.checkedAt
    : new Date(checkResult.checkedAt || Date.now());

  let newStatus;
  let newConsecutiveFailures;
  let newConsecutiveSuccesses;
  let newConsecutiveDegradedChecks = 0;
  let newDegradedAlerted = false;
  let degradedAlert = false;
  let degradedRecovery = false;
  let transition = null;
  let lastResponseTimeMs;

  if (isDegraded) {
    newConsecutiveFailures = 0;
    newConsecutiveSuccesses = 0;
    newConsecutiveDegradedChecks = consecutiveDegradedChecks + 1;
    newDegradedAlerted = degradedAlerted || newConsecutiveDegradedChecks >= 3;
    degradedAlert = !degradedAlerted && newConsecutiveDegradedChecks >= 3;
    newStatus = MonitorStatus.DEGRADED;
    lastResponseTimeMs = checkResult.responseTimeMs ?? currentState.lastResponseTimeMs ?? null;

    if (currentStatus !== MonitorStatus.DEGRADED) {
      transition = {
        from: currentStatus,
        to: MonitorStatus.DEGRADED,
        timestamp: checkedAt,
      };
    }
  } else if (isSuccess) {
    newConsecutiveFailures  = 0;
    newConsecutiveSuccesses = consecutiveSuccesses + 1;
    newConsecutiveDegradedChecks = 0;
    newDegradedAlerted = false;
    newStatus               = MonitorStatus.UP;
    lastResponseTimeMs      = checkResult.responseTimeMs ?? currentState.lastResponseTimeMs ?? null;

    if (currentStatus === MonitorStatus.DOWN || currentStatus === MonitorStatus.DEGRADED) {
      transition = {
        from:      currentStatus,
        to:        MonitorStatus.UP,
        timestamp: checkedAt,
      };
      degradedRecovery = currentStatus === MonitorStatus.DEGRADED && degradedAlerted;
    } else if (currentStatus === MonitorStatus.UNKNOWN) {
      transition = {
        from:      MonitorStatus.UNKNOWN,
        to:        MonitorStatus.UP,
        timestamp: checkedAt,
      };
    }
    // If already UP, newStatus remains UP, transition is null (deduplicated)
  } else {
    newConsecutiveSuccesses = 0;
    newConsecutiveFailures  = consecutiveFailures + 1;
    newConsecutiveDegradedChecks = 0;
    lastResponseTimeMs      = checkResult.responseTimeMs ?? null;

    if (currentStatus === MonitorStatus.DOWN) {
      // Already DOWN: increment failures but do not emit repeated transition
      newStatus  = MonitorStatus.DOWN;
      transition = null;
    } else {
      if (newConsecutiveFailures >= failureThreshold) {
        newStatus  = MonitorStatus.DOWN;
        newDegradedAlerted = false;
        transition = {
          from:      currentStatus,
          to:        MonitorStatus.DOWN,
          timestamp: checkedAt,
        };
      } else {
        newStatus  = currentStatus;
        newDegradedAlerted = currentStatus === MonitorStatus.DEGRADED && degradedAlerted;
        transition = null;
      }
    }
  }

  return {
    status:               newStatus,
    consecutiveFailures:  newConsecutiveFailures,
    consecutiveSuccesses: newConsecutiveSuccesses,
    consecutiveDegradedChecks: newConsecutiveDegradedChecks,
    degradedAlerted:      newDegradedAlerted,
    degradedAlert,
    degradedRecovery,
    lastCheckedAt:        checkedAt,
    lastResponseTimeMs,
    hasTransition:        transition !== null,
    transition,
  };
}

/**
 * Atomically updates monitor health state and records the check result in PostgreSQL.
 *
 * Concurrency & duplicate safety:
 *  - Uses an interactive transaction (`$transaction`) with `ReadCommitted` isolation.
 *  - Acquires a per-monitor row lock (`SELECT id FROM "Monitor" WHERE id = $1 FOR UPDATE`)
 *    before reading/writing so concurrent checks wait instead of aborting with P2034
 *    and avoid FK lock-upgrade deadlocks between `CheckResult` and `Monitor`.
 *  - Detects out-of-order checks (`checkedAt < monitor.lastCheckedAt`) and stores the
 *    telemetry without overwriting the monitor's newer state.
 *
 * @param {string} monitorId
 * @param {object} checkResult
 * @param {object} [options]
 * @param {object} [options.db] Injected Prisma client (e.g. for testing)
 * @param {number} [options.failureThreshold]
 * @returns {Promise<object>} Processing outcome
 */
async function processCheckResult(monitorId, checkResult, options = {}) {
  if (!monitorId || typeof monitorId !== 'string') {
    throw new Error('monitorId is required and must be a string');
  }

  if (!checkResult || typeof checkResult !== 'object') {
    throw new Error('checkResult is required and must be an object');
  }

  const dbClient = options.db ?? getDb();

  return dbClient.$transaction(async (tx) => {
    // 0. Lock the monitor row first (ReadCommitted + FOR UPDATE):
    //    - Serializes concurrent checks for the same monitor without SSI P2034 aborts.
    //    - Prevents FK lock-upgrade deadlocks when CheckResult is inserted before Monitor.update.
    //    - Avoids cross-monitor predicate-lock conflicts on MaintenanceWindow / Incident queries.
    if (typeof tx.$queryRaw === 'function') {
      await tx.$queryRaw`SELECT id FROM "Monitor" WHERE id = ${monitorId} FOR UPDATE`;
    }

    // 1. Fetch latest committed monitor state while holding the row lock
    const monitor = await tx.monitor.findUnique({
      where: { id: monitorId },
    });

    if (!monitor) {
      throw new Error(`Monitor not found: ${monitorId}`);
    }

    const checkTimestamp = checkResult.checkedAt instanceof Date
      ? checkResult.checkedAt
      : new Date(checkResult.checkedAt || Date.now());

    // 3. Stale / out-of-order check guard
    const isStale = Boolean(
      monitor.lastCheckedAt &&
      checkTimestamp.getTime() < new Date(monitor.lastCheckedAt).getTime()
    );

    if (isStale) {
      const savedCheck = await tx.checkResult.create({
        data: {
          ...(checkResult.id ? { id: checkResult.id } : {}),
          workspaceId:    monitor.workspaceId || `personal_${monitor.userId}`,
          monitorId:      monitor.id,
          userId:         monitor.userId,
          success:        Boolean(checkResult.success),
          statusCode:     checkResult.statusCode ?? null,
          responseTimeMs: checkResult.responseTimeMs ?? null,
          errorCode:      checkResult.errorCode ?? null,
          errorMessage:   storedErrorMessage(checkResult.errorMessage),
          responseSnippet: storedResponseSnippet(checkResult.responseSnippet),
          checkedAt:      checkTimestamp,
        },
      });

      logger.warn(
        { monitorId, checkTimestamp, lastCheckedAt: monitor.lastCheckedAt },
        'Stale check result recorded in history; monitor health state update skipped',
      );

      return {
        monitor,
        previousStatus: monitor.status,
        currentStatus:  monitor.status,
        transition:     null,
        hasTransition:  false,
        degradedAlert:  false,
        degradedRecovery: false,
        checkResult:    savedCheck,
        ignoredAsStale: true,
        underMaintenance: false,
      };
    }

    const maintenanceScopes = [{ monitorId: monitor.id }];
    if (monitor.clientId) maintenanceScopes.push({ clientId: monitor.clientId });
    const maintenanceWindows = await tx.maintenanceWindow.findMany({
      where: {
        ...(monitor.workspaceId ? { workspaceId: monitor.workspaceId } : {}),
        startAt: { lte: checkTimestamp },
        endAt: { gt: checkTimestamp },
        OR: maintenanceScopes,
      },
    });
    const underMaintenance = maintenanceWindows.length > 0;
    const endedMaintenanceWindows = !underMaintenance
      && monitor.status === MonitorStatus.DOWN
      && !checkResult.success
      && monitor.lastCheckedAt
      ? await tx.maintenanceWindow.findMany({
        where: {
          ...(monitor.workspaceId ? { workspaceId: monitor.workspaceId } : {}),
          startAt: { lte: monitor.lastCheckedAt },
          endAt: { gt: monitor.lastCheckedAt, lte: checkTimestamp },
          OR: maintenanceScopes,
        },
        orderBy: { endAt: 'desc' },
      })
      : [];

    // 4. Compute next health state and transitions
    const nextState = computeNextState(monitor, { ...checkResult, checkedAt: checkTimestamp }, {
      failureThreshold: options.failureThreshold,
    });

    // 5. Persist CheckResult history record
    const savedCheck = await tx.checkResult.create({
      data: {
        ...(checkResult.id ? { id: checkResult.id } : {}),
        workspaceId:    monitor.workspaceId || `personal_${monitor.userId}`,
        monitorId:      monitor.id,
        userId:         monitor.userId,
        success:        Boolean(checkResult.success),
        statusCode:     checkResult.statusCode ?? null,
        responseTimeMs: checkResult.responseTimeMs ?? null,
        errorCode:      checkResult.errorCode ?? null,
        errorMessage:   storedErrorMessage(checkResult.errorMessage),
        responseSnippet: storedResponseSnippet(checkResult.responseSnippet),
        checkedAt:      checkTimestamp,
      },
    });

    // 6. Update Monitor with new state and counters
    const updatedMonitor = await tx.monitor.update({
      where: { id: monitor.id },
      data: {
        status:               nextState.status,
        consecutiveFailures:  nextState.consecutiveFailures,
        consecutiveSuccesses: nextState.consecutiveSuccesses,
        consecutiveDegradedChecks: nextState.consecutiveDegradedChecks,
        degradedAlerted:      underMaintenance && nextState.degradedAlert
          ? false
          : nextState.degradedAlerted,
        lastCheckedAt:        nextState.lastCheckedAt,
        lastResponseTimeMs:   nextState.lastResponseTimeMs,
      },
    });

    if (nextState.hasTransition) {
      logger.info(
        {
          monitorId:            monitor.id,
          from:                 nextState.transition.from,
          to:                   nextState.transition.to,
          consecutiveFailures:  nextState.consecutiveFailures,
          consecutiveSuccesses: nextState.consecutiveSuccesses,
        },
        'Monitor health state transition occurred',
      );
    }

    // 7. Incident management: create on DOWN, resolve on UP
    let incident = null;

    if (nextState.hasTransition) {
      if (nextState.transition.to === MonitorStatus.DOWN && !underMaintenance) {
        // Outage started: create an open incident if not already open
        const existingOpen = await tx.incident.findFirst({
          where: { monitorId: monitor.id, status: 'OPEN' },
        });

        if (!existingOpen) {
          incident = await tx.incident.create({
            data: {
              workspaceId:    monitor.workspaceId || `personal_${monitor.userId}`,
              monitorId:       monitor.id,
              userId:          monitor.userId,
              status:          'OPEN',
              startedAt:       nextState.transition.timestamp,
              cause:           storedErrorMessage(checkResult.errorMessage) ?? 'Outage detected: 3 consecutive check failures',
              errorCode:       checkResult.errorCode ?? null,
              statusCode:      checkResult.statusCode ?? null,
              responseBodyEmpty: checkResult.statusCode === 200 && checkResult.responseSnippet === '',
            },
          });

          if (incident) {
            logger.warn(
              { incidentId: incident.id, monitorId: monitor.id, cause: incident.cause },
              'Outage incident opened',
            );
          }
        } else {
          incident = existingOpen;
        }
      } else if (
        nextState.transition.from === MonitorStatus.DOWN &&
        [MonitorStatus.UP, MonitorStatus.DEGRADED].includes(nextState.transition.to)
      ) {
        // A successful response resolves the outage even if it is still slow.
        let openIncidents = [];
        if (typeof tx.incident.findMany === 'function') {
          const found = await tx.incident.findMany({
            where: { monitorId: monitor.id, status: 'OPEN' },
            orderBy: { startedAt: 'desc' },
          });
          if (Array.isArray(found) && found.length > 0) {
            openIncidents = found;
          }
        }
        if (openIncidents.length === 0 && typeof tx.incident.findFirst === 'function') {
          const single = await tx.incident.findFirst({
            where: { monitorId: monitor.id, status: 'OPEN' },
            orderBy: { startedAt: 'desc' },
          });
          if (single) {
            openIncidents = [single];
          }
        }

        if (openIncidents.length > 0) {
          const resolvedAt = nextState.transition.timestamp;
          for (let i = 0; i < openIncidents.length; i++) {
            const openIncident = openIncidents[i];
            const startedAt  = new Date(openIncident.startedAt);
            const durationSeconds = Math.max(
              0,
              Math.round((resolvedAt.getTime() - startedAt.getTime()) / 1000),
            );

            const updated = await tx.incident.update({
              where: { id: openIncident.id },
              data: {
                status:          'RESOLVED',
                resolvedAt,
                durationSeconds,
              },
            });

            if (i === 0) {
              incident = updated;
            }

            if (updated) {
              logger.info(
                {
                  incidentId:      updated.id,
                  monitorId:       monitor.id,
                  durationSeconds: updated.durationSeconds,
                },
                'Outage incident resolved',
              );
            }
          }
        }
      }
    }

    let maintenanceOutage = null;
    if (!nextState.hasTransition && endedMaintenanceWindows.length > 0) {
      const existingOpen = await tx.incident.findFirst({
        where: { monitorId: monitor.id, status: 'OPEN' },
      });
      if (!existingOpen) {
        const maintenanceEndedAt = new Date(endedMaintenanceWindows[0].endAt);
        incident = await tx.incident.create({
          data: {
            workspaceId: monitor.workspaceId || `personal_${monitor.userId}`,
            monitorId: monitor.id,
            userId: monitor.userId,
            status: 'OPEN',
            startedAt: maintenanceEndedAt,
            cause: storedErrorMessage(checkResult.errorMessage) ?? 'Outage continued after maintenance ended',
            errorCode: checkResult.errorCode ?? null,
            statusCode: checkResult.statusCode ?? null,
            responseBodyEmpty: checkResult.statusCode === 200 && checkResult.responseSnippet === '',
          },
        });
        maintenanceOutage = {
          transition: {
            from: MonitorStatus.UP,
            to: MonitorStatus.DOWN,
            timestamp: maintenanceEndedAt,
          },
        };
        logger.warn(
          { incidentId: incident.id, monitorId: monitor.id },
          'Outage incident opened after maintenance ended',
        );
      }
    }

    return {
      monitor:        updatedMonitor,
      previousStatus: monitor.status,
      currentStatus:  nextState.status,
      transition:     nextState.transition,
      hasTransition:  nextState.hasTransition,
      degradedAlert:  underMaintenance ? false : nextState.degradedAlert,
      degradedRecovery: underMaintenance ? false : nextState.degradedRecovery,
      checkResult:    savedCheck,
      incident,
      ignoredAsStale: false,
      underMaintenance,
      maintenanceWindows,
      maintenanceOutage,
    };
  }, { isolationLevel: 'ReadCommitted', maxWait: 5000, timeout: 10_000 });
}

module.exports = {
  FAILURE_THRESHOLD,
  MonitorStatus,
  computeNextState,
  processCheckResult,
};
