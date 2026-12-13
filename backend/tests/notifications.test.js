'use strict';

const request = require('supertest');
const jwt = require('jsonwebtoken');
const createApp = require('../src/app');
const createMockDb = require('./helpers/mockDb');
const {
  dispatchStateChangeNotification,
  retryNotification,
  NotificationEvents,
} = require('../src/notifications/notificationService');
const {
  ProviderRegistry,
  EmailProvider,
  WebhookProvider,
  BaseNotificationProvider,
  defaultRegistry,
} = require('../src/notifications/providers');
const { processMonitorCheckJob } = require('../src/queue');
const { MonitorStatus } = require('../src/lib/stateManager');
const logger = require('../src/lib/logger');
const { getVault } = require('../src/lib/secretVault');

// ── Module mocks ──────────────────────────────────────────────────────────────

jest.mock('../src/lib/db', () => ({
  getDb:        jest.fn(),
  disconnectDb: jest.fn().mockResolvedValue(undefined),
  pingDb:       jest.fn().mockResolvedValue(true),
}));

jest.mock('../src/lib/redis', () => ({
  pingRedis:       jest.fn().mockResolvedValue(true),
  disconnectRedis: jest.fn().mockResolvedValue(undefined),
  getRedis:        jest.fn(),
}));

jest.mock('../src/lib/ssrf', () => ({
  validateUrlSsrf: jest.fn().mockResolvedValue({ safe: true }),
}));

const { getDb } = require('../src/lib/db');

// ── Fixtures ──────────────────────────────────────────────────────────────────

const USER_ID    = 'user-notif-001';
const OTHER_USER = 'user-notif-002';
const MONITOR_ID = 'monitor-notif-100';

function makeToken(userId = USER_ID) {
  return jwt.sign({ sub: userId }, process.env.JWT_SECRET, { expiresIn: '15m' });
}

const AUTH_HEADER = `Bearer ${makeToken()}`;

const MONITOR_FIXTURE = {
  id:                   MONITOR_ID,
  workspaceId:          'personal_user-notif-001',
  userId:               USER_ID,
  name:                 'Payment Gateway',
  url:                  'https://payments.example.com/health',
  method:               'GET',
  intervalSeconds:      60,
  timeoutSeconds:       10,
  expectedCodes:        [200],
  enabled:              true,
  status:               MonitorStatus.UP,
  consecutiveFailures:  0,
  consecutiveSuccesses: 10,
  lastCheckedAt:        new Date('2026-03-01T12:00:00Z'),
  lastResponseTimeMs:   35,
};

const SAMPLE_NOTIFICATIONS = [
  {
    id:         'notif-001',
    workspaceId: 'personal_user-notif-001',
    userId:     USER_ID,
    monitorId:  MONITOR_ID,
    incidentId: 'inc-001',
    event:      'MONITOR_DOWN',
    channel:    'EMAIL',
    recipient:  'admin@example.com',
    subject:    '[Outage Alert] Payment Gateway is DOWN',
    body:       'Monitor is DOWN',
    status:     'DELIVERED',
    error:      null,
    attempts:   1,
    sentAt:     new Date('2026-03-01T12:00:00Z'),
    createdAt:  new Date('2026-03-01T12:00:00Z'),
  },
  {
    id:         'notif-002',
    workspaceId: 'personal_user-notif-001',
    userId:     USER_ID,
    monitorId:  MONITOR_ID,
    incidentId: 'inc-001',
    event:      'MONITOR_RECOVERED',
    channel:    'EMAIL',
    recipient:  'admin@example.com',
    subject:    '[Recovery] Payment Gateway is UP',
    body:       'Monitor has recovered',
    status:     'FAILED',
    error:      'SMTP connection timed out',
    attempts:   1,
    sentAt:     null,
    createdAt:  new Date('2026-03-01T12:05:00Z'),
  },
];

