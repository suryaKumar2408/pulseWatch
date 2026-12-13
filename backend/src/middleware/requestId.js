'use strict';

const { randomUUID } = require('crypto');

/**
 * Middleware that attaches a unique request ID to every incoming request.
 *
 * Reads X-Request-Id from the client if present (e.g. from a reverse proxy),
 * otherwise generates a new UUID. The ID is available as req.id and echoed
 * back in the X-Request-Id response header for tracing.
 */
function requestId(req, res, next) {
  const suppliedId = req.headers['x-request-id'];
  const id = typeof suppliedId === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(suppliedId)
    ? suppliedId
    : randomUUID();
  req.id = id;
  res.setHeader('X-Request-Id', id);
  next();
}

module.exports = requestId;
