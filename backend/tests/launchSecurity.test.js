'use strict';

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { Readable } = require('stream');

jest.mock('../src/lib/db', () => ({
  getDb: jest.fn(),
  disconnectDb: jest.fn(),
}));

jest.mock('../src/lib/redis', () => ({
  getRedis: jest.fn(() => ({
    get: jest.fn().mockResolvedValue(null),
    setex: jest.fn().mockResolvedValue('OK'),
    del: jest.fn().mockResolvedValue(1),
  })),
  disconnectRedis: jest.fn(),
  pingRedis: jest.fn().mockResolvedValue(true),
  getRedisConnectionOptions: jest.fn(() => ({ host: 'localhost', port: 6379 })),
}));

const { getDb } = require('../src/lib/db');
const createApp = require('../src/app');
const createMockDb = require('./helpers/mockDb');
const {
  createLoginExpressRateLimiter,
  createMonitorCreateExpressRateLimiter,
} = require('../src/middleware/rateLimiter');
const { validateUrlSsrf } = require('../src/lib/ssrf');
const { safeFetch } = require('../src/net/safeFetch');

const USER_A = 'user-sec-a';
const WS_A = 'ws-sec-a';
const TOKEN_A = `Bearer ${jwt.sign({ sub: USER_A, email: 'a@example.com' }, process.env.JWT_SECRET, { expiresIn: '15m' })}`;

describe('Pre-launch security checks', () => {
  let mockDb;
  let app;

  beforeEach(() => {
    mockDb = createMockDb();
    mockDb.membership.findFirst.mockResolvedValue({
      workspaceId: WS_A,
      userId: USER_A,
      role: 'OWNER',
      workspace: { id: WS_A, name: 'Workspace A', isPersonal: true },
    });
    getDb.mockReturnValue(mockDb);
    app = createApp();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('scopes monitor, client, report, and incident reads strictly to the caller workspace', async () => {
    mockDb.monitor.findFirst.mockResolvedValue(null);
    mockDb.client.findFirst.mockResolvedValue(null);
    mockDb.incident.findFirst.mockResolvedValue(null);

    const [monRes, cliRes, repRes, incRes] = await Promise.all([
      request(app).get('/api/v1/monitors/other-ws-mon').set('Authorization', TOKEN_A),
      request(app).get('/api/clients/other-ws-client').set('Authorization', TOKEN_A),
      request(app).get('/api/reports/clients/other-ws-client').set('Authorization', TOKEN_A),
      request(app).get('/api/v1/incidents/other-ws-inc').set('Authorization', TOKEN_A),
    ]);

    expect(monRes.status).toBe(404);
    expect(cliRes.status).toBe(404);
    expect(repRes.status).toBe(404);
    expect(incRes.status).toBe(404);

    expect(mockDb.monitor.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'other-ws-mon', workspaceId: WS_A }),
    }));
    expect(mockDb.client.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'other-ws-client', workspaceId: WS_A }),
    }));
    expect(mockDb.incident.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'other-ws-inc', workspaceId: WS_A }),
    }));
  });

  it('exposes only the published client public data on public status pages', async () => {
    mockDb.statusPage.findFirst.mockResolvedValue({
      title: 'Client Alpha Status',
      accentColor: '#1b6b63',
      client: {
        maintenanceWindows: [],
        monitors: [{
          id: 'm1',
          name: 'Website',
          url: 'https://secret-internal-path.example.com/health?key=abc',
          workspaceId: 'ws-secret',
          userId: 'user-secret',
          status: 'UP',
          maintenanceWindows: [],
          checkResults: [{ success: true, checkedAt: new Date() }],
          incidents: [],
        }],
      },
    });

    const res = await request(app).get('/api/public/status/client-alpha');
    expect(res.status).toBe(200);
    expect(mockDb.statusPage.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { slug: 'client-alpha', published: true },
    }));
    const serialized = JSON.stringify(res.body);
    expect(serialized).toContain('Client Alpha Status');
    expect(serialized).toContain('Website');
    expect(serialized).not.toContain('secret-internal-path');
    expect(serialized).not.toContain('ws-secret');
    expect(serialized).not.toContain('user-secret');
  });

  it('enforces express-rate-limit on login and monitor creation', async () => {
    const miniApp = express();
    miniApp.use(express.json());
    miniApp.post('/login', createLoginExpressRateLimiter({ max: 2, skip: () => false }), (_req, res) => (
      res.json({ ok: true })
    ));
    miniApp.post('/monitors', createMonitorCreateExpressRateLimiter({
      max: 2,
      skip: () => false,
      keyGenerator: () => 'ws-limit-test',
    }), (_req, res) => res.status(201).json({ ok: true }));

    expect((await request(miniApp).post('/login')).status).toBe(200);
    expect((await request(miniApp).post('/login')).status).toBe(200);
    const blockedLogin = await request(miniApp).post('/login');
    expect(blockedLogin.status).toBe(429);
    expect(blockedLogin.body.error.code).toBe('RATE_LIMIT_EXCEEDED');

    expect((await request(miniApp).post('/monitors')).status).toBe(201);
    expect((await request(miniApp).post('/monitors')).status).toBe(201);
    const blockedMonitor = await request(miniApp).post('/monitors');
    expect(blockedMonitor.status).toBe(429);
    expect(blockedMonitor.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });

  it('blocks localhost, private, link-local, expanded IPv4-mapped IPv6, DNS, and redirects', async () => {
    const blockedUrls = [
      'http://127.0.0.1/',
      'http://localhost/',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::ffff:7f00:1]/',
      'http://[0:0:0:0:0:ffff:7f00:1]/',
      'http://[fe80::1]/',
    ];
    for (const url of blockedUrls) {
      const result = await validateUrlSsrf(url);
      expect(result.safe).toBe(false);
    }

    const dnsRebindResult = await validateUrlSsrf('https://evil.example.org/health', {
      resolve4: async () => ['169.254.169.254'],
      resolve6: async () => [],
    });
    expect(dnsRebindResult.safe).toBe(false);

    // Redirect hop pointing to private/metadata IP is blocked by safeFetch
    const _request = jest.fn().mockResolvedValueOnce({
      statusCode: 302,
      headers: { location: 'http://169.254.169.254/latest/meta-data/' },
      body: Readable.from([]),
    });
    await expect(safeFetch('https://public.example.org/redirect', {
      resolve: async () => [{ address: '93.184.216.34', family: 4 }],
      _request,
    })).rejects.toMatchObject({ code: 'BLOCKED_ADDRESS' });
  });
});
