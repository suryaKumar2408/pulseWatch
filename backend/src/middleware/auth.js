'use strict';

const jwt = require('jsonwebtoken');
const config = require('../config');
const { createError } = require('./errorHandler');
const { isTokenRevoked } = require('../lib/tokenBlocklist');

function getSessionTokens(req) {
  const authHeader = req.headers.authorization;
  if (authHeader) {
    return authHeader.startsWith('Bearer ') ? [authHeader.slice(7)] : [];
  }

  return req.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith('pw_session='))
    .map((part) => part.slice('pw_session='.length)) || [];
}

/**
 * Express middleware that enforces JWT authentication.
 *
 * Reads a Bearer token or the HttpOnly session cookie.
 * On success, attaches `req.user = { id: <userId> }` and `req.token = token`, then calls next().
 * On failure, passes an appropriate error to the centralized error handler.
 */
async function requireAuth(req, _res, next) {
  const tokens = getSessionTokens(req);
  if (tokens.length === 0) {
    return next(createError('Authentication required', 401, 'UNAUTHORIZED'));
  }

  let authError = createError('Invalid or malformed token', 401, 'INVALID_TOKEN');
  for (const token of tokens) {
    let payload;
    try {
      payload = jwt.verify(token, config.JWT_SECRET);
    } catch (err) {
      authError = err.name === 'TokenExpiredError'
        ? createError('Token has expired', 401, 'TOKEN_EXPIRED')
        : createError('Invalid or malformed token', 401, 'INVALID_TOKEN');
      continue;
    }

    if (
      typeof payload.sub !== 'string'
      || !payload.sub
      || !Number.isInteger(payload.iat)
      || !Number.isInteger(payload.exp)
      || payload.exp <= payload.iat
      || payload.exp - payload.iat > 15 * 60
    ) {
      authError = createError('Invalid token payload', 401, 'INVALID_TOKEN');
      continue;
    }

    const revoked = await isTokenRevoked(token);
    if (revoked) {
      authError = createError('Token has been revoked', 401, 'TOKEN_REVOKED');
      continue;
    }

    req.user = { id: payload.sub };
    req.token = token;
    return next();
  }

  return next(authError);
}

requireAuth.isAuthMiddleware = true;

module.exports = { requireAuth };
