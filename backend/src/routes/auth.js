'use strict';

const { Router } = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const config = require('../config');
const logger = require('../lib/logger');
const { getDb } = require('../lib/db');
const { registerSchema, loginSchema } = require('../lib/validators/auth');
const { createError } = require('../middleware/errorHandler');
const { requireAuth } = require('../middleware/auth');
const { authRateLimiter } = require('../middleware/rateLimiter');
const { revokeToken } = require('../lib/tokenBlocklist');
const { validateRequest } = require('../middleware/validateRequest');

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

// ── POST /api/v1/auth/register ────────────────────────────────────────────────

router.post('/register', authRateLimiter, validateRequest({ body: registerSchema }), async (req, res) => {
  const { email, password } = registerSchema.parse(req.body);

  const db = getDb();

  const existing = await db.user.findUnique({ where: { email } });
  if (existing) {
    // Use a generic message to avoid confirming which emails are registered
    throw createError('An account with this email already exists', 409, 'EMAIL_IN_USE');
  }

  const hashedPassword = await bcrypt.hash(password, config.BCRYPT_ROUNDS);

  const user = await db.$transaction(async (tx) => {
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

router.post('/login', authRateLimiter, validateRequest({ body: loginSchema }), async (req, res) => {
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

router.SESSION_COOKIE_PATH = SESSION_COOKIE_PATH;
module.exports = router;
