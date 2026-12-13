'use strict';

const path = require('node:path');

if (process.env.NODE_ENV !== 'test') {
  require('dotenv').config();
  require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });
}
const { validateEnvironment } = require('./envSchema');

function loadConfig() {
  try {
    return validateEnvironment(process.env);
  } catch (error) {
    process.stderr.write(`\n${error.message}\n\n`);
    process.exit(1);
    throw error;
  }
}

module.exports = loadConfig();
