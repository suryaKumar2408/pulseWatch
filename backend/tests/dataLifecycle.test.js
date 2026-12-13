'use strict';

const request = require('supertest');
const jwt = require('jsonwebtoken');
const createApp = require('../src/app');
const createMockDb = require('./helpers/mockDb');
const logger = require('../src/lib/logger');
const {
  runRetentionCleanup,
  deleteWorkspaceData,
  createWorkspaceExport,
} = require('../src/workspaces/dataLifecycle');
const {
  dispatchStateChangeNotification,
} = require('../src/notifications/notificationService');
const { ProviderRegistry } = require('../src/notifications/providers');
const { RetentionScheduler } = require('../src/scheduler/retentionScheduler');

jest.mock('../src/lib/db', () => ({
  getDb: jest.fn(),
  disconnectDb: jest.fn().mockResolvedValue(undefined),
  pingDb: jest.fn().mockResolvedValue(true),
}));

jest.mock('../src/lib/redis', () => ({
  getRedis: jest.fn(),
  pingRedis: jest.fn().mockResolvedValue(true),
  disconnectRedis: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../src/workspaces/workspaceDeletionQueue', () => ({
  enqueueWorkspaceDeletion: jest.fn().mockResolvedValue({ id: 'deletion-job-1' }),
}));

const { getDb } = require('../src/lib/db');
const { enqueueWorkspaceDeletion } = require('../src/workspaces/workspaceDeletionQueue');

function makeRetentionModel(initialRows, dateField) {
  let rows = [...initialRows];
  const findMany = jest.fn(async ({ where, take }) => rows
    .filter((row) => row[dateField] < where[dateField].lt)
    .sort((left, right) => left[dateField] - right[dateField])
    .slice(0, take)
    .map(({ id }) => ({ id })));
  const deleteMany = jest.fn(async ({ where }) => {
    const ids = new Set(where.id.in);
    const expired = (row) => ids.has(row.id) && row[dateField] < where[dateField].lt;
    const before = rows.length;
    rows = rows.filter((row) => !expired(row));
    return { count: before - rows.length };
  });
  return { findMany, deleteMany, rows: () => rows };
}

