'use strict';

const request = require('supertest');
const jwt = require('jsonwebtoken');
const createApp = require('../src/app');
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

jest.mock('../src/net/safeFetch', () => {
  const actual = jest.requireActual('../src/net/safeFetch');
  return {
    ...actual,
    safeFetch: jest.fn(actual.safeFetch),
  };
});

jest.mock('../src/net/certificateInfo', () => {
  const actual = jest.requireActual('../src/net/certificateInfo');
  return {
    ...actual,
    getCertificateInfo: jest.fn(actual.getCertificateInfo),
  };
});

const { getDb } = require('../src/lib/db');
const { getRedis } = require('../src/lib/redis');
const { safeFetch } = require('../src/net/safeFetch');
const { getCertificateInfo } = require('../src/net/certificateInfo');

const USER_ID = 'monitor-test-user';
const AUTH_HEADER = `Bearer ${jwt.sign(
  { sub: USER_ID },
  process.env.JWT_SECRET,
  { expiresIn: '15m' },
)}`;

describe('POST /api/v1/monitors/test', () => {
  let app;
  let db;
  let redisEval;

  beforeEach(() => {
    jest.clearAllMocks();
    db = createMockDb();
    getDb.mockReturnValue(db);
    redisEval = jest.fn().mockResolvedValue([1, 60000]);
    getRedis.mockReturnValue({ eval: redisEval });
    safeFetch.mockImplementation(jest.requireActual('../src/net/safeFetch').safeFetch);
    app = createApp();
  });

  it('requires authentication', async () => {
    const response = await request(app)
      .post('/api/v1/monitors/test')
      .send({ preset: 'website_is_up', url: 'https://example.com', options: {} });

    expect(response.status).toBe(401);
    expect(safeFetch).not.toHaveBeenCalled();
  });

  it('uses the account rate limit before making a test request', async () => {
    redisEval.mockResolvedValue([11, 30000]);

    const response = await request(app)
      .post('/api/v1/monitors/test')
      .set('Authorization', AUTH_HEADER)
      .send({ preset: 'website_is_up', url: 'https://example.com', options: {} });

    expect(response.status).toBe(429);
    expect(response.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(safeFetch).not.toHaveBeenCalled();
  });

  it('reports a blocked destination without making an outbound request', async () => {
    const response = await request(app)
      .post('/api/v1/monitors/test')
      .set('Authorization', AUTH_HEADER)
      .send({ preset: 'website_is_up', url: 'http://127.0.0.1', options: {} });

    expect(response.status).toBe(200);
    expect(response.body.data.passed).toBe(false);
    expect(response.body.data.message).toMatch(/blocked/i);
    expect(safeFetch).toHaveBeenCalledTimes(1);
    expect(db.monitor.create).not.toHaveBeenCalled();
  });

  it('returns only a safe result and never response headers or body content', async () => {
    safeFetch.mockResolvedValue({
      status: 200,
      bodyText: 'private-response-secret',
      headers: { get: () => 'Bearer private-header-secret' },
    });

    const response = await request(app)
      .post('/api/v1/monitors/test')
      .set('Authorization', AUTH_HEADER)
      .send({ preset: 'website_is_up', url: 'https://example.com', options: {} });

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual(expect.objectContaining({
      passed: true,
      statusCode: 200,
    }));
    expect(JSON.stringify(response.body)).not.toContain('private-response-secret');
    expect(JSON.stringify(response.body)).not.toContain('private-header-secret');
    expect(db.monitor.create).not.toHaveBeenCalled();
  });

  it('forwards method and timeoutSeconds and evaluates expectedCodes for website_is_up', async () => {
    safeFetch.mockResolvedValue({
      status: 204,
      bodyText: '',
      headers: { get: () => null },
    });

    const response = await request(app)
      .post('/api/v1/monitors/test')
      .set('Authorization', AUTH_HEADER)
      .send({
        preset: 'website_is_up',
        url: 'https://example.com/health',
        method: 'HEAD',
        timeoutSeconds: 12,
        expectedCodes: [200, 204],
        options: {},
      });

    expect(response.status).toBe(200);
    expect(safeFetch).toHaveBeenCalledWith('https://example.com/health', {
      method: 'HEAD',
      timeoutMs: 12000,
      maxResponseBytes: 1024 * 1024,
    });
    expect(response.body.data.passed).toBe(true);
    expect(response.body.data.statusCode).toBe(204);
  });

  it('reports expected codes when website_is_up returns an unexpected status code', async () => {
    safeFetch.mockResolvedValue({
      status: 503,
      bodyText: '',
      headers: { get: () => null },
    });

    const response = await request(app)
      .post('/api/v1/monitors/test')
      .set('Authorization', AUTH_HEADER)
      .send({
        preset: 'website_is_up',
        url: 'https://example.com/health',
        expectedCodes: [200, 204],
        options: {},
      });

    expect(response.status).toBe(200);
    expect(response.body.data.passed).toBe(false);
    expect(response.body.data.message).toMatch(/200, 204/);
  });

  it('rejects http:// URLs for ssl_expiring preset', async () => {
    const response = await request(app)
      .post('/api/v1/monitors/test')
      .set('Authorization', AUTH_HEADER)
      .send({
        preset: 'ssl_expiring',
        url: 'http://example.com',
        method: 'GET',
        options: {},
      });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(getCertificateInfo).not.toHaveBeenCalled();
  });

  it('inspects ssl_expiring directly via getCertificateInfo without blocking on safeFetch TLS errors', async () => {
    safeFetch.mockRejectedValue(new Error('should not be called for ssl_expiring test'));
    getCertificateInfo.mockResolvedValueOnce({
      status: 'EXPIRED',
      valid: false,
      daysRemaining: -10,
      error: 'Certificate has expired',
    });

    const response = await request(app)
      .post('/api/v1/monitors/test')
      .set('Authorization', AUTH_HEADER)
      .send({
        preset: 'ssl_expiring',
        url: 'https://expired.badssl.com',
        method: 'GET',
        options: {},
      });

    expect(response.status).toBe(200);
    expect(safeFetch).not.toHaveBeenCalled();
    expect(getCertificateInfo).toHaveBeenCalledWith('expired.badssl.com', 443);
    expect(response.body.data).toEqual(expect.objectContaining({
      passed: false,
      message: 'Certificate has expired',
      statusCode: null,
      sslDaysRemaining: -10,
      sslStatus: 'EXPIRED',
    }));
  });
});
