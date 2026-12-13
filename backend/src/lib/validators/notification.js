'use strict';

const { z } = require('zod');

const listNotificationsSchema = z.object({
  page: z.coerce
    .number()
    .int()
    .positive('Page must be a positive integer')
    .default(1),

  limit: z.coerce
    .number()
    .int()
    .min(1, 'Limit must be at least 1')
    .max(100, 'Limit must be at most 100')
    .default(20),

  status: z.enum(['PENDING', 'DELIVERED', 'FAILED']).optional(),

  event: z.enum(['MONITOR_DOWN', 'MONITOR_RECOVERED', 'MONITOR_DEGRADED', 'MONITOR_CERTIFICATE']).optional(),

  order: z.enum(['asc', 'desc']).default('desc'),
}).strict();

const createNotificationChannelSchema = z.discriminatedUnion('channel', [
  z.object({
    channel: z.literal('EMAIL'),
    name: z.string().trim().min(1).max(100),
    recipient: z.string().email().max(320),
  }).strict(),
  z.object({
    channel: z.literal('TELEGRAM'),
    name: z.string().trim().min(1).max(100),
    recipient: z.string().trim().min(1).max(100),
  }).strict(),
  z.object({
    channel: z.literal('SLACK'),
    name: z.string().trim().min(1).max(100),
    targetSecretId: z.string().min(1).max(128),
  }).strict(),
  z.object({
    channel: z.literal('WEBHOOK'),
    name: z.string().trim().min(1).max(100),
    targetSecretId: z.string().min(1).max(128),
    signingSecretId: z.string().min(1).max(128),
  }).strict(),
]);

const updateNotificationChannelSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  recipient: z.string().max(320).optional(),
  webhookUrl: z.string().min(1).max(4096).optional(),
  signingSecret: z.string().min(1).max(65536).optional(),
}).strict().refine(
  (data) => Object.keys(data).length > 0,
  'At least one field must be provided',
);

module.exports = {
  listNotificationsSchema,
  createNotificationChannelSchema,
  updateNotificationChannelSchema,
};