describe('data lifecycle services', () => {
  it('schedules cleanup with an injected clock and configured batch limits', async () => {
    const now = new Date('2026-12-13T12:00:00.000Z');
    const cleanup = jest.fn().mockResolvedValue({
      checkResultsDeleted: 0,
      deliveryLogsDeleted: 0,
      monthlyReportDeliveriesDeleted: 0,
    });
    const scheduler = new RetentionScheduler({
      db: {},
      cleanup,
      clock: () => now,
      retentionDays: 45,
      batchSize: 12,
      logger: { info: jest.fn(), error: jest.fn() },
    });

    await scheduler.tick();

    expect(cleanup).toHaveBeenCalledWith(expect.objectContaining({
      db: {},
      retentionDays: 45,
      batchSize: 12,
      now: expect.any(Function),
    }));
    expect(cleanup.mock.calls[0][0].now()).toEqual(now);
  });

  it('deletes only records older than the retention cutoff in bounded batches', async () => {
    const now = new Date('2026-12-13T12:00:00.000Z');
    const cutoff = new Date('2026-12-03T12:00:00.000Z');
    const checks = makeRetentionModel([
      { id: 'old-check-1', checkedAt: new Date(cutoff.getTime() - 1), responseSnippet: 'private' },
      { id: 'old-check-2', checkedAt: new Date(cutoff.getTime() - 2), responseSnippet: 'private' },
      { id: 'boundary-check', checkedAt: cutoff, responseSnippet: 'retain' },
    ], 'checkedAt');
    const deliveries = makeRetentionModel([
      { id: 'old-delivery', createdAt: new Date(cutoff.getTime() - 1) },
      { id: 'boundary-delivery', createdAt: cutoff },
    ], 'createdAt');
    const monthlyDeliveries = makeRetentionModel([
      { id: 'old-monthly-delivery', createdAt: new Date(cutoff.getTime() - 1) },
      { id: 'boundary-monthly-delivery', createdAt: cutoff },
    ], 'createdAt');

    const result = await runRetentionCleanup({
      db: {
        checkResult: checks,
        notification: deliveries,
        monthlyReportDelivery: monthlyDeliveries,
      },
      now: () => now,
      retentionDays: 10,
      batchSize: 1,
    });

    expect(result).toEqual({
      checkResultsDeleted: 2,
      deliveryLogsDeleted: 1,
      monthlyReportDeliveriesDeleted: 1,
    });
    expect(checks.rows().map(({ id }) => id)).toEqual(['boundary-check']);
    expect(deliveries.rows().map(({ id }) => id)).toEqual(['boundary-delivery']);
    expect(monthlyDeliveries.rows().map(({ id }) => id)).toEqual(['boundary-monthly-delivery']);
    expect(checks.deleteMany.mock.calls.every(([args]) => args.where.id.in.length <= 1)).toBe(true);
    expect(deliveries.deleteMany.mock.calls.every(([args]) => args.where.id.in.length <= 1)).toBe(true);
    expect(monthlyDeliveries.deleteMany.mock.calls.every(([args]) => args.where.id.in.length <= 1)).toBe(true);
  });

  it('removes a workspace and its vault secrets without touching another workspace', async () => {
    const workspaces = [
      { id: 'workspace-a', name: 'A' },
      { id: 'workspace-b', name: 'B' },
    ];
    const secrets = [
      { id: 'secret-a', workspaceId: 'workspace-a', ciphertext: 'encrypted-a' },
      { id: 'secret-b', workspaceId: 'workspace-b', ciphertext: 'encrypted-b' },
    ];
    const db = createMockDb();
    db.workspace.findUnique.mockImplementation(async ({ where }) =>
      workspaces.find(({ id }) => id === where.id) || null);
    db.secret.deleteMany.mockImplementation(async ({ where }) => {
      const before = secrets.length;
      for (let index = secrets.length - 1; index >= 0; index -= 1) {
        if (secrets[index].workspaceId === where.workspaceId) secrets.splice(index, 1);
      }
      return { count: before - secrets.length };
    });
    db.monitor.deleteMany.mockResolvedValue({ count: 1 });
    db.workspace.delete.mockImplementation(async ({ where }) => {
      const index = workspaces.findIndex(({ id }) => id === where.id);
      const [deleted] = workspaces.splice(index, 1);
      return deleted;
    });

    await deleteWorkspaceData({ db, workspaceId: 'workspace-a' });

    expect(secrets).toEqual([{ id: 'secret-b', workspaceId: 'workspace-b', ciphertext: 'encrypted-b' }]);
    expect(workspaces).toEqual([{ id: 'workspace-b', name: 'B' }]);
    expect(db.secret.deleteMany).toHaveBeenCalledWith({ where: { workspaceId: 'workspace-a' } });
    expect(db.monitor.deleteMany).toHaveBeenCalledWith({ where: { workspaceId: 'workspace-a' } });
    expect(db.workspace.delete).toHaveBeenCalledWith({ where: { id: 'workspace-a' } });
  });

  it('exports only the requested workspace and never includes encrypted vault material', async () => {
    const db = createMockDb();
    db.workspace.findUnique.mockResolvedValue({
      id: 'workspace-a',
      clients: [{ id: 'client-a', workspaceId: 'workspace-a', contactEmail: 'contact@a.example' }],
      secrets: [{ id: 'secret-a', name: 'Webhook', kind: 'NOTIFICATION_WEBHOOK_URL' }],
    });

    const exported = await createWorkspaceExport({ db, workspaceId: 'workspace-a' });

    expect(db.workspace.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'workspace-a' },
      include: expect.objectContaining({
        secrets: { select: expect.not.objectContaining({
          ciphertext: true,
          iv: true,
          authTag: true,
          keyId: true,
        }) },
      }),
    }));
    expect(exported.id).toBe('workspace-a');
    expect(JSON.stringify(exported)).toContain('contact@a.example');
    expect(JSON.stringify(exported)).not.toMatch(/ciphertext|authTag|encrypted/);
    expect(JSON.stringify(exported)).not.toContain('workspace-b');
  });
});