describe('Notification System for Monitoring State Changes', () => {
  let app;
  let mockDb;

  beforeEach(() => {
    mockDb = createMockDb();
    getDb.mockReturnValue(mockDb);
    app = createApp();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  // ── Dispatch & Event Triggers ──────────────────────────────────────────────

  describe('dispatchStateChangeNotification', () => {
    it('sends and records a MONITOR_DOWN notification on outage transition', async () => {
      mockDb.user.findUnique.mockResolvedValue({ id: USER_ID, email: 'ops@example.com' });
      mockDb.notification.create.mockImplementation(({ data }) =>
        Promise.resolve({ id: 'notif-down-1', ...data }),
      );
      mockDb.notification.update.mockImplementation(({ data }) =>
        Promise.resolve({ id: 'notif-down-1', ...data, status: 'DELIVERED', sentAt: new Date() }),
      );

      const mockSend = jest.fn().mockResolvedValue({ messageId: 'msg-1' });
      const testRegistry = new ProviderRegistry();
      testRegistry.register('EMAIL', new EmailProvider({ sendMail: mockSend }));

      const result = await dispatchStateChangeNotification({
        monitor: MONITOR_FIXTURE,
        transition: {
          from: MonitorStatus.UP,
          to: MonitorStatus.DOWN,
          timestamp: new Date('2026-03-01T12:03:00Z'),
        },
        incident: { id: 'inc-1', cause: 'Received HTTP 503' },
        checkResult: { errorMessage: 'Received HTTP 503', errorCode: 'HTTP_ERROR' },
        db: mockDb,
        registry: testRegistry,
      });

      expect(result.delivered).toBe(true);
      expect(mockDb.notification.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          workspaceId: 'personal_user-notif-001',
          monitorId: MONITOR_ID,
          event: NotificationEvents.MONITOR_DOWN,
          recipient: 'EMAIL',
          status: 'PENDING',
        }),
      });

      expect(mockSend).toHaveBeenCalledWith(
        expect.objectContaining({
          recipient: 'ops@example.com',
          subject: expect.stringContaining('Payment Gateway is DOWN'),
        }),
      );

      expect(mockDb.notification.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'notif-down-1' },
          data: expect.objectContaining({ status: 'DELIVERED' }),
        }),
      );
    });

    it('sends and records a MONITOR_RECOVERED notification on recovery with duration', async () => {
      mockDb.user.findUnique.mockResolvedValue({ id: USER_ID, email: 'ops@example.com' });
      mockDb.notification.create.mockImplementation(({ data }) =>
        Promise.resolve({ id: 'notif-rec-1', ...data }),
      );
      mockDb.notification.update.mockImplementation(({ data }) =>
        Promise.resolve({ id: 'notif-rec-1', ...data, status: 'DELIVERED' }),
      );

      const mockSend = jest.fn().mockResolvedValue({ messageId: 'msg-rec' });
      const testRegistry = new ProviderRegistry();
      testRegistry.register('EMAIL', new EmailProvider({ sendMail: mockSend }));

      const result = await dispatchStateChangeNotification({
        monitor: MONITOR_FIXTURE,
        transition: {
          from: MonitorStatus.DOWN,
          to: MonitorStatus.UP,
          timestamp: new Date('2026-03-01T12:10:00Z'),
        },
        incident: { id: 'inc-1', durationSeconds: 420 },
        checkResult: { success: true, statusCode: 200 },
        db: mockDb,
        registry: testRegistry,
      });

      expect(result.delivered).toBe(true);
      expect(mockSend).toHaveBeenCalledWith(
        expect.objectContaining({
          subject: expect.stringContaining('Payment Gateway is UP'),
          body: expect.stringContaining('420s'),
        }),
      );
    });

    it('sends a degraded alert only when the worker marks the threshold reached', async () => {
      mockDb.user.findUnique.mockResolvedValue({ id: USER_ID, email: 'ops@example.com' });
      mockDb.notification.create.mockImplementation(({ data }) =>
        Promise.resolve({ id: 'notif-degraded-1', ...data }),
      );
      mockDb.notification.update.mockImplementation(({ data }) =>
        Promise.resolve({ id: 'notif-degraded-1', ...data, status: 'DELIVERED' }),
      );
      const mockSend = jest.fn().mockResolvedValue({ messageId: 'msg-degraded' });
      const testRegistry = new ProviderRegistry();
      testRegistry.register('EMAIL', new EmailProvider({ sendMail: mockSend }));

      await dispatchStateChangeNotification({
        monitor: MONITOR_FIXTURE,
        transition: {
          from: MonitorStatus.DEGRADED,
          to: MonitorStatus.DEGRADED,
          timestamp: new Date('2026-03-01T12:10:00Z'),
        },
        degradedAlert: true,
        checkResult: { errorMessage: 'Latency is not below the limit.' },
        db: mockDb,
        registry: testRegistry,
      });

      expect(mockDb.notification.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ event: NotificationEvents.MONITOR_DEGRADED }),
      });
      expect(mockSend).toHaveBeenCalledWith(
        expect.objectContaining({ subject: expect.stringContaining('is DEGRADED') }),
      );
    });

    it('sends a recovery alert after an alerted degraded state recovers', async () => {
      mockDb.user.findUnique.mockResolvedValue({ id: USER_ID, email: 'ops@example.com' });
      mockDb.notification.create.mockImplementation(({ data }) =>
        Promise.resolve({ id: 'notif-degraded-recovery', ...data }),
      );
      mockDb.notification.update.mockImplementation(({ data }) =>
        Promise.resolve({ id: 'notif-degraded-recovery', ...data, status: 'DELIVERED' }),
      );
      const mockSend = jest.fn().mockResolvedValue({ messageId: 'msg-degraded-recovery' });
      const testRegistry = new ProviderRegistry();
      testRegistry.register('EMAIL', new EmailProvider({ sendMail: mockSend }));

      await dispatchStateChangeNotification({
        monitor: MONITOR_FIXTURE,
        transition: {
          from: MonitorStatus.DEGRADED,
          to: MonitorStatus.UP,
          timestamp: new Date('2026-03-01T12:11:00Z'),
        },
        checkResult: { success: true, statusCode: 200 },
        db: mockDb,
        registry: testRegistry,
      });

      expect(mockDb.notification.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ event: NotificationEvents.MONITOR_RECOVERED }),
      });
    });

    it('does not send notifications for non-outage transitions (UNKNOWN -> UP or UP -> UP)', async () => {
      const result = await dispatchStateChangeNotification({
        monitor: MONITOR_FIXTURE,
        transition: {
          from: MonitorStatus.UNKNOWN,
          to: MonitorStatus.UP,
          timestamp: new Date(),
        },
        db: mockDb,
      });

      expect(result).toBeNull();
      expect(mockDb.notification.create).not.toHaveBeenCalled();
    });

    it('deduplicates the same monitor event during the five-minute cooldown', async () => {
      mockDb.user.findUnique.mockResolvedValue({ id: USER_ID, email: 'ops@example.com' });
      let priorNotification = null;
      mockDb.notification.findFirst.mockImplementation(async () => priorNotification);
      mockDb.notification.create.mockImplementation(({ data }) => {
        priorNotification = { id: 'notif-cooldown', ...data, createdAt: new Date() };
        return priorNotification;
      });
      mockDb.notification.update.mockImplementation(({ data }) =>
        Promise.resolve({ ...priorNotification, ...data, status: 'DELIVERED' }),
      );
      const mockSend = jest.fn().mockResolvedValue({ messageId: 'message' });
      const testRegistry = new ProviderRegistry();
      testRegistry.register('EMAIL', new EmailProvider({ sendMail: mockSend }));
      const params = {
        monitor: MONITOR_FIXTURE,
        transition: { from: MonitorStatus.UP, to: MonitorStatus.DOWN, timestamp: new Date() },
        db: mockDb,
        registry: testRegistry,
      };

      const first = await dispatchStateChangeNotification(params);
      const duplicate = await dispatchStateChangeNotification(params);

      expect(first.delivered).toBe(true);
      expect(duplicate.deduplicated).toBe(true);
      expect(mockSend).toHaveBeenCalledTimes(1);
      expect(mockDb.notification.create).toHaveBeenCalledTimes(1);
      const cooldownQuery = mockDb.notification.findFirst.mock.calls[0][0];
      expect(Date.now() - cooldownQuery.where.createdAt.gte.getTime()).toBeGreaterThanOrEqual(5 * 60 * 1000 - 100);
      expect(Date.now() - cooldownQuery.where.createdAt.gte.getTime()).toBeLessThan(5 * 60 * 1000 + 100);
    });

    it('does not persist or log webhook credentials when delivery fails', async () => {
      const secretValue = 'webhook-secret-marker';
      mockDb.notificationChannelEndpoint.findMany.mockResolvedValue([{
        id: 'channel-slack-1',
        name: 'Slack production',
        channel: 'SLACK',
        recipient: `https://hooks.slack.com/services/${secretValue}`,
      }]);
      const testRegistry = new ProviderRegistry();
      testRegistry.register('SLACK', {
        send: jest.fn().mockRejectedValue(new Error(`Authorization: Bearer ${secretValue}`)),
      });
      const errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});

      try {
        await dispatchStateChangeNotification({
          monitor: MONITOR_FIXTURE,
          transition: { from: MonitorStatus.UP, to: MonitorStatus.DOWN, timestamp: new Date() },
          db: mockDb,
          registry: testRegistry,
        });
      } finally {
        errorSpy.mockRestore();
      }

      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(secretValue);
      expect(JSON.stringify(mockDb.notification.create.mock.calls)).not.toContain(secretValue);
    });
  });

  // ── Fault Isolation: Notification Failures Do Not Break Monitoring ─────────

  describe('Fault isolation', () => {
    it('marks notification as FAILED without throwing when provider delivery fails', async () => {
      mockDb.user.findUnique.mockResolvedValue({ id: USER_ID, email: 'ops@example.com' });
      mockDb.notification.create.mockImplementation(({ data }) =>
        Promise.resolve({ id: 'notif-fail-1', ...data }),
      );
      mockDb.notification.update.mockImplementation(({ data }) =>
        Promise.resolve({ id: 'notif-fail-1', ...data, status: 'FAILED' }),
      );

      // Provider throws error
      const mockSend = jest.fn().mockRejectedValue(new Error('SMTP server unreachable'));
      const testRegistry = new ProviderRegistry();
      testRegistry.register('EMAIL', new EmailProvider({ sendMail: mockSend }));

      const result = await dispatchStateChangeNotification({
        monitor: MONITOR_FIXTURE,
        transition: {
          from: MonitorStatus.UP,
          to: MonitorStatus.DOWN,
          timestamp: new Date(),
        },
        db: mockDb,
        registry: testRegistry,
      });

      // Does not throw!
      expect(result.delivered).toBe(false);
      expect(result.error).toBe('SMTP server unreachable');

      expect(mockDb.notification.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'notif-fail-1' },
          data: expect.objectContaining({
            status: 'FAILED',
            error: 'SMTP server unreachable',
          }),
        }),
      );
    });

    it('guarantees worker check execution completes successfully even if notification fails', async () => {
      mockDb.monitor.findUnique.mockResolvedValue(MONITOR_FIXTURE);

      const mockCheck = jest.fn().mockResolvedValue({
        success: false,
        statusCode: 500,
        responseTimeMs: 30,
        errorCode: 'HTTP_ERROR',
        errorMessage: 'Server Error',
      });

      // State transition to DOWN
      const mockState = jest.fn().mockResolvedValue({
        currentStatus: MonitorStatus.DOWN,
        previousStatus: MonitorStatus.UP,
        hasTransition: true,
        transition: { from: MonitorStatus.UP, to: MonitorStatus.DOWN, timestamp: new Date() },
        incident: { id: 'inc-fail-test' },
      });

      // Notification function throws an unhandled error
      const failingNotificationDispatch = jest.fn().mockRejectedValue(new Error('Fatal notification crash'));

      const job = { data: { monitorId: MONITOR_ID }, id: 'job-isolation' };

      // Worker MUST NOT crash
      const outcome = await processMonitorCheckJob(job, {
        db: mockDb,
        checkMonitor: mockCheck,
        processCheckResult: mockState,
        validateUrlSsrf: jest.fn().mockResolvedValue({ safe: true }),
        dispatchStateChangeNotification: failingNotificationDispatch,
      });

      expect(outcome.outcome).toBe('PROCESSED');
      expect(outcome.status).toBe(MonitorStatus.DOWN);
      expect(outcome.hasTransition).toBe(true);
      expect(failingNotificationDispatch).toHaveBeenCalled();
    });
  });

  // ── Extensible Providers & Registry ────────────────────────────────────────

  describe('Extensible Providers and Registry', () => {
    it('delivers notifications via WebhookProvider', async () => {
      const mockFetch = jest.fn().mockResolvedValue({ ok: true, status: 200 });
      const webhookProvider = new WebhookProvider({
        fetch: mockFetch,
        resolve: async () => [{ address: '93.184.216.34', family: 4 }],
      });

      const result = await webhookProvider.send({
        recipient: 'https://hooks.slack.com/services/test',
        subject: 'Alert',
        body: 'Down',
        metadata: { event: 'MONITOR_DOWN' },
      });

      expect(result.success).toBe(true);
      expect(mockFetch.mock.calls[0][0]).toBe('https://hooks.slack.com/services/test');
      expect(mockFetch.mock.calls[0][1]).toEqual(expect.objectContaining({ method: 'POST' }));
    });

    it('rejects invalid webhook URLs in WebhookProvider', async () => {
      const webhookProvider = new WebhookProvider();
      await expect(webhookProvider.send({ recipient: 'not-a-url' })).rejects.toThrow('Invalid webhook URL');
    });

    it('allows registering custom notification providers in ProviderRegistry', () => {
      class PagerDutyProvider extends BaseNotificationProvider {
        constructor() { super('PAGERDUTY'); }
        async send() { return { success: true }; }
      }

      const registry = new ProviderRegistry();
      expect(registry.has('PAGERDUTY')).toBe(false);

      registry.register('PAGERDUTY', new PagerDutyProvider());
      expect(registry.has('PAGERDUTY')).toBe(true);
      expect(registry.get('PAGERDUTY')).toBeInstanceOf(PagerDutyProvider);
    });
  });

  // ── Recoverability & Retry ─────────────────────────────────────────────────

  describe('retryNotification', () => {
    it('retries a failed notification and updates status to DELIVERED upon success', async () => {
      const failedNotif = {
        id: 'notif-failed-retry',
        userId: USER_ID,
        channel: 'EMAIL',
        recipient: 'EMAIL',
        subject: 'Test alert',
        body: 'Test body',
        status: 'FAILED',
        attempts: 1,
      };

      mockDb.notification.findUnique.mockResolvedValue(failedNotif);
      mockDb.user.findUnique.mockResolvedValue({ id: USER_ID, email: 'user@example.com' });
      mockDb.notification.update.mockImplementation(({ data }) =>
        Promise.resolve({ ...failedNotif, ...data }),
      );

      const mockSend = jest.fn().mockResolvedValue({ id: 'msg-success' });
      const testRegistry = new ProviderRegistry();
      testRegistry.register('EMAIL', new EmailProvider({ sendMail: mockSend }));

      const result = await retryNotification('notif-failed-retry', {
        db: mockDb,
        registry: testRegistry,
      });

      expect(result.delivered).toBe(true);
      expect(mockSend).toHaveBeenCalledWith(
        expect.objectContaining({ recipient: 'user@example.com' }),
      );
      expect(mockDb.notification.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'DELIVERED',
            error: null,
          }),
        }),
      );
    });

    it('throws when retrying non-existent notification', async () => {
      mockDb.notification.findUnique.mockResolvedValue(null);
      await expect(retryNotification('does-not-exist', { db: mockDb })).rejects.toThrow('Notification not found');
    });
  });

  // ── API Endpoints ──────────────────────────────────────────────────────────

  describe('Notification API routes', () => {
    beforeEach(() => {
      mockDb.monitor.findFirst.mockResolvedValue(MONITOR_FIXTURE);
      mockDb.notification.findMany.mockResolvedValue(SAMPLE_NOTIFICATIONS);
      mockDb.notification.count.mockResolvedValue(SAMPLE_NOTIFICATIONS.length);
    });

    it('GET /api/v1/monitors/:id/notifications returns paginated notifications for owned monitor', async () => {
      const res = await request(app)
        .get(`/api/v1/monitors/${MONITOR_ID}/notifications`)
        .set('Authorization', AUTH_HEADER);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.pagination.total).toBe(2);

      const notif = res.body.data[0];
      expect(notif.event).toBe('MONITOR_DOWN');
      expect(notif.status).toBe('DELIVERED');
      expect(notif.recipient).toBe('EMAIL');
    });

    it('returns 404 when querying notifications for a monitor owned by another user', async () => {
      mockDb.monitor.findFirst.mockResolvedValue(null);

      const res = await request(app)
        .get(`/api/v1/monitors/${MONITOR_ID}/notifications`)
        .set('Authorization', `Bearer ${makeToken(OTHER_USER)}`);

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });

    it('GET /api/v1/notifications returns user-level notification history', async () => {
      const webhookUrl = 'https://hooks.slack.com/services/private-secret';
      mockDb.notification.findMany.mockResolvedValue([{
        ...SAMPLE_NOTIFICATIONS[0],
        channel: 'WEBHOOK',
        recipient: webhookUrl,
      }]);

      const res = await request(app)
        .get('/api/v1/notifications?status=DELIVERED')
        .set('Authorization', AUTH_HEADER);

      expect(res.status).toBe(200);
      expect(res.body.data[0].recipient).toBe('[REDACTED]');
      expect(JSON.stringify(res.body)).not.toContain(webhookUrl);
      expect(mockDb.notification.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            workspaceId: 'personal_user-notif-001',
            status: 'DELIVERED',
          }),
        }),
      );
    });

    it('creates a notification channel owned by the authenticated account', async () => {
      mockDb.notificationChannelEndpoint.create.mockImplementation(({ data }) =>
        Promise.resolve({ id: 'channel-email-1', ...data, createdAt: new Date(), updatedAt: new Date() }),
      );

      const res = await request(app)
        .post('/api/v1/notifications/channels')
        .set('Authorization', AUTH_HEADER)
        .send({ channel: 'EMAIL', name: 'Operations', recipient: 'ops@example.com' });

      expect(res.status).toBe(201);
      expect(res.body.data.channel).toBe('EMAIL');
      expect(mockDb.notificationChannelEndpoint.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ userId: USER_ID, name: 'Operations' }),
      });
    });

    it('updates an owned channel and returns only secret references', async () => {
      mockDb.notificationChannelEndpoint.findFirst.mockResolvedValue({
        id: 'channel-email-1',
        userId: USER_ID,
        workspaceId: 'personal_user-notif-001',
        name: 'Operations',
        channel: 'EMAIL',
        recipient: 'ops@example.com',
      });
      mockDb.notificationChannelEndpoint.update.mockImplementation(({ data }) => ({
        id: 'channel-email-1',
        userId: USER_ID,
        name: data.name,
        channel: 'EMAIL',
        recipient: data.recipient,
        targetSecretId: 'private-secret-id',
        createdAt: new Date(),
        updatedAt: new Date(),
      }));

      const res = await request(app)
        .patch('/api/v1/notifications/channels/channel-email-1')
        .set('Authorization', AUTH_HEADER)
        .send({ name: 'Primary operations', recipient: 'primary@example.com' });

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual(expect.objectContaining({
        name: 'Primary operations',
        recipient: 'primary@example.com',
      }));
      expect(res.body.data.targetSecretId).toBe('private-secret-id');
      expect(JSON.stringify(res.body)).not.toContain('private-webhook-url');
    });

    it('validates and encrypts a replacement webhook before updating its channel', async () => {
      const channel = {
        id: 'channel-slack-1',
        userId: USER_ID,
        workspaceId: 'personal_user-notif-001',
        name: 'Slack alerts',
        channel: 'SLACK',
        recipient: null,
        targetSecretId: 'secret-slack-1',
      };
      mockDb.notificationChannelEndpoint.findFirst.mockResolvedValue(channel);
      mockDb.secret.findFirst.mockResolvedValue({
        id: 'secret-slack-1',
        userId: USER_ID,
        kind: 'SLACK_WEBHOOK_URL',
        ...getVault().encrypt('https://hooks.slack.com/services/T000/B000/old'),
      });
      mockDb.secret.update.mockResolvedValue({ id: 'secret-slack-1' });
      mockDb.notificationChannelEndpoint.update.mockImplementation(({ data }) => ({
        ...channel,
        ...data,
      }));

      const replacementUrl = 'https://hooks.slack.com/services/T000/B000/new';
      const res = await request(app)
        .patch('/api/v1/notifications/channels/channel-slack-1')
        .set('Authorization', AUTH_HEADER)
        .send({ webhookUrl: replacementUrl });

      expect(res.status).toBe(200);
      expect(mockDb.secret.update).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ id: 'secret-slack-1' }),
        data: expect.objectContaining({ ciphertext: expect.any(String) }),
      }));
      expect(JSON.stringify(mockDb.secret.update.mock.calls)).not.toContain(replacementUrl);
      expect(JSON.stringify(res.body)).not.toContain(replacementUrl);
    });

    it('does not replace a stored webhook when the new URL is invalid', async () => {
      mockDb.notificationChannelEndpoint.findFirst.mockResolvedValue({
        id: 'channel-slack-1',
        userId: USER_ID,
        workspaceId: 'personal_user-notif-001',
        name: 'Slack alerts',
        channel: 'SLACK',
        targetSecretId: 'secret-slack-1',
      });
      mockDb.secret.findFirst.mockResolvedValue({
        id: 'secret-slack-1',
        userId: USER_ID,
        kind: 'SLACK_WEBHOOK_URL',
        ...getVault().encrypt('https://hooks.slack.com/services/T000/B000/old'),
      });

      const res = await request(app)
        .patch('/api/v1/notifications/channels/channel-slack-1')
        .set('Authorization', AUTH_HEADER)
        .send({ webhookUrl: 'https://hooks.slack.com.evil.example/services/a/b/c' });

      expect(res.status).toBe(400);
      expect(mockDb.secret.update).not.toHaveBeenCalled();
      expect(mockDb.notificationChannelEndpoint.update).not.toHaveBeenCalled();
    });

    it('rejects a Slack hook URL outside the allowed host even when it is vault-backed', async () => {
      mockDb.secret.findFirst.mockResolvedValue({
        id: 'secret-slack-url',
        userId: USER_ID,
        kind: 'SLACK_WEBHOOK_URL',
        ...getVault().encrypt('https://hooks.slack.com.evil.example/services/a/b/c'),
      });

      const res = await request(app)
        .post('/api/v1/notifications/channels')
        .set('Authorization', AUTH_HEADER)
        .send({
          channel: 'SLACK',
          name: 'Unsafe Slack',
          targetSecretId: 'secret-slack-url',
        });

      expect(res.status).toBe(400);
      expect(mockDb.notificationChannelEndpoint.create).not.toHaveBeenCalled();
    });

    it('sends a test message only through an owned notification channel', async () => {
      mockDb.notificationChannelEndpoint.findFirst.mockResolvedValue({
        id: 'channel-email-1',
        userId: USER_ID,
        name: 'Operations',
        channel: 'EMAIL',
        recipient: 'ops@example.com',
      });
      const send = jest.fn().mockResolvedValue({ success: true });
      const previousProvider = defaultRegistry.get('EMAIL');
      defaultRegistry.register('EMAIL', { send });

      let res;
      try {
        res = await request(app)
          .post('/api/v1/notifications/channels/channel-email-1/test')
          .set('Authorization', AUTH_HEADER);
      } finally {
        defaultRegistry.register('EMAIL', previousProvider);
      }

      expect(res.status).toBe(200);
      expect(res.body.data.delivered).toBe(true);
      expect(send).toHaveBeenCalledWith(expect.objectContaining({
        recipient: 'ops@example.com',
        subject: 'PulseWatch test message',
      }));
    });

    it('POST /api/v1/notifications/:id/retry triggers notification retry', async () => {
      const failedNotif = {
        ...SAMPLE_NOTIFICATIONS[1],
        workspaceId: 'personal_user-notif-001',
        userId: USER_ID,
      };

      mockDb.notification.findUnique.mockResolvedValue(failedNotif);
      mockDb.user.findUnique.mockResolvedValue({ id: USER_ID, email: 'admin@example.com' });
      mockDb.notification.update.mockImplementation(({ data }) =>
        Promise.resolve({ ...failedNotif, ...data, status: 'DELIVERED' }),
      );

      const res = await request(app)
        .post('/api/v1/notifications/notif-002/retry')
        .set('Authorization', AUTH_HEADER);

      expect(res.status).toBe(200);
      expect(res.body.delivered).toBe(true);
    });

    it('returns 400 when attempting to retry an already DELIVERED notification', async () => {
      const deliveredNotif = {
        ...SAMPLE_NOTIFICATIONS[0], // status is DELIVERED
        workspaceId: 'personal_user-notif-001',
        userId: USER_ID,
      };

      mockDb.notification.findUnique.mockResolvedValue(deliveredNotif);

      const res = await request(app)
        .post('/api/v1/notifications/notif-001/retry')
        .set('Authorization', AUTH_HEADER);

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('NOTIFICATION_ALREADY_DELIVERED');
    });

    it('returns 404 when attempting to retry a notification owned by another user', async () => {
      const notifOtherUser = {
        ...SAMPLE_NOTIFICATIONS[0],
        workspaceId: 'personal_user-notif-002',
        userId: OTHER_USER,
      };

      mockDb.notification.findUnique.mockResolvedValue(notifOtherUser);

      const res = await request(app)
        .post('/api/v1/notifications/notif-001/retry')
        .set('Authorization', AUTH_HEADER);

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });

    it('returns 401 when calling notification endpoints unauthenticated', async () => {
      const res = await request(app).get('/api/v1/notifications');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });
  });
});
