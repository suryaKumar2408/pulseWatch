'use strict';

const request = require('supertest');
const jwt = require('jsonwebtoken');
const createApp = require('../src/app');
const {
  DEFAULT_TIMEZONE,
  MAX_WINDOW_DURATION_MS,
  isMaintenanceActive,
  windowsOverlap,
  validateMaintenanceWindow,
} = require('../src/maintenance/maintenanceWindowService');
const createMockDb = require('./helpers/mockDb');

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

const USER_ID = 'maintenance-user';
const WORKSPACE_ID = `personal_${USER_ID}`;
const MONITOR_ID = 'maintenance-monitor';
const AUTH_HEADER = `Bearer ${jwt.sign({ sub: USER_ID }, process.env.JWT_SECRET, { expiresIn: '15m' })}`;

describe('maintenance window rules', () => {
  it('uses inclusive start and exclusive end boundaries', () => {
    const window = {
      startAt: new Date('2026-12-13T10:00:00.000Z'),
      endAt: new Date('2026-12-13T11:00:00.000Z'),
    };

    expect(isMaintenanceActive(window, new Date('2026-12-13T09:59:59.999Z'))).toBe(false);
    expect(isMaintenanceActive(window, window.startAt)).toBe(true);
    expect(isMaintenanceActive(window, new Date('2026-12-13T10:59:59.999Z'))).toBe(true);
    expect(isMaintenanceActive(window, window.endAt)).toBe(false);
  });

  it('allows adjacent windows but detects a true overlap', () => {
    const first = {
      startAt: new Date('2026-12-13T10:00:00.000Z'),
      endAt: new Date('2026-12-13T11:00:00.000Z'),
    };

    expect(windowsOverlap(first, {
      startAt: first.endAt,
      endAt: new Date('2026-12-13T12:00:00.000Z'),
    })).toBe(false);
    expect(windowsOverlap(first, {
      startAt: new Date('2026-12-13T10:59:00.000Z'),
      endAt: new Date('2026-12-13T12:00:00.000Z'),
    })).toBe(true);
  });

  it('validates ordering and the 30-day maximum using Asia/Kolkata by default', () => {
    const valid = validateMaintenanceWindow({
      startAt: '2026-12-14T10:00:00',
      endAt: '2026-12-14T11:00:00',
    });
    expect(valid.timezone).toBe(DEFAULT_TIMEZONE);
    expect(valid.startAt.toISOString()).toBe('2026-12-14T04:30:00.000Z');

    expect(() => validateMaintenanceWindow({
      startAt: '2026-12-14T10:00:00Z',
      endAt: '2026-12-14T10:00:00Z',
    })).toThrow(/after/i);

    expect(() => validateMaintenanceWindow({
      startAt: '2026-01-01T00:00:00Z',
      endAt: new Date(Date.parse('2026-01-01T00:00:00Z') + MAX_WINDOW_DURATION_MS + 1).toISOString(),
    })).toThrow(/30 days/i);
  });

  it('resolves daylight-saving local times and rejects nonexistent wall-clock times', () => {
    const valid = validateMaintenanceWindow({
      startAt: '2026-03-08T03:30:00',
      endAt: '2026-03-08T04:30:00',
      timezone: 'America/New_York',
    });
    expect(valid.startAt.toISOString()).toBe('2026-03-08T07:30:00.000Z');

    expect(() => validateMaintenanceWindow({
      startAt: '2026-03-08T02:30:00',
      endAt: '2026-03-08T04:30:00',
      timezone: 'America/New_York',
    })).toThrow(/does not exist/i);
  });
});

describe('maintenance window API', () => {
  let app;
  let db;

  beforeEach(() => {
    db = createMockDb();
    getDb.mockReturnValue(db);
    app = createApp();
    db.monitor.findFirst.mockResolvedValue({
      id: MONITOR_ID,
      clientId: 'maintenance-client',
      workspaceId: WORKSPACE_ID,
    });
  });

  function asUser(method, path) {
    return request(app)[method](path).set('Authorization', AUTH_HEADER);
  }

  it('creates a workspace-scoped maintenance window for a monitor', async () => {
    db.maintenanceWindow.findMany.mockResolvedValue([]);

    const response = await asUser('post', `/api/v1/monitors/${MONITOR_ID}/maintenance-windows`)
      .send({
        startAt: '2026-12-14T10:00:00',
        endAt: '2026-12-14T11:00:00',
        reason: 'Database upgrade',
      });

    expect(response.status).toBe(201);
    expect(response.body.data).toEqual(expect.objectContaining({
      monitorId: MONITOR_ID,
      clientId: null,
      timezone: DEFAULT_TIMEZONE,
      reason: 'Database upgrade',
    }));
    expect(db.maintenanceWindow.create.mock.calls[0][0].data).toEqual(expect.objectContaining({
      monitorId: MONITOR_ID,
      workspaceId: WORKSPACE_ID,
      startAt: new Date('2026-12-14T04:30:00.000Z'),
      endAt: new Date('2026-12-14T05:30:00.000Z'),
    }));
  });

  it('creates a workspace-scoped maintenance window for a client', async () => {
    const clientId = 'maintenance-client';
    db.client.findFirst.mockResolvedValue({ id: clientId, workspaceId: WORKSPACE_ID });
    db.maintenanceWindow.findFirst.mockResolvedValue(null);

    const response = await asUser('post', `/api/clients/${clientId}/maintenance-windows`)
      .send({
        startAt: '2026-12-14T10:00:00Z',
        endAt: '2026-12-14T11:00:00Z',
      });

    expect(response.status).toBe(201);
    expect(response.body.data).toEqual(expect.objectContaining({
      clientId,
      monitorId: null,
    }));
    expect(db.maintenanceWindow.create.mock.calls[0][0].data).toEqual(expect.objectContaining({
      clientId,
      monitorId: null,
      workspaceId: WORKSPACE_ID,
    }));
  });

  it('rejects overlapping windows without creating a duplicate', async () => {
    db.maintenanceWindow.findFirst.mockResolvedValue({
      id: 'existing-window',
      startAt: new Date('2026-12-14T04:45:00.000Z'),
      endAt: new Date('2026-12-14T05:45:00.000Z'),
    });

    const response = await asUser('post', `/api/v1/monitors/${MONITOR_ID}/maintenance-windows`)
      .send({
        startAt: '2026-12-14T10:00:00',
        endAt: '2026-12-14T11:00:00',
      });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('MAINTENANCE_WINDOW_OVERLAP');
    expect(db.maintenanceWindow.create).not.toHaveBeenCalled();
  });

  it('requires workspace authorization and management permission', async () => {
    const unauthenticated = await request(app)
      .post(`/api/v1/monitors/${MONITOR_ID}/maintenance-windows`)
      .send({ startAt: '2026-12-14T10:00:00Z', endAt: '2026-12-14T11:00:00Z' });
    expect(unauthenticated.status).toBe(401);

    db.membership.findFirst.mockResolvedValue({
      workspaceId: WORKSPACE_ID,
      userId: USER_ID,
      role: 'GUEST',
      workspace: { id: WORKSPACE_ID, isPersonal: true },
    });
    const forbidden = await asUser('post', `/api/v1/monitors/${MONITOR_ID}/maintenance-windows`)
      .send({ startAt: '2026-12-14T10:00:00Z', endAt: '2026-12-14T11:00:00Z' });

    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');
  });
});
