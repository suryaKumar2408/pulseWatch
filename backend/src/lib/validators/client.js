'use strict';

const { z } = require('zod');

const clientFields = {
  name: z.string().trim().min(1).max(100),
  contactEmail: z.string().trim().email().max(254).transform((email) => email.toLowerCase()).nullable(),
  notes: z.string().trim().max(5000).nullable(),
};

const createClientSchema = z.object({
  name: clientFields.name,
  contactEmail: clientFields.contactEmail.optional(),
  notes: clientFields.notes.optional(),
}).strict();

const updateClientSchema = z.object({
  name: clientFields.name.optional(),
  contactEmail: clientFields.contactEmail.optional(),
  notes: clientFields.notes.optional(),
}).strict().refine((data) => Object.keys(data).length > 0, 'At least one field is required');

const clientIdParamsSchema = z.object({ id: z.string().min(1) }).strict();

module.exports = { createClientSchema, updateClientSchema, clientIdParamsSchema };
