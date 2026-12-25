'use strict';

const config = require('../config');
const { getDb } = require('../lib/db');
const logger = require('../lib/logger');
const { runMonthlyReports } = require('../reports/monthlyReportService');

const DEFAULT_TICK_INTERVAL_MS = 60 * 1000;

class MonthlyReportScheduler {
  constructor(options = {}) {
    this.db = options.db ?? null;
    this.runReports = options.runReports ?? runMonthlyReports;
    this.tickIntervalMs = options.tickIntervalMs ?? DEFAULT_TICK_INTERVAL_MS;
    this.enabled = options.enabled ?? config.ENABLE_MONTHLY_REPORT_EMAILS;
    this.now = options.now ?? (() => new Date());
    this.logger = options.logger ?? logger;
    this.timer = null;
    this.activeTickPromise = null;
  }

  start() {
    if (!this.enabled) {
      this.logger.info('Monthly report email scheduler is disabled');
      return;
    }
    if (this.timer) return;
    this.tick().catch((error) => {
      this.logger.error({ err: error }, 'Initial monthly report scheduler tick failed');
    });
    this.timer = setInterval(() => {
      this.tick().catch((error) => {
        this.logger.error({ err: error }, 'Monthly report scheduler tick failed');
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

  async tick(now = this.now()) {
    if (!this.enabled) return { disabled: true, due: false, attempted: 0, sent: 0 };
    if (this.activeTickPromise) return { skipped: true };
    const tickNow = new Date(now);
    this.activeTickPromise = Promise.resolve().then(() => this.runReports({
      db: this.db ?? getDb(),
      now: tickNow,
      logger: this.logger,
    }));
    try {
      return await this.activeTickPromise;
    } finally {
      this.activeTickPromise = null;
    }
  }
}

let schedulerInstance;

function getMonthlyReportScheduler(options = {}) {
  if (!schedulerInstance) schedulerInstance = new MonthlyReportScheduler(options);
  return schedulerInstance;
}

module.exports = {
  DEFAULT_TICK_INTERVAL_MS,
  MonthlyReportScheduler,
  getMonthlyReportScheduler,
};
