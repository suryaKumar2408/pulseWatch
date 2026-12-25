'use strict';

const {
  computeReport,
  getCalendarMonthPeriod,
  getMonthlyReportPeriod,
  loadClientReport,
  createUnsubscribeToken,
  verifyUnsubscribeToken,
  sendMonthlyReport,
  runMonthlyReports,
} = require('../src/reports/monthlyReportService');
const { MonthlyReportScheduler } = require('../src/scheduler/monthlyReportScheduler');

const HOUR = 60 * 60 * 1000;

function period(from, to) {
  return { from: new Date(from), to: new Date(to), timezone: 'Asia/Kolkata' };
}

describe('monthly client reports', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2024-03-01T00:00:00+05:30'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('reports a perfect month with uptime and latency percentiles', () => {
    const report = computeReport([
      { success: true, responseTimeMs: 100, checkedAt: '2024-02-05T00:00:00Z' },
      { success: true, responseTimeMs: 200, checkedAt: '2024-02-20T00:00:00Z' },
    ], [], [], period('2024-02-01T00:00:00Z', '2024-03-01T00:00:00Z'));

    expect(report).toMatchObject({
      uptimePercentage: 100,
      downtimeMinutes: 0,
      averageLatencyMs: 150,
      p95LatencyMs: 200,
    });
  });

  it('clips a long outage to a partial report period', () => {
    const report = computeReport([
      { success: true, responseTimeMs: 25, checkedAt: '2024-02-01T00:00:00Z' },
      { success: false, responseTimeMs: null, checkedAt: '2024-02-01T00:30:00Z' },
      { success: true, responseTimeMs: 35, checkedAt: '2024-02-01T00:59:00Z' },
    ], [
      { id: 'outage', startedAt: '2024-01-31T23:00:00Z', resolvedAt: '2024-02-01T02:00:00Z' },
    ], [], period('2024-02-01T00:00:00Z', '2024-02-01T01:00:00Z'));

    expect(report.downtimeMinutes).toBe(60);
    expect(report.uptimePercentage).toBeCloseTo(66.67, 2);
    expect(report.incidents).toHaveLength(1);
  });

  it('unions overlapping outages instead of double-counting downtime', () => {
    const report = computeReport([], [
      { id: 'a', startedAt: '2024-02-01T00:00:00Z', resolvedAt: '2024-02-01T01:00:00Z' },
      { id: 'b', startedAt: '2024-02-01T00:30:00Z', resolvedAt: '2024-02-01T01:15:00Z' },
    ], [], period('2024-02-01T00:00:00Z', '2024-02-01T02:00:00Z'));

    expect(report.downtimeMinutes).toBe(75);
    expect(report.incidents).toHaveLength(2);
  });

  it('excludes maintenance windows from checks and incident downtime', () => {
    const report = computeReport([
      { success: true, responseTimeMs: 10, checkedAt: '2024-02-01T00:15:00Z' },
      { success: false, responseTimeMs: null, checkedAt: '2024-02-01T00:45:00Z' },
    ], [
      { id: 'maintenance-outage', startedAt: '2024-02-01T00:00:00Z', resolvedAt: '2024-02-01T02:00:00Z' },
    ], [
      { startAt: '2024-02-01T00:30:00Z', endAt: '2024-02-01T01:30:00Z' },
    ], period('2024-02-01T00:00:00Z', '2024-02-01T02:00:00Z'));

    expect(report.downtimeMinutes).toBe(60);
    expect(report.uptimePercentage).toBe(100);
    expect(report.incidents[0].downtimeMinutes).toBe(60);
  });

  it('omits incidents fully covered by maintenance', () => {
    const report = computeReport([], [
      { id: 'planned', startedAt: '2024-02-01T00:15:00Z', resolvedAt: '2024-02-01T00:45:00Z' },
    ], [
      { startAt: '2024-02-01T00:00:00Z', endAt: '2024-02-01T01:00:00Z' },
    ], period('2024-02-01T00:00:00Z', '2024-02-01T02:00:00Z'));

    expect(report.downtimeMinutes).toBe(0);
    expect(report.incidents).toEqual([]);
  });

  it('honors exclusive month boundaries and partial-period checks', () => {
    const report = computeReport([
      { success: false, responseTimeMs: null, checkedAt: '2024-01-31T23:59:59Z' },
      { success: true, responseTimeMs: 40, checkedAt: '2024-02-01T00:00:00Z' },
      { success: false, responseTimeMs: null, checkedAt: '2024-03-01T00:00:00Z' },
    ], [], [], period('2024-02-01T00:00:00Z', '2024-03-01T00:00:00Z'));

    expect(report.uptimePercentage).toBe(100);
    expect(report.averageLatencyMs).toBe(40);
  });

  it('uses Asia/Kolkata calendar month boundaries including leap day', () => {
    expect(getMonthlyReportPeriod(new Date('2024-03-01T00:00:00+05:30'))).toEqual({
      year: 2024,
      month: 2,
      from: new Date('2024-01-31T18:30:00.000Z'),
      to: new Date('2024-02-29T18:30:00.000Z'),
      timezone: 'Asia/Kolkata',
    });
  });

  it.each([
    [0, 1],
    [2024, 0],
    [2024, 13],
    [2024.5, 1],
  ])('rejects invalid calendar month %s/%s', (year, month) => {
    expect(() => getCalendarMonthPeriod(year, month)).toThrow(
      'year and month must identify a calendar month',
    );
  });

  it('returns null metrics and unknown SSL status when the period has no data', () => {
    const report = computeReport([], [], [], period('2024-02-01T00:00:00Z', '2024-03-01T00:00:00Z'));

    expect(report).toMatchObject({
      uptimePercentage: null,
      downtimeMinutes: 0,
      averageLatencyMs: null,
      p95LatencyMs: null,
      sslStatus: [],
    });
  });

  it('summarizes the latest SSL status for each monitor', () => {
    const report = computeReport([
      {
        monitorId: 'https-monitor',
        monitorName: 'Expiring API',
        monitorUrl: 'https://api.example.com',
        certificateInfo: { valid: true, validTo: '2024-02-20T00:00:00Z', daysRemaining: 10 },
        certificateCheckedAt: '2024-02-20T00:00:00Z',
      },
      {
        monitorId: 'http-monitor',
        monitorName: 'Web',
        monitorUrl: 'http://example.com',
      },
    ], [], [], period('2024-02-01T00:00:00Z', '2024-03-01T00:00:00Z'));

    expect(report.sslStatus).toEqual([
      expect.objectContaining({ monitorId: 'https-monitor', status: 'expiring', daysRemaining: 10 }),
      expect.objectContaining({ monitorId: 'http-monitor', status: 'not_applicable', daysRemaining: null }),
    ]);
  });

  it('does not mistake ordinary checks for SSL certificate records', () => {
    const report = computeReport([
      {
        monitorId: 'https-monitor',
        success: true,
        responseTimeMs: 120,
        checkedAt: '2024-02-28T00:00:00Z',
      },
      {
        monitorId: 'https-monitor',
        monitorName: 'API',
        monitorUrl: 'https://api.example.com',
        certificateInfo: { valid: true, validTo: '2024-04-01T00:00:00Z', daysRemaining: 40 },
        certificateCheckedAt: '2024-02-01T00:00:00Z',
      },
    ], [], [], period('2024-02-01T00:00:00Z', '2024-03-01T00:00:00Z'));

    expect(report.sslStatus).toEqual([
      expect.objectContaining({ monitorId: 'https-monitor', status: 'valid' }),
    ]);
  });

  it('signs and verifies unsubscribe tokens and rejects tampering', () => {
    const secret = 'report-test-secret';
    const token = createUnsubscribeToken('client-1', secret);

    expect(verifyUnsubscribeToken(token, secret)).toEqual({ clientId: 'client-1' });
    expect(verifyUnsubscribeToken(`${token.slice(0, -1)}x`, secret)).toBeNull();
    expect(verifyUnsubscribeToken(token, 'another-secret')).toBeNull();
  });

  it('does not send a client-month report twice when a delivery is retried', async () => {
    const deliveries = new Set();
    const db = {
      client: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'client-1',
          workspaceId: 'workspace-1',
          name: 'Acme',
          contactEmail: 'ops@example.com',
          monthlyReportsEnabled: true,
          workspace: { name: 'Acme Workspace' },
          monitors: [],
        }),
      },
      checkResult: { findMany: jest.fn().mockResolvedValue([]) },
      incident: { findMany: jest.fn().mockResolvedValue([]) },
      maintenanceWindow: { findMany: jest.fn().mockResolvedValue([]) },
      monitor: { findMany: jest.fn().mockResolvedValue([]) },
      monthlyReportDelivery: {
        create: jest.fn(async ({ data }) => {
          const key = `${data.clientId}:${data.year}:${data.month}`;
          if (deliveries.has(key)) {
            const error = new Error('unique constraint');
            error.code = 'P2002';
            throw error;
          }
          deliveries.add(key);
          return { id: 'delivery-1', ...data };
        }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const sendEmail = jest.fn().mockResolvedValue(undefined);
    const options = {
      db,
      clientId: 'client-1',
      year: 2024,
      month: 2,
      now: new Date('2024-03-01T00:00:00+05:30'),
      sendEmail,
      secret: 'report-test-secret',
      frontendUrl: 'https://pulsewatch.example',
    };

    const first = await sendMonthlyReport(options);
    const retry = await sendMonthlyReport(options);

    expect(first.sent).toBe(true);
    expect(retry.sent).toBe(false);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][0]).toMatchObject({
      recipient: 'ops@example.com',
      workspaceName: 'Acme Workspace',
    });
    expect(sendEmail.mock.calls[0][0].body).toContain('Monthly availability report for Acme Workspace');
    const unsubscribe = new URL(sendEmail.mock.calls[0][0].unsubscribeUrl);
    expect(verifyUnsubscribeToken(unsubscribe.searchParams.get('token'), 'report-test-secret'))
      .toEqual({ clientId: 'client-1' });
  });

  it('runs only on the first Asia/Kolkata calendar day', async () => {
    const db = { client: { findMany: jest.fn().mockResolvedValue([]) } };
    const firstDay = await runMonthlyReports({
      db,
      now: new Date('2024-03-01T00:00:00+05:30'),
    });
    const secondDay = await runMonthlyReports({
      db,
      now: new Date('2024-03-02T00:00:00+05:30'),
    });

    expect(firstDay).toEqual({ due: true, attempted: 0, sent: 0 });
    expect(secondDay).toEqual({ due: false, attempted: 0, sent: 0 });
    expect(db.client.findMany).toHaveBeenCalledTimes(1);
  });

  it('reports the exact length of a leap February', () => {
    const reportPeriod = getMonthlyReportPeriod(new Date('2024-03-01T00:00:00+05:30'));
    expect(reportPeriod.to.getTime() - reportPeriod.from.getTime()).toBe(29 * 24 * HOUR);
  });

  it('caps open incident downtime at now for a partial current month', async () => {
    const monthPeriod = getCalendarMonthPeriod(2024, 3);
    const now = new Date('2024-03-01T01:00:00+05:30');
    const db = {
      monitor: {
        findMany: jest.fn().mockResolvedValue([{
          id: 'mon-1',
          name: 'API',
          url: 'https://example.com',
          certificateInfo: null,
          certificateCheckedAt: null,
        }]),
      },
      checkResult: {
        findMany: jest.fn().mockResolvedValue([{
          success: false,
          responseTimeMs: null,
          checkedAt: new Date('2024-03-01T00:30:00+05:30'),
          monitorId: 'mon-1',
        }]),
      },
      incident: {
        findMany: jest.fn().mockResolvedValue([{
          id: 'inc-1',
          monitorId: 'mon-1',
          cause: 'Timeout',
          startedAt: new Date('2024-03-01T00:00:00+05:30'),
          resolvedAt: null,
        }]),
      },
      maintenanceWindow: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };

    const { report } = await loadClientReport(db, { id: 'client-1', workspaceId: 'ws-1' }, monthPeriod, now);

    expect(report.downtimeMinutes).toBe(60);
    expect(report.incidents[0].monitorName).toBe('API');
    expect(report.incidents[0].resolvedAt).toBe(now.toISOString());
  });

  it('does not run scheduled report emails while disabled by default', async () => {
    const runReports = jest.fn();
    const logger = { info: jest.fn(), error: jest.fn() };
    const scheduler = new MonthlyReportScheduler({
      db: {},
      runReports,
      logger,
    });

    scheduler.start();
    const tickResult = await scheduler.tick(new Date('2024-03-01T00:00:00+05:30'));

    expect(tickResult).toEqual({ disabled: true, due: false, attempted: 0, sent: 0 });
    expect(runReports).not.toHaveBeenCalled();
  });
});
