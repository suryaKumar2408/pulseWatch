'use strict';

const jwt = require('jsonwebtoken');
const config = require('../config');
const { createError } = require('./errorHandler');
const { isTokenRevoked } = require('../lib/tokenBlocklist');

function getSessionToken(req) {
  const authHeader = req.headers.authorization;
  if (authHeader) {
    return authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  }

  const sessionCookie = req.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('pw_session='));
  return sessionCookie ? sessionCookie.slice('pw_session='.length) : null;
}

/**
 * Express middleware that enforces JWT authentication.
 *
 * Reads a Bearer token or the HttpOnly session cookie.
 * On success, attaches `req.user = { id: <userId> }` and `req.token = token`, then calls next().
 * On failure, passes an appropriate error to the centralized error handler.
 */
async function requireAuth(req, _res, next) {
  const token = getSessionToken(req);
  if (!token) {
    return next(createError('Authentication required', 401, 'UNAUTHORIZED'));
  }

  let payload;
  try {
    payload = jwt.verify(token, config.JWT_SECRET);
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return next(createError('Token has expired', 401, 'TOKEN_EXPIRED'));
    }
    return next(createError('Invalid or malformed token', 401, 'INVALID_TOKEN'));
  }

  if (
    typeof payload.sub !== 'string'
    || !payload.sub
    || !Number.isInteger(payload.iat)
    || !Number.isInteger(payload.exp)
    || payload.exp <= payload.iat
    || payload.exp - payload.iat > 15 * 60
  ) {
    return next(createError('Invalid token payload', 401, 'INVALID_TOKEN'));
  }

  const revoked = await isTokenRevoked(token);
  if (revoked) {
    return next(createError('Token has been revoked', 401, 'TOKEN_REVOKED'));
  }

  req.user = { id: payload.sub };
  req.token = token;
  return next();
}

requireAuth.isAuthMiddleware = true;

module.exports = { requireAuth };
