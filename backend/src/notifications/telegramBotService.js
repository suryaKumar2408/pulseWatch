'use strict';

const crypto = require('crypto');
const { safeFetch } = require('../net/safeFetch');
const { getRedis } = require('../lib/redis');
const { getDb } = require('../lib/db');
const logger = require('../lib/logger');
const { redactResponseSnippet } = require('../lib/redact');

const CONNECT_CODE_TTL_SECONDS = 10 * 60;
const CONNECT_CODE_TTL_MS = CONNECT_CODE_TTL_SECONDS * 1000;
const CONNECT_CODE_PREFIX = 'telegram:connect:';
const POLLER_LOCK_KEY = 'telegram:poller:lock';
const POLLER_LOCK_TTL_MS = 60_000;
const DEFAULT_POLL_TIMEOUT_SECONDS = 25;
const DEFAULT_RETRY_DELAY_MS = 5_000;
const DEFAULT_LOCK_RETRY_MS = 15_000;
const DEFAULT_CHANNEL_NAME = 'Telegram';

const GET_AND_DELETE_LUA = [
  "local value = redis.call('GET', KEYS[1])",
  "if value then redis.call('DEL', KEYS[1]) end",
  'return value',
].join('\n');

const RELEASE_LOCK_LUA = [
  "if redis.call('GET', KEYS[1]) == ARGV[1] then",
  "  return redis.call('DEL', KEYS[1])",
  'end',
  'return 0',
].join('\n');

const RENEW_LOCK_LUA = [
  "if redis.call('GET', KEYS[1]) == ARGV[1] then",
  "  return redis.call('PEXPIRE', KEYS[1], ARGV[2])",
  'end',
  'return 0',
].join('\n');

const memoryCodeStore = new Map();
let activePoller = null;

function sanitizeTelegramError(error, botToken) {
  let message = String(error?.message || 'Telegram API error');
  if (botToken) {
    message = message.split(botToken).join('[REDACTED]');
  }
  message = message.replace(/\bbot\d+:[A-Za-z0-9_-]+/gi, 'bot[REDACTED]');
  return redactResponseSnippet(message, 300) || 'Telegram API error';
}

function normalizeBotUsername(username) {
  if (typeof username !== 'string') return '';
  return username.trim().replace(/^@+/, '');
}

function buildTelegramConnectUrl(botUsername, code) {
  const cleanUsername = normalizeBotUsername(botUsername);
  if (!cleanUsername) throw new Error('Telegram bot username is not configured');
  if (!code || typeof code !== 'string') throw new Error('Connect code is required');
  return `https://t.me/${encodeURIComponent(cleanUsername)}?start=${encodeURIComponent(code)}`;
}

function parseStartCommand(text, expectedBotUsername) {
  if (typeof text !== 'string') return null;
  const match = text.trim().match(/^\/start(?:@([A-Za-z0-9_]+))?(?:\s+(\S+))?(?:\s|$)/);
  if (!match) return null;
  const [, mentionedBot, code] = match;
  if (mentionedBot && expectedBotUsername) {
    if (mentionedBot.toLowerCase() !== normalizeBotUsername(expectedBotUsername).toLowerCase()) {
      return null;
    }
  }
  return code || null;
}

function cleanupExpiredMemoryCodes(nowMs) {
  for (const [key, entry] of memoryCodeStore.entries()) {
    if (entry.expiresAt <= nowMs) memoryCodeStore.delete(key);
  }
}

