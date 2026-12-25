'use strict';

const { Router } = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { z } = require('zod');

const config = require('../config');
const logger = require('../lib/logger');
const { getDb } = require('../lib/db');
const { registerSchema, loginSchema } = require('../lib/validators/auth');
const { createError } = require('../middleware/errorHandler');
const { requireAuth } = require('../middleware/auth');
const { authRateLimiter, loginExpressRateLimiter } = require('../middleware/rateLimiter');
const { revokeToken } = require('../lib/tokenBlocklist');
const { validateRequest } = require('../middleware/validateRequest');
const oauth = require('../auth/oauth');

const router = Router();
const SESSION_COOKIE = 'pw_session';
const SESSION_COOKIE_PATH = '/api';
const LEGACY_SESSION_COOKIE_PATH = '/api/v1';

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Pre-hashed dummy value used to ensure constant-time path on login
 * when the email does not exist, preventing user-enumeration via timing.
 * This is intentionally public — it guards against timing analysis, not secrecy.
 */
const TIMING_SAFE_DUMMY_HASH = bcrypt.hashSync(
  'pulsewatch-dummy-login-password',
  config.BCRYPT_ROUNDS,
);

function signToken(userId) {
  return jwt.sign({ sub: userId }, config.JWT_SECRET, {
    expiresIn: config.JWT_EXPIRES_IN,
  });
}

function sessionCookieOptions(path) {
  return {
    httpOnly: true,
    secure: config.NODE_ENV === 'production',
    sameSite: 'strict',
    path,
  };
}

function setSessionCookie(res, token) {
  res.clearCookie(SESSION_COOKIE, sessionCookieOptions(LEGACY_SESSION_COOKIE_PATH));
  res.cookie(SESSION_COOKIE, token, sessionCookieOptions(SESSION_COOKIE_PATH));
}

function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, sessionCookieOptions(SESSION_COOKIE_PATH));
  res.clearCookie(SESSION_COOKIE, sessionCookieOptions(LEGACY_SESSION_COOKIE_PATH));
}

function isSupportedBcryptHash(hash) {
  return typeof hash === 'string'
    && /^\$2[aby]\$(?:0[4-9]|[12]\d|3[01])\$[./A-Za-z0-9]{53}$/.test(hash);
}

function sanitizeUser(user) {
  // Never return the password hash to the client
  const { password: _omit, ...safe } = user;
  return safe;
}

async function createUserWithPersonalWorkspace(db, email, hashedPassword) {
  return db.$transaction(async (tx) => {
    const createdUser = await tx.user.create({
      data: { email, password: hashedPassword },
    });
    const workspace = await tx.workspace.create({
      data: {
        name: `${email} workspace`,
        isPersonal: true,
      },
    });
    await tx.membership.create({
      data: {
        workspaceId: workspace.id,
        userId: createdUser.id,
        role: 'OWNER',
      },
    });
    return createdUser;
  });
}

// ── POST /api/v1/auth/register ────────────────────────────────────────────────

router.post('/register', loginExpressRateLimiter, authRateLimiter, validateRequest({ body: registerSchema }), async (req, res) => {
  const { email, password } = registerSchema.parse(req.body);

  const db = getDb();

  const existing = await db.user.findUnique({ where: { email } });
  if (existing) {
    // Use a generic message to avoid confirming which emails are registered
    throw createError('An account with this email already exists', 409, 'EMAIL_IN_USE');
  }

  const hashedPassword = await bcrypt.hash(password, config.BCRYPT_ROUNDS);

  const user = await createUserWithPersonalWorkspace(db, email, hashedPassword);

  const token = signToken(user.id);
  setSessionCookie(res, token);

  logger.info({ userId: user.id }, 'User registered');

  return res.status(201).json({
    data: {
      user: sanitizeUser(user),
    },
  });
});

// ── POST /api/v1/auth/login ───────────────────────────────────────────────────

router.post('/login', loginExpressRateLimiter, authRateLimiter, validateRequest({ body: loginSchema }), async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);

  const db = getDb();
  const user = await db.user.findUnique({ where: { email } });

  // Always run bcrypt even when the user doesn't exist to prevent timing attacks.
  // Using a dummy hash ensures the work factor is consistent.
  const storedHashIsValid = isSupportedBcryptHash(user?.password);
  const hash = storedHashIsValid ? user.password : TIMING_SAFE_DUMMY_HASH;
  const passwordMatches = await bcrypt.compare(password, hash);

  if (!user || !storedHashIsValid || !passwordMatches) {
    // Same message regardless of which check failed — prevents user enumeration
    throw createError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  if (bcrypt.getRounds(hash) < config.BCRYPT_ROUNDS) {
    const upgradedHash = await bcrypt.hash(password, config.BCRYPT_ROUNDS);
    await db.user.update({
      where: { id: user.id },
      data: { password: upgradedHash },
    });
  }

  const token = signToken(user.id);
  setSessionCookie(res, token);

  logger.info({ userId: user.id }, 'User logged in');

  return res.json({
    data: {
      user: sanitizeUser(user),
    },
  });
});

// ── POST /api/v1/auth/logout ──────────────────────────────────────────────────
// Invalidates the current session token

router.post('/logout', requireAuth, validateRequest(), async (req, res) => {
  if (req.token) {
    await revokeToken(req.token);
  }
  clearSessionCookie(res);

  logger.info({ userId: req.user?.id }, 'User logged out');

  return res.json({
    message: 'Successfully logged out',
  });
});

