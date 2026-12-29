'use strict';

const crypto = require('crypto');
const EmailProvider = require('../notifications/providers/emailProvider');
const {
  isTimestampInMaintenance,
  maintenanceSecondsBetween,
} = require('../maintenance/maintenanceWindowService');

const DEFAULT_TIMEZONE = 'Asia/Kolkata';
const MINUTE_MS = 60 * 1000;

function timezoneParts(date, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

function timezoneOffsetMs(timestamp, timezone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(timestamp));
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return Date.UTC(
    Number(values.year),
    Number(values.month) - 1,
    Number(values.day),
    Number(values.hour),
    Number(values.minute),
    Number(values.second),
  ) - Math.floor(timestamp / 1000) * 1000;
}

function localMidnight(year, month, timezone) {
  const localAsUtc = Date.UTC(year, month - 1, 1);
  let timestamp = localAsUtc;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    timestamp = localAsUtc - timezoneOffsetMs(timestamp, timezone);
  }
  return new Date(timestamp);
}

function getCalendarMonthPeriod(year, month, timezone = DEFAULT_TIMEZONE) {
  if (!Number.isInteger(year) || year < 1 || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error('year and month must identify a calendar month');
  }
  new Intl.DateTimeFormat('en-US', { timeZone: timezone });

  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  return {
    year,
    month,
    from: localMidnight(year, month, timezone),
    to: localMidnight(nextYear, nextMonth, timezone),
    timezone,
  };
}

function getMonthlyReportPeriod(referenceDate = new Date(), timezone = DEFAULT_TIMEZONE) {
  const parts = timezoneParts(new Date(referenceDate), timezone);
  const currentYear = Number(parts.year);
  const currentMonth = Number(parts.month);
  const year = currentMonth === 1 ? currentYear - 1 : currentYear;
  const month = currentMonth === 1 ? 12 : currentMonth - 1;
  return getCalendarMonthPeriod(year, month, timezone);
}

function mergeRanges(ranges) {
  const sorted = ranges
    .filter((range) => range.end > range.start)
    .sort((left, right) => left.start - right.start);
  const merged = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end);
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

function roundMinutes(milliseconds) {
  return Number((milliseconds / MINUTE_MS).toFixed(2));
}

function calculatePercentile(values, percentile) {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  return Number(sorted[Math.max(0, Math.ceil((percentile / 100) * sorted.length) - 1)].toFixed(2));
}

function getSslStatus(certificateInfo, monitorUrl) {
  if (!monitorUrl || !monitorUrl.toLowerCase().startsWith('https://')) return 'not_applicable';
  if (!certificateInfo) return 'unknown';
  switch (certificateInfo.status) {
    case 'NOT_APPLICABLE':
      return 'not_applicable';
    case 'CHECK_FAILED':
      return 'check_failed';
    case 'EXPIRED':
      return 'expired';
    case 'INVALID':
      return 'invalid';
    case 'EXPIRING_SOON':
      return 'expiring';
    case 'VALID':
      return 'valid';
    default:
      break;
  }
  if (!certificateInfo.validTo && !certificateInfo.expiresAt) return 'unknown';
  if (certificateInfo.valid !== true || Number(certificateInfo.daysRemaining) < 0) return 'invalid';
  if (Number.isFinite(certificateInfo.daysRemaining) && certificateInfo.daysRemaining <= 14) return 'expiring';
  return 'valid';
}

