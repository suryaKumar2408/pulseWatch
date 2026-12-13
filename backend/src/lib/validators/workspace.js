'use strict';

const { z } = require('zod');

const userIdParamsSchema = z.object({ userId: z.string().min(1) }).strict();

const createInvitationSchema = z.object({
  email: z.string().email().max(254).transform((email) => email.trim().toLowerCase()),
}).strict();

const acceptInvitationSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

const updateMembershipSchema = z.object({
  role: z.enum(['OWNER', 'MEMBER']),
}).strict();

const deleteWorkspaceSchema = z.object({
  confirmation: z.string().trim().min(1).max(100),
}).strict();

module.exports = {
  createInvitationSchema,
  acceptInvitationSchema,
  updateMembershipSchema,
  userIdParamsSchema,
  deleteWorkspaceSchema,
};
