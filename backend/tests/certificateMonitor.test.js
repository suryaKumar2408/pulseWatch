'use strict';

const { EventEmitter } = require('events');
const {
  getCertificateInfo,
  notApplicableCertificateInfo,
  CERT_STATUS,
  DEFAULT_TIMEOUT_MS,
  EXPIRING_SOON_DAYS,
} = require('../src/net/certificateInfo');
const {
  checkMonitorCertificate,
  CERTIFICATE_CHECK_INTERVAL_MS,
  CERTIFICATE_ALERT_THRESHOLDS,
} = require('../src/lib/certificateMonitor');
const {
  dispatchCertificateNotification,
  formatNotificationContent,
  NotificationEvents,
} = require('../src/notifications/notificationService');
const { processMonitorCheckJob, processSslCheckJob } = require('../src/queue/healthCheckWorker');
const { MonitorScheduler, isSslCheckDue } = require('../src/scheduler/monitorScheduler');
const { summarizeClient } = require('../src/clients/summarizeClient');
const { computeReport } = require('../src/reports/monthlyReportService');
const createMockDb = require('./helpers/mockDb');

const DAY_MS = 24 * 60 * 60 * 1000;

function makeCertificate(daysRemaining, options = {}) {
  const now = options.nowMs ?? Date.now();
  const validTo = new Date(now + (daysRemaining * DAY_MS));
  const validFrom = new Date(now - (30 * DAY_MS));
  return {
    valid_from: validFrom.toUTCString(),
    valid_to: validTo.toUTCString(),
    issuer: options.issuer ?? { CN: 'Test CA', O: 'Test Org' },
    subjectaltname: options.subjectaltname ?? 'DNS:example.com',
    fingerprint256: options.fingerprint ?? 'AA:BB:CC:DD',
  };
}

function makeMockTlsSocket({ certificate, authorized = true, authorizationError = null, emitEvent = 'secureConnect', error = null, neverEmit = false } = {}) {
  const socket = new EventEmitter();
  socket.authorized = authorized;
  socket.authorizationError = authorizationError;
  socket.destroyed = false;
  socket.setTimeout = jest.fn();
  socket.getPeerCertificate = jest.fn(() => certificate);
  socket.destroy = jest.fn(() => {
    socket.destroyed = true;
  });

  if (!neverEmit) {
    process.nextTick(() => {
      if (socket.destroyed) return;
      if (emitEvent === 'error') {
        socket.emit('error', error || new Error('TLS handshake failed'));
      } else {
        socket.emit('secureConnect');
      }
    });
  }

  return socket;
}

function makeMonitorDb(monitor, maintenanceWindow = null) {
  return {
    monitor: {
      findUnique: jest.fn(async ({ where }) => (where.id === monitor.id ? monitor : null)),
      updateMany: jest.fn(async ({ where, data }) => {
        if (where.OR) {
          const checkedAt = monitor.certificateCheckedAt;
          const cutoff = where.OR[1].certificateCheckedAt.lte;
          if (checkedAt && new Date(checkedAt).getTime() > new Date(cutoff).getTime()) {
            return { count: 0 };
          }
        }
        Object.assign(monitor, data);
        return { count: 1 };
      }),
      update: jest.fn(async ({ data }) => {
        Object.assign(monitor, data);
        return monitor;
      }),
    },
    maintenanceWindow: {
      findFirst: jest.fn(async () => maintenanceWindow),
    },
  };
}