function computeReport(checks = [], incidents = [], maintenanceWindows = [], period) {
  const from = new Date(period?.from).getTime();
  const to = new Date(period?.to).getTime();
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
    throw new Error('period must have valid increasing from and to dates');
  }

  const reportableChecks = checks.filter((check) => {
    const checkedAt = new Date(check.checkedAt).getTime();
    return Number.isFinite(checkedAt)
      && checkedAt >= from
      && checkedAt < to
      && typeof check.success === 'boolean'
      && !isTimestampInMaintenance(check.checkedAt, maintenanceWindows);
  });
  const successfulChecks = reportableChecks.filter((check) => check.success).length;
  const uptimePercentage = reportableChecks.length
    ? Number(((successfulChecks / reportableChecks.length) * 100).toFixed(2))
    : null;

  const latencies = reportableChecks
    .map((check) => check.responseTimeMs)
    .filter((value) => typeof value === 'number' && Number.isFinite(value));
  const averageLatencyMs = latencies.length
    ? Number((latencies.reduce((sum, value) => sum + value, 0) / latencies.length).toFixed(2))
    : null;

  const clippedIncidents = [];
  const incidentRanges = [];
  for (const incident of incidents) {
    const startedAt = new Date(incident.startedAt).getTime();
    const endedAt = incident.resolvedAt ? new Date(incident.resolvedAt).getTime() : to;
    const start = Math.max(from, startedAt);
    const end = Math.min(to, endedAt);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const maintenanceMs = maintenanceSecondsBetween(new Date(start), new Date(end), maintenanceWindows) * 1000;
    const downtimeMs = Math.max(0, end - start - maintenanceMs);
    if (downtimeMs <= 0) continue;
    clippedIncidents.push({
      id: incident.id,
      monitorName: incident.monitorName ?? incident.monitor?.name ?? null,
      cause: incident.cause ?? null,
      startedAt: new Date(start).toISOString(),
      resolvedAt: new Date(end).toISOString(),
      downtimeMinutes: roundMinutes(downtimeMs),
    });
    incidentRanges.push({ start, end });
  }

  const outageRanges = mergeRanges(incidentRanges);
  const downtimeMs = outageRanges.reduce((total, range) => (
    total + (range.end - range.start)
      - maintenanceSecondsBetween(new Date(range.start), new Date(range.end), maintenanceWindows) * 1000
  ), 0);

  const sslByMonitor = new Map();
  for (const check of checks) {
    if (
      !check.monitorId
      || (!check.monitorUrl && !check.certificateInfo && !check.certificateCheckedAt && !check.monitorName)
    ) continue;
    const checkedAt = new Date(check.certificateCheckedAt || check.checkedAt || 0).getTime();
    const previous = sslByMonitor.get(check.monitorId);
    if (!previous || checkedAt >= previous.checkedAt) {
      sslByMonitor.set(check.monitorId, {
        monitorId: check.monitorId,
        monitorName: check.monitorName || check.monitorId,
        monitorUrl: check.monitorUrl || null,
        certificateInfo: check.certificateInfo || null,
        checkedAt,
      });
    }
  }
  const sslStatus = [...sslByMonitor.values()].map((monitor) => ({
    monitorId: monitor.monitorId,
    monitorName: monitor.monitorName,
    status: getSslStatus(monitor.certificateInfo, monitor.monitorUrl),
    daysRemaining: Number.isFinite(monitor.certificateInfo?.daysRemaining)
      ? monitor.certificateInfo.daysRemaining
      : null,
  }));

  return {
    uptimePercentage,
    downtimeMinutes: roundMinutes(downtimeMs),
    incidents: clippedIncidents,
    averageLatencyMs,
    p95LatencyMs: calculatePercentile(latencies, 95),
    sslStatus,
  };
}