function createConnectCodeStore(options = {}) {
  const getRedisClient = options.getRedisClient ?? getRedis;
  const now = options.now ?? Date.now;
  const generateCode = options.generateCode ?? (() => crypto.randomBytes(16).toString('hex'));
  const ttlSeconds = options.ttlSeconds ?? CONNECT_CODE_TTL_SECONDS;
  const ttlMs = ttlSeconds * 1000;
  const localMap = options.localMap ?? memoryCodeStore;

  async function createCode({ workspaceId, userId }) {
    if (!workspaceId || !userId) {
      throw new Error('workspaceId and userId are required to create a Telegram connect code');
    }
    const code = generateCode();
    const expiresAtMs = now() + ttlMs;
    const payload = JSON.stringify({ workspaceId, userId, expiresAt: expiresAtMs });

    cleanupExpiredMemoryCodes(now());
    let storedInRedis = false;
    try {
      const redis = getRedisClient();
      if (redis && typeof redis.set === 'function') {
        await redis.set(`${CONNECT_CODE_PREFIX}${code}`, payload, 'EX', ttlSeconds);
        storedInRedis = true;
      }
    } catch {
      storedInRedis = false;
    }

    if (!storedInRedis) {
      localMap.set(code, { workspaceId, userId, expiresAt: expiresAtMs });
    }

    return {
      code,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  async function consumeCode(code) {
    if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(code)) {
      return null;
    }

    const nowMs = now();
    let raw = null;
    try {
      const redis = getRedisClient();
      if (redis && typeof redis.eval === 'function') {
        raw = await redis.eval(GET_AND_DELETE_LUA, 1, `${CONNECT_CODE_PREFIX}${code}`);
      }
    } catch {
      raw = null;
    }

    if (raw) {
      localMap.delete(code);
      try {
        const parsed = JSON.parse(raw);
        if (!parsed?.workspaceId || !parsed?.userId) return null;
        if (typeof parsed.expiresAt === 'number' && parsed.expiresAt <= nowMs) return null;
        return { workspaceId: parsed.workspaceId, userId: parsed.userId };
      } catch {
        return null;
      }
    }

    const entry = localMap.get(code);
    if (!entry) return null;
    localMap.delete(code);
    if (entry.expiresAt <= nowMs) return null;
    return { workspaceId: entry.workspaceId, userId: entry.userId };
  }

  return { createCode, consumeCode };
}

const defaultCodeStore = createConnectCodeStore();

async function callTelegramApi(method, params, options = {}) {
  const botToken = options.botToken ?? process.env.TELEGRAM_BOT_TOKEN;
  if (!botToken) throw new Error('Telegram bot token is not configured');
  const fetchFn = options.safeFetch ?? safeFetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const url = `https://api.telegram.org/bot${botToken}/${method}`;

  let response;
  try {
    response = await fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params || {}),
      timeoutMs,
      maxResponseBytes: 1024 * 1024,
      signal: options.signal,
    });
  } catch (error) {
    const safeError = new Error(sanitizeTelegramError(error, botToken));
    if (error?.code) safeError.code = error.code;
    throw safeError;
  }

  let parsed = null;
  if (typeof response?.bodyText === 'string' && response.bodyText.trim()) {
    try {
      parsed = JSON.parse(response.bodyText);
    } catch {
      parsed = null;
    }
  }

  if (response.status < 200 || response.status >= 300 || (parsed && parsed.ok === false)) {
    const description = parsed?.description || `HTTP ${response.status || 'unknown'}`;
    const err = new Error(sanitizeTelegramError(new Error(`Telegram API ${method} failed: ${description}`), botToken));
    err.status = response.status;
    err.telegramErrorCode = parsed?.error_code;
    throw err;
  }

  return parsed;
}

async function sendTelegramReply({ chatId, text, botToken, safeFetch: fetchFn, signal }) {
  return callTelegramApi(
    'sendMessage',
    {
      chat_id: String(chatId),
      text: String(text),
      disable_web_page_preview: true,
    },
    { botToken, safeFetch: fetchFn, timeoutMs: 10_000, signal },
  );
}

async function upsertTelegramChannel(db, { workspaceId, userId, chatId }) {
  const recipient = String(chatId);
  const existing = await db.notificationChannelEndpoint.findFirst({
    where: { workspaceId, channel: 'TELEGRAM' },
  });

  if (existing) {
    return db.notificationChannelEndpoint.update({
      where: { id: existing.id },
      data: { recipient },
    });
  }

  return db.notificationChannelEndpoint.create({
    data: {
      workspaceId,
      userId,
      name: DEFAULT_CHANNEL_NAME,
      channel: 'TELEGRAM',
      recipient,
    },
  });
}

