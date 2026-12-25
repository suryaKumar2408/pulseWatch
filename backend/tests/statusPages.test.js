'use strict';

const request = require('supertest');
const jwt = require('jsonwebtoken');
const createApp = require('../src/app');
const createMockDb = require('./helpers/mockDb');
const {
  createStatusPageSchema,
  RESERVED_STATUS_PAGE_SLUGS,
} = require('../src/lib/validators/statusPage');
const { buildDailyUptime, toPublicStatusPage } = require('../src/statusPages/statusPageService');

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

const { getDb } = require('../src/lib/db');
const { getRedis } = require('../src/lib/redis');

const USER_ID = 'status-page-user';
const WORKSPACE_ID = `personal_${USER_ID}`;
const AUTH_HEADER = `Bearer ${jwt.sign({ sub: USER_ID }, process.env.JWT_SECRET, { expiresIn: '15m' })}`;
const NOW = new Date('2026-12-13T12:00:00.000Z');

describe('status page validation and uptime', () => {
  it('accepts only valid, unreserved public slugs', () => {
    const makeInput = (slug) => ({ slug, title: 'Status', accentColor: '#12aBcF' });

    expect(createStatusPageSchema.safeParse(makeInput('a-1')).success).toBe(true);
    expect(createStatusPageSchema.safeParse(makeInput('x'.repeat(40))).success).toBe(true);
    for (const slug of ['ab', 'AcmE', 'has_underscore', 'x'.repeat(41)]) {
      expect(createStatusPageSchema.safeParse(makeInput(slug)).success).toBe(false);
    }
    for (const slug of RESERVED_STATUS_PAGE_SLUGS) {
      expect(createStatusPageSchema.safeParse(makeInput(slug)).success).toBe(false);
    }
    expect(createStatusPageSchema.safeParse({ ...makeInput('acme'), accentColor: 'red' }).success).toBe(false);
    expect(createStatusPageSchema.safeParse({ ...makeInput('acme'), html: '<b>unsafe</b>' }).success).toBe(false);
  });

  it('returns 90 UTC daily points with null for no data and measured partial-day uptime', () => {
    const daily = buildDailyUptime([
      { success: true, checkedAt: new Date('2026-12-13T00:15:00.000Z') },
      { success: false, checkedAt: new Date('2026-12-13T03:15:00.000Z') },
    ], NOW);

    expect(daily).toHaveLength(90);
    expect(daily[0]).toEqual({ date: '2026-09-15', uptimePercentage: null });
    expect(daily[88]).toEqual({ date: '2026-12-12', uptimePercentage: null });
    expect(daily[89]).toEqual({ date: '2026-12-13', uptimePercentage: 50 });
    expect(buildDailyUptime([], NOW)[89]).toEqual({
      date: '2026-12-13',
      uptimePercentage: null,
    });
  });

  it('shows active maintenance publicly and excludes its check results from daily uptime', () => {
    const maintenanceWindow = {
      startAt: new Date('2026-12-13T00:00:00.000Z'),
      endAt: new Date('2026-12-13T06:00:00.000Z'),
      timezone: 'Asia/Kolkata',
      reason: 'Planned database upgrade',
    };
    const activeWindow = {
      startAt: new Date('2026-12-13T11:00:00.000Z'),
      endAt: new Date('2026-12-13T13:00:00.000Z'),
      timezone: 'Asia/Kolkata',
      reason: 'Planned database upgrade',
    };
    const page = toPublicStatusPage({
      title: 'Acme status',
      accentColor: '#12abcf',
      client: {
        maintenanceWindows: [maintenanceWindow, activeWindow],
        monitors: [{
          id: 'monitor-1',
          name: 'Checkout',
          status: 'DOWN',
          maintenanceWindows: [],
          checkResults: [
            { success: false, checkedAt: new Date('2026-12-13T01:00:00.000Z') },
            { success: true, checkedAt: new Date('2026-12-13T07:00:00.000Z') },
          ],
          incidents: [],
        }],
      },
    }, NOW);

    expect(page.overallStatus).toBe('MAINTENANCE');
    expect(page.monitors[0].status).toBe('MAINTENANCE');
    expect(page.monitors[0].maintenance).toEqual(expect.objectContaining({
      active: true,
      reason: 'Planned database upgrade',
    }));
    expect(page.monitors[0].dailyUptime[89].uptimePercentage).toBe(100);
  });
});

