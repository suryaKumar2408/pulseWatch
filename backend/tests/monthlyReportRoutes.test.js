'use strict';

const request = require('supertest');
const jwt = require('jsonwebtoken');
const createApp = require('../src/app');
const createMockDb = require('./helpers/mockDb');
const { createUnsubscribeToken } = require('../src/reports/monthlyReportService');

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
const config = require('../src/config');

const USER_ID = 'monthly-report-user';
const WORKSPACE_ID = `personal_${USER_ID}`;
const AUTH_HEADER = `Bearer ${jwt.sign({ sub: USER_ID }, process.env.JWT_SECRET, { expiresIn: '15m' })}`;
const CLIENT = {
  id: 'report-client',
  workspaceId: WORKSPACE_ID,
  name: 'Report client',
  contactEmail: 'ops@example.com',
  monthlyReportsEnabled: false,
};

describe('/api/reports', () => {
  let app;
  let db;

  beforeEach(() => {
    config.ENABLE_MONTHLY_REPORT_EMAILS = false;
    db = createMockDb();
    db.client.update.mockImplementation(async ({ where, data }) => ({ id: where.id, ...data }));
    db.client.updateMany = jest.fn().mockResolvedValue({ count: 1 });
    db.client.findFirst.mockImplementation(async ({ where }) => (
      where.id === CLIENT.id && where.workspaceId === WORKSPACE_ID ? CLIENT : null
    ));
    db.monitor.findMany.mockResolvedValue([]);
    db.membership.findFirst.mockImplementation(async ({ where }) => ({
      workspaceId: where.workspaceId || WORKSPACE_ID,
      userId: USER_ID,
      role: 'OWNER',
      workspace: { id: WORKSPACE_ID, name: 'Example Workspace' },
    }));
    db.monthlyReportDelivery = {
      create: jest.fn(),
      update: jest.fn(),
    };
    getDb.mockReturnValue(db);
    app = createApp();
  });

  function asUser(method, path) {
    return request(app)[method](path).set('Authorization', AUTH_HEADER);
  }

  it('lets logged-in members view their workspace report', async () => {
    db.membership.findFirst.mockImplementation(async ({ where }) => ({
      workspaceId: where.workspaceId || WORKSPACE_ID,
      userId: USER_ID,
      role: 'MEMBER',
      workspace: { id: WORKSPACE_ID, name: 'Example Workspace' },
    }));
    db.client.findFirst.mockImplementation(async ({ where }) => (
      where.id === CLIENT.id && where.workspaceId === WORKSPACE_ID
        ? { ...CLIENT, ...where }
        : null
    ));

    const response = await asUser('get', `/api/reports/clients/${CLIENT.id}?year=2024&month=2`);

    expect(response.status).toBe(200);
    expect(response.body.data.workspaceName).toBe('Example Workspace');
    expect(response.body.data.period.isMonthToDate).toBe(false);
    expect(response.body.data.report.uptimePercentage).toBeNull();
    expect(db.client.findFirst.mock.calls[0][0].where.workspaceId).toBe(WORKSPACE_ID);
  });

  it('marks the current calendar month as month to date', async () => {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(now);
    const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));

    const response = await asUser(
      'get',
      `/api/reports/clients/${CLIENT.id}?year=${values.year}&month=${Number(values.month)}`,
    );

    expect(response.status).toBe(200);
    expect(response.body.data.period.isMonthToDate).toBe(true);
  });

  it('does not expose a client report from another workspace', async () => {
    db.client.findFirst.mockResolvedValue(null);
    const response = await asUser('get', `/api/reports/clients/${CLIENT.id}?year=2024&month=2`);

    expect(response.status).toBe(404);
    expect(db.monitor.findMany).not.toHaveBeenCalled();
    expect(db.client.findFirst.mock.calls[0][0].where.workspaceId).toBe(WORKSPACE_ID);
  });

  it('restricts report settings to owners', async () => {
    db.membership.findFirst.mockImplementation(async ({ where }) => ({
      workspaceId: where.workspaceId || WORKSPACE_ID,
      userId: USER_ID,
      role: 'MEMBER',
      workspace: { id: WORKSPACE_ID, name: 'Example Workspace' },
    }));

    const response = await asUser('patch', `/api/reports/clients/${CLIENT.id}/settings`)
      .send({ enabled: true });

    expect(response.status).toBe(403);
    expect(db.client.update).not.toHaveBeenCalled();
  });

  it('blocks enabling report emails and sending while report emails are disabled', async () => {
    const enableResponse = await asUser('patch', `/api/reports/clients/${CLIENT.id}/settings`)
      .send({ enabled: true });
    const sendResponse = await asUser('post', `/api/reports/clients/${CLIENT.id}/send`)
      .send({ year: 2024, month: 2 });

    expect(enableResponse.status).toBe(503);
    expect(enableResponse.body.error.code).toBe('COMING_SOON');
    expect(sendResponse.status).toBe(503);
    expect(sendResponse.body.error.code).toBe('COMING_SOON');
    expect(db.client.update).not.toHaveBeenCalled();
    expect(db.monthlyReportDelivery.create).not.toHaveBeenCalled();
  });

  it('allows an owner to turn report emails off even while sending is disabled', async () => {
    const response = await asUser('patch', `/api/reports/clients/${CLIENT.id}/settings`)
      .send({ enabled: false });

    expect(response.status).toBe(200);
    expect(response.body.data.monthlyReportsEnabled).toBe(false);
  });

  it('allows an owner to turn reports on for a client with a contact email when enabled', async () => {
    config.ENABLE_MONTHLY_REPORT_EMAILS = true;
    const response = await asUser('patch', `/api/reports/clients/${CLIENT.id}/settings`)
      .send({ enabled: true });

    expect(response.status).toBe(200);
    expect(response.body.data.monthlyReportsEnabled).toBe(true);
    expect(db.client.update.mock.calls[0][0].where.workspaceId).toBe(WORKSPACE_ID);
  });

  it('lets an owner send the latest completed month report now when enabled', async () => {
    config.ENABLE_MONTHLY_REPORT_EMAILS = true;
    db.client.findFirst.mockResolvedValue({
      ...CLIENT,
      monthlyReportsEnabled: true,
      workspace: { name: 'Example Workspace' },
    });
    db.monthlyReportDelivery.create.mockResolvedValue({ id: 'delivery-1' });
    db.monthlyReportDelivery.update.mockResolvedValue({});

    const response = await asUser('post', `/api/reports/clients/${CLIENT.id}/send`)
      .send({ year: 2024, month: 2 });

    expect(response.status).toBe(200);
    expect(response.body.data.sent).toBe(true);
    expect(db.monthlyReportDelivery.create).toHaveBeenCalledTimes(1);
    expect(db.monthlyReportDelivery.create.mock.calls[0][0].data).toEqual(expect.objectContaining({
      year: 2024,
      month: 2,
    }));
  });

  it('does not allow a MEMBER to send a report', async () => {
    db.membership.findFirst.mockImplementation(async ({ where }) => ({
      workspaceId: where.workspaceId || WORKSPACE_ID,
      userId: USER_ID,
      role: 'MEMBER',
      workspace: { id: WORKSPACE_ID, name: 'Example Workspace' },
    }));

    const response = await asUser('post', `/api/reports/clients/${CLIENT.id}/send`)
      .send({ year: 2024, month: 2 });

    expect(response.status).toBe(403);
    expect(db.monthlyReportDelivery.create).not.toHaveBeenCalled();
  });

  it('honors only valid signed unsubscribe tokens', async () => {
    const token = createUnsubscribeToken(CLIENT.id);
    const response = await request(app).get(`/api/reports/unsubscribe?token=${encodeURIComponent(token)}`);
    const tampered = `${token.slice(0, -1)}x`;
    const invalidResponse = await request(app)
      .get(`/api/reports/unsubscribe?token=${encodeURIComponent(tampered)}`);

    expect(response.status).toBe(200);
    expect(db.client.updateMany).toHaveBeenCalledWith({
      where: { id: CLIENT.id, monthlyReportsEnabled: true },
      data: { monthlyReportsEnabled: false },
    });
    expect(invalidResponse.status).toBe(400);
    expect(db.client.updateMany).toHaveBeenCalledTimes(1);
  });
});
