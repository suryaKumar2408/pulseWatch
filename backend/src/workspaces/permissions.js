'use strict';

const WORKSPACE_PERMISSIONS = Object.freeze({
  OWNER: Object.freeze([
    'monitor:read',
    'monitor:manage',
    'client:read',
    'client:manage',
    'report:manage',
    'incident:read',
    'notification:read',
    'notification:retry',
    'analytics:read',
    'secret:read',
    'secret:manage',
    'channel:read',
    'channel:update',
    'member:read',
    'member:invite',
    'member:remove',
    'member:role',
    'workspace:delete',
    'workspace:export',
  ]),
  MEMBER: Object.freeze([
    'monitor:read',
    'monitor:manage',
    'client:read',
    'client:manage',
    'incident:read',
    'notification:read',
    'analytics:read',
    'secret:read',
    'channel:read',
    'member:read',
  ]),
});

function can(role, permission) {
  return WORKSPACE_PERMISSIONS[role]?.includes(permission) || false;
}

function canRemoveOrDemoteOwner({ role, ownerCount }) {
  return role !== 'OWNER' || ownerCount > 1;
}

module.exports = { WORKSPACE_PERMISSIONS, can, canRemoveOrDemoteOwner };
