'use strict';

const request = require('supertest');
const jwt = require('jsonwebtoken');
const createApp = require('../src/app');
const createMockDb = require('./helpers/mockDb');
const { validateRules } = require('../src/rules/evaluateRules');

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

jest.mock('../src/lib/ssrf', () => ({
  validateUrlSsrf: jest.fn().mockResolvedValue({ safe: true }),
}));

const { getDb } = require('../src/lib/db');
const { validateUrlSsrf } = require('../src/lib/ssrf');

const USER_ID = 'client-user';
const WORKSPACE_ID = `personal_${USER_ID}`;
const AUTH_HEADER = `Bearer ${jwt.sign({ sub: USER_ID }, process.env.JWT_SECRET, { expiresIn: '15m' })}`;
const CLIENT = {
  id: 'client-1',
  workspaceId: WORKSPACE_ID,
  name: 'Acme',
  contactEmail: 'ops@example.com',
  notes: 'Production account',
};

describe('/api/clients', () => {
  let app;
  let db;

  beforeEach(() => {
    db = createMockDb();
    getDb.mockReturnValue(db);
    validateUrlSsrf.mockResolvedValue({ safe: true });
    app = createApp();
  });

  function asUser(method, path) {
    return request(app)[method](path).set('Authorization', AUTH_HEADER);
  }

  it('creates, reads, updates, and deletes a workspace client', async () => {
    db.client.create.mockImplementation(async ({ data }) => ({ id: CLIENT.id, ...data }));
    db.client.findFirst.mockResolvedValue(CLIENT);
    db.client.update.mockImplementation(async ({ data }) => ({ ...CLIENT, ...data }));

    const created = await asUser('post', '/api/clients').send({
      name: CLIENT.name,
      contactEmail: CLIENT.contactEmail,
      notes: CLIENT.notes,
    });
    const read = await asUser('get', `/api/clients/${CLIENT.id}`);
    const updated = await asUser('patch', `/api/clients/${CLIENT.id}`).send({ notes: 'Updated' });
    const deleted = await asUser('delete', `/api/clients/${CLIENT.id}`);

    expect(created.status).toBe(201);
    expect(db.client.create.mock.calls[0][0].data).toEqual(expect.objectContaining({
      name: CLIENT.name,
      contactEmail: CLIENT.contactEmail,
      notes: CLIENT.notes,
    }));
    expect(read.status).toBe(200);
    expect(updated.body.data.notes).toBe('Updated');
    expect(deleted.status).toBe(204);
  });

  it('refuses to delete a client that still has monitors unless asked to delete them too', async () => {
    db.client.findFirst.mockResolvedValue(CLIENT);
    db.monitor.count.mockResolvedValue(2);

    const response = await asUser('delete', `/api/clients/${CLIENT.id}`);

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('CLIENT_HAS_MONITORS');
    expect(db.monitor.deleteMany).not.toHaveBeenCalled();
    expect(db.client.delete).not.toHaveBeenCalled();
  });

  it('deletes a client together with its monitors when deleteMonitors is true', async () => {
    db.client.findFirst.mockResolvedValue(CLIENT);
    db.monitor.count.mockResolvedValue(2);

    const response = await asUser('delete', `/api/clients/${CLIENT.id}?deleteMonitors=true`);

    expect(response.status).toBe(204);
    expect(db.monitor.deleteMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ clientId: CLIENT.id }),
    });
    expect(db.client.delete).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: CLIENT.id }),
    });
    const deleteOrder = db.monitor.deleteMany.mock.invocationCallOrder[0];
    expect(deleteOrder).toBeLessThan(db.client.delete.mock.invocationCallOrder[0]);
  });

  it('rejects unknown delete options', async () => {
    db.client.findFirst.mockResolvedValue(CLIENT);

    const response = await asUser('delete', `/api/clients/${CLIENT.id}?everything=true`);

    expect(response.status).toBe(400);
    expect(db.client.delete).not.toHaveBeenCalled();
  });

  it('returns 404 for clients outside the selected workspace', async () => {
    db.membership.findFirst.mockResolvedValue(null);
    const workspaceResponse = await asUser('get', '/api/clients')
      .set('X-Workspace-Id', 'workspace-not-member');
    expect(workspaceResponse.status).toBe(404);

    db.client.findFirst.mockResolvedValue(null);
    const clientResponse = await asUser('get', `/api/clients/${CLIENT.id}`);
    expect(clientResponse.status).toBe(404);
    expect(db.client.update).not.toHaveBeenCalled();
  });

  it.each([
    ['website_is_up', {}, [{ type: 'status_code_in', value: [200] }]],
    ['website_contains_keyword', { keyword: 'PulseWatch' }, [{ type: 'body_contains', value: 'PulseWatch' }]],
    ['api_returns_field', { path: 'data.status', expectedValue: 'ok' }, [{ type: 'json_path_equals', path: 'data.status', value: 'ok' }]],
    ['ssl_expiring', {}, []],
    ['slow_response', { milliseconds: 800 }, [{ type: 'latency_under', value: 800 }]],
  ])('quick-add preset %s builds rules accepted by existing validation', async (preset, options, expectedRules) => {
    db.client.findFirst.mockResolvedValue(CLIENT);
    db.monitor.create.mockImplementation(async ({ data }) => ({ id: 'monitor-1', ...data }));

    const response = await asUser('post', `/api/clients/${CLIENT.id}/monitors/quick-add`).send({
      preset,
      url: preset === 'ssl_expiring' ? 'https://example.com' : 'https://example.com/health',
      options,
    });

    expect(response.status).toBe(201);
    expect(response.body.data.clientId).toBe(CLIENT.id);
    expect(response.body.data.rules).toEqual(expectedRules);
    expect(validateRules(response.body.data.rules).valid).toBe(true);
    expect(db.monitor.create.mock.calls[0][0].data).toEqual(expect.objectContaining({
      clientId: CLIENT.id,
      workspaceId: WORKSPACE_ID,
      rules: expectedRules,
    }));
  });

  it('rejects malformed or SSRF-blocked URLs before creating a monitor', async () => {
    db.client.findFirst.mockResolvedValue(CLIENT);

    const malformed = await asUser('post', `/api/clients/${CLIENT.id}/monitors/quick-add`).send({
      preset: 'website_is_up',
      url: 'not-a-url',
      options: {},
    });
    validateUrlSsrf.mockResolvedValueOnce({ safe: false, reason: 'IP address is blocked' });
    const blocked = await asUser('post', `/api/clients/${CLIENT.id}/monitors/quick-add`).send({
      preset: 'website_is_up',
      url: 'http://127.0.0.1',
      options: {},
    });

    expect(malformed.status).toBe(400);
    expect(blocked.status).toBe(400);
    expect(blocked.body.error.code).toBe('SSRF_BLOCKED');
    expect(db.monitor.create).not.toHaveBeenCalled();
  });

  it('summarizes seeded clients in one query without per-client lookups', async () => {
    db.client.findMany.mockResolvedValue([
      {
        ...CLIENT,
        monitors: [
          { id: 'monitor-a', status: 'UP', certificateInfo: { daysRemaining: 18 }, _count: { incidents: 1 } },
          { id: 'monitor-b', status: 'DOWN', certificateInfo: { daysRemaining: 5 }, _count: { incidents: 2 } },
        ],
      },
      {
        ...CLIENT,
        id: 'client-2',
        name: 'Empty client',
        monitors: [],
      },
    ]);

    const response = await asUser('get', '/api/clients');

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual([
      expect.objectContaining({
        id: CLIENT.id,
        currentStatus: 'DOWN',
        totalMonitors: 2,
        downMonitors: 1,
        openIncidents: 3,
        lowestSslDays: 5,
      }),
      expect.objectContaining({
        id: 'client-2',
        currentStatus: 'UNKNOWN',
        totalMonitors: 0,
        downMonitors: 0,
        openIncidents: 0,
        lowestSslDays: null,
      }),
    ]);
    expect(db.client.findMany).toHaveBeenCalledTimes(1);
    expect(db.monitor.findMany).not.toHaveBeenCalled();
    expect(db.incident.findMany).not.toHaveBeenCalled();
    expect(db.client.findMany.mock.calls[0][0].include.monitors).toBeDefined();
  });
});
