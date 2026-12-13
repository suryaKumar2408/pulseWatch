'use strict';

const { getDb } = require('../lib/db');
const logger = require('../lib/logger');
const { runRetentionCleanup } = require('../workspaces/dataLifecycle');

const DEFAULT_TICK_INTERVAL_MS = 24 * 60 * 60 * 1000;

class RetentionScheduler {
  constructor(options = {}) {
    this.db = options.db ?? null;
    this.cleanup = options.cleanup ?? runRetentionCleanup;
    this.retentionDays = options.retentionDays ?? 90;
    this.batchSize = options.batchSize ?? 500;
    this.tickIntervalMs = options.tickIntervalMs ?? DEFAULT_TICK_INTERVAL_MS;
    this.clock = options.clock ?? (() => new Date());
    this.logger = options.logger ?? logger;
    this.timer = null;
    this.activeTickPromise = null;
  }

  start() {
    if (this.timer) return;
    this.tick().catch(() => {
      this.logger.error('Initial data retention cleanup failed');
    });
    this.timer = setInterval(() => {
      this.tick().catch(() => {
        this.logger.error('Scheduled data retention cleanup failed');
      });
    }, this.tickIntervalMs);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  async stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.activeTickPromise) await this.activeTickPromise.catch(() => {});
  }

  async tick(now = this.clock()) {
    if (this.activeTickPromise) return { skipped: true };
    const tickNow = new Date(now);
    this.activeTickPromise = Promise.resolve().then(() => this.cleanup({
      db: this.db ?? getDb(),
      now: () => tickNow,
      retentionDays: this.retentionDays,
      batchSize: this.batchSize,
    }));
    try {
      const result = await this.activeTickPromise;
      this.logger.info({
        checkResultsDeleted: result.checkResultsDeleted,
        deliveryLogsDeleted: result.deliveryLogsDeleted,
        monthlyReportDeliveriesDeleted: result.monthlyReportDeliveriesDeleted,
      }, 'Data retention cleanup completed');
      return result;
    } finally {
      this.activeTickPromise = null;
    }
  }
}

let schedulerInstance;

function getRetentionScheduler(options = {}) {
  if (!schedulerInstance) schedulerInstance = new RetentionScheduler(options);
  return schedulerInstance;
}

module.exports = { DEFAULT_TICK_INTERVAL_MS, RetentionScheduler, getRetentionScheduler };
