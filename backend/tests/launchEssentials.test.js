'use strict';

const request = require('supertest');
const jwt = require('jsonwebtoken');
const express = require('express');
const createApp = require('../src/app');
const createMockDb = require('./helpers/mockDb');
const config = require('../src/config');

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

jest.mock('../src/lib/assertUrlSafe', () => ({
  assertUrlSafe: jest.fn().mockResolvedValue(undefined),
}));

const { getDb } = require('../src/lib/db');
const { getRedis } = require('../src/lib/redis');

const OWNER_ID = 'launch-owner';
const AUTH = `Bearer ${jwt.sign({ sub: OWNER_ID }, process.env.JWT_SECRET, { expiresIn: '15m' })}`;

describe('launch safety limits', () => {
  let db;
  let app;
  let originalLimits;

  beforeEach(() => {
    db = createMockDb();
    getDb.mockReturnValue(db);
    app = createApp();
    originalLimits = {
      MAX_CLIENTS_PER_WORKSPACE: config.MAX_CLIENTS_PER_WORKSPACE,
      MAX_MONITORS_PER_WORKSPACE: config.MAX_MONITORS_PER_WORKSPACE,
      MIN_MONITOR_INTERVAL_SECONDS: config.MIN_MONITOR_INTERVAL_SECONDS,
      MAX_MEMBERS_PER_WORKSPACE: config.MAX_MEMBERS_PER_WORKSPACE,
      WORKSPACE_REQUEST_LIMIT: config.WORKSPACE_REQUEST_LIMIT,
      PLATFORM_ADMIN_USER_IDS: config.PLATFORM_ADMIN_USER_IDS,
    };
  });

  afterEach(() => {
    Object.assign(config, originalLimits);
  });

  it('allows the client immediately below the cap and rejects at the cap', async () => {
    config.MAX_CLIENTS_PER_WORKSPACE = 1;
    db.client.count.mockResolvedValueOnce(0).mockResolvedValueOnce(1);

    const allowed = await request(app)
      .post('/api/clients')
      .set('Authorization', AUTH)
      .send({ name: 'Acme' });
    const rejected = await request(app)
      .post('/api/clients')
      .set('Authorization', AUTH)
      .send({ name: 'Contoso' });

    expect(allowed.status).toBe(201);
    expect(rejected.status).toBe(409);
    expect(rejected.body.error.code).toBe('MAX_CLIENTS_REACHED');
    expect(db.client.create).toHaveBeenCalledTimes(1);
  });

  it('allows the monitor at the configured minimum interval and rejects one second below', async () => {
    config.MIN_MONITOR_INTERVAL_SECONDS = 45;
    db.client.findFirst.mockResolvedValue({ id: 'client-1' });
    db.monitor.count.mockResolvedValue(0);
    db.monitor.create.mockImplementation(async ({ data }) => ({ id: 'monitor-1', ...data }));
    const payload = {
      name: 'API',
      url: 'https://example.com/health',
      clientId: 'client-1',
      timeoutSeconds: 10,
    };

    const allowed = await request(app)
      .post('/api/v1/monitors')
      .set('Authorization', AUTH)
      .send({ ...payload, intervalSeconds: 45 });
    const rejected = await request(app)
      .post('/api/v1/monitors')
      .set('Authorization', AUTH)
      .send({ ...payload, intervalSeconds: 44 });

    expect(allowed.status).toBe(201);
    expect(rejected.status).toBe(400);
    expect(rejected.body.error.code).toBe('MONITOR_INTERVAL_BELOW_MINIMUM');
    expect(db.monitor.create).toHaveBeenCalledTimes(1);
  });

  it('rejects monitor creation when workspace monitor count equals its cap', async () => {
    config.MAX_MONITORS_PER_WORKSPACE = 1;
    db.monitor.count.mockResolvedValueOnce(0).mockResolvedValueOnce(0).mockResolvedValueOnce(1);
    db.client.findFirst.mockResolvedValue({ id: 'client-1' });
    db.monitor.create.mockImplementation(async ({ data }) => ({ id: 'monitor-1', ...data }));
    const monitorPayload = {
      name: 'API',
      url: 'https://example.com/health',
      clientId: 'client-1',
      intervalSeconds: 60,
    };

    const allowed = await request(app)
      .post('/api/v1/monitors')
      .set('Authorization', AUTH)
      .send(monitorPayload);
    const rejected = await request(app)
      .post('/api/v1/monitors')
      .set('Authorization', AUTH)
      .send(monitorPayload);

    expect(allowed.status).toBe(201);
    expect(rejected.status).toBe(409);
    expect(rejected.body.error.code).toBe('MAX_MONITORS_REACHED');
    expect(db.monitor.create).toHaveBeenCalledTimes(1);
  });

  it('allows an invitation immediately below the member cap and rejects at the cap', async () => {
    config.MAX_MEMBERS_PER_WORKSPACE = 1;
    db.membership.count.mockResolvedValueOnce(0).mockResolvedValueOnce(1);
    db.workspaceInvitation.create.mockResolvedValue({
      id: 'invitation-1',
      email: 'new-member@example.com',
      expiresAt: new Date(Date.now() + 60_000),
    });

    const allowed = await request(app)
      .post('/api/v1/workspaces/invitations')
      .set('Authorization', AUTH)
      .send({ email: 'new-member@example.com' });
    const rejected = await request(app)
      .post('/api/v1/workspaces/invitations')
      .set('Authorization', AUTH)
      .send({ email: 'another-member@example.com' });

    expect(allowed.status).toBe(201);
    expect(rejected.status).toBe(409);
    expect(rejected.body.error.code).toBe('MAX_WORKSPACE_MEMBERS_REACHED');
    expect(db.workspaceInvitation.create).toHaveBeenCalledTimes(1);
  });

  it('rejects invitation acceptance at the member-count boundary', async () => {
    const { createInvitationToken, hashInvitationToken } = require('../src/workspaces/invitations');
    const invitationToken = createInvitationToken();
    db.workspaceInvitation.findUnique.mockResolvedValue({
      id: 'invitation-1',
      workspaceId: 'workspace-test',
      email: 'new-member@example.com',
      tokenHash: hashInvitationToken(invitationToken),
      expiresAt: new Date(Date.now() + 60_000),
      acceptedAt: null,
    });
    db.user.findUnique.mockResolvedValue({ id: 'new-member', email: 'new-member@example.com' });
    db.workspaceInvitation.updateMany.mockResolvedValue({ count: 1 });
    config.MAX_MEMBERS_PER_WORKSPACE = 1;
    db.membership.count.mockResolvedValue(1);

    const response = await request(app)
      .post('/api/v1/workspaces/invitations/accept')
      .set('Authorization', `Bearer ${jwt.sign({ sub: 'new-member' }, process.env.JWT_SECRET, { expiresIn: '15m' })}`)
      .send({ token: invitationToken });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('MAX_WORKSPACE_MEMBERS_REACHED');
    expect(db.membership.create).not.toHaveBeenCalled();
  });

  it('returns a workspace-specific rate-limit error on the first request above the cap', async () => {
    const { createRedisRateLimiter } = require('../src/middleware/rateLimiter');
    const appWithLimiter = express();
    const redis = { eval: jest.fn().mockResolvedValueOnce([1, 60_000]).mockResolvedValueOnce([2, 60_000]) };
    getRedis.mockReturnValue(redis);
    appWithLimiter.get('/limited', createRedisRateLimiter({
      keyPrefix: 'workspace',
      windowMs: 60_000,
      max: 1,
      errorCode: 'WORKSPACE_REQUEST_LIMIT_EXCEEDED',
      keyGenerator: (req) => req.workspaceId,
    }), (_req, res) => res.sendStatus(204));

    const first = await request(appWithLimiter).get('/limited');
    const second = await request(appWithLimiter).get('/limited');

    expect(first.status).toBe(204);
    expect(second.status).toBe(429);
    expect(second.body.error.code).toBe('WORKSPACE_REQUEST_LIMIT_EXCEEDED');
  });

  it('applies the environment-configured workspace request cap to real workspace routes', async () => {
    const originalEnvironment = config.NODE_ENV;
    config.NODE_ENV = 'development';
    config.WORKSPACE_REQUEST_LIMIT = 1;
    const redisCounts = new Map();
    getRedis.mockReturnValue({
      get: jest.fn().mockResolvedValue(null),
      eval: jest.fn(async (_script, _keyCount, key) => {
        const nextCount = (redisCounts.get(key) || 0) + 1;
        redisCounts.set(key, nextCount);
        return [nextCount, 60_000];
      }),
    });

    try {
      const first = await request(app).get('/api/clients').set('Authorization', AUTH);
      const second = await request(app).get('/api/clients').set('Authorization', AUTH);

      expect(first.status).toBe(200);
      expect(second.status).toBe(429);
      expect(second.body.error.code).toBe('WORKSPACE_REQUEST_LIMIT_EXCEEDED');
    } finally {
      config.NODE_ENV = originalEnvironment;
    }
  });
});

