'use strict';

require('dotenv').config();
const { z } = require('zod');

function isAllowedOrigins(value) {
  const origins = value.split(',').map((origin) => origin.trim());
  return origins.length > 0 && origins.every((origin) => {
    if (!origin || origin === '*') return false;
    try {
      const parsed = new URL(origin);
      return ['http:', 'https:'].includes(parsed.protocol) && parsed.origin === origin;
    } catch {
      return false;
    }
  });
}

function isStrongJwtSecret(value) {
  const frequencies = new Map();
  for (const character of value) {
    frequencies.set(character, (frequencies.get(character) || 0) + 1);
  }
  const entropy = [...frequencies.values()].reduce((total, count) => {
    const probability = count / value.length;
    return total - probability * Math.log2(probability);
  }, 0);

  return frequencies.size >= 12
    && entropy >= 3.5
    && !/(.)\1{4,}/.test(value)
    && !/CHANGE_ME/i.test(value);
}

function isValidPortAllowlist(value) {
  if (!value.trim()) return true;
  return value.split(',').every((part) => {
    const port = Number(part.trim());
    return /^\d+$/.test(part.trim()) && Number.isInteger(port) && port > 0 && port <= 65535;
  });
}

const envSchema = z.object({
  // ── Server ─────────────────────────────────────────────────────────────────
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  SAFE_FETCH_ALLOWED_PORTS: z
    .string()
    .default('')
    .refine(isValidPortAllowlist, 'SAFE_FETCH_ALLOWED_PORTS must contain comma-separated ports from 1 to 65535'),

  // ── Database ───────────────────────────────────────────────────────────────
  DATABASE_URL: z.string().url(),

  // ── Redis ──────────────────────────────────────────────────────────────────
  REDIS_URL: z.string().url(),

  // ── CORS ───────────────────────────────────────────────────────────────────
  CORS_ORIGIN: z
    .string()
    .refine(isAllowedOrigins, 'CORS_ORIGIN must be a comma-separated allowlist of exact HTTP(S) origins')
    .default('http://localhost:5173'),

  // ── Authentication ─────────────────────────────────────────────────────────
  JWT_SECRET: z
    .string()
    .min(32, 'JWT_SECRET must be at least 32 characters')
    .refine(isStrongJwtSecret, 'JWT_SECRET must have high entropy and not be a placeholder'),
  JWT_EXPIRES_IN: z
    .string()
    .regex(/^(?:[1-9]|1[0-5])m$/, 'JWT_EXPIRES_IN must be between 1m and 15m')
    .default('15m'),

  // ── Rate Limiting ──────────────────────────────────────────────────────────
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),

  // ── Worker & Queue Concurrency ────────────────────────────────────────────
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(50),
  ENABLE_BACKGROUND_WORKER: z
    .preprocess((v) => v !== 'false' && v !== '0' && v !== false, z.boolean())
    .default(true),
  ENABLE_SCHEDULER: z
    .preprocess((v) => v !== 'false' && v !== '0' && v !== false, z.boolean())
    .default(true),
  SCHEDULER_TICK_INTERVAL_MS: z.coerce.number().int().positive().default(5000),

  // ── Security ───────────────────────────────────────────────────────────────
  BCRYPT_ROUNDS: z.coerce.number().int().min(10).max(14).default(12),
});

function loadConfig() {
  const result = envSchema.safeParse(process.env);

  if (!result.success) {
    const formatted = result.error.errors
      .map((e) => `  ${e.path.join('.')}: ${e.message}`)
      .join('\n');
    // Use process.stderr directly — logger not yet available at config load time
    process.stderr.write(`\nConfiguration error — missing or invalid env vars:\n${formatted}\n\n`);
    process.exit(1);
  }

  return result.data;
}

// Singleton: loaded once at startup, reused across the application.
const config = loadConfig();

module.exports = config;
