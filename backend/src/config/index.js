'use strict';

require('dotenv').config();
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