describe('onboarding checklist state', () => {
  it('loads completion from scoped database records and persists report preview state', async () => {
    const db = createMockDb();
    getDb.mockReturnValue(db);
    db.client.count.mockResolvedValue(1);
    db.monitor.count.mockResolvedValue(1);
    db.notificationChannelEndpoint.count.mockResolvedValue(1);
    db.statusPage.count.mockResolvedValue(1);
    db.onboardingProgress.findUnique.mockResolvedValue({ reportPreviewedAt: null });
    const app = createApp();

    const response = await request(app)
      .get('/api/v1/onboarding')
      .set('Authorization', AUTH);
    const previewResponse = await request(app)
      .post('/api/v1/onboarding/report-previewed')
      .set('Authorization', AUTH);

    expect(response.status).toBe(200);
    expect(response.body.data.items.map((item) => item.completed)).toEqual([
      true, true, true, true, false,
    ]);
    expect(previewResponse.status).toBe(204);
    expect(db.onboardingProgress.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { workspaceId: `personal_${OWNER_ID}` },
      create: expect.objectContaining({ reportPreviewedAt: expect.any(Date) }),
    }));
  });

  it.each([
    ['new workspace', [0, 0, 0, 0, false], [false, false, false, false, false]],
    ['client only', [1, 0, 0, 0, false], [true, false, false, false, false]],
    ['monitor added', [1, 1, 0, 0, false], [true, true, false, false, false]],
    ['channel connected', [1, 1, 1, 0, false], [true, true, true, false, false]],
    ['channel without a client', [0, 0, 1, 0, false], [false, false, true, false, false]],
    ['published page without a monitor', [0, 0, 0, 1, false], [false, false, false, true, false]],
    ['page published', [1, 1, 1, 1, false], [true, true, true, true, false]],
    ['report previewed', [1, 1, 1, 1, true], [true, true, true, true, true]],
    ['report previewed alone', [0, 0, 0, 0, true], [false, false, false, false, true]],
  ])('computes checklist completion for %s', (_label, counts, expected) => {
    const { buildOnboardingChecklist } = require('../src/onboarding/onboardingService');
    const checklist = buildOnboardingChecklist({
      clientCount: counts[0],
      monitorCount: counts[1],
      notificationChannelCount: counts[2],
      publishedStatusPageCount: counts[3],
      reportPreviewed: counts[4],
    });

    expect(checklist.map((item) => item.completed)).toEqual(expected);
  });
});

