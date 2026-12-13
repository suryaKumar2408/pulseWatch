'use strict';

const { getDb } = require('../lib/db');
const { createError } = require('../middleware/errorHandler');
const { createWorkspaceDb } = require('./scopedDb');
const { runWithWorkspace } = require('./context');
const { can } = require('./permissions');

function assertWorkspacePermission(req, permission) {
  if (!req.membership || !can(req.membership.role, permission)) {
    throw createError('Permission denied', 403, 'FORBIDDEN');
  }
}

async function requireWorkspaceScope(req, _res, next) {
  const db = getDb();
  const requestedWorkspaceId = req.get('X-Workspace-Id');
  const membership = await db.membership.findFirst({
    where: requestedWorkspaceId
      ? { workspaceId: requestedWorkspaceId, userId: req.user.id }
      : { userId: req.user.id, workspace: { isPersonal: true } },
    include: { workspace: true },
  });

  if (!membership) {
    return next(createError('Workspace not found', 404, 'NOT_FOUND'));
  }

  req.workspaceId = membership.workspaceId;
  req.membership = membership;
  req.db = createWorkspaceDb(db, membership.workspaceId);
  return runWithWorkspace(membership.workspaceId, next);
}

requireWorkspaceScope.isWorkspaceScopeMiddleware = true;

function requireWorkspacePermission(permission) {
  async function workspacePermission(req, _res, next) {
    try {
      assertWorkspacePermission(req, permission);
    } catch (error) {
      return next(error);
    }
    return next();
  }

  return workspacePermission;
}

module.exports = {
  requireWorkspaceScope,
  requireWorkspacePermission,
  assertWorkspacePermission,
};