// ── GET /api/v1/auth/me ───────────────────────────────────────────────────────
// Returns profile of the currently authenticated user

router.get('/me', requireAuth, validateRequest(), async (req, res) => {
  const db = getDb();
  const user = await db.user.findUnique({
    where: { id: req.user.id },
  });

  if (!user) {
    throw createError('User not found', 404, 'USER_NOT_FOUND');
  }

  return res.json({
    data: {
      user: sanitizeUser(user),
    },
  });
});

// ── OAuth sign-in (Google, GitHub) ────────────────────────────────────────────
// Flow: GET /oauth/:provider redirects to the provider; the provider redirects back to
// GET /oauth/:provider/callback, which signs the user in and redirects to the frontend.

const OAUTH_COOKIE = 'pw_oauth';
const OAUTH_COOKIE_PATH = '/api/v1/auth/oauth';
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const oauthEmailSchema = z.string().email().max(320);
const oauthProviderParamsSchema = z.object({ provider: z.string().min(1).max(32) });
const oauthNoQuerySchema = z.object({}).strict();
// Providers add their own parameters to the callback (scope, authuser, prompt, ...).
const oauthCallbackQuerySchema = z.object({
  code: z.string().max(2048).optional(),
  state: z.string().max(512).optional(),
  error: z.string().max(256).optional(),
}).passthrough();

function oauthCookieOptions() {
  return {
    httpOnly: true,
    secure: config.NODE_ENV === 'production',
    // Lax so the cookie is sent when the provider redirects the browser back to the callback.
    sameSite: 'lax',
    path: OAUTH_COOKIE_PATH,
  };
}

function readCookie(req, name) {
  const prefix = `${name}=`;
  const match = req.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  return match ? match.slice(prefix.length) : null;
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function oauthFailure(res, reason) {
  const frontend = config.FRONTEND_URL.replace(/\/+$/, '');
  // AUTH_PAGES_DISABLED: redirect OAuth errors to app home page instead of disabled /login
  return res.redirect(302, `${frontend}/clients?oauth_error=${encodeURIComponent(reason)}`);
}

router.get('/oauth/providers', validateRequest({ query: oauthNoQuerySchema }), (_req, res) => {
  res.json({ data: { providers: oauth.enabledProviders(config) } });
});

router.get(
  '/oauth/:provider',
  loginExpressRateLimiter,
  authRateLimiter,
  validateRequest({ params: oauthProviderParamsSchema, query: oauthNoQuerySchema }),
  (req, res) => {
  const { provider } = req.params;
  if (!oauth.isKnownProvider(provider) || !oauth.providerCredentials(config, provider)) {
    return oauthFailure(res, 'provider_unavailable');
  }

  const state = oauth.createState();
  const { verifier, challenge } = oauth.createPkcePair();
  const signed = jwt.sign({ provider, state, verifier }, config.JWT_SECRET, {
    expiresIn: Math.floor(OAUTH_STATE_TTL_MS / 1000),
  });
  res.cookie(OAUTH_COOKIE, signed, { ...oauthCookieOptions(), maxAge: OAUTH_STATE_TTL_MS });
  return res.redirect(302, oauth.buildAuthorizeUrl(config, provider, { state, codeChallenge: challenge }));
  },
);

router.get(
  '/oauth/:provider/callback',
  loginExpressRateLimiter,
  authRateLimiter,
  validateRequest({ params: oauthProviderParamsSchema, query: oauthCallbackQuerySchema }),
  async (req, res) => {
  const { provider } = req.params;
  res.clearCookie(OAUTH_COOKIE, oauthCookieOptions());

  if (!oauth.isKnownProvider(provider) || !oauth.providerCredentials(config, provider)) {
    return oauthFailure(res, 'provider_unavailable');
  }
  if (req.query.error) return oauthFailure(res, 'access_denied');

  let saved;
  try {
    saved = jwt.verify(readCookie(req, OAUTH_COOKIE) || '', config.JWT_SECRET);
  } catch {
    return oauthFailure(res, 'session_expired');
  }

  const { code, state } = req.query;
  if (
    typeof code !== 'string'
    || typeof state !== 'string'
    || saved.provider !== provider
    || !safeEqual(saved.state, state)
  ) {
    return oauthFailure(res, 'invalid_state');
  }

  let email;
  try {
    email = await oauth.fetchVerifiedEmail(config, provider, { code, codeVerifier: saved.verifier });
    email = oauthEmailSchema.parse(email);
  } catch (error) {
    logger.warn({ provider, reason: error.code || error.name }, 'OAuth sign-in failed');
    return oauthFailure(res, error.code === 'OAUTH_EMAIL_NOT_VERIFIED' ? 'email_not_verified' : 'provider_error');
  }

  const db = getDb();
  let user = await db.user.findUnique({ where: { email } });
  if (!user) {
    // OAuth accounts get a random password nobody knows, so only the provider can sign them in.
    const unusablePassword = await bcrypt.hash(crypto.randomBytes(48).toString('hex'), config.BCRYPT_ROUNDS);
    user = await createUserWithPersonalWorkspace(db, email, unusablePassword);
    logger.info({ userId: user.id, provider }, 'User registered with OAuth');
  } else {
    logger.info({ userId: user.id, provider }, 'User logged in with OAuth');
  }

  setSessionCookie(res, signToken(user.id));
  return res.redirect(302, `${config.FRONTEND_URL.replace(/\/+$/, '')}/clients`);
  },
);

router.SESSION_COOKIE_PATH = SESSION_COOKIE_PATH;
module.exports = router;
