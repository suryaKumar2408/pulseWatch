'use strict';

const limits = require('../config/limits');
const { createError } = require('./errorHandler');

function enforceMinimumMonitorInterval(req, _res, next) {
  const intervalSeconds = req.body?.intervalSeconds;
  if (
    intervalSeconds !== undefined
    && Number.isInteger(intervalSeconds)
    && intervalSeconds < limits.minimumMonitorIntervalSeconds
  ) {
    return next(createError(
      `Monitor interval must be at least ${limits.minimumMonitorIntervalSeconds} seconds`,
      400,
      'MONITOR_INTERVAL_BELOW_MINIMUM',
    ));
  }
  return next();
}

module.exports = { enforceMinimumMonitorInterval };
