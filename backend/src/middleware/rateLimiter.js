'use strict';

const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const config = require('../config');
const limits = require('../config/limits');
const { getRedis } = require('../lib/redis');
const logger = require('../lib/logger');
const { createError } = require('./errorHandler');

const INCREMENT_WITH_TTL = [
  "local count = redis.call('INCR', KEYS[1])",
  "if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end",
  'return {count, redis.call(\'PTTL\', KEYS[1])}',
].join('\n');

function createRedisRateLimiter({
  keyPrefix,
  windowMs,
  max,
  errorCode = 'RATE_LIMIT_EXCEEDED',
  keyGenerator,
  getRedisClient = getRedis,
}) {
  return async function redisRateLimiter(req, res, next) {
    try {
      const keyValue = keyGenerator(req);
      const keyHash = crypto.createHash('sha256').update(String(keyValue)).digest('hex');
      const redisKey = `rate-limit:${keyPrefix}:${keyHash}`;
      const result = await getRedisClient().eval(INCREMENT_WITH_TTL, 1, redisKey, windowMs);
      const count = Number(Array.isArray(result) ? result[0] : result);
      const remainingMs = Number(Array.isArray(result) ? result[1] : windowMs);
      if (!Number.isSafeInteger(count) || count < 1 || !Number.isFinite(remainingMs) || remainingMs < 0) {
        throw new Error('Invalid Redis rate-limit response');
      }
      const requestLimit = typeof max === 'function' ? max(req) : max;
      const remaining = Math.max(0, requestLimit - count);

      res.setHeader('RateLimit-Limit', String(requestLimit));
      res.setHeader('RateLimit-Remaining', String(remaining));
      res.setHeader('RateLimit-Reset', String(Math.ceil(remainingMs / 1000)));

      if (count > requestLimit) {
        res.setHeader('Retry-After', String(Math.max(1, Math.ceil(remainingMs / 1000))));
        return res.status(429).json({
          error: {
            code: errorCode,
            message: 'Too many requests, please try again later',
          },
        });
      }

      return next();
    } catch (err) {
      logger.error({ errorType: err?.name || 'UnknownError' }, 'Redis rate limit check failed');
      return next(createError('Rate limiting is temporarily unavailable', 503, 'RATE_LIMIT_UNAVAILABLE'));
    }
  };
}

function skipDuringTests(limiter) {
  return function testAwareRateLimiter(req, res, next) {
    if (config.NODE_ENV === 'test') return next();
    return limiter(req, res, next);
  };
}

const globalRateLimiter = skipDuringTests(createRedisRateLimiter({
  keyPrefix: 'api-ip',
  windowMs: config.RATE_LIMIT_WINDOW_MS,
  max: config.RATE_LIMIT_MAX,
  keyGenerator: (req) => req.ip,
}));

const authRateLimiter = [
  skipDuringTests(createRedisRateLimiter({
    keyPrefix: 'auth-ip',
    windowMs: 15 * 60 * 1000,
    max: 20,
    keyGenerator: (req) => req.ip,
  })),
  skipDuringTests(createRedisRateLimiter({
    keyPrefix: 'auth-account',
    windowMs: 15 * 60 * 1000,
    max: 10,
    keyGenerator: (req) => String(req.body?.email || req.ip).trim().toLowerCase(),
  })),
];

const workspaceInviteRateLimiter = skipDuringTests(createRedisRateLimiter({
  keyPrefix: 'workspace-invite',
  windowMs: 60 * 60 * 1000,
  max: 10,
  keyGenerator: (req) => req.user.id,
}));

const workspaceRequestRateLimiter = skipDuringTests(createRedisRateLimiter({
  keyPrefix: 'workspace-api',
  windowMs: limits.workspaceRequestWindowMs,
  max: () => limits.requestsPerWorkspace,
  errorCode: 'WORKSPACE_REQUEST_LIMIT_EXCEEDED',
  keyGenerator: (req) => req.workspaceId,
}));

const feedbackRateLimiter = skipDuringTests(createRedisRateLimiter({
  keyPrefix: 'feedback',
  windowMs: 60 * 60 * 1000,
  max: 5,
  errorCode: 'FEEDBACK_RATE_LIMIT_EXCEEDED',
  keyGenerator: (req) => req.user.id,
}));

function createLoginExpressRateLimiter(options = {}) {
  return rateLimit({
    windowMs: options.windowMs ?? 15 * 60 * 1000,
    max: options.max ?? 15,
    standardHeaders: true,
    legacyHeaders: false,
    skip: options.skip ?? (() => config.NODE_ENV === 'test'),
    message: {
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many sign-in attempts, please try again later',
      },
    },
  });
}

function createMonitorCreateExpressRateLimiter(options = {}) {
  return rateLimit({
    windowMs: options.windowMs ?? 15 * 60 * 1000,
    max: options.max ?? 30,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: options.keyGenerator ?? ((req) => req.workspaceId || req.ip),
    skip: options.skip ?? (() => config.NODE_ENV === 'test'),
    message: {
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many monitor creation requests, please try again later',
      },
    },
  });
}

const loginExpressRateLimiter = createLoginExpressRateLimiter();
const monitorCreateExpressRateLimiter = createMonitorCreateExpressRateLimiter();

module.exports = {
  globalRateLimiter,
  authRateLimiter,
  createRedisRateLimiter,
  workspaceInviteRateLimiter,
  workspaceRequestRateLimiter,
  feedbackRateLimiter,
  createLoginExpressRateLimiter,
  createMonitorCreateExpressRateLimiter,
  loginExpressRateLimiter,
  monitorCreateExpressRateLimiter,
};