describe('getCertificateInfo', () => {
  const publicResolve = jest.fn(async () => [{ address: '93.184.216.34', family: 4 }]);

  beforeEach(() => {
    publicResolve.mockClear();
    publicResolve.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
  });

  it('uses default 10s timeout and 14-day expiring-soon threshold', () => {
    expect(DEFAULT_TIMEOUT_MS).toBe(10_000);
    expect(EXPIRING_SOON_DAYS).toBe(14);
  });

  it('connects via tls.connect to validated IP with SNI, custom port, rejectUnauthorized: false, and closes socket', async () => {
    const fixedNow = new Date('2026-06-01T00:00:00.000Z');
    const cert = makeCertificate(45, { nowMs: fixedNow.getTime() });
    const socket = makeMockTlsSocket({ certificate: cert, authorized: true });
    const tlsConnect = jest.fn(() => socket);

    const result = await getCertificateInfo('example.com', 8443, {
      resolve: publicResolve,
      tlsConnect,
      now: fixedNow,
    });

    expect(tlsConnect).toHaveBeenCalledWith({
      host: '93.184.216.34',
      port: 8443,
      servername: 'example.com',
      rejectUnauthorized: false,
    });
    expect(socket.destroy).toHaveBeenCalled();
    expect(result).toEqual({
      status: CERT_STATUS.VALID,
      valid: true,
      expiresAt: new Date(Date.parse(cert.valid_to)).toISOString(),
      validTo: new Date(Date.parse(cert.valid_to)).toISOString(),
      validFrom: new Date(Date.parse(cert.valid_from)).toISOString(),
      daysRemaining: 45,
      issuer: { CN: 'Test CA', O: 'Test Org' },
      errorCode: null,
      authorizationError: null,
      error: null,
      lastCheckedAt: fixedNow.toISOString(),
      fingerprint256: 'AA:BB:CC:DD',
    });
  });

  it('returns EXPIRING_SOON when 14 days or fewer remain on a valid certificate', async () => {
    const fixedNow = new Date('2026-06-01T00:00:00.000Z');
    const socket = makeMockTlsSocket({
      certificate: makeCertificate(14, { nowMs: fixedNow.getTime() }),
      authorized: true,
    });

    const result = await getCertificateInfo('example.com', 443, {
      resolve: publicResolve,
      tlsConnect: jest.fn(() => socket),
      now: fixedNow,
    });

    expect(result.status).toBe(CERT_STATUS.EXPIRING_SOON);
    expect(result.valid).toBe(true);
    expect(result.daysRemaining).toBe(14);
    expect(result.errorCode).toBeNull();
  });

  it('returns EXPIRED and records authorizationError for an expired certificate', async () => {
    const fixedNow = new Date('2026-06-01T00:00:00.000Z');
    const socket = makeMockTlsSocket({
      certificate: makeCertificate(-3, { nowMs: fixedNow.getTime() }),
      authorized: false,
      authorizationError: 'CERT_HAS_EXPIRED',
    });

    const result = await getCertificateInfo('example.com', 443, {
      resolve: publicResolve,
      tlsConnect: jest.fn(() => socket),
      now: fixedNow,
    });

    expect(result.status).toBe(CERT_STATUS.EXPIRED);
    expect(result.valid).toBe(false);
    expect(result.daysRemaining).toBe(-3);
    expect(result.errorCode).toBe('CERT_EXPIRED');
    expect(result.authorizationError).toBe('CERT_HAS_EXPIRED');
    expect(result.error).toBe('Certificate has expired');
    expect(socket.destroy).toHaveBeenCalled();
  });

  it('returns INVALID for hostname mismatch', async () => {
    const fixedNow = new Date('2026-06-01T00:00:00.000Z');
    const socket = makeMockTlsSocket({
      certificate: makeCertificate(45, {
        nowMs: fixedNow.getTime(),
        subjectaltname: 'DNS:other.example.org',
      }),
      authorized: false,
      authorizationError: 'ERR_TLS_CERT_ALTNAME_INVALID',
    });

    const result = await getCertificateInfo('example.com', 443, {
      resolve: publicResolve,
      tlsConnect: jest.fn(() => socket),
      now: fixedNow,
    });

    expect(result.status).toBe(CERT_STATUS.INVALID);
    expect(result.valid).toBe(false);
    expect(result.errorCode).toBe('ERR_TLS_CERT_ALTNAME_INVALID');
    expect(result.authorizationError).toBe('ERR_TLS_CERT_ALTNAME_INVALID');
    expect(result.error).toBe('Certificate hostname does not match');
  });

  it('returns INVALID for self-signed certificate', async () => {
    const fixedNow = new Date('2026-06-01T00:00:00.000Z');
    const socket = makeMockTlsSocket({
      certificate: makeCertificate(45, { nowMs: fixedNow.getTime() }),
      authorized: false,
      authorizationError: 'DEPTH_ZERO_SELF_SIGNED_CERT',
    });

    const result = await getCertificateInfo('example.com', 443, {
      resolve: publicResolve,
      tlsConnect: jest.fn(() => socket),
      now: fixedNow,
    });

    expect(result.status).toBe(CERT_STATUS.INVALID);
    expect(result.valid).toBe(false);
    expect(result.errorCode).toBe('DEPTH_ZERO_SELF_SIGNED_CERT');
    expect(result.authorizationError).toBe('DEPTH_ZERO_SELF_SIGNED_CERT');
    expect(result.error).toBe('Certificate is self-signed');
  });

  it('returns INVALID for untrusted certificate chain', async () => {
    const fixedNow = new Date('2026-06-01T00:00:00.000Z');
    const socket = makeMockTlsSocket({
      certificate: makeCertificate(45, { nowMs: fixedNow.getTime() }),
      authorized: false,
      authorizationError: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    });

    const result = await getCertificateInfo('example.com', 443, {
      resolve: publicResolve,
      tlsConnect: jest.fn(() => socket),
      now: fixedNow,
    });

    expect(result.status).toBe(CERT_STATUS.INVALID);
    expect(result.valid).toBe(false);
    expect(result.errorCode).toBe('UNABLE_TO_VERIFY_LEAF_SIGNATURE');
    expect(result.error).toBe('Certificate chain is not trusted');
  });

  it.each([
    ['loopback', '127.0.0.1'],
    ['RFC1918 10.x', '10.0.0.5'],
    ['RFC1918 172.16.x', '172.16.1.1'],
    ['RFC1918 192.168.x', '192.168.1.10'],
    ['link-local metadata', '169.254.169.254'],
    ['IPv4-mapped loopback', '::ffff:127.0.0.1'],
    ['IPv6 loopback', '::1'],
  ])('blocks SSRF target %s (%s) before opening a TLS socket', async (_label, address) => {
    const tlsConnect = jest.fn();
    const resolve = jest.fn(async () => [{ address, family: address.includes(':') ? 6 : 4 }]);

    const result = await getCertificateInfo('internal.example', 443, { resolve, tlsConnect });

    expect(result.status).toBe(CERT_STATUS.CHECK_FAILED);
    expect(result.errorCode).toBe('BLOCKED_ADDRESS');
    expect(result.validTo).toBeNull();
    expect(tlsConnect).not.toHaveBeenCalled();
  });

  it('blocks SSRF if any resolved DNS address is private', async () => {
    const tlsConnect = jest.fn();
    const resolve = jest.fn(async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '169.254.169.254', family: 4 },
    ]);

    const result = await getCertificateInfo('mixed.example', 443, { resolve, tlsConnect });

    expect(result.status).toBe(CERT_STATUS.CHECK_FAILED);
    expect(result.errorCode).toBe('BLOCKED_ADDRESS');
    expect(tlsConnect).not.toHaveBeenCalled();
  });

  it('blocks restricted non-HTTP ports before resolving or connecting', async () => {
    const resolve = jest.fn();
    const tlsConnect = jest.fn();

    const result = await getCertificateInfo('example.com', 5432, { resolve, tlsConnect });

    expect(result.status).toBe(CERT_STATUS.CHECK_FAILED);
    expect(result.errorCode).toBe('BLOCKED_PORT');
    expect(resolve).not.toHaveBeenCalled();
    expect(tlsConnect).not.toHaveBeenCalled();
  });

  it('returns CHECK_FAILED with TIMEOUT and destroys socket when handshake hangs', async () => {
    const socket = makeMockTlsSocket({ neverEmit: true });
    const tlsConnect = jest.fn(() => socket);

    const result = await getCertificateInfo('slow.example.com', 443, {
      resolve: publicResolve,
      tlsConnect,
      timeoutMs: 25,
    });

    expect(result.status).toBe(CERT_STATUS.CHECK_FAILED);
    expect(result.errorCode).toBe('TIMEOUT');
    expect(result.error).toBe('Certificate connection timed out');
    expect(socket.destroy).toHaveBeenCalled();
  });

  it('returns CHECK_FAILED on network/TLS socket error without throwing', async () => {
    const socket = makeMockTlsSocket({
      emitEvent: 'error',
      error: Object.assign(new Error('connect ECONNREFUSED internal'), { code: 'ECONNREFUSED' }),
    });

    const result = await getCertificateInfo('down.example.com', 443, {
      resolve: publicResolve,
      tlsConnect: jest.fn(() => socket),
    });

    expect(result.status).toBe(CERT_STATUS.CHECK_FAILED);
    expect(result.errorCode).toBe('ECONNREFUSED');
    expect(result.error).toBe('Certificate TLS connection failed');
    expect(socket.destroy).toHaveBeenCalled();
  });

  it('returns CHECK_FAILED when peer presents no certificate', async () => {
    const socket = makeMockTlsSocket({ certificate: {}, authorized: false });

    const result = await getCertificateInfo('nocert.example.com', 443, {
      resolve: publicResolve,
      tlsConnect: jest.fn(() => socket),
    });

    expect(result.status).toBe(CERT_STATUS.CHECK_FAILED);
    expect(result.errorCode).toBe('NO_CERTIFICATE');
  });

  it('omits SNI servername when target is a literal public IP', async () => {
    const tlsConnect = jest.fn(() => makeMockTlsSocket({
      certificate: makeCertificate(45, { subjectaltname: 'IP Address:93.184.216.34' }),
      authorized: true,
    }));

    await getCertificateInfo('93.184.216.34', 443, { tlsConnect });

    expect(tlsConnect).toHaveBeenCalledWith(expect.objectContaining({
      host: '93.184.216.34',
      port: 443,
      servername: undefined,
      rejectUnauthorized: false,
    }));
  });
});