async function handleTelegramUpdate(update, options = {}) {
  const message = update?.message;
  const text = message?.text;
  const chatId = message?.chat?.id;
  if (typeof text !== 'string' || chatId === undefined || chatId === null) {
    return { handled: false, reason: 'IGNORED_UPDATE' };
  }

  const botUsername = normalizeBotUsername(options.botUsername ?? process.env.TELEGRAM_BOT_USERNAME);
  const botToken = options.botToken ?? process.env.TELEGRAM_BOT_TOKEN;
  if (!text.trim().startsWith('/start')) {
    return { handled: false, reason: 'NOT_START_COMMAND' };
  }

  const code = parseStartCommand(text, botUsername);
  const log = options.logger ?? logger;
  const replyFn = options.sendReply ?? ((reply) => sendTelegramReply({
    ...reply,
    botToken,
    safeFetch: options.safeFetch,
  }));

  if (!code) {
    try {
      await replyFn({
        chatId,
        text: 'To connect Telegram alerts, click "Connect Telegram" in Downhint Settings.',
      });
    } catch (error) {
      log.warn({ error: sanitizeTelegramError(error, botToken) }, 'Failed to send Telegram start instructions');
    }
    return { handled: true, connected: false, reason: 'MISSING_CODE' };
  }

  const codeStore = options.codeStore ?? defaultCodeStore;
  const link = await codeStore.consumeCode(code);
  if (!link) {
    try {
      await replyFn({
        chatId,
        text: 'This connection link is invalid or has expired. Please click "Connect Telegram" in Downhint to generate a new link.',
      });
    } catch (error) {
      log.warn({ error: sanitizeTelegramError(error, botToken) }, 'Failed to send Telegram expired-link reply');
    }
    return { handled: true, connected: false, reason: 'INVALID_OR_EXPIRED_CODE' };
  }

  const db = options.db ?? getDb();
  const channel = await upsertTelegramChannel(db, {
    workspaceId: link.workspaceId,
    userId: link.userId,
    chatId,
  });

  log.info({ workspaceId: link.workspaceId, channelId: channel?.id }, 'Telegram alert channel connected');

  try {
    await replyFn({ chatId, text: 'Connected' });
  } catch (error) {
    log.warn(
      { workspaceId: link.workspaceId, error: sanitizeTelegramError(error, botToken) },
      'Telegram connected, but confirmation reply failed',
    );
  }

  return { handled: true, connected: true, workspaceId: link.workspaceId, channelId: channel?.id };
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (typeof timer.unref === 'function') timer.unref();
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function createTelegramPoller(options = {}) {
  const botToken = options.botToken ?? process.env.TELEGRAM_BOT_TOKEN;
  const botUsername = normalizeBotUsername(options.botUsername ?? process.env.TELEGRAM_BOT_USERNAME);
  const pollTimeoutSeconds = options.pollTimeoutSeconds ?? DEFAULT_POLL_TIMEOUT_SECONDS;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const lockRetryMs = options.lockRetryMs ?? DEFAULT_LOCK_RETRY_MS;
  const fetchFn = options.safeFetch ?? safeFetch;
  const getRedisClient = options.getRedisClient ?? getRedis;
  const log = options.logger ?? logger;
  const instanceId = options.instanceId ?? crypto.randomUUID();
  const useLock = options.useLock !== false;
  const updateHandler = options.handleUpdate ?? ((update) => handleTelegramUpdate(update, {
    db: options.db,
    codeStore: options.codeStore,
    botToken,
    botUsername,
    safeFetch: fetchFn,
    logger: log,
  }));

  let running = false;
  let stopRequested = false;
  let offset = 0;
  let abortController = null;
  let loopPromise = null;
  let holdsLock = false;

  async function tryAcquireLock() {
    if (!useLock) return true;
    try {
      const redis = getRedisClient();
      if (!redis || typeof redis.set !== 'function') return true;
      if (holdsLock && typeof redis.eval === 'function') {
        const renewed = await redis.eval(RENEW_LOCK_LUA, 1, POLLER_LOCK_KEY, instanceId, POLLER_LOCK_TTL_MS);
        if (renewed === 1) return true;
        holdsLock = false;
      }
      const acquired = await redis.set(POLLER_LOCK_KEY, instanceId, 'PX', POLLER_LOCK_TTL_MS, 'NX');
      holdsLock = acquired === 'OK';
      return holdsLock;
    } catch {
      // Redis unavailable — fall back to single-process polling guard.
      return true;
    }
  }

  async function releaseLock() {
    if (!useLock || !holdsLock) return;
    holdsLock = false;
    try {
      const redis = getRedisClient();
      if (redis && typeof redis.eval === 'function') {
        await redis.eval(RELEASE_LOCK_LUA, 1, POLLER_LOCK_KEY, instanceId);
      }
    } catch {
      // Lock expires automatically via TTL.
    }
  }

  async function runLoop() {
    log.info({ botUsername: botUsername || undefined }, 'Telegram long poller started');
    while (!stopRequested) {
      const hasLock = await tryAcquireLock();
      if (!hasLock) {
        await sleep(lockRetryMs, abortController.signal);
        continue;
      }

      try {
        const result = await callTelegramApi(
          'getUpdates',
          {
            offset,
            timeout: pollTimeoutSeconds,
            allowed_updates: ['message'],
          },
          {
            botToken,
            safeFetch: fetchFn,
            timeoutMs: (pollTimeoutSeconds + 10) * 1000,
            signal: abortController.signal,
          },
        );

        const updates = Array.isArray(result?.result) ? result.result : [];
        for (const update of updates) {
          if (typeof update?.update_id === 'number') {
            offset = Math.max(offset, update.update_id + 1);
          }
          try {
            await updateHandler(update);
          } catch (error) {
            log.error(
              { error: sanitizeTelegramError(error, botToken) },
              'Failed to process Telegram update',
            );
          }
        }
        // Yield briefly so fast empty responses cannot starve the event loop.
        if (!stopRequested) await sleep(50, abortController.signal);
      } catch (error) {
        if (stopRequested) break;
        const status = error?.status || error?.telegramErrorCode;
        log.warn(
          { status, error: sanitizeTelegramError(error, botToken) },
          status === 409
            ? 'Telegram polling conflict detected (another poller is active); retrying after backoff'
            : 'Telegram long polling error; retrying after backoff',
        );
        await sleep(retryDelayMs, abortController.signal);
      }
    }
    await releaseLock();
    running = false;
    log.info('Telegram long poller stopped');
  }

  function start() {
    if (running) return api;
    if (!botToken || !botUsername) {
      log.warn('Telegram poller not started: TELEGRAM_BOT_TOKEN or TELEGRAM_BOT_USERNAME missing');
      return api;
    }
    stopRequested = false;
    running = true;
    abortController = new AbortController();
    loopPromise = runLoop();
    return api;
  }

  async function stop() {
    if (!running && !loopPromise) return;
    stopRequested = true;
    if (abortController) abortController.abort();
    if (loopPromise) {
      await loopPromise;
      loopPromise = null;
    }
    if (activePoller === api) activePoller = null;
  }

  const api = {
    start,
    stop,
    isRunning: () => running,
  };
  return api;
}

function startSingletonTelegramPoller(options = {}) {
  if (activePoller && activePoller.isRunning()) {
    return activePoller;
  }
  const poller = createTelegramPoller(options);
  poller.start();
  if (poller.isRunning()) {
    activePoller = poller;
  }
  return poller;
}

function clearTelegramMemoryCodes() {
  memoryCodeStore.clear();
}

module.exports = {
  CONNECT_CODE_TTL_SECONDS,
  CONNECT_CODE_TTL_MS,
  sanitizeTelegramError,
  normalizeBotUsername,
  buildTelegramConnectUrl,
  parseStartCommand,
  createConnectCodeStore,
  defaultCodeStore,
  callTelegramApi,
  sendTelegramReply,
  upsertTelegramChannel,
  handleTelegramUpdate,
  createTelegramPoller,
  startSingletonTelegramPoller,
  clearTelegramMemoryCodes,
};
