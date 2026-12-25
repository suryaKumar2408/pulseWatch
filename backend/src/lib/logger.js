'use strict';

const pino = require('pino');
const config = require('../config');
const { redactSensitive } = require('./redact');

/**
 * Application-wide structured logger.
 *
 * In development, pino-pretty makes output human-readable.
 * In production/test, plain JSON is emitted for log aggregators.
 */
const logger = pino({
  level: config.LOG_LEVEL,
  // Never log these keys in case they accidentally end up in an object
  redact: {
    paths: [
      'password',
      'token',
      'botToken',
      'TELEGRAM_BOT_TOKEN',
      'secret',
      'authorization',
      'cookie',
      'apiKey',
      'accessToken',
      'refreshToken',
      'ciphertext',
      'authTag',
      '*.password',
      '*.token',
      '*.secret',
      '*.apiKey',
      '*.accessToken',
      '*.refreshToken',
      '*.ciphertext',
      '*.authTag',
      'req.headers.authorization',
      'req.headers.cookie',
      'headers.authorization',
      'headers.cookie',
    ],
    censor: '[REDACTED]',
  },
  formatters: {
    log: (object) => redactSensitive(object),
  },
  ...(config.NODE_ENV === 'development'
    ? {
        transport: {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'SYS:HH:MM:ss.l',
            ignore: 'pid,hostname',
          },
        },
      }
    : {}),
});

module.exports = logger;
