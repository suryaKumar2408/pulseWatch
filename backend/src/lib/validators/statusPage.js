'use strict';

const { z } = require('zod');

const RESERVED_STATUS_PAGE_SLUGS = Object.freeze([
  'admin',
  'api',
  'assets',
  'dashboard',
  'health',
  'help',
  'login',
  'privacy',
  'public',
  'register',
  'settings',
  'status',
  'support',
  'terms',
  'www',
]);

const slugSchema = z.string()
  .min(3)
  .max(40)
  .regex(/^[a-z0-9-]+$/)
  .refine((slug) => !RESERVED_STATUS_PAGE_SLUGS.includes(slug), 'Reserved status page slug');

const statusPageFields = {
  slug: slugSchema,
  title: z.string().trim().min(1).max(100),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  supportEmail: z.string().trim().email().max(254).transform((email) => email.toLowerCase()).nullable(),
  published: z.boolean(),
};

const createStatusPageSchema = z.object({
  slug: statusPageFields.slug,
  title: statusPageFields.title,
  accentColor: statusPageFields.accentColor,
  supportEmail: statusPageFields.supportEmail.optional(),
  published: statusPageFields.published.default(false),
}).strict();

const updateStatusPageSchema = z.object({
  slug: statusPageFields.slug.optional(),
  title: statusPageFields.title.optional(),
  accentColor: statusPageFields.accentColor.optional(),
  supportEmail: statusPageFields.supportEmail.optional(),
  published: statusPageFields.published.optional(),
}).strict().refine((data) => Object.keys(data).length > 0, 'At least one field is required');

const statusPageSlugParamsSchema = z.object({ slug: slugSchema }).strict();
const statusPageSlugAvailabilityQuerySchema = z.object({ slug: slugSchema }).strict();

module.exports = {
  RESERVED_STATUS_PAGE_SLUGS,
  createStatusPageSchema,
  updateStatusPageSchema,
  statusPageSlugParamsSchema,
  statusPageSlugAvailabilityQuerySchema,
};