describe('checkMonitorCertificate', () => {
  let monitor;
  let db;
  let getInfo;
  let notify;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    monitor = {
      id: 'monitor-1',
      workspaceId: 'ws-1',
      clientId: 'client-1',
      userId: 'user-1',
      name: 'Example',
      url: 'https://example.com/health',
      enabled: true,
      certificateCheckedAt: null,
      certificateInfo: null,
      certificateAlertState: null,
    };
    db = makeMonitorDb(monitor);
    getInfo = jest.fn(async () => ({
      status: CERT_STATUS.VALID,
      valid: true,
      expiresAt: makeCertificate(45).valid_to,
      validTo: makeCertificate(45).valid_to,
      validFrom: new Date(Date.now() - 30 * DAY_MS).toISOString(),
      daysRemaining: 45,
      issuer: { CN: 'Test CA' },
      errorCode: null,
      authorizationError: null,
      error: null,
      lastCheckedAt: new Date().toISOString(),
    }));
    notify = jest.fn().mockResolvedValue({ delivered: true });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('uses a 12-hour interval and [30, 14, 7, 1] thresholds', () => {
    expect(CERTIFICATE_CHECK_INTERVAL_MS).toBe(12 * 60 * 60 * 1000);
    expect(CERTIFICATE_ALERT_THRESHOLDS).toEqual([30, 14, 7, 1]);
  });

  it('checks HTTPS monitors at most once per 12 hours', async () => {
    await checkMonitorCertificate(monitor, { db, getCertificateInfo: getInfo, dispatchCertificateNotification: notify });
    const repeated = await checkMonitorCertificate(monitor, { db, getCertificateInfo: getInfo, dispatchCertificateNotification: notify });

    expect(repeated).toEqual(expect.objectContaining({ skipped: true, reason: 'CERTIFICATE_CHECK_NOT_DUE' }));
    expect(getInfo).toHaveBeenCalledTimes(1);
  });

  it('skips paused monitors without checking or alerting', async () => {
    monitor.enabled = false;
    const outcome = await checkMonitorCertificate(monitor, { db, getCertificateInfo: getInfo, dispatchCertificateNotification: notify });

    expect(outcome).toEqual({ skipped: true, reason: 'MONITOR_DISABLED' });
    expect(getInfo).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('marks HTTP monitors as NOT_APPLICABLE without contacting the network', async () => {
    monitor.url = 'http://example.com';
    const outcome = await checkMonitorCertificate(monitor, { db, getCertificateInfo: getInfo, dispatchCertificateNotification: notify });

    expect(outcome.checked).toBe(true);
    expect(monitor.certificateInfo.status).toBe(CERT_STATUS.NOT_APPLICABLE);
    expect(monitor.certificateAlertState).toBeNull();
    expect(getInfo).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('records alert state but suppresses delivery during maintenance windows (auto-queried)', async () => {
    db = makeMonitorDb(monitor, { id: 'mw-1' });
    getInfo.mockResolvedValue({
      status: CERT_STATUS.VALID,
      valid: true,
      expiresAt: makeCertificate(25).valid_to,
      validTo: makeCertificate(25).valid_to,
      daysRemaining: 25,
      issuer: { CN: 'Test CA' },
      error: null,
    });

    const outcome = await checkMonitorCertificate(monitor, {
      db,
      getCertificateInfo: getInfo,
      dispatchCertificateNotification: notify,
    });

    expect(outcome).toEqual(expect.objectContaining({
      alerts: [],
      suppressedAlertCount: 1,
    }));
    expect(monitor.certificateAlertState.thresholds).toEqual([30]);
    expect(notify).not.toHaveBeenCalled();
  });

  it('alerts once at 30, 14, 7, and 1 days left and once on expiry', async () => {
    const expiresAt = new Date(Date.now() + (45 * DAY_MS));
    getInfo.mockImplementation(async () => {
      const daysRemaining = Math.ceil((expiresAt.getTime() - Date.now()) / DAY_MS);
      const expired = Date.now() >= expiresAt.getTime();
      return {
        status: expired
          ? CERT_STATUS.EXPIRED
          : daysRemaining <= 14
            ? CERT_STATUS.EXPIRING_SOON
            : CERT_STATUS.VALID,
        valid: !expired,
        expiresAt: expiresAt.toISOString(),
        validTo: expiresAt.toISOString(),
        daysRemaining,
        issuer: { CN: 'Test CA' },
        errorCode: expired ? 'CERT_EXPIRED' : null,
        error: expired ? 'Certificate has expired' : null,
      };
    });

    for (const daysRemaining of [45, 30, 29, 14, 13, 7, 6, 1, 0, -1]) {
      jest.setSystemTime(new Date(expiresAt.getTime() - (daysRemaining * DAY_MS)));
      await checkMonitorCertificate(monitor, { db, getCertificateInfo: getInfo, dispatchCertificateNotification: notify });
    }

    expect(notify.mock.calls.map((call) => call[0].alert.threshold)).toEqual([30, 14, 7, 1, undefined]);
    expect(notify.mock.calls[4][0].alert.expired).toBe(true);
    expect(notify.mock.calls[4][0].alert.invalid).toBe(false);
  });

  it('deduplicates threshold and invalid alerts and resets them after certificate renewal', async () => {
    const validTo = new Date(Date.now() + (30 * DAY_MS)).toISOString();
    getInfo.mockResolvedValue({
      status: CERT_STATUS.VALID,
      valid: true,
      expiresAt: validTo,
      validTo,
      daysRemaining: 30,
      issuer: { CN: 'Test CA' },
      fingerprint256: 'OLD-FP',
      error: null,
    });

    await checkMonitorCertificate(monitor, { db, getCertificateInfo: getInfo, dispatchCertificateNotification: notify });
    jest.advanceTimersByTime(CERTIFICATE_CHECK_INTERVAL_MS);
    await checkMonitorCertificate(monitor, { db, getCertificateInfo: getInfo, dispatchCertificateNotification: notify });
    expect(notify).toHaveBeenCalledTimes(1);

    const renewedValidTo = new Date(Date.now() + (30 * DAY_MS)).toISOString();
    getInfo.mockResolvedValue({
      status: CERT_STATUS.VALID,
      valid: true,
      expiresAt: renewedValidTo,
      validTo: renewedValidTo,
      daysRemaining: 30,
      issuer: { CN: 'Renewed CA' },
      fingerprint256: 'NEW-FP',
      error: null,
    });

    jest.advanceTimersByTime(CERTIFICATE_CHECK_INTERVAL_MS);
    await checkMonitorCertificate(monitor, { db, getCertificateInfo: getInfo, dispatchCertificateNotification: notify });
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('alerts once immediately for a non-expired invalid certificate', async () => {
    const validTo = new Date(Date.now() + (45 * DAY_MS)).toISOString();
    getInfo.mockResolvedValue({
      status: CERT_STATUS.INVALID,
      valid: false,
      expiresAt: validTo,
      validTo,
      daysRemaining: 45,
      issuer: { CN: 'Untrusted CA' },
      errorCode: 'DEPTH_ZERO_SELF_SIGNED_CERT',
      error: 'Certificate is self-signed',
    });

    await checkMonitorCertificate(monitor, { db, getCertificateInfo: getInfo, dispatchCertificateNotification: notify });
    jest.advanceTimersByTime(CERTIFICATE_CHECK_INTERVAL_MS);
    await checkMonitorCertificate(monitor, { db, getCertificateInfo: getInfo, dispatchCertificateNotification: notify });

    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({
      alert: expect.objectContaining({ invalid: true, expired: false }),
    }));
  });

  it('does not treat CHECK_FAILED as expired or invalid and preserves prior alert state', async () => {
    monitor.certificateAlertState = {
      certificateIdentity: 'existing-cert',
      thresholds: [30],
      expired: false,
      invalid: false,
    };
    getInfo.mockResolvedValue({
      status: CERT_STATUS.CHECK_FAILED,
      valid: false,
      expiresAt: null,
      validTo: null,
      daysRemaining: null,
      issuer: null,
      errorCode: 'TIMEOUT',
      error: 'Certificate connection timed out',
    });

    await checkMonitorCertificate(monitor, { db, getCertificateInfo: getInfo, dispatchCertificateNotification: notify });

    expect(monitor.certificateInfo).toEqual(expect.objectContaining({
      status: CERT_STATUS.CHECK_FAILED,
      errorCode: 'TIMEOUT',
    }));
    expect(monitor.certificateAlertState).toEqual({
      certificateIdentity: 'existing-cert',
      thresholds: [30],
      expired: false,
      invalid: false,
    });
    expect(notify).not.toHaveBeenCalled();
  });
});

describe('certificate notifications, worker isolation, scheduler, summary, and reports', () => {
  it('formats distinct MONITOR_CERTIFICATE messages for expiring, expired, and invalid certs', () => {
    const monitor = { name: 'Shop', url: 'https://shop.example.com' };
    const info = { expiresAt: '2026-06-15T00:00:00.000Z' };

    const expiring = formatNotificationContent({
      monitor,
      event: NotificationEvents.MONITOR_CERTIFICATE,
      certificateAlert: { threshold: 14, daysRemaining: 12, expired: false, invalid: false },
      certificateInfo: info,
    });
    expect(expiring.subject).toContain('expires in 12 days (the 14-day warning)');

    const expired = formatNotificationContent({
      monitor,
      event: NotificationEvents.MONITOR_CERTIFICATE,
      certificateAlert: { expired: true, invalid: false, error: 'Certificate has expired' },
      certificateInfo: info,
    });
    expect(expired.subject).toContain('TLS certificate has expired');

    const invalid = formatNotificationContent({
      monitor,
      event: NotificationEvents.MONITOR_CERTIFICATE,
      certificateAlert: { expired: false, invalid: true, error: 'Certificate is self-signed' },
      certificateInfo: info,
    });
    expect(invalid.subject).toContain('has an invalid TLS certificate');
    expect(invalid.body).toContain('Certificate is self-signed');
  });

  it('delivers certificate alerts through Telegram channel without state-change cooldown', async () => {
    const db = createMockDb();
    const send = jest.fn().mockResolvedValue({ success: true });
    db.notificationChannelEndpoint.findMany.mockResolvedValue([{
      id: 'tg-1',
      channel: 'TELEGRAM',
      recipient: '123456789',
    }]);

    await dispatchCertificateNotification({
      monitor: {
        id: 'monitor-1',
        workspaceId: 'ws-1',
        userId: 'user-1',
        name: 'Example',
        url: 'https://example.com',
        notificationChannelsConfigured: true,
        notificationChannelIds: ['tg-1'],
      },
      certificateInfo: {
        status: CERT_STATUS.EXPIRING_SOON,
        expiresAt: '2026-02-15T00:00:00.000Z',
        daysRemaining: 14,
        issuer: { CN: 'Test CA' },
        valid: true,
        error: null,
      },
      alert: { threshold: 14, daysRemaining: 14, expired: false, invalid: false },
      db,
      registry: { get: () => ({ send }) },
    });

    expect(db.notification.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ event: 'MONITOR_CERTIFICATE', channel: 'TELEGRAM' }),
    }));
    expect(db.notification.findFirst).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      recipient: '123456789',
      metadata: expect.objectContaining({ event: 'MONITOR_CERTIFICATE' }),
    }));
  });

  it('isolates SSL errors from uptime check jobs so UP/DOWN status is unaffected', async () => {
    const monitor = {
      id: 'mon-1',
      userId: 'user-1',
      name: 'API',
      url: 'https://example.com',
      enabled: true,
      timeoutSeconds: 5,
    };
    const db = createMockDb();
    db.monitor.findUnique.mockResolvedValue(monitor);
    db.monitor.updateMany.mockResolvedValue({ count: 1 });

    const outcome = await processMonitorCheckJob(
      { data: { monitorId: 'mon-1' }, id: 'job-ssl-isolation' },
      {
        db,
        checkMonitor: jest.fn().mockResolvedValue({ success: true, statusCode: 200, responseTimeMs: 42 }),
        processCheckResult: jest.fn().mockResolvedValue({
          monitor,
          previousStatus: 'UP',
          currentStatus: 'UP',
          hasTransition: false,
          underMaintenance: false,
        }),
        getCertificateInfo: jest.fn().mockRejectedValue(new Error('unexpected TLS crash')),
      },
    );

    expect(outcome.outcome).toBe('PROCESSED');
    expect(outcome.status).toBe('UP');
    expect(outcome.certificate).toEqual({ checked: false, error: 'CERTIFICATE_CHECK_ERROR' });
  });

  it('runs standalone SSL job separately and skips paused monitors', async () => {
    const paused = { id: 'mon-paused', url: 'https://example.com', enabled: false };
    const db = makeMonitorDb(paused);
    const getInfo = jest.fn();

    const outcome = await processSslCheckJob(
      { data: { monitorId: 'mon-paused' }, id: 'ssl-job-1' },
      { db, getCertificateInfo: getInfo },
    );

    expect(outcome).toEqual({ skipped: true, reason: 'MONITOR_DISABLED', monitorId: 'mon-paused' });
    expect(getInfo).not.toHaveBeenCalled();
  });

  it('schedules unchecked and 12h-overdue HTTPS monitors and skips fresh ones', async () => {
    const now = new Date('2026-06-01T12:00:00.000Z');
    const monitors = [
      { id: 'never', url: 'https://a.example', enabled: true, intervalSeconds: 60, lastCheckedAt: now, certificateCheckedAt: null },
      { id: 'overdue', url: 'https://b.example', enabled: true, intervalSeconds: 60, lastCheckedAt: now, certificateCheckedAt: new Date(now.getTime() - CERTIFICATE_CHECK_INTERVAL_MS) },
      { id: 'fresh', url: 'https://c.example', enabled: true, intervalSeconds: 60, lastCheckedAt: now, certificateCheckedAt: new Date(now.getTime() - 60_000) },
      { id: 'http-done', url: 'http://d.example', enabled: true, intervalSeconds: 60, lastCheckedAt: now, certificateInfo: notApplicableCertificateInfo(now) },
      { id: 'http-new', url: 'http://e.example', enabled: true, intervalSeconds: 60, lastCheckedAt: now, certificateInfo: null },
    ];

    expect(isSslCheckDue(monitors[0], now)).toBe(true);
    expect(isSslCheckDue(monitors[1], now)).toBe(true);
    expect(isSslCheckDue(monitors[2], now)).toBe(false);
    expect(isSslCheckDue(monitors[3], now)).toBe(false);
    expect(isSslCheckDue(monitors[4], now)).toBe(true);

    const db = createMockDb();
    db.monitor.findMany.mockResolvedValue(monitors);
    const enqueueHealthCheck = jest.fn().mockResolvedValue({ id: 'hc' });
    const enqueueSslCheck = jest.fn().mockResolvedValue({ id: 'ssl' });
    const scheduler = new MonitorScheduler({ db, enqueueHealthCheck, enqueueSslCheck });

    const outcome = await scheduler.tick(now);
    await scheduler.stop();

    expect(outcome.sslDispatchedIds).toEqual(['never', 'overdue', 'http-new']);
    expect(enqueueSslCheck).toHaveBeenCalledWith('never', expect.objectContaining({ jobId: expect.stringMatching(/^ssl:never:\d+$/) }));
  });

  it('computes client lowestSslDays across HTTPS monitors only and maps new statuses in reports', () => {
    const summary = summarizeClient({
      id: 'client-1',
      name: 'Acme',
      monitors: [
        { id: 'm1', url: 'https://a.example', status: 'UP', certificateInfo: { status: 'VALID', daysRemaining: 45 }, _count: { incidents: 0 } },
        { id: 'm2', url: 'https://b.example', status: 'UP', certificateInfo: { status: 'EXPIRING_SOON', daysRemaining: 6 }, _count: { incidents: 0 } },
        { id: 'm3', url: 'http://c.example', status: 'UP', certificateInfo: { status: 'NOT_APPLICABLE', daysRemaining: 1 }, _count: { incidents: 0 } },
        { id: 'm4', url: 'https://d.example', status: 'UP', certificateInfo: { status: 'CHECK_FAILED', daysRemaining: null }, _count: { incidents: 0 } },
      ],
    });
    expect(summary.lowestSslDays).toBe(6);

    const report = computeReport([
      { monitorId: 'm1', monitorName: 'Valid', monitorUrl: 'https://a.example', certificateInfo: { status: 'VALID', daysRemaining: 45 } },
      { monitorId: 'm2', monitorName: 'Soon', monitorUrl: 'https://b.example', certificateInfo: { status: 'EXPIRING_SOON', daysRemaining: 6 } },
      { monitorId: 'm3', monitorName: 'Expired', monitorUrl: 'https://c.example', certificateInfo: { status: 'EXPIRED', daysRemaining: -2 } },
      { monitorId: 'm4', monitorName: 'Invalid', monitorUrl: 'https://d.example', certificateInfo: { status: 'INVALID', daysRemaining: 30 } },
      { monitorId: 'm5', monitorName: 'Failed', monitorUrl: 'https://e.example', certificateInfo: { status: 'CHECK_FAILED', daysRemaining: null } },
      { monitorId: 'm6', monitorName: 'HTTP', monitorUrl: 'http://f.example', certificateInfo: { status: 'NOT_APPLICABLE', daysRemaining: null } },
    ], [], [], { from: new Date('2026-05-01T00:00:00Z'), to: new Date('2026-06-01T00:00:00Z') });

    expect(report.sslStatus.map((entry) => [entry.monitorId, entry.status])).toEqual([
      ['m1', 'valid'],
      ['m2', 'expiring'],
      ['m3', 'expired'],
      ['m4', 'invalid'],
      ['m5', 'check_failed'],
      ['m6', 'not_applicable'],
    ]);
  });
});
