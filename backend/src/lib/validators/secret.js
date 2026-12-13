'use strict';

const { z } = require('zod');

const SECRET_KINDS = [
  'MONITOR_AUTH_TOKEN',
  'MONITOR_CUSTOM_HEADER',
  'SLACK_WEBHOOK_URL',
  'NOTIFICATION_WEBHOOK_URL',
  'TELEGRAM_BOT_SETTINGS',
  'SIGNING_SECRET',
];

const createSecretSchema = z.object({
  name: z.string().trim().min(1).max(100),
  kind: z.enum(SECRET_KINDS),
  value: z.string().min(1).max(65536),
}).strict();

const updateSecretSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  value: z.string().min(1).max(65536).optional(),
}).strict().refine(
  (data) => data.name !== undefined || data.value !== undefined,
  'At least one field must be provided',
);

const listSecretsSchema = z.object({}).strict();

module.exports = {
  SECRET_KINDS,
  createSecretSchema,
  updateSecretSchema,
  listSecretsSchema,
};
