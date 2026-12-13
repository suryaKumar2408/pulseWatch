'use strict';

const { Router } = require('express');
const { getDb } = require('../lib/db');
const { requireAuth } = require('../middleware/auth');
const { createError } = require('../middleware/errorHandler');
const { validateRequest } = require('../middleware/validateRequest');
const {
  workspaceInviteRateLimiter,
  workspaceRequestRateLimiter,
} = require('../middleware/rateLimiter');
const limits = require('../config/limits');
const {
  createInvitationSchema,
  acceptInvitationSchema,
  updateMembershipSchema,
  userIdParamsSchema,
  deleteWorkspaceSchema,
} = require('../lib/validators/workspace');
const { canRemoveOrDemoteOwner } = require('../workspaces/permissions');
const { createWorkspaceDb } = require('../workspaces/scopedDb');
const {
  INVITATION_TTL_MS,
  createInvitationToken,
  hashInvitationToken,
  validateInvitation,
} = require('../workspaces/invitations');
const {
  requireWorkspaceScope,
  requireWorkspacePermission,
  assertWorkspacePermission,
} = require('../workspaces/middleware');
const { enqueueWorkspaceDeletion } = require('../workspaces/workspaceDeletionQueue');
const { createWorkspaceExport } = require('../workspaces/dataLifecycle');

const router = Router();

router.post(
  '/invitations/accept',
  requireAuth,
  validateRequest({ body: acceptInvitationSchema }),
  async (req, res) => {
    const token = acceptInvitationSchema.parse(req.body).token;
    const db = getDb();
    const invitation = await db.workspaceInvitation.findUnique({
      where: { tokenHash: hashInvitationToken(token) },
    });
    const user = await db.user.findUnique({ where: { id: req.user.id } });
    const validation = user
      ? validateInvitation(invitation, token, user.email)
      : { valid: false, reason: 'INVALID' };

    if (!validation.valid) {
      throw createError('Invitation is invalid or expired', 400, 'INVITATION_INVALID');
    }

    await createWorkspaceDb(db, invitation.workspaceId).$transaction(async (tx) => {
      const claimed = await tx.workspaceInvitation.updateMany({
        where: {
          id: invitation.id,
          acceptedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { acceptedAt: new Date() },
      }, { isolationLevel: 'Serializable' });
      if (claimed.count !== 1) {
        throw createError('Invitation is invalid or expired', 400, 'INVITATION_INVALID');
      }
      const membershipCount = await tx.membership.count();
      if (membershipCount >= limits.membersPerWorkspace) {
        throw createError(
          'This workspace has reached its member limit',
          409,
          'MAX_WORKSPACE_MEMBERS_REACHED',
        );
      }
      await tx.membership.create({
        data: {
          workspaceId: invitation.workspaceId,
          userId: user.id,
          role: 'MEMBER',
        },
      });
    });

    return res.status(201).json({
      data: { workspaceId: invitation.workspaceId, role: 'MEMBER' },
    });
  },
);

router.use(requireAuth, requireWorkspaceScope, workspaceRequestRateLimiter);
router.workspaceScoped = true;

router.get('/', requireWorkspacePermission('member:read'), validateRequest(), async (req, res) => {
  const workspace = await getDb().workspace.findUnique({
    where: { id: req.workspaceId },
    include: {
      memberships: {
        select: {
          userId: true,
          role: true,
          createdAt: true,
          user: { select: { email: true } },
        },
      },
    },
  });
  if (!workspace) throw createError('Workspace not found', 404, 'NOT_FOUND');
  return res.json({ data: workspace });
});

router.get(
  '/export',
  requireWorkspacePermission('workspace:export'),
  validateRequest(),
  async (req, res) => {
    const data = await createWorkspaceExport({ db: getDb(), workspaceId: req.workspaceId });
    if (!data) throw createError('Workspace not found', 404, 'NOT_FOUND');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', 'attachment; filename="pulsewatch-workspace-export.json"');
    return res.json({ data });
  },
);

router.post(
  '/invitations',
  requireWorkspacePermission('member:invite'),
  workspaceInviteRateLimiter,
  validateRequest({ body: createInvitationSchema }),
  async (req, res) => {
    const { email } = createInvitationSchema.parse(req.body);
    const memberCount = await req.db.membership.count();
    if (memberCount >= limits.membersPerWorkspace) {
      throw createError(
        'This workspace has reached its member limit',
        409,
        'MAX_WORKSPACE_MEMBERS_REACHED',
      );
    }
    const token = createInvitationToken();
    const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);
    const invitation = await getDb().workspaceInvitation.create({
      data: {
        workspaceId: req.workspaceId,
        invitedById: req.user.id,
        email,
        tokenHash: hashInvitationToken(token),
        expiresAt,
      },
      select: { id: true, email: true, expiresAt: true },
    });
    return res.status(201).json({ data: { ...invitation, token } });
  },
);