function createUnsubscribeToken(clientId, secret = process.env.JWT_SECRET) {
  if (typeof clientId !== 'string' || !clientId || typeof secret !== 'string' || !secret) {
    throw new Error('clientId and signing secret are required');
  }
  const payload = Buffer.from(JSON.stringify({ v: 1, clientId })).toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function verifyUnsubscribeToken(token, secret = process.env.JWT_SECRET) {
  if (typeof token !== 'string' || typeof secret !== 'string' || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const providedBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (
    providedBuffer.length !== expectedBuffer.length
    || !crypto.timingSafeEqual(providedBuffer, expectedBuffer)
  ) {
    return null;
  }
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (data.v !== 1 || typeof data.clientId !== 'string' || !data.clientId) return null;
    return { clientId: data.clientId };
  } catch {
    return null;
  }
}

function formatReportEmail({ client, workspaceName, report, period, unsubscribeUrl, frontendUrl }) {
  const reportUrl = new URL('/reports', frontendUrl);
  reportUrl.searchParams.set('clientId', client.id);
  reportUrl.searchParams.set('year', String(period.year));
  reportUrl.searchParams.set('month', String(period.month));
  const uptime = report.uptimePercentage === null ? 'No data' : `${report.uptimePercentage}%`;
  const latency = report.averageLatencyMs === null ? 'No data' : `${report.averageLatencyMs} ms`;
  const p95 = report.p95LatencyMs === null ? 'No data' : `${report.p95LatencyMs} ms`;
  const ssl = report.sslStatus.length
    ? report.sslStatus.map((entry) => `${entry.monitorName}: ${entry.status}`).join(', ')
    : 'No SSL monitors';
  return [
    `Monthly availability report for ${workspaceName}`,
    `Client: ${client.name}`,
    `Period: ${period.year}-${String(period.month).padStart(2, '0')}`,
    `Uptime: ${uptime}`,
    `Downtime: ${report.downtimeMinutes} minutes`,
    `Incidents: ${report.incidents.length}`,
    `Average latency: ${latency}`,
    `P95 latency: ${p95}`,
    `SSL status: ${ssl}`,
    `View report: ${reportUrl.toString()}`,
    `Unsubscribe from monthly reports: ${unsubscribeUrl}`,
  ].join('\n');
}

async function loadClientReport(db, client, period, now = new Date()) {
  const effectiveNow = now instanceof Date ? now : new Date(now);
  const effectivePeriod = period.from < effectiveNow && effectiveNow < period.to
    ? { ...period, to: effectiveNow }
    : period;
  const monitors = await db.monitor.findMany({
    where: { clientId: client.id, workspaceId: client.workspaceId },
    select: {
      id: true,
      name: true,
      url: true,
      certificateInfo: true,
      certificateCheckedAt: true,
    },
  });
  const monitorIds = monitors.map((monitor) => monitor.id);
  if (!monitorIds.length) {
    return {
      report: computeReport([], [], [], effectivePeriod),
      monitors,
    };
  }

  const [checkRows, incidents, maintenanceWindows] = await Promise.all([
    db.checkResult.findMany({
      where: {
        workspaceId: client.workspaceId,
        monitorId: { in: monitorIds },
        checkedAt: { gte: effectivePeriod.from, lt: effectivePeriod.to },
      },
      select: {
        success: true,
        responseTimeMs: true,
        checkedAt: true,
        monitorId: true,
      },
    }),
    db.incident.findMany({
      where: {
        workspaceId: client.workspaceId,
        monitorId: { in: monitorIds },
        startedAt: { lt: effectivePeriod.to },
        OR: [{ resolvedAt: null }, { resolvedAt: { gt: effectivePeriod.from } }],
      },
      select: { id: true, monitorId: true, cause: true, startedAt: true, resolvedAt: true },
    }),
    db.maintenanceWindow.findMany({
      where: {
        workspaceId: client.workspaceId,
        OR: [
          { clientId: client.id },
          { monitorId: { in: monitorIds } },
        ],
        startAt: { lt: effectivePeriod.to },
        endAt: { gt: effectivePeriod.from },
      },
      select: { startAt: true, endAt: true },
    }),
  ]);
  const monitorNames = new Map(monitors.map((monitor) => [monitor.id, monitor.name]));
  const incidentsWithNames = incidents.map((incident) => ({
    ...incident,
    monitorName: monitorNames.get(incident.monitorId) ?? null,
  }));
  const certificateRecords = monitors.map((monitor) => ({
    monitorId: monitor.id,
    monitorName: monitor.name,
    monitorUrl: monitor.url,
    certificateInfo: monitor.certificateInfo,
    certificateCheckedAt: monitor.certificateCheckedAt,
  }));
  return {
    report: computeReport([...checkRows, ...certificateRecords], incidentsWithNames, maintenanceWindows, effectivePeriod),
    monitors,
  };
}

async function sendMonthlyReport({
  db,
  clientId,
  year,
  month,
  now = new Date(),
  sendEmail,
  secret = process.env.JWT_SECRET,
  frontendUrl = process.env.CORS_ORIGIN?.split(',')[0] || 'http://localhost:5173',
}) {
  const period = getCalendarMonthPeriod(year, month);
  const client = await db.client.findFirst({
    where: { id: clientId },
    include: { workspace: { select: { name: true } } },
  });
  if (!client) return { sent: false, reason: 'CLIENT_NOT_FOUND' };
  if (!client.monthlyReportsEnabled) return { sent: false, reason: 'REPORTS_DISABLED' };
  if (!client.contactEmail) return { sent: false, reason: 'RECIPIENT_MISSING' };

  let delivery;
  try {
    delivery = await db.monthlyReportDelivery.create({
      data: {
        workspaceId: client.workspaceId,
        clientId: client.id,
        year,
        month,
        status: 'CLAIMED',
      },
    });
  } catch (error) {
    if (error.code === 'P2002') return { sent: false, reason: 'ALREADY_CLAIMED' };
    throw error;
  }

  try {
    const { report } = await loadClientReport(db, client, period);
    const unsubscribeUrl = new URL('/api/reports/unsubscribe', frontendUrl);
    unsubscribeUrl.searchParams.set('token', createUnsubscribeToken(client.id, secret));
    const workspaceName = client.workspace?.name || 'Workspace';
    const body = formatReportEmail({
      client,
      workspaceName,
      report,
      period,
      unsubscribeUrl: unsubscribeUrl.toString(),
      frontendUrl,
    });
    const deliver = sendEmail || (async (message) => new EmailProvider().send(message));
    await deliver({
      recipient: client.contactEmail,
      subject: `Monthly report for ${client.name} - ${year}-${String(month).padStart(2, '0')}`,
      body,
      workspaceName,
      unsubscribeUrl: unsubscribeUrl.toString(),
      report,
    });
    await db.monthlyReportDelivery.update({
      where: { id: delivery.id },
      data: { status: 'SENT', sentAt: now },
    });
    return { sent: true, report };
  } catch (error) {
    await db.monthlyReportDelivery.update({
      where: { id: delivery.id },
      data: { status: 'FAILED' },
    });
    throw error;
  }
}

async function runMonthlyReports({
  db,
  now = new Date(),
  sendEmail,
  logger = console,
  secret = process.env.JWT_SECRET,
  frontendUrl = process.env.CORS_ORIGIN?.split(',')[0] || 'http://localhost:5173',
}) {
  const parts = timezoneParts(new Date(now), DEFAULT_TIMEZONE);
  if (Number(parts.day) !== 1) return { due: false, attempted: 0, sent: 0 };
  const period = getMonthlyReportPeriod(now);
  const clients = await db.client.findMany({
    where: { monthlyReportsEnabled: true, contactEmail: { not: null } },
    select: { id: true },
  });
  let sent = 0;
  for (const client of clients) {
    try {
      const result = await sendMonthlyReport({
        db,
        clientId: client.id,
        year: period.year,
        month: period.month,
        now,
        sendEmail,
        secret,
        frontendUrl,
      });
      if (result.sent) sent += 1;
    } catch (error) {
      logger.error({ clientId: client.id, errorName: error.name }, 'Monthly report delivery failed');
    }
  }
  return { due: true, attempted: clients.length, sent };
}

module.exports = {
  DEFAULT_TIMEZONE,
  getCalendarMonthPeriod,
  getMonthlyReportPeriod,
  computeReport,
  createUnsubscribeToken,
  verifyUnsubscribeToken,
  loadClientReport,
  sendMonthlyReport,
  runMonthlyReports,
};
