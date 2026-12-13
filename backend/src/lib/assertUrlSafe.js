'use strict';

const { createError } = require('../middleware/errorHandler');
const { validateUrlSsrf } = require('./ssrf');

async function assertUrlSafe(url) {
  const result = await validateUrlSsrf(url, undefined);
  if (!result.safe) {
    throw createError(
      `URL rejected by security policy: ${result.reason}`,
      400,
      'SSRF_BLOCKED',
    );
  }
}

module.exports = { assertUrlSafe };
