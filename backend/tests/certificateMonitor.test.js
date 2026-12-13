'use strict';

const {
  getCertificateInfo,
} = require('../src/net/certificateInfo');
const {
  checkMonitorCertificate,
  CERTIFICATE_CHECK_INTERVAL_MS,
} = require('../src/lib/certificateMonitor');
const { dispatchCertificateNotification } = require('../src/notifications/notificationService');
const createMockDb = require('./helpers/mockDb');

const DAY_MS = 24 * 60 * 60 * 1000;

function makeCertificate(daysRemaining, options = {}) {
  const validTo = new Date(Date.now() + (daysRemaining * DAY_MS));
  return {
    valid_to: validTo.toUTCString(),
    issuer: { CN: 'Test CA' },
    subjectaltname: 'DNS:example.com',
    fingerprint256: options.fingerprint || 'test-certificate',
  };
}

function makeMonitorDb(monitor) {
  return {
    monitor: {
      updateMany: jest.fn(async ({ where, data }) => {
        const checkedAt = monitor.certificateCheckedAt;
        const cutoff = where.OR[1].certificateCheckedAt.lte;
        if (checkedAt && new Date(checkedAt).getTime() > new Date(cutoff).getTime()) {
          return { count: 0 };
        }
        Object.assign(monitor, data);
        return { count: 1 };
      }),
      update: jest.fn(async ({ data }) => {
        Object.assign(monitor, data);
        return monitor;
      }),
    },
  };
}

