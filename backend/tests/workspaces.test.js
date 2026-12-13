'use strict';

const {
  WORKSPACE_PERMISSIONS,
  can,
  canRemoveOrDemoteOwner,
} = require('../src/workspaces/permissions');
const {
  createInvitationToken,
  hashInvitationToken,
  validateInvitation,
} = require('../src/workspaces/invitations');
const { createWorkspaceDb } = require('../src/workspaces/scopedDb');
const {
  getCurrentWorkspaceId,
  runWithWorkspace,
} = require('../src/workspaces/context');
const createApp = require('../src/app');
const createMockDb = require('./helpers/mockDb');

jest.mock('../src/lib/db', () => ({
  getDb: jest.fn(),
  disconnectDb: jest.fn().mockResolvedValue(undefined),
  pingDb: jest.fn().mockResolvedValue(true),
}));

jest.mock('../src/lib/redis', () => ({
  pingRedis: jest.fn().mockResolvedValue(true),
  disconnectRedis: jest.fn().mockResolvedValue(undefined),
  getRedis: jest.fn(),
}));

describe('workspace permissions', () => {
  it.each([
    ['OWNER', 'monitor:read', true],
    ['OWNER', 'member:invite', true],
    ['OWNER', 'channel:update', true],
    ['OWNER', 'workspace:delete', true],
    ['MEMBER', 'monitor:read', true],
    ['MEMBER', 'monitor:manage', true],
    ['MEMBER', 'client:manage', true],
    ['MEMBER', 'member:read', true],
    ['MEMBER', 'member:invite', false],
    ['MEMBER', 'member:remove', false],
    ['MEMBER', 'channel:update', false],
    ['MEMBER', 'workspace:delete', false],
    ['INVALID', 'monitor:read', false],
  ])('%s permission for %s is %s', (role, action, expected) => {
    expect(can(role, action)).toBe(expected);
    expect(WORKSPACE_PERMISSIONS[role]?.includes(action) || false).toBe(expected);
  });

  it('prevents removing or demoting the last owner', () => {
    expect(canRemoveOrDemoteOwner({ role: 'OWNER', ownerCount: 1 })).toBe(false);
    expect(canRemoveOrDemoteOwner({ role: 'OWNER', ownerCount: 2 })).toBe(true);
    expect(canRemoveOrDemoteOwner({ role: 'MEMBER', ownerCount: 1 })).toBe(true);
  });
});

describe('workspace invitations', () => {
  const now = new Date('2026-12-13T12:00:00.000Z');
  let token;
  let tokenHash;

  beforeEach(() => {
    token = createInvitationToken();
    tokenHash = hashInvitationToken(token);
  });

  it('creates high-entropy opaque tokens and stores only their hash', () => {
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(tokenHash).not.toBe(token);
    expect(hashInvitationToken(token)).toBe(tokenHash);
  });

  it('accepts a live invitation once for its bound email', () => {
    const invitation = {
      email: 'member@example.com',
      tokenHash,
      expiresAt: new Date(now.getTime() + 60_000),
      acceptedAt: null,
    };

    expect(validateInvitation(invitation, token, 'MEMBER@example.com', now)).toEqual({ valid: true });
    expect(validateInvitation({ ...invitation, acceptedAt: now }, token, 'member@example.com', now))
      .toEqual({ valid: false, reason: 'USED' });
  });

  it.each([
    ['expired', { expiresAt: new Date(now.getTime() - 1), acceptedAt: null }, 'EXPIRED'],
    ['wrong email', { expiresAt: new Date(now.getTime() + 60_000), acceptedAt: null }, 'EMAIL_MISMATCH'],
    ['wrong token', { expiresAt: new Date(now.getTime() + 60_000), acceptedAt: null }, 'INVALID'],
  ])('rejects %s invitations', (_label, state, reason) => {
    const suppliedToken = reason === 'INVALID' ? '00'.repeat(32) : token;
    expect(validateInvitation({
      email: 'member@example.com',
      tokenHash,
      ...state,
    }, suppliedToken, reason === 'EMAIL_MISMATCH' ? 'other@example.com' : 'member@example.com', now))
      .toEqual({ valid: false, reason });
  });
});