describe('workspace data lifecycle API and privacy', () => {
  const userId = 'lifecycle-owner';
  const authHeader = `Bearer ${jwt.sign({ sub: userId }, process.env.JWT_SECRET, { expiresIn: '15m' })}`;
  let db;
  let app;

  beforeEach(() => {
    db = createMockDb();
    getDb.mockReturnValue(db);
    enqueueWorkspaceDeletion.mockClear();
    app = createApp();
  });

  it('requires an owner to confirm the workspace name before queuing deletion', async () => {
    db.membership.findFirst.mockResolvedValue({
      workspaceId: 'workspace-a',
      userId,
      role: 'OWNER',
      workspace: { id: 'workspace-a', name: 'Workspace A', isPersonal: false },
    });

    const rejected = await request(app)
      .delete('/api/v1/workspaces')
      .set('Authorization', authHeader)
      .set('X-Workspace-Id', 'workspace-a')
      .send({ confirmation: 'wrong name' });
    expect(rejected.status).toBe(400);
    expect(enqueueWorkspaceDeletion).not.toHaveBeenCalled();

    const accepted = await request(app)
      .delete('/api/v1/workspaces')
      .set('Authorization', authHeader)
      .set('X-Workspace-Id', 'workspace-a')
      .send({ confirmation: 'Workspace A' });

    expect(accepted.status).toBe(202);
    expect(accepted.body.data).toEqual({ status: 'queued' });
    expect(enqueueWorkspaceDeletion).toHaveBeenCalledWith('workspace-a');
    expect(db.workspace.delete).not.toHaveBeenCalled();
  });

  it('returns a workspace-scoped JSON export for the authenticated owner', async () => {
    db.membership.findFirst.mockResolvedValue({
      workspaceId: 'workspace-a',
      userId,
      role: 'OWNER',
      workspace: { id: 'workspace-a', name: 'Workspace A', isPersonal: false },
    });
    db.workspace.findUnique.mockResolvedValue({
      id: 'workspace-a',
      name: 'Workspace A',
      clients: [{ id: 'client-a', workspaceId: 'workspace-a', contactEmail: 'contact@a.example' }],
      secrets: [],
    });

    const response = await request(app)
      .get('/api/v1/workspaces/export')
      .set('Authorization', authHeader)
      .set('X-Workspace-Id', 'workspace-a');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body.data.id).toBe('workspace-a');
    expect(JSON.stringify(response.body.data)).not.toContain('workspace-b');
  });

  it('denies workspace export and deletion requests from a MEMBER', async () => {
    db.membership.findFirst.mockResolvedValue({
      workspaceId: 'workspace-a',
      userId,
      role: 'MEMBER',
      workspace: { id: 'workspace-a', name: 'Workspace A', isPersonal: false },
    });

    const exported = await request(app)
      .get('/api/v1/workspaces/export')
      .set('Authorization', authHeader)
      .set('X-Workspace-Id', 'workspace-a');
    const deleted = await request(app)
      .delete('/api/v1/workspaces')
      .set('Authorization', authHeader)
      .set('X-Workspace-Id', 'workspace-a')
      .send({ confirmation: 'Workspace A' });

    expect(exported.status).toBe(403);
    expect(deleted.status).toBe(403);
    expect(db.workspace.findUnique).not.toHaveBeenCalled();
    expect(enqueueWorkspaceDeletion).not.toHaveBeenCalled();
  });

  it('does not store or log client contact emails in notification delivery records', async () => {
    const recipient = 'private-contact@example.com';
    db.user.findUnique.mockResolvedValue({ id: userId, email: recipient });
    db.notification.create.mockImplementation(async ({ data }) => ({ id: 'delivery-1', ...data }));
    db.notification.update.mockImplementation(async ({ data }) => ({ id: 'delivery-1', ...data }));
    const registry = new ProviderRegistry();
    registry.register('EMAIL', { send: jest.fn().mockRejectedValue(new Error(`Delivery failed for ${recipient}`)) });
    const logSpy = jest.spyOn(logger, 'error');

    try {
      await dispatchStateChangeNotification({
        monitor: {
          id: 'monitor-a',
          workspaceId: 'workspace-a',
          userId,
          name: 'Monitor A',
          notificationChannelsConfigured: false,
        },
        transition: { from: 'UP', to: 'DOWN', timestamp: new Date('2026-12-13T12:00:00Z') },
        db,
        registry,
      });

      const logOutput = JSON.stringify(logSpy.mock.calls);
      const persistedOutput = JSON.stringify([
        db.notification.create.mock.calls,
        db.notification.update.mock.calls,
      ]);
      expect(logOutput).not.toContain(recipient);
      expect(persistedOutput).not.toContain(recipient);
      expect(persistedOutput).toContain('[REDACTED]');
    } finally {
      logSpy.mockRestore();
    }
  });
});