describe('/api/clients/:id/status-page', () => {
  let app;
  let db;

  beforeEach(() => {
    db = createMockDb();
    getDb.mockReturnValue(db);
    getRedis.mockReturnValue({ del: jest.fn().mockResolvedValue(1) });
    app = createApp();
  });

  function asUser(method, path) {
    return request(app)[method](path).set('Authorization', AUTH_HEADER);
  }

  it('checks status page slug availability without exposing the matching page', async () => {
    const clientId = 'client-status';
    db.client.findFirst.mockResolvedValue({ id: clientId, workspaceId: WORKSPACE_ID });
    db.statusPage.findFirst
      .mockResolvedValueOnce({
        id: 'page-1',
        clientId,
        workspaceId: WORKSPACE_ID,
      })
      .mockResolvedValueOnce({
        id: 'page-2',
        clientId: 'another-client',
        workspaceId: WORKSPACE_ID,
      })
      .mockResolvedValueOnce(null);

    const existing = await asUser('get', `/api/clients/${clientId}/status-page/slug-availability?slug=acme-status`);
    const taken = await asUser('get', `/api/clients/${clientId}/status-page/slug-availability?slug=taken-status`);
    const free = await asUser('get', `/api/clients/${clientId}/status-page/slug-availability?slug=free-status`);

    expect(existing.status).toBe(200);
    expect(existing.body.data).toEqual({ available: true });
    expect(taken.body.data).toEqual({ available: false });
    expect(free.body.data).toEqual({ available: true });
    expect(db.statusPage.findFirst).toHaveBeenNthCalledWith(1, {
      where: { slug: 'acme-status' },
      select: { clientId: true },
    });
  });

  it('creates only one page per client and scopes cross-workspace access', async () => {
    const clientId = 'client-status';
    const body = {
      slug: 'acme-status',
      title: 'Acme status',
      accentColor: '#12abcf',
      supportEmail: 'support@example.com',
      published: true,
    };
    db.client.findFirst.mockResolvedValue({ id: clientId, workspaceId: WORKSPACE_ID });
    db.statusPage.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: 'page-1',
      clientId,
      workspaceId: WORKSPACE_ID,
      ...body,
    });
    db.statusPage.create.mockImplementation(async ({ data }) => ({ id: 'page-1', ...data }));

    const created = await asUser('post', `/api/clients/${clientId}/status-page`).send(body);
    const duplicate = await asUser('post', `/api/clients/${clientId}/status-page`).send(body);
    db.client.findFirst.mockResolvedValueOnce(null);
    const foreign = await asUser('get', `/api/clients/${clientId}/status-page`);

    expect(created.status).toBe(201);
    expect(duplicate.status).toBe(409);
    expect(foreign.status).toBe(404);
    expect(db.statusPage.create).toHaveBeenCalledTimes(1);
    expect(db.client.findFirst.mock.calls.at(-1)[0].where).toEqual({
      id: clientId,
      workspaceId: WORKSPACE_ID,
    });
  });

  it('persists published=true on PATCH and serves GET with Cache-Control: no-store', async () => {
    const clientId = 'client-status';
    let row = {
      id: 'page-1',
      clientId,
      workspaceId: WORKSPACE_ID,
      slug: 'acme-status',
      title: 'Acme status',
      accentColor: '#00717A',
      supportEmail: null,
      published: false,
    };
    db.client.findFirst.mockResolvedValue({ id: clientId, workspaceId: WORKSPACE_ID });
    db.statusPage.findFirst.mockImplementation(async () => ({ ...row }));
    db.statusPage.update.mockImplementation(async ({ data }) => {
      row = { ...row, ...data };
      return { ...row };
    });

    const patch = await asUser('patch', `/api/clients/${clientId}/status-page`).send({
      slug: 'acme-status',
      title: 'Acme Live',
      accentColor: '#00717A',
      supportEmail: 'OPS@ACME.TEST',
      published: true,
    });
    const reloaded = await asUser('get', `/api/clients/${clientId}/status-page`);

    expect(patch.status).toBe(200);
    expect(patch.body.data).toMatchObject({
      title: 'Acme Live',
      supportEmail: 'ops@acme.test',
      published: true,
    });
    expect(reloaded.status).toBe(200);
    expect(reloaded.headers['cache-control']).toBe('no-store');
    expect(reloaded.body.data).toMatchObject({
      title: 'Acme Live',
      supportEmail: 'ops@acme.test',
      published: true,
    });
  });
});

describe('GET /api/public/status/:slug', () => {
  let app;
  let db;
  let redis;

  beforeEach(() => {
    db = createMockDb();
    getDb.mockReturnValue(db);
    redis = {
      get: jest.fn().mockResolvedValue(null),
      setex: jest.fn().mockResolvedValue('OK'),
    };
    getRedis.mockReturnValue(redis);
    app = createApp();
  });

  it('returns the exact public payload whitelist as a stable snapshot', async () => {
    db.statusPage.findFirst.mockResolvedValue({
      slug: 'acme-status',
      title: 'Acme status',
      accentColor: '#12abcf',
      published: true,
      supportEmail: 'private@example.com',
      workspaceId: 'private-workspace',
      client: {
        monitors: [{
          id: 'monitor-private-id',
          name: 'Checkout',
          url: 'https://private.example/path',
          status: 'UP',
          workspaceId: 'private-workspace',
          checkResults: [
            { success: true, checkedAt: NOW },
            { success: false, checkedAt: new Date('2026-12-13T01:00:00.000Z') },
          ],
          incidents: [{
            id: 'private-incident-id',
            cause: 'private cause',
            errorCode: 'PRIVATE',
            status: 'RESOLVED',
            startedAt: new Date('2026-12-01T10:00:00.000Z'),
            resolvedAt: new Date('2026-12-01T10:30:00.000Z'),
          }],
        }],
      },
    });

    const response = await request(app).get('/api/public/status/acme-status');

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchSnapshot();
    expect(redis.setex).toHaveBeenCalledWith(
      'public-status:acme-status',
      30,
      JSON.stringify(response.body.data),
    );
    expect(db.statusPage.findFirst.mock.calls[0][0].where).toEqual({
      slug: 'acme-status',
      published: true,
    });
  });

  it('serves a cached page without querying the database', async () => {
    const cached = { title: 'Cached', accentColor: '#ffffff' };
    redis.get.mockResolvedValue(JSON.stringify(cached));

    const response = await request(app).get('/api/public/status/cached');

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual(cached);
    expect(db.statusPage.findFirst).not.toHaveBeenCalled();
  });

  it('does not expose unpublished pages', async () => {
    db.statusPage.findFirst.mockResolvedValue(null);

    const response = await request(app).get('/api/public/status/unpublished');

    expect(response.status).toBe(404);
    expect(redis.setex).not.toHaveBeenCalled();
  });
});