router.patch(
  '/members/:userId',
  validateRequest({
    params: userIdParamsSchema,
    body: updateMembershipSchema,
  }),
  async (req, res) => {
    const { role } = updateMembershipSchema.parse(req.body);
    const db = getDb();
    const updated = await db.$transaction(async (tx) => {
      const member = await tx.membership.findUnique({
        where: {
          workspaceId_userId: {
            workspaceId: req.workspaceId,
            userId: req.params.userId,
          },
        },
      });
      if (!member) throw createError('Member not found', 404, 'NOT_FOUND');
      assertWorkspacePermission(req, 'member:role');
      const ownerCount = await tx.membership.count({
        where: { workspaceId: req.workspaceId, role: 'OWNER' },
      });
      if (member.role === 'OWNER' && role !== 'OWNER'
        && !canRemoveOrDemoteOwner({ role: member.role, ownerCount })) {
        throw createError('The last workspace owner cannot be demoted', 409, 'LAST_OWNER');
      }
      return tx.membership.update({
        where: {
          workspaceId_userId: {
            workspaceId: req.workspaceId,
            userId: req.params.userId,
          },
        },
        data: { role },
      });
    }, { isolationLevel: 'Serializable' });
    return res.json({ data: updated });
  },
);

router.delete(
  '/members/:userId',
  validateRequest({
    params: userIdParamsSchema,
  }),
  async (req, res) => {
    const db = getDb();
    await db.$transaction(async (tx) => {
      const member = await tx.membership.findUnique({
        where: {
          workspaceId_userId: {
            workspaceId: req.workspaceId,
            userId: req.params.userId,
          },
        },
      });
      if (!member) throw createError('Member not found', 404, 'NOT_FOUND');
      assertWorkspacePermission(req, 'member:remove');
      const ownerCount = await tx.membership.count({
        where: { workspaceId: req.workspaceId, role: 'OWNER' },
      });
      if (!canRemoveOrDemoteOwner({ role: member.role, ownerCount })) {
        throw createError('The last workspace owner cannot be removed', 409, 'LAST_OWNER');
      }
      await tx.membership.delete({
        where: {
          workspaceId_userId: {
            workspaceId: req.workspaceId,
            userId: req.params.userId,
          },
        },
      });
    }, { isolationLevel: 'Serializable' });
    return res.status(204).send();
  },
);

router.delete(
  '/',
  requireWorkspacePermission('workspace:delete'),
  validateRequest({ body: deleteWorkspaceSchema }),
  async (req, res) => {
    const { confirmation } = deleteWorkspaceSchema.parse(req.body);
    if (confirmation !== req.membership.workspace.name) {
      throw createError('Workspace name confirmation does not match', 400, 'CONFIRMATION_MISMATCH');
    }
    await enqueueWorkspaceDeletion(req.workspaceId);
    return res.status(202).json({ data: { status: 'queued' } });
  },
);

module.exports = router;