describe('feedback endpoint', () => {
  let db;
  let app;

  beforeEach(() => {
    db = createMockDb();
    getDb.mockReturnValue(db);
    app = createApp();
  });

  it('accepts 1000 characters and rejects 1001 characters', async () => {
    db.feedback.create.mockImplementation(async ({ data }) => ({ id: 'feedback-1', ...data }));

    const allowed = await request(app)
      .post('/api/v1/feedback')
      .set('Authorization', AUTH)
      .send({ message: 'x'.repeat(1000) });
    const rejected = await request(app)
      .post('/api/v1/feedback')
      .set('Authorization', AUTH)
      .send({ message: 'x'.repeat(1001) });

    expect(allowed.status).toBe(201);
    expect(rejected.status).toBe(400);
    expect(rejected.body.error.code).toBe('VALIDATION_ERROR');
    expect(db.feedback.create).toHaveBeenCalledTimes(1);
  });

  it('rejects blank feedback', async () => {
    const response = await request(app)
      .post('/api/v1/feedback')
      .set('Authorization', AUTH)
      .send({ message: '   ' });

    expect(response.status).toBe(400);
    expect(db.feedback.create).not.toHaveBeenCalled();
  });

  it('rate limits feedback submissions by user', async () => {
    const redisCounts = new Map();
    const redis = {
      get: jest.fn().mockResolvedValue(null),
      eval: jest.fn(async (_script, _keyCount, key) => {
        const nextCount = (redisCounts.get(key) || 0) + 1;
        redisCounts.set(key, nextCount);
        return [nextCount, 60 * 60 * 1000];
      }),
    };
    const originalEnvironment = config.NODE_ENV;
    config.NODE_ENV = 'development';
    getRedis.mockReturnValue(redis);

    try {
      const responses = [];
      for (let index = 0; index < 6; index += 1) {
        responses.push(await request(app)
          .post('/api/v1/feedback')
          .set('Authorization', AUTH)
          .send({ message: 'Feature request' }));
      }

      expect(responses.map((response) => [response.status, response.body.error?.code]))
        .toEqual([[201, undefined], [201, undefined], [201, undefined], [201, undefined], [201, undefined], [429, 'FEEDBACK_RATE_LIMIT_EXCEEDED']]);
      expect(responses[5].status).toBe(429);
      expect(responses[5].body.error.code).toBe('FEEDBACK_RATE_LIMIT_EXCEEDED');
      expect(db.feedback.create).toHaveBeenCalledTimes(5);
    } finally {
      config.NODE_ENV = originalEnvironment;
    }
  });
});

