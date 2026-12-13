'use strict';

const config = require('../config');
const { getDb, disconnectDb } = require('../lib/db');
const { getPlatformMetrics } = require('../admin/platformMetrics');

async function runPlatformMetrics({
  adminUserId = process.env.PLATFORM_ADMIN_USER_ID,
  db,
  output = process.stdout,
} = {}) {
  if (!adminUserId || !config.PLATFORM_ADMIN_USER_IDS.includes(adminUserId)) {
    throw new Error('PLATFORM_ADMIN_USER_ID is not authorized');
  }

  const metrics = await getPlatformMetrics(db || getDb());
  output.write(`${JSON.stringify(metrics, null, 2)}\n`);
  return metrics;
}

if (require.main === module) {
  runPlatformMetrics()
    .catch((error) => {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    })
    .finally(disconnectDb);
}

module.exports = { runPlatformMetrics };
