'use strict';

const request = require('supertest');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const express = require('express');
const { spawnSync } = require('child_process');
const createApp = require('../src/app');
const { requireAuth } = require('../src/middleware/auth');
const healthRouter = require('../src/routes/health');
const authRouter = require('../src/routes/auth');
const publicStatusRouter = require('../src/routes/publicStatus');
const monthlyReportsRouter = require('../src/routes/monthlyReports');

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
const { clearBlocklist } = require('../src/lib/tokenBlocklist');

function getSessionToken(response) {
  const sessionCookie = response.headers['set-cookie']
    .find((cookie) => cookie.startsWith('pw_session=') && cookie.includes('; Path=/api;'));
  return sessionCookie.split(';')[0].slice('pw_session='.length);
}

function getRegisteredRouters() {
  return createApp()._router.stack
    .filter((layer) => layer.handle && Array.isArray(layer.handle.stack))
    .map((layer) => layer.handle);
}

function findRouteLayers(router, method, path) {
  return router.stack.filter((layer) =>
    layer.route
    && layer.route.path === path
    && layer.route.methods[method],
  );
}

describe('API authentication characterization', () => {
  it('stores a password hash and returns a sanitized user with an HttpOnly session cookie', async () => {
    const db = {
      user: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(async ({ data }) => ({ id: 'auth-user-1', ...data })),
      },
      workspace: {
        create: jest.fn().mockResolvedValue({ id: 'workspace-auth-1' }),
      },
      membership: {
        create: jest.fn().mockResolvedValue({}),
      },
    };
    db.$transaction = jest.fn((callback) => callback(db));
    getDb.mockReturnValue(db);

    const response = await request(createApp())
      .post('/api/v1/auth/register')
      .send({ email: 'CaseSensitive@example.com', password: 'password1234' });

    expect(response.status).toBe(201);
    expect(db.user.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ email: 'casesensitive@example.com' }),
    });

    const savedPassword = db.user.create.mock.calls[0][0].data.password;
    expect(savedPassword).not.toBe('password1234');
    expect(await bcrypt.compare('password1234', savedPassword)).toBe(true);
    expect(response.body.data.user.password).toBeUndefined();
    expect(response.body.data.token).toBeUndefined();
    expect(getSessionToken(response)).toEqual(expect.any(String));
  });

  it.each([
    '',
    'x'.repeat(48),
    'correcthorse'.repeat(4),
  ])('fails fast when JWT_SECRET is missing or weak', (secret) => {
    const env = {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
      REDIS_URL: 'redis://localhost:6379/1',
      JWT_SECRET: secret,
    };
    const result = spawnSync(process.execPath, ['-e', "require('./src/config')"], {
      cwd: require('path').join(__dirname, '..'),
      env,
      encoding: 'utf8',
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/JWT_SECRET/);
  });

  it('fails fast when vault encryption keys are missing', () => {
    const env = {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
      REDIS_URL: 'redis://localhost:6379/1',
      JWT_SECRET: require('crypto').randomBytes(32).toString('hex'),
    };
    delete env.VAULT_KEYS;
    delete env.VAULT_CURRENT_KEY_ID;
    const result = spawnSync(process.execPath, ['-e', "require('./src/config')"], {
      cwd: require('path').join(__dirname, '..'),
      env,
      encoding: 'utf8',
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/VAULT_KEYS/);
    expect(result.stderr).toMatch(/VAULT_CURRENT_KEY_ID/);
  });

  it('fails fast when JWT expiry is longer than 15 minutes', () => {
    const env = {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
      REDIS_URL: 'redis://localhost:6379/1',
      JWT_SECRET: require('crypto').randomBytes(32).toString('hex'),
      JWT_EXPIRES_IN: '7d',
    };
    const result = spawnSync(process.execPath, ['-e', "require('./src/config')"], {
      cwd: require('path').join(__dirname, '..'),
      env,
      encoding: 'utf8',
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/JWT_EXPIRES_IN/);
  });

  it.each(['*', 'https://trusted.example/path'])('fails fast on an invalid CORS allowlist: %s', (origins) => {
    const env = {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
      REDIS_URL: 'redis://localhost:6379/1',
      JWT_SECRET: require('crypto').randomBytes(32).toString('hex'),
      CORS_ORIGIN: origins,
    };
    const result = spawnSync(process.execPath, ['-e', "require('./src/config')"], {
      cwd: require('path').join(__dirname, '..'),
      env,
      encoding: 'utf8',
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/CORS_ORIGIN/);
  });
});

describe('API security baseline gaps', () => {
  it('rejects unknown query fields on protected routes', async () => {
    const token = jwt.sign({ sub: 'user-1' }, process.env.JWT_SECRET, { expiresIn: '15m' });
    getDb.mockReturnValue({
      membership: {
        findFirst: jest.fn().mockResolvedValue({
          workspaceId: 'workspace-a',
          role: 'OWNER',
        }),
      },
    });
    const response = await request(createApp())
      .get('/api/v1/analytics?unexpected=true')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects tokens whose signed lifetime exceeds the configured maximum', async () => {
    const user = { id: 'long-lived-user', email: 'long-lived@example.com' };
    const db = { user: { findUnique: jest.fn().mockResolvedValue(user) } };
    getDb.mockReturnValue(db);
    const token = jwt.sign({ sub: user.id }, process.env.JWT_SECRET, { expiresIn: '16m' });

    const response = await request(createApp())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('INVALID_TOKEN');
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });

  it('sets baseline security headers on API responses', async () => {
    const response = await request(createApp()).get('/api/health/live');

    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBe('DENY');
  });

  it('rejects origins not present in the CORS allowlist without losing the request ID', async () => {
    const response = await request(createApp())
      .options('/api/v1/auth/login')
      .set('Origin', 'https://untrusted.example')
      .set('Access-Control-Request-Method', 'POST');

    expect(response.status).toBe(403);
    expect(response.headers['x-request-id']).toEqual(expect.any(String));
  });

  it('rejects JSON bodies larger than the configured limit without exposing internals', async () => {
    const response = await request(createApp())
      .post('/api/v1/auth/login')
      .send({ password: 'x'.repeat(513 * 1024) });

    expect(response.status).toBe(413);
    expect(JSON.stringify(response.body)).not.toMatch(/stack|body-parser|node_modules/i);
  });

  it('returns a generic error without leaking internal exception details', async () => {
    const token = jwt.sign({ sub: 'broken-user' }, process.env.JWT_SECRET, { expiresIn: '15m' });
    getDb.mockReturnValue({
      user: { findUnique: jest.fn().mockRejectedValue(new Error('internal stack sentinel')) },
    });

    const response = await request(createApp())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(500);
    expect(JSON.stringify(response.body)).not.toContain('internal stack sentinel');
    expect(JSON.stringify(response.body)).not.toContain('stack');
  });

  it('rejects unknown registration fields instead of silently dropping them', async () => {
    const response = await request(createApp())
      .post('/api/v1/auth/register')
      .send({ email: 'new@example.com', password: 'long-password-123', isAdmin: true });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('requires a 12-character minimum password for new accounts', async () => {
    const response = await request(createApp())
      .post('/api/v1/auth/register')
      .send({ email: 'new@example.com', password: 'password123' });

    expect(response.status).toBe(400);
  });

  it('performs a real bcrypt comparison against a cost-matched dummy hash for unknown accounts', async () => {
    const compareSpy = jest.spyOn(bcrypt, 'compare');
    getDb.mockReturnValue({ user: { findUnique: jest.fn().mockResolvedValue(null) } });

    try {
      const response = await request(createApp())
        .post('/api/v1/auth/login')
        .send({ email: 'unknown@example.com', password: 'password1234' });

      expect(response.status).toBe(401);
      expect(compareSpy).toHaveBeenCalledTimes(1);
      expect(bcrypt.getRounds(compareSpy.mock.calls[0][1])).toBe(
        require('../src/config').BCRYPT_ROUNDS,
      );
      await expect(compareSpy.mock.results[0].value).resolves.toBe(false);
    } finally {
      compareSpy.mockRestore();
    }
  });

  it('issues access tokens with no more than a 15-minute lifetime', async () => {
    const db = {
      user: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(async ({ data }) => ({ id: 'auth-user-2', ...data })),
      },
      workspace: {
        create: jest.fn().mockResolvedValue({ id: 'workspace-auth-2' }),
      },
      membership: {
        create: jest.fn().mockResolvedValue({}),
      },
    };
    db.$transaction = jest.fn((callback) => callback(db));
    getDb.mockReturnValue(db);

    const response = await request(createApp())
      .post('/api/v1/auth/register')
      .send({ email: 'short-lived@example.com', password: 'long-password-123' });

    const payload = jwt.decode(getSessionToken(response));
    expect(payload.exp - payload.iat).toBeLessThanOrEqual(15 * 60);
  });

  it('upgrades a valid legacy bcrypt hash to the configured work factor at login', async () => {
    const weakHash = await bcrypt.hash('long-password-123', 4);
    const user = { id: 'legacy-user', email: 'legacy@example.com', password: weakHash };
    const db = {
      user: {
        findUnique: jest.fn().mockResolvedValue(user),
        update: jest.fn(async ({ data }) => ({ ...user, ...data })),
      },
    };
    getDb.mockReturnValue(db);

    const response = await request(createApp())
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: 'long-password-123' });

    expect(response.status).toBe(200);
    expect(db.user.update).toHaveBeenCalledWith({
      where: { id: user.id },
      data: { password: expect.any(String) },
    });

    expect(await bcrypt.getRounds(db.user.update.mock.calls[0][0].data.password)).toBeGreaterThan(4);
  });

  it('fails closed when Redis cannot check a token blocklist', async () => {
    const config = require('../src/config');
    const originalEnvironment = config.NODE_ENV;
    clearBlocklist();
    getRedis.mockReturnValue({
      eval: jest.fn().mockResolvedValue(1),
      get: jest.fn().mockRejectedValue(new Error('redis unavailable')),
    });
    config.NODE_ENV = 'production';

    try {
      const token = jwt.sign({ sub: 'redis-user' }, process.env.JWT_SECRET, { expiresIn: '15m' });
      const response = await request(createApp())
        .get('/api/v1/monitors')
        .set('Authorization', `Bearer ${token}`);

      expect(response.status).toBe(503);
      expect(JSON.stringify(response.body)).not.toContain('redis unavailable');
    } finally {
      config.NODE_ENV = originalEnvironment;
    }
  });

  it('does not report logout success when Redis cannot persist revocation', async () => {
    const config = require('../src/config');
    const originalEnvironment = config.NODE_ENV;
    clearBlocklist();
    getRedis.mockReturnValue({
      eval: jest.fn().mockResolvedValue(1),
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockRejectedValue(new Error('redis unavailable')),
    });
    config.NODE_ENV = 'production';

    try {
      const token = jwt.sign({ sub: 'logout-user' }, process.env.JWT_SECRET, { expiresIn: '15m' });
      const response = await request(createApp())
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${token}`);

      expect(response.status).toBe(503);
      expect(response.body.message).not.toBe('Successfully logged out');
      expect(JSON.stringify(response.body)).not.toContain('redis unavailable');
    } finally {
      config.NODE_ENV = originalEnvironment;
    }
  });

  it('echoes a valid request ID and includes one on generated IDs', async () => {
    const suppliedId = 'client-request-123';
    const supplied = await request(createApp())
      .get('/api/health/live')
      .set('X-Request-Id', suppliedId);
    const generated = await request(createApp()).get('/api/health/live');

    expect(supplied.headers['x-request-id']).toBe(suppliedId);
    expect(generated.headers['x-request-id']).toEqual(expect.any(String));
  });

  it('authenticates every registered route except explicitly public endpoints', () => {
    const publicRouteLayers = new Set([
      ...findRouteLayers(healthRouter, 'get', '/'),
      ...findRouteLayers(healthRouter, 'get', '/live'),
      ...findRouteLayers(healthRouter, 'get', '/ready'),
      ...findRouteLayers(authRouter, 'post', '/register'),
      ...findRouteLayers(authRouter, 'post', '/login'),
      ...findRouteLayers(authRouter, 'get', '/oauth/providers'),
      ...findRouteLayers(authRouter, 'get', '/oauth/:provider'),
      ...findRouteLayers(authRouter, 'get', '/oauth/:provider/callback'),
      ...findRouteLayers(publicStatusRouter, 'get', '/:slug'),
      ...findRouteLayers(monthlyReportsRouter, 'get', '/unsubscribe'),
    ]);

    for (const router of getRegisteredRouters()) {
      router.stack.forEach((layer, index) => {
        if (!layer.route) return;
        if (publicRouteLayers.has(layer)) return;
        for (const method of Object.keys(layer.route.methods)) {
          if (!layer.route.methods[method]) continue;
          const routeKey = `${method.toUpperCase()} ${layer.route.path}`;

          const routeHasAuth = layer.route.stack.some((handler) =>
            handler.handle.isAuthMiddleware === true || handler.handle === requireAuth,
          );
          const routerHasPriorAuth = router.stack
            .slice(0, index)
            .some((previous) =>
              previous.handle.isAuthMiddleware === true || previous.handle === requireAuth,
            );
          if (!routeHasAuth && !routerHasPriorAuth) {
            throw new Error(`Missing auth middleware: ${routeKey}`);
          }
        }
      });

    }
  });

  it('scopes every workspace route except token-bound invitation acceptance', () => {
    const invitationAcceptance = 'POST /invitations/accept';

    for (const router of getRegisteredRouters()) {
      if (!router.workspaceScoped) continue;

      router.stack.forEach((layer, index) => {
        if (!layer.route) return;
        for (const method of Object.keys(layer.route.methods)) {
          if (!layer.route.methods[method]) continue;
          const routeKey = `${method.toUpperCase()} ${layer.route.path}`;
          if (routeKey === invitationAcceptance) continue;

          const routeHasScope = layer.route.stack.some((handler) =>
            handler.handle.isWorkspaceScopeMiddleware === true,
          );
          const routerHasPriorScope = router.stack
            .slice(0, index)
            .some((previous) => previous.handle.isWorkspaceScopeMiddleware === true);
          if (!routeHasScope && !routerHasPriorScope) {
            throw new Error(`Missing workspace scope middleware: ${routeKey}`);
          }
        }
      });
    }
  });

  it('validates parameters, queries, and bodies on every registered route', () => {
    for (const router of getRegisteredRouters()) {
      for (const layer of router.stack) {
        if (!layer.route) continue;
        const hasRequestValidation = layer.route.stack.some((handler) =>
          handler.handle.isRequestValidator === true,
        );
        expect(hasRequestValidation).toBe(true);
      }
    }
  });

  it('redacts sensitive values from structured log data', () => {
    const { redactSensitive } = require('../src/lib/redact');

    expect(redactSensitive({
      authorization: 'Bearer access-token',
      password: 'correct horse battery staple',
      cookie: 'session=secret',
      url: '/reset?token=reset-secret&state=ok',
      details: 'Request included token=raw-secret',
      nested: { refreshToken: 'refresh-secret' },
      vaultRecord: { ciphertext: 'encrypted-value', authTag: 'encrypted-tag' },
    })).toEqual({
      authorization: '[REDACTED]',
      password: '[REDACTED]',
      cookie: '[REDACTED]',
      url: '/reset?token=[REDACTED]&state=ok',
      details: 'Request included token=[REDACTED]',
      nested: { refreshToken: '[REDACTED]' },
      vaultRecord: { ciphertext: '[REDACTED]', authTag: '[REDACTED]' },
    });
  });

  it('uses Redis-backed rate limiting for request keys', async () => {
    const { createRedisRateLimiter } = require('../src/middleware/rateLimiter');
    const { getRedis } = require('../src/lib/redis');
    const redis = { eval: jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2) };
    getRedis.mockReturnValue(redis);

    const app = express();
    app.get('/limit', createRedisRateLimiter({
      keyPrefix: 'test',
      windowMs: 60_000,
      max: 1,
      keyGenerator: (req) => `ip:${req.ip}`,
    }), (_req, res) => res.sendStatus(204));

    const response = await request(app).get('/limit');
    expect(response.status).toBe(204);
    const limited = await request(app).get('/limit');
    expect(limited.status).toBe(429);
    expect(redis.eval).toHaveBeenCalledTimes(2);
  });

  it('applies the shared Redis IP limiter to public API routes', async () => {
    const config = require('../src/config');
    const originalEnvironment = config.NODE_ENV;
    const redis = { eval: jest.fn().mockResolvedValue(1) };
    getRedis.mockReturnValue(redis);
    config.NODE_ENV = 'production';

    try {
      const response = await request(createApp()).get('/api/health/live');

      expect(response.status).toBe(200);
      expect(redis.eval).toHaveBeenCalledTimes(1);
      expect(redis.eval.mock.calls[0][2]).toContain('rate-limit:api-ip:');
    } finally {
      config.NODE_ENV = originalEnvironment;
    }
  });

  it('limits authentication requests by both IP and hashed account with Redis', async () => {
    const config = require('../src/config');
    const { authRateLimiter } = require('../src/middleware/rateLimiter');
    const { getRedis } = require('../src/lib/redis');
    const originalEnvironment = config.NODE_ENV;
    const redis = { eval: jest.fn().mockResolvedValue(1) };
    getRedis.mockReturnValue(redis);
    config.NODE_ENV = 'development';

    try {
      const app = express();
      app.use(express.json());
      app.post('/auth', authRateLimiter, (_req, res) => res.sendStatus(204));

      await request(app).post('/auth').send({ email: 'one@example.com' });
      await request(app).post('/auth').send({ email: 'two@example.com' });

      expect(redis.eval).toHaveBeenCalledTimes(4);
      expect(redis.eval.mock.calls[0][2]).toBe(redis.eval.mock.calls[2][2]);
      expect(redis.eval.mock.calls[1][2]).not.toBe(redis.eval.mock.calls[3][2]);
      expect(redis.eval.mock.calls[1][2]).not.toContain('one@example.com');
    } finally {
      config.NODE_ENV = originalEnvironment;
    }
  });
});
