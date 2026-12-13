'use strict';

const config = require('../config');
const { createError } = require('./errorHandler');

function requirePlatformAdmin(req, _res, next) {
  if (!config.PLATFORM_ADMIN_USER_IDS.includes(req.user?.id)) {
    return next(createError('Platform administrator access required', 403, 'FORBIDDEN'));
  }
  return next();
}

module.exports = { requirePlatformAdmin };
