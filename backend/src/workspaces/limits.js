'use strict';

const { createError } = require('../middleware/errorHandler');

function throwWhenAtLimit(count, { limit, errorCode, message }) {
  if (count >= limit) {
    throw createError(message, 409, errorCode);
  }
}

async function assertWorkspaceCapacity(db, options) {
  const count = await db[options.model].count();
  throwWhenAtLimit(count, options);
}

async function createWithinWorkspaceLimit(db, options, create) {
  const { model } = options;
  return db.$transaction(async (transactionDb) => {
    const count = await transactionDb[model].count();
    throwWhenAtLimit(count, options);
    return create(transactionDb);
  }, { isolationLevel: 'Serializable' });
}

function assertMinimumMonitorInterval(intervalSeconds, minimumSeconds) {
  if (intervalSeconds < minimumSeconds) {
    throw createError(
      `Monitor interval must be at least ${minimumSeconds} seconds`,
      400,
      'MONITOR_INTERVAL_BELOW_MINIMUM',
    );
  }
}

module.exports = {
  assertWorkspaceCapacity,
  createWithinWorkspaceLimit,
  assertMinimumMonitorInterval,
};
