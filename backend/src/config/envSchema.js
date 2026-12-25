'use strict';

const { z } = require('zod');
const { parseVaultKeys } = require('../lib/secretVault');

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
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  SAFE_FETCH_ALLOWED_PORTS: z
    .string()
    .default('')
    .refine(isValidPortAllowlist, 'SAFE_FETCH_ALLOWED_PORTS must contain comma-separated ports from 1 to 65535'),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  CORS_ORIGIN: z
    .string()
    .refine(isAllowedOrigins, 'CORS_ORIGIN must be a comma-separated allowlist of exact HTTP(S) origins')
    .default('http://localhost:5173'),
  JWT_SECRET: z
    .string()
    .min(32, 'JWT_SECRET must be at least 32 characters')
    .refine(isStrongJwtSecret, 'JWT_SECRET must have high entropy and not be a placeholder'),
  VAULT_KEYS: z
    .string()
    .min(1, 'VAULT_KEYS is required')
    .refine((value) => {
      try {
        parseVaultKeys(value);
        return true;
      } catch {
        return false;
      }
    }, 'VAULT_KEYS must be a JSON object of key ids and base64-encoded 32-byte values'),
  VAULT_CURRENT_KEY_ID: z.string().min(1, 'VAULT_CURRENT_KEY_ID is required'),
  JWT_EXPIRES_IN: z
    .string()
    .regex(/^(?:[1-9]|1[0-5])m$/, 'JWT_EXPIRES_IN must be between 1m and 15m')
    .default('15m'),
  FRONTEND_URL: z.string().url().default('http://localhost:5173'),
  OAUTH_REDIRECT_BASE_URL: z.string().url().default('http://localhost:3000'),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GITHUB_CLIENT_ID: z.string().optional(),
  GITHUB_CLIENT_SECRET: z.string().optional(),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
  MAX_CLIENTS_PER_WORKSPACE: z.coerce.number().int().positive().default(25),
  MAX_MONITORS_PER_WORKSPACE: z.coerce.number().int().positive().default(100),
  MIN_MONITOR_INTERVAL_SECONDS: z.coerce.number().int().positive().max(86_400).default(30),
  MAX_MEMBERS_PER_WORKSPACE: z.coerce.number().int().positive().default(10),
  WORKSPACE_REQUEST_LIMIT: z.coerce.number().int().positive().default(300),
  WORKSPACE_REQUEST_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  DATA_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(90),
  DATA_RETENTION_BATCH_SIZE: z.coerce.number().int().min(1).max(10_000).default(500),
  DATA_RETENTION_TICK_INTERVAL_MS: z.coerce.number().int().positive().default(86_400_000),
  PLATFORM_ADMIN_USER_IDS: z.string().default('').transform((value) => (
    value.split(',').map((id) => id.trim()).filter(Boolean)
  )),
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(50),
  ENABLE_BACKGROUND_WORKER: z
    .preprocess((value) => value !== 'false' && value !== '0' && value !== false, z.boolean())
    .default(true),
  ENABLE_SCHEDULER: z
    .preprocess((value) => value !== 'false' && value !== '0' && value !== false, z.boolean())
    .default(true),
  ENABLE_MONTHLY_REPORT_EMAILS: z
    .preprocess((value) => value === 'true' || value === '1' || value === true, z.boolean())
    .default(false),
  SCHEDULER_TICK_INTERVAL_MS: z.coerce.number().int().positive().default(5000),
  BCRYPT_ROUNDS: z.coerce.number().int().min(10).max(14).default(12),
  TELEGRAM_BOT_TOKEN: z.string().min(1).optional(),
  TELEGRAM_BOT_USERNAME: z
    .string()
    .trim()
    .transform((value) => value.replace(/^@+/, ''))
    .pipe(z.string().min(1))
    .optional(),
  EMAIL_API_URL: z.string().url().refine((value) => {
    try {
      return new URL(value).protocol === 'https:';
    } catch {
      return false;
    }
  }, 'EMAIL_API_URL must use HTTPS').optional(),
  EMAIL_API_KEY: z.string().min(1).optional(),
}).superRefine((environment, context) => {
  let keys;
  try {
    keys = parseVaultKeys(environment.VAULT_KEYS);
  } catch {
    return;
  }
  if (!keys[environment.VAULT_CURRENT_KEY_ID]) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['VAULT_CURRENT_KEY_ID'],
      message: 'VAULT_CURRENT_KEY_ID must match an id in VAULT_KEYS',
    });
  }
});

class EnvironmentValidationError extends Error {
  constructor(issues) {
    const variables = [...new Set(
      issues.map((issue) => issue.path[0]).filter(Boolean)
    )];
    const details = variables.map((variable) => `  ${variable}`).join('\n');
    super(`Configuration error - missing or invalid env vars:\n${details}`);
    this.name = 'EnvironmentValidationError';
    this.variables = variables;
  }
}

function validateEnvironment(environment = process.env) {
  const result = envSchema.safeParse(environment);
  if (!result.success) throw new EnvironmentValidationError(result.error.issues);
  return result.data;
}

module.exports = { envSchema, validateEnvironment, EnvironmentValidationError };