describe('platform administration', () => {
  it('does not grant platform access to a workspace OWNER', async () => {
    config.PLATFORM_ADMIN_USER_IDS = [];
    getDb.mockReturnValue(createMockDb());
    const response = await request(createApp())
      .get('/api/v1/admin/metrics')
      .set('Authorization', AUTH);

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
  });

  it('does not let a workspace OWNER run the platform metrics script', async () => {
    config.PLATFORM_ADMIN_USER_IDS = [];
    const { runPlatformMetrics } = require('../src/scripts/platformMetrics');
    const db = { user: { count: jest.fn() } };

    await expect(runPlatformMetrics({
      adminUserId: OWNER_ID,
      db,
      output: { write: jest.fn() },
    })).rejects.toThrow('PLATFORM_ADMIN_USER_ID is not authorized');
    expect(db.user.count).not.toHaveBeenCalled();
  });

  it('prints the metrics as JSON when run by an allowlisted platform admin', async () => {
    config.PLATFORM_ADMIN_USER_IDS = ['platform-admin-id'];
    const { runPlatformMetrics } = require('../src/scripts/platformMetrics');
    const db = createMockDb();
    db.user.count.mockResolvedValue(1);
    db.monitor.groupBy.mockResolvedValue([]);
    db.checkResult.groupBy.mockResolvedValue([]);
    const output = { write: jest.fn() };

    await runPlatformMetrics({ adminUserId: 'platform-admin-id', db, output });

    expect(JSON.parse(output.write.mock.calls[0][0])).toEqual(expect.objectContaining({
      signups: 1,
      workspacesWithMonitors: 0,
      activeWorkspacesLast7Days: 0,
      checksPerWorkspace: [],
    }));
  });

  it('serves metrics to an explicitly allowlisted platform admin without workspace membership', async () => {
    config.PLATFORM_ADMIN_USER_IDS = ['platform-admin-id'];
    const db = createMockDb();
    db.user.count.mockResolvedValue(4);
    db.monitor.groupBy.mockResolvedValue([{ workspaceId: 'workspace-1', _count: { _all: 1 } }]);
    db.checkResult.groupBy.mockResolvedValue([]);
    getDb.mockReturnValue(db);
    const adminToken = jwt.sign(
      { sub: 'platform-admin-id' },
      process.env.JWT_SECRET,
      { expiresIn: '15m' },
    );

    const response = await request(createApp())
      .get('/api/v1/admin/metrics')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(response.status).toBe(200);
    expect(response.body.data.signups).toBe(4);
  });

  it('aggregates signups, monitored workspaces, recent activity and seeded check totals', async () => {
    const { getPlatformMetrics } = require('../src/admin/platformMetrics');
    const seededDb = {
      user: { count: jest.fn().mockResolvedValue(3) },
      monitor: {
        groupBy: jest.fn().mockResolvedValue([
          { workspaceId: 'workspace-a', _count: { _all: 2 } },
          { workspaceId: 'workspace-b', _count: { _all: 1 } },
        ]),
      },
      checkResult: {
        groupBy: jest.fn().mockResolvedValue([
          { workspaceId: 'workspace-a', _count: { _all: 7 } },
          { workspaceId: 'workspace-c', _count: { _all: 2 } },
        ]),
      },
    };

    const metrics = await getPlatformMetrics(seededDb, new Date('2026-12-13T00:00:00.000Z'));

    expect(metrics).toEqual({
      signups: 3,
      workspacesWithMonitors: 2,
      activeWorkspacesLast7Days: 2,
      checksPerWorkspace: [
        { workspaceId: 'workspace-a', checks: 7 },
        { workspaceId: 'workspace-c', checks: 2 },
      ],
    });
    expect(seededDb.checkResult.groupBy).toHaveBeenCalledTimes(2);
    const recentQuery = seededDb.checkResult.groupBy.mock.calls
      .find(([query]) => query.where)?.[0];
    expect(recentQuery.where.checkedAt.gte)
      .toEqual(new Date('2026-12-06T00:00:00.000Z'));
  });
});