describe('workspace-scoped data access', () => {
  const tenantModels = [
    'monitor',
    'secret',
    'checkResult',
    'incident',
    'notificationChannelEndpoint',
    'notification',
    'membership',
    'workspaceInvitation',
    'maintenanceWindow',
  ];

  it('requires a workspace id before exposing tenant repositories', () => {
    expect(() => createWorkspaceDb(createMockDb())).toThrow('workspace id is required');
  });

  it('blocks raw SQL and Prisma extensions that could bypass tenant filters', () => {
    const scoped = createWorkspaceDb(createMockDb(), 'workspace-a');
    expect(() => scoped.$queryRawUnsafe('SELECT 1')).toThrow('Raw SQL is unavailable');
    expect(() => scoped.$extends({})).toThrow('Raw SQL is unavailable');
  });

  it.each(tenantModels)('scopes %s reads, lists, writes and deletes to the workspace', async (model) => {
    const db = createMockDb();
    const otherWorkspaceRow = {
      id: 'resource-b',
      workspaceId: 'workspace-b',
      userId: 'user-b',
      enabled: true,
      name: 'unchanged',
    };
    const matches = (where) => where.id === otherWorkspaceRow.id
      && where.workspaceId === otherWorkspaceRow.workspaceId;
    db[model].findUnique.mockImplementation(({ where }) =>
      Promise.resolve(matches(where) ? otherWorkspaceRow : null));
    db[model].findFirst.mockImplementation(({ where }) =>
      Promise.resolve(matches(where) ? otherWorkspaceRow : null));
    db[model].findMany.mockImplementation(({ where }) =>
      Promise.resolve(matches(where) ? [otherWorkspaceRow] : []));
    db[model].update.mockImplementation(({ where }) => {
      if (!matches(where)) return Promise.reject(Object.assign(new Error('Record not found'), { code: 'P2025' }));
      return Promise.resolve(otherWorkspaceRow);
    });
    db[model].delete.mockImplementation(({ where }) => {
      if (!matches(where)) return Promise.reject(Object.assign(new Error('Record not found'), { code: 'P2025' }));
      return Promise.resolve(otherWorkspaceRow);
    });
    const scoped = createWorkspaceDb(db, 'workspace-a');
    const repository = scoped[model];

    await repository.findMany({ where: { userId: 'caller', enabled: true } });
    expect(db[model].findMany.mock.calls[0][0].where)
      .toEqual({ workspaceId: 'workspace-a', enabled: true });

    await repository.findUnique({ where: { id: 'resource-b' } });
    expect(db[model].findUnique.mock.calls[0][0].where)
      .toEqual({ id: 'resource-b', workspaceId: 'workspace-a' });
    expect(await repository.findUnique({ where: { id: 'resource-b' } })).toBeNull();
    expect(await repository.findFirst({ where: { id: 'resource-b' } })).toBeNull();
    expect(await repository.findMany({ where: { userId: 'caller' } })).toEqual([]);

    await expect(repository.update({
      where: { id: 'resource-b' },
      data: { name: 'changed' },
    })).rejects.toMatchObject({ code: 'P2025' });
    expect(db[model].update.mock.calls[0][0].where)
      .toEqual({ id: 'resource-b', workspaceId: 'workspace-a' });

    await expect(repository.delete({ where: { id: 'resource-b' } }))
      .rejects.toMatchObject({ code: 'P2025' });
    expect(db[model].delete.mock.calls[0][0].where)
      .toEqual({ id: 'resource-b', workspaceId: 'workspace-a' });
    expect(otherWorkspaceRow.name).toBe('unchanged');

    await repository.create({ data: { userId: 'caller', name: 'new' } });
    expect(db[model].create.mock.calls[0][0].data)
      .toEqual({ userId: 'caller', name: 'new', workspaceId: 'workspace-a' });
  });

  it('keeps transaction callback repositories workspace-scoped', async () => {
    const db = createMockDb();
    const scoped = createWorkspaceDb(db, 'workspace-a');

    await scoped.$transaction(async (transaction) => {
      await transaction.monitor.findMany({ where: { userId: 'caller' } });
    });

    expect(db.monitor.findMany.mock.calls[0][0].where)
      .toEqual({ workspaceId: 'workspace-a' });
  });

  it('keeps workspace context across async request work and restores it afterward', async () => {
    expect(getCurrentWorkspaceId()).toBeUndefined();
    const activeWorkspace = await runWithWorkspace('workspace-a', async () => {
      await Promise.resolve();
      return getCurrentWorkspaceId();
    });

    expect(activeWorkspace).toBe('workspace-a');
    expect(getCurrentWorkspaceId()).toBeUndefined();
  });
});

const routeStack = createApp()._router.stack;
const tenantRouteCases = routeStack
  .filter((mount) => mount.handle && Array.isArray(mount.handle.stack)
    && mount.regexp?.toString().includes('api\\/v1')
    && !mount.regexp.toString().includes('api\\/v1\\/auth')
    && !mount.regexp.toString().includes('api\\/v1\\/admin'))
  .flatMap((mount) => mount.handle.stack
    .filter((layer) => layer.route)
    .filter((layer) => !(mount.regexp.toString().includes('workspaces')
      && layer.route.path === '/invitations/accept'))
    .map((layer) => ({
      mount: mount.regexp.toString(),
      routerStack: mount.handle.stack,
      route: layer,
    })));

describe('tenant route isolation coverage', () => {
  it.each(tenantRouteCases)('$mount $route.route.path is guarded by workspace scope', ({ routerStack, route }) => {
    const workspaceScopeIndex = routerStack.findIndex((entry) =>
      entry.name === 'requireWorkspaceScope' || entry.handle?.name === 'requireWorkspaceScope',
    );
    const routeIndex = routerStack.indexOf(route);
    expect(workspaceScopeIndex).toBeGreaterThanOrEqual(0);
    expect(workspaceScopeIndex).toBeLessThan(routeIndex);
  });
});
