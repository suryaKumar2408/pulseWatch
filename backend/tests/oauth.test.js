'use strict';

process.env.GOOGLE_CLIENT_ID = 'google-client-id';
process.env.GOOGLE_CLIENT_SECRET = 'google-client-secret';
process.env.FRONTEND_URL = 'http://localhost:5173';
process.env.OAUTH_REDIRECT_BASE_URL = 'http://localhost:3000';
delete process.env.GITHUB_CLIENT_ID;
delete process.env.GITHUB_CLIENT_SECRET;

const request = require('supertest');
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

jest.mock('../src/net/safeFetch', () => ({
  safeFetch: jest.fn(),
  SafeFetchError: class SafeFetchError extends Error {},
  isBlockedAddress: jest.fn(),
}));

const { getDb } = require('../src/lib/db');
const { safeFetch } = require('../src/net/safeFetch');

function jsonResponse(body, ok = true) {
  return { ok, status: ok ? 200 : 400, bodyText: JSON.stringify(body) };
}

describe('OAuth sign-in', () => {
  let app;
  let db;

  beforeEach(() => {
    db = createMockDb();
    db.user.findUnique = jest.fn().mockResolvedValue(null);
    db.user.create = jest.fn(async ({ data }) => ({ id: 'user-new', ...data }));
    getDb.mockReturnValue(db);
    app = createApp();
  });

  async function startSignIn() {
    const start = await request(app).get('/api/v1/auth/oauth/google');
    const location = new URL(start.headers.location);
    const cookie = start.headers['set-cookie'].find((value) => value.startsWith('pw_oauth='));
    return { start, location, cookie: cookie.split(';')[0], state: location.searchParams.get('state') };
  }

  function mockGoogle({ email = 'new.user@example.com', verified = true } = {}) {
    safeFetch
      .mockResolvedValueOnce(jsonResponse({ access_token: 'provider-access-token' }))
      .mockResolvedValueOnce(jsonResponse({ email, email_verified: verified }));
  }

  it('lists only the providers that are configured', async () => {
    const response = await request(app).get('/api/v1/auth/oauth/providers');

    expect(response.status).toBe(200);
    expect(response.body.data.providers).toEqual(['google']);
  });

  it('redirects to the provider with state, PKCE and the callback address', async () => {
    const { start, location } = await startSignIn();

    expect(start.status).toBe(302);
    expect(location.origin + location.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(location.searchParams.get('client_id')).toBe('google-client-id');
    expect(location.searchParams.get('redirect_uri')).toBe('http://localhost:3000/api/v1/auth/oauth/google/callback');
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    expect(location.searchParams.get('state')).toBeTruthy();
    expect(start.headers['set-cookie'].join(';')).toMatch(/pw_oauth=.*HttpOnly/);
  });

  it('sends users back to the home page when the provider is not configured', async () => {
    const response = await request(app).get('/api/v1/auth/oauth/github');

    expect(response.status).toBe(302);
    expect(response.headers.location).toBe('http://localhost:5173/clients?oauth_error=provider_unavailable');
  });

  it('creates an account, starts a session and redirects to the app', async () => {
    const { cookie, state } = await startSignIn();
    mockGoogle();

    const response = await request(app)
      .get(`/api/v1/auth/oauth/google/callback?code=auth-code&state=${state}`)
      .set('Cookie', cookie);

    expect(response.status).toBe(302);
    expect(response.headers.location).toBe('http://localhost:5173/clients');
    expect(response.headers['set-cookie'].join(';')).toContain('pw_session=');
    expect(db.user.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ email: 'new.user@example.com' }),
    });
    expect(db.membership.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 'user-new', role: 'OWNER' }),
    });
    const tokenRequest = safeFetch.mock.calls[0];
    expect(tokenRequest[0]).toBe('https://oauth2.googleapis.com/token');
    expect(tokenRequest[1].body).toContain('code_verifier=');
  });

  it('signs in an existing account without creating another one', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'user-existing', email: 'new.user@example.com', password: 'x' });
    const { cookie, state } = await startSignIn();
    mockGoogle();

    const response = await request(app)
      .get(`/api/v1/auth/oauth/google/callback?code=auth-code&state=${state}`)
      .set('Cookie', cookie);

    expect(response.status).toBe(302);
    expect(response.headers['set-cookie'].join(';')).toContain('pw_session=');
    expect(db.user.create).not.toHaveBeenCalled();
  });

  it('rejects a callback whose state does not match', async () => {
    const { cookie } = await startSignIn();

    const response = await request(app)
      .get('/api/v1/auth/oauth/google/callback?code=auth-code&state=forged')
      .set('Cookie', cookie);

    expect(response.headers.location).toBe('http://localhost:5173/clients?oauth_error=invalid_state');
    expect((response.headers['set-cookie'] || []).join(';')).not.toContain('pw_session=');
    expect(safeFetch).not.toHaveBeenCalled();
  });

  it('rejects a callback that has no sign-in session cookie', async () => {
    const response = await request(app)
      .get('/api/v1/auth/oauth/google/callback?code=auth-code&state=anything');

    expect(response.headers.location).toBe('http://localhost:5173/clients?oauth_error=session_expired');
  });

  it('refuses an email address the provider has not verified', async () => {
    const { cookie, state } = await startSignIn();
    mockGoogle({ verified: false });

    const response = await request(app)
      .get(`/api/v1/auth/oauth/google/callback?code=auth-code&state=${state}`)
      .set('Cookie', cookie);

    expect(response.headers.location).toBe('http://localhost:5173/clients?oauth_error=email_not_verified');
    expect(db.user.create).not.toHaveBeenCalled();
  });

  it('reports when the user cancels at the provider', async () => {
    const { cookie } = await startSignIn();

    const response = await request(app)
      .get('/api/v1/auth/oauth/google/callback?error=access_denied')
      .set('Cookie', cookie);

    expect(response.headers.location).toBe('http://localhost:5173/clients?oauth_error=access_denied');
  });
});
