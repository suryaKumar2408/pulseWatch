'use strict';

const request = require('supertest');
const jwt = require('jsonwebtoken');

jest.mock('../src/lib/db', () => ({
  getDb: jest.fn(),
  disconnectDb: jest.fn(),
}));

jest.mock('../src/lib/redis', () => ({
  getRedis: jest.fn(() => {
    throw new Error('Redis unavailable in unit test');
  }),
  disconnectRedis: jest.fn(),
  pingRedis: jest.fn().mockResolvedValue(true),
  getRedisConnectionOptions: jest.fn(() => ({ host: 'localhost', port: 6379 })),
}));

const { getDb } = require('../src/lib/db');
const createApp = require('../src/app');
const createMockDb = require('./helpers/mockDb');
const { defaultRegistry, TelegramProvider } = require('../src/notifications/providers');
const {
  formatIstTimestamp,
  formatNotificationContent,
  dispatchStateChangeNotification,
  NotificationEvents,
} = require('../src/notifications/notificationService');
const {
  buildTelegramConnectUrl,
  parseStartCommand,
  createConnectCodeStore,
  handleTelegramUpdate,
  createTelegramPoller,
  sanitizeTelegramError,
  clearTelegramMemoryCodes,
} = require('../src/notifications/telegramBotService');
const config = require('../src/config');
const logger = require('../src/lib/logger');
const { redactSensitive } = require('../src/lib/redact');

const USER_ID = 'user-tg-1';
const WORKSPACE_ID = 'personal_user-tg-1';
const JWT_TOKEN = jwt.sign(
  { sub: USER_ID, email: 'tg@example.com' },
  process.env.JWT_SECRET,
  { expiresIn: '15m' },
);
const AUTH_HEADER = `Bearer ${JWT_TOKEN}`;