describe('getCertificateInfo', () => {
  it('inspects certificate details through safeFetch', async () => {
    const safeFetch = jest.fn().mockResolvedValue({
      certificate: makeCertificate(45),
      certificateAuthorized: true,
    });

    const result = await getCertificateInfo('example.com', 443, { safeFetch });

    expect(result).toEqual({
      validTo: expect.any(String),
      daysRemaining: 45,
      issuer: { CN: 'Test CA' },
      valid: true,
      error: null,
    });
    expect(safeFetch).toHaveBeenCalledWith('https://example.com:443/', expect.objectContaining({
      method: 'HEAD',
      timeoutMs: 5000,
      maxResponseBytes: 0,
      captureCertificate: true,
      allowInvalidCertificate: true,
      followRedirects: false,
    }));
  });

  it('returns a sanitized policy error from safeFetch', async () => {
    const safeFetch = jest.fn().mockRejectedValue(Object.assign(
      new Error('private network detail'),
      { code: 'BLOCKED_ADDRESS' },
    ));
    const result = await getCertificateInfo('example.com', 443, { safeFetch });

    expect(result).toEqual({
      validTo: null,
      daysRemaining: null,
      issuer: null,
      valid: false,
      error: 'Request destination blocked by security policy',
    });
    expect(JSON.stringify(result)).not.toContain('private network detail');
  });

  it('does not expose certificates with an untrusted chain', async () => {
    const safeFetch = jest.fn().mockResolvedValue({
      certificate: makeCertificate(45),
      certificateAuthorized: false,
    });
    const result = await getCertificateInfo('example.com', 443, { safeFetch });

    expect(result).toEqual(expect.objectContaining({
      valid: false,
      error: 'Certificate chain is not trusted',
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
      userId: 'user-1',
      name: 'Example',
      url: 'https://example.com/health',
      certificateCheckedAt: null,
      certificateAlertState: null,
    };
    db = makeMonitorDb(monitor);
    getInfo = jest.fn(async () => ({
      validTo: makeCertificate(45).valid_to,
      daysRemaining: 45,
      issuer: { CN: 'Test CA' },
      valid: true,
      error: null,
    }));
    notify = jest.fn().mockResolvedValue({ delivered: true });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('checks HTTPS monitors at most once per six hours', async () => {
    await checkMonitorCertificate(monitor, { db, getCertificateInfo: getInfo, dispatchCertificateNotification: notify });
    const repeated = await checkMonitorCertificate(monitor, { db, getCertificateInfo: getInfo, dispatchCertificateNotification: notify });

    expect(repeated).toEqual(expect.objectContaining({ skipped: true }));
    expect(getInfo).toHaveBeenCalledTimes(1);
    expect(CERTIFICATE_CHECK_INTERVAL_MS).toBe(6 * 60 * 60 * 1000);
  });

  it('records certificate alert state but suppresses delivery during maintenance', async () => {
    getInfo.mockResolvedValue({
      validTo: makeCertificate(25).valid_to,
      daysRemaining: 25,
      issuer: { CN: 'Test CA' },
      valid: true,
      error: null,
    });

    const outcome = await checkMonitorCertificate(monitor, {
      db,
      getCertificateInfo: getInfo,
      dispatchCertificateNotification: notify,
      suppressNotifications: true,
    });

    expect(outcome).toEqual(expect.objectContaining({
      alerts: [],
      suppressedAlertCount: 1,
    }));
    expect(monitor.certificateAlertState.thresholds).toEqual([30]);
    expect(notify).not.toHaveBeenCalled();
  });

  it('alerts once as the certificate passes 30, 7, and 1 days, then alerts invalidity only once', async () => {
    const expiresAt = new Date(Date.now() + (45 * DAY_MS));
    getInfo.mockImplementation(async () => {
      const daysRemaining = Math.ceil((expiresAt.getTime() - Date.now()) / DAY_MS);
      const expired = Date.now() >= expiresAt.getTime();
      return {
        validTo: expiresAt.toISOString(),
        daysRemaining,
        issuer: { CN: 'Test CA' },
        valid: !expired,
        error: expired ? 'Certificate has expired' : null,
      };
    });

    for (const daysRemaining of [45, 30, 29, 7, 1, 0, -1]) {
      jest.setSystemTime(new Date(expiresAt.getTime() - (daysRemaining * DAY_MS)));
      await checkMonitorCertificate(monitor, { db, getCertificateInfo: getInfo, dispatchCertificateNotification: notify });
    }

    expect(notify.mock.calls.map((call) => call[0].alert.threshold)).toEqual([30, 7, 1, undefined]);
    expect(notify.mock.calls[3][0].alert.invalid).toBe(true);
  });

  it('does not repeat threshold or invalid alerts and resets them after certificate renewal', async () => {
    const validTo = new Date(Date.now() + (30 * DAY_MS)).toISOString();
    getInfo.mockResolvedValue({
      validTo,
      daysRemaining: 30,
      issuer: { CN: 'Test CA' },
      valid: true,
      error: null,
    });
    await checkMonitorCertificate(monitor, { db, getCertificateInfo: getInfo, dispatchCertificateNotification: notify });
    jest.advanceTimersByTime(CERTIFICATE_CHECK_INTERVAL_MS);
    await checkMonitorCertificate(monitor, { db, getCertificateInfo: getInfo, dispatchCertificateNotification: notify });
    expect(notify).toHaveBeenCalledTimes(1);

    getInfo.mockResolvedValue({
      validTo: new Date(Date.now() + (30 * DAY_MS)).toISOString(),
      daysRemaining: 30,
      issuer: { CN: 'Renewed CA' },
      valid: true,
      error: null,
    });
    jest.advanceTimersByTime(CERTIFICATE_CHECK_INTERVAL_MS);
    await checkMonitorCertificate(monitor, { db, getCertificateInfo: getInfo, dispatchCertificateNotification: notify });
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('alerts immediately for a non-expired but invalid certificate', async () => {
    getInfo.mockResolvedValue({
      validTo: new Date(Date.now() + (45 * DAY_MS)).toISOString(),
      daysRemaining: 45,
      issuer: { CN: 'Untrusted CA' },
      valid: false,
      error: 'Certificate chain is not trusted',
    });

    await checkMonitorCertificate(monitor, { db, getCertificateInfo: getInfo, dispatchCertificateNotification: notify });

    expect(notify).toHaveBeenCalledWith(expect.objectContaining({
      alert: expect.objectContaining({ invalid: true }),
    }));
  });

  it('stores certificate connection errors without sending invalid-certificate alerts', async () => {
    monitor.certificateAlertState = {
      certificateIdentity: 'existing-cert',
      thresholds: [30],
      invalid: false,
    };
    getInfo.mockResolvedValue({
      validTo: null,
      daysRemaining: null,
      issuer: null,
      valid: false,
      error: 'TLS connection failed',
    });

    await checkMonitorCertificate(monitor, { db, getCertificateInfo: getInfo, dispatchCertificateNotification: notify });

    expect(monitor.certificateInfo).toEqual(expect.objectContaining({
      valid: false,
      error: 'TLS connection failed',
    }));
    expect(monitor.certificateAlertState).toEqual({
      certificateIdentity: 'existing-cert',
      thresholds: [30],
      invalid: false,
    });
    expect(notify).not.toHaveBeenCalled();
  });
});

describe('certificate notifications', () => {
  it('records certificate alerts as notifications without the state-change cooldown', async () => {
    const db = createMockDb();
    const send = jest.fn().mockResolvedValue(undefined);
    db.notificationChannelEndpoint.findMany.mockResolvedValue([{
      id: 'channel-1',
      channel: 'EMAIL',
      recipient: 'ops@example.com',
      displayRecipient: 'ops@example.com',
    }]);

    await dispatchCertificateNotification({
      monitor: {
        id: 'monitor-1',
        userId: 'user-1',
        name: 'Example',
        notificationChannelsConfigured: true,
        notificationChannelIds: ['channel-1'],
      },
      certificateInfo: {
        validTo: '2026-02-15T00:00:00.000Z',
        daysRemaining: 30,
        issuer: { CN: 'Test CA' },
        valid: true,
        error: null,
      },
      alert: { threshold: 30, daysRemaining: 30, invalid: false },
      db,
      registry: { get: () => ({ send }) },
    });

    expect(db.notification.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ event: 'MONITOR_CERTIFICATE' }),
    }));
    expect(db.notification.findFirst).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      metadata: expect.objectContaining({ event: 'MONITOR_CERTIFICATE' }),
    }));
  });
});
