'use strict';

const request = require('supertest');
const jwt = require('jsonwebtoken');
const createApp = require('../src/app');
const logger = require('../src/lib/logger');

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

describe('secret vault API', () => {
  const user = { id: 'vault-user-1', email: 'vault@example.com' };
  const plaintext = 'https://hooks.slack.com/services/private-secret';
  let db;
  let app;
  let authHeader;

  beforeEach(() => {
    db = {
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      membership: {
        findFirst: jest.fn().mockResolvedValue({
          workspaceId: 'workspace-test',
          userId: user.id,
          role: 'OWNER',
        }),
      },
      secret: {
        create: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      monitor: { findFirst: jest.fn() },
    };
    getDb.mockReturnValue(db);
    app = createApp();
    authHeader = `Bearer ${jwt.sign({ sub: user.id }, process.env.JWT_SECRET, { expiresIn: '15m' })}`;
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('encrypts values on write and returns only a fully masked placeholder', async () => {
    db.secret.create.mockImplementation(({ data }) => ({
      id: 'secret-1',
      ...data,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    }));

    const response = await request(app)
      .post('/api/v1/secrets')
      .set('Authorization', authHeader)
      .send({ name: 'slack-production', kind: 'SLACK_WEBHOOK_URL', value: plaintext });

    expect(response.status).toBe(201);
    expect(response.body.data).toEqual(expect.objectContaining({
      id: 'secret-1',
      name: 'slack-production',
      kind: 'SLACK_WEBHOOK_URL',
      value: '[REDACTED]',
    }));
    expect(JSON.stringify(response.body)).not.toContain(plaintext);
    const persisted = db.secret.create.mock.calls[0][0].data;
    expect(persisted).not.toHaveProperty('value');
    expect(persisted.ciphertext).not.toContain(plaintext);
    expect(persisted).toEqual(expect.objectContaining({
      keyId: expect.any(String),
      iv: expect.any(String),
      authTag: expect.any(String),
    }));
  });

  it('masks stored values in secret listings and excludes ciphertext metadata', async () => {
    db.secret.findMany.mockResolvedValue([{
      id: 'secret-2',
      userId: user.id,
      name: 'telegram-production',
      kind: 'TELEGRAM_BOT_SETTINGS',
      ciphertext: 'encrypted-payload',
      iv: 'encrypted-iv',
      authTag: 'encrypted-tag',
      keyId: 'key-1',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    }]);

    const response = await request(app)
      .get('/api/v1/secrets')
      .set('Authorization', authHeader);

    expect(response.status).toBe(200);
    expect(response.body.data[0]).toEqual(expect.objectContaining({
      name: 'telegram-production',
      value: '[REDACTED]',
    }));
    expect(JSON.stringify(response.body)).not.toMatch(/encrypted-payload|encrypted-iv|encrypted-tag/);
  });

  it('lets a MEMBER read masked secrets but blocks secret creation', async () => {
    db.membership.findFirst.mockResolvedValue({
      workspaceId: 'workspace-test',
      userId: user.id,
      role: 'MEMBER',
    });
    db.secret.findMany.mockResolvedValue([]);

    const readResponse = await request(app)
      .get('/api/v1/secrets')
      .set('Authorization', authHeader);
    const createResponse = await request(app)
      .post('/api/v1/secrets')
      .set('Authorization', authHeader)
      .send({ name: 'monitor-token', kind: 'MONITOR_AUTH_TOKEN', value: 'secret-value' });

    expect(readResponse.status).toBe(200);
    expect(db.secret.findMany.mock.calls[0][0].where.workspaceId).toBe('workspace-test');
    expect(createResponse.status).toBe(403);
    expect(db.secret.create).not.toHaveBeenCalled();
  });

  it('does not expose submitted values in validation errors', async () => {
    const warn = jest.spyOn(logger, 'warn');
    const response = await request(app)
      .post('/api/v1/secrets')
      .set('Authorization', authHeader)
      .send({ name: 'invalid', kind: 'UNKNOWN', value: plaintext });

    expect(response.status).toBe(400);
    expect(JSON.stringify(response.body)).not.toContain(plaintext);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(plaintext);
  });
});