describe('Telegram alerts and bot connect flow', () => {
  let mockDb;
  let app;

  beforeEach(() => {
    clearTelegramMemoryCodes();
    mockDb = createMockDb();
    mockDb.notificationChannelEndpoint.deleteMany = jest.fn().mockResolvedValue({ count: 0 });
    mockDb.membership.findFirst.mockResolvedValue({
      workspaceId: WORKSPACE_ID,
      userId: USER_ID,
      role: 'OWNER',
      workspace: { id: WORKSPACE_ID, name: 'Personal', isPersonal: true },
    });
    getDb.mockReturnValue(mockDb);
    app = createApp();
    config.TELEGRAM_BOT_TOKEN = '123456:SECRET_BOT_TOKEN_XYZ';
    config.TELEGRAM_BOT_USERNAME = 'DownhintBot';
  });

  afterEach(() => {
    clearTelegramMemoryCodes();
    delete config.TELEGRAM_BOT_TOKEN;
    delete config.TELEGRAM_BOT_USERNAME;
    jest.clearAllMocks();
  });

  it('builds a deep link and validates /start commands', () => {
    expect(buildTelegramConnectUrl('@DownhintBot', 'abc12345')).toBe(
      'https://t.me/DownhintBot?start=abc12345',
    );
    expect(parseStartCommand('/start abc12345', 'DownhintBot')).toBe('abc12345');
    expect(parseStartCommand('/start@DownhintBot abc12345', 'DownhintBot')).toBe('abc12345');
    expect(parseStartCommand('/start@OtherBot abc12345', 'DownhintBot')).toBeNull();
    expect(parseStartCommand('/start', 'DownhintBot')).toBeNull();
  });

  it('issues single-use codes that expire in 10 minutes', async () => {
    let nowMs = 1_700_000_000_000;
    const store = createConnectCodeStore({
      now: () => nowMs,
      localMap: new Map(),
      getRedisClient: () => {
        throw new Error('offline');
      },
    });

    const first = await store.createCode({ workspaceId: 'ws-1', userId: 'u-1' });
    expect(first.code).toMatch(/^[a-f0-9]{32}$/);
    expect(new Date(first.expiresAt).getTime() - nowMs).toBe(10 * 60 * 1000);

    // Single-use: first consume succeeds, second fails
    expect(await store.consumeCode(first.code)).toEqual({ workspaceId: 'ws-1', userId: 'u-1' });
    expect(await store.consumeCode(first.code)).toBeNull();

    // Expiry: after 10 minutes, consume returns null
    const second = await store.createCode({ workspaceId: 'ws-2', userId: 'u-2' });
    nowMs += 10 * 60 * 1000;
    expect(await store.consumeCode(second.code)).toBeNull();
  });

  it('handles /start <code>, saves chat_id to the workspace channel, and replies Connected', async () => {
    const codeStore = createConnectCodeStore({
      localMap: new Map(),
      getRedisClient: () => {
        throw new Error('offline');
      },
    });
    const { code } = await codeStore.createCode({ workspaceId: 'ws-abc', userId: 'u-abc' });
    const sendReply = jest.fn().mockResolvedValue({ ok: true });
    mockDb.notificationChannelEndpoint.findFirst.mockResolvedValue(null);
    mockDb.notificationChannelEndpoint.create.mockImplementation(({ data }) => (
      Promise.resolve({ id: 'ch-tg-1', ...data })
    ));

    const outcome = await handleTelegramUpdate(
      { update_id: 1, message: { text: `/start ${code}`, chat: { id: 987654321 } } },
      { db: mockDb, codeStore, sendReply, botUsername: 'DownhintBot', botToken: '123:SECRET' },
    );

    expect(outcome).toEqual({
      handled: true,
      connected: true,
      workspaceId: 'ws-abc',
      channelId: 'ch-tg-1',
    });
    expect(mockDb.notificationChannelEndpoint.create).toHaveBeenCalledWith({
      data: {
        workspaceId: 'ws-abc',
        userId: 'u-abc',
        name: 'Telegram',
        channel: 'TELEGRAM',
        recipient: '987654321',
      },
    });
    expect(sendReply).toHaveBeenCalledWith({ chatId: 987654321, text: 'Connected' });

    // Reusing the same code fails
    const replay = await handleTelegramUpdate(
      { update_id: 2, message: { text: `/start ${code}`, chat: { id: 111111 } } },
      { db: mockDb, codeStore, sendReply, botUsername: 'DownhintBot', botToken: '123:SECRET' },
    );
    expect(replay.connected).toBe(false);
    expect(replay.reason).toBe('INVALID_OR_EXPIRED_CODE');
  });

  it('scrubs bot tokens from errors and redacted log objects', () => {
    const token = '999888:AAFakeBotTokenSecret_12345';
    const urlErr = new Error(`Failed request to https://api.telegram.org/bot${token}/getUpdates`);
    expect(sanitizeTelegramError(urlErr, token)).not.toContain(token);
    expect(JSON.stringify(redactSensitive({ url: urlErr.message, botToken: token }))).not.toContain(token);
  });

  it('checks Telegram JSON ok:false response and resolves token dynamically', async () => {
    process.env.TELEGRAM_BOT_TOKEN = '555:DYN_TOKEN';
    const safeFetch = jest.fn().mockResolvedValue({
      status: 200,
      ok: true,
      bodyText: JSON.stringify({ ok: false, description: 'chat not found' }),
    });
    const provider = new TelegramProvider({ safeFetch });
    try {
      await expect(provider.send({
        recipient: '12345',
        subject: 'Alert',
        body: 'Down',
      })).rejects.toThrow(/chat not found/);
    } finally {
      delete process.env.TELEGRAM_BOT_TOKEN;
    }
  });

  it('formats alert content with monitor name, URL, error, and IST timestamp', () => {
    const content = formatNotificationContent({
      monitor: {
        name: 'Client Storefront',
        url: 'https://user:pass@shop.example.com/health',
      },
      event: NotificationEvents.MONITOR_DOWN,
      transition: { from: 'UP', to: 'DOWN', timestamp: new Date('2026-12-25T11:05:00Z') },
      checkResult: { errorMessage: 'HTTP 503 Service Unavailable', errorCode: 'HTTP_ERROR' },
    });

    expect(content.body).toContain('Client Storefront');
    expect(content.body).toContain('https://shop.example.com/health');
    expect(content.body).not.toContain('user:pass');
    expect(content.body).toContain('HTTP 503 Service Unavailable');
    expect(content.body).toContain('IST');
    expect(formatIstTimestamp(new Date('2026-12-25T11:05:00Z'))).toContain('IST');
  });

  it('deduplicates notifications per incident and logs Telegram failure without throwing', async () => {
    const token = '777:LEAK_CHECK_TOKEN';
    mockDb.notificationChannelEndpoint.findMany.mockResolvedValue([{
      id: 'ch-tg-1',
      workspaceId: WORKSPACE_ID,
      channel: 'TELEGRAM',
      recipient: '424242',
    }]);
    mockDb.notification.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'notif-existing' });

    const send = jest.fn();
    defaultRegistry.register('TELEGRAM', { send });
    const dedup = await dispatchStateChangeNotification({
      monitor: {
        id: 'mon-1',
        workspaceId: WORKSPACE_ID,
        userId: USER_ID,
        name: 'API',
        url: 'https://api.example.com',
      },
      transition: { from: 'UP', to: 'DOWN', timestamp: new Date() },
      incident: { id: 'inc-99', cause: 'Timeout' },
      db: mockDb,
      registry: defaultRegistry,
    });
    expect(dedup.deduplicated).toBe(true);
    expect(send).not.toHaveBeenCalled();

    // Failure isolation & token scrubbing
    mockDb.notification.findFirst.mockResolvedValue(null);
    mockDb.notification.create.mockImplementation(({ data }) => Promise.resolve({ id: 'n-1', ...data }));
    mockDb.notification.update.mockImplementation(({ data }) => Promise.resolve({ id: 'n-1', ...data }));
    defaultRegistry.register('TELEGRAM', {
      send: jest.fn().mockRejectedValue(new Error(`POST https://api.telegram.org/bot${token}/sendMessage failed`)),
    });
    const errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});
    try {
      const failOutcome = await dispatchStateChangeNotification({
        monitor: {
          id: 'mon-1',
          workspaceId: WORKSPACE_ID,
          userId: USER_ID,
          name: 'API',
          url: 'https://api.example.com',
        },
        transition: { from: 'UP', to: 'DOWN', timestamp: new Date() },
        incident: { id: 'inc-100', cause: 'Timeout' },
        db: mockDb,
        registry: defaultRegistry,
      });
      expect(failOutcome.delivered).toBe(false);
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(token);
      expect(failOutcome.error).not.toContain(token);
    } finally {
      errorSpy.mockRestore();
      defaultRegistry.register('TELEGRAM', new TelegramProvider());
    }
  });

  it('supports connect, status, test, and disconnect API endpoints without exposing bot token', async () => {
    mockDb.notificationChannelEndpoint.findFirst.mockResolvedValue(null);

    const connectRes = await request(app)
      .post('/api/v1/notifications/telegram/connect')
      .set('Authorization', AUTH_HEADER);
    expect(connectRes.status).toBe(201);
    expect(connectRes.body.data.url).toMatch(/^https:\/\/t\.me\/DownhintBot\?start=[a-f0-9]{32}$/);
    expect(JSON.stringify(connectRes.body)).not.toContain(config.TELEGRAM_BOT_TOKEN);

    const statusRes = await request(app)
      .get('/api/v1/notifications/telegram/status')
      .set('Authorization', AUTH_HEADER);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.configured).toBe(true);
    expect(statusRes.body.data.connected).toBe(false);
    expect(JSON.stringify(statusRes.body)).not.toContain(config.TELEGRAM_BOT_TOKEN);

    mockDb.notificationChannelEndpoint.findFirst.mockResolvedValue({
      id: 'ch-tg-1',
      workspaceId: WORKSPACE_ID,
      userId: USER_ID,
      name: 'Telegram',
      channel: 'TELEGRAM',
      recipient: '123456',
    });
    const prevProvider = defaultRegistry.get('TELEGRAM');
    const mockSend = jest.fn().mockResolvedValue({ success: true });
    defaultRegistry.register('TELEGRAM', { send: mockSend });
    try {
      const testRes = await request(app)
        .post('/api/v1/notifications/telegram/test')
        .set('Authorization', AUTH_HEADER);
      expect(testRes.status).toBe(200);
      expect(testRes.body.data.delivered).toBe(true);
      expect(mockSend).toHaveBeenCalledWith(expect.objectContaining({ recipient: '123456' }));
    } finally {
      defaultRegistry.register('TELEGRAM', prevProvider);
    }

    mockDb.notificationChannelEndpoint.findMany.mockResolvedValue([{ id: 'ch-tg-1' }]);
    mockDb.notificationChannelEndpoint.deleteMany.mockResolvedValue({ count: 1 });
    const disconnectRes = await request(app)
      .delete('/api/v1/notifications/telegram')
      .set('Authorization', AUTH_HEADER);
    expect(disconnectRes.status).toBe(204);
    expect(mockDb.notificationChannelEndpoint.deleteMany).toHaveBeenCalledWith({
      where: { workspaceId: WORKSPACE_ID, channel: 'TELEGRAM' },
    });
  });

  it('stops polling cleanly and ignores duplicate start calls on a single poller', async () => {
    const safeFetch = jest.fn()
      .mockResolvedValueOnce({
        status: 200,
        ok: true,
        bodyText: JSON.stringify({
          ok: true,
          result: [{ update_id: 10, message: { text: 'hello', chat: { id: 1 } } }],
        }),
      })
      .mockImplementation((_url, options) => new Promise((resolve) => {
        const onAbort = () => resolve({ status: 200, ok: true, bodyText: JSON.stringify({ ok: true, result: [] }) });
        if (options?.signal?.aborted) return onAbort();
        options?.signal?.addEventListener('abort', onAbort, { once: true });
      }));
    const handleUpdate = jest.fn().mockResolvedValue({ handled: false });
    const poller = createTelegramPoller({
      botToken: '123:TEST',
      botUsername: 'DownhintBot',
      safeFetch,
      handleUpdate,
      useLock: false,
      pollTimeoutSeconds: 1,
      retryDelayMs: 50,
    });

    poller.start();
    poller.start(); // idempotent
    await new Promise((resolve) => setTimeout(resolve, 30));
    await poller.stop();

    expect(handleUpdate).toHaveBeenCalledTimes(1);
    expect(poller.isRunning()).toBe(false);
  });
});
