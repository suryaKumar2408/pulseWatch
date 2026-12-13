'use strict';

const config = require('../config');
const { getDb, disconnectDb } = require('../lib/db');
const { getVault } = require('../lib/secretVault');
const { rotateStoredSecrets } = require('../lib/rotateVaultSecrets');

async function main() {
  try {
    const db = getDb();
    const count = await rotateStoredSecrets(
      db,
      getVault(),
      config.VAULT_CURRENT_KEY_ID,
    );
    process.stdout.write(`Re-encrypted ${count} stored secrets with the current vault key.\n`);
  } catch {
    process.stderr.write('Vault key rotation failed; secret values were not logged.\n');
    process.exitCode = 1;
  } finally {
    try {
      await disconnectDb();
    } catch {
      process.stderr.write('Database connection could not be closed cleanly.\n');
      process.exitCode = 1;
    }
  }
}

if (require.main === module) main();

module.exports = { main };
