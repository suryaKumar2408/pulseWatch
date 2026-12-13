'use strict';

const DAY_MS = 24 * 60 * 60 * 1000;
const UPTIME_DAYS = 90;
const INCIDENT_WINDOW_MS = 30 * DAY_MS;
const UPTIME_WINDOW_MS = UPTIME_DAYS * DAY_MS;
const { isMaintenanceActive, isTimestampInMaintenance } = require('../maintenance/maintenanceWindowService');

function utcDateKey(date) {
  return date.toISOString().slice(0, 10);
}

function buildDailyUptime(checkResults, now = new Date(), maintenanceWindows = []) {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const days = Array.from({ length: UPTIME_DAYS }, (_value, index) => {
    const timestamp = today - (UPTIME_DAYS - index - 1) * DAY_MS;
    return {
      date: utcDateKey(new Date(timestamp)),
      successCount: 0,
      checkCount: 0,
    };
  });
  const pointsByDate = new Map(days.map((day) => [day.date, day]));

  for (const result of checkResults) {
    if (isTimestampInMaintenance(result.checkedAt, maintenanceWindows)) continue;
    const point = pointsByDate.get(utcDateKey(new Date(result.checkedAt)));
    if (!point) continue;
    point.checkCount += 1;
    if (result.success) point.successCount += 1;
  }

  return days.map(({ date, successCount, checkCount }) => ({
    date,
    uptimePercentage: checkCount === 0
      ? null
      : Math.round((successCount / checkCount) * 10000) / 100,
  }));
}

function getOverallStatus(monitors) {
  if (monitors.some((monitor) => monitor.status === 'DOWN')) return 'DOWN';
  if (monitors.some((monitor) => monitor.status === 'DEGRADED')) return 'DEGRADED';
  if (monitors.some((monitor) => monitor.status === 'MAINTENANCE')) return 'MAINTENANCE';
  if (monitors.length > 0 && monitors.every((monitor) => monitor.status === 'UP')) return 'UP';
  return 'UNKNOWN';
}

function toPublicStatusPage(page, now = new Date()) {
  const incidentSince = new Date(now.getTime() - INCIDENT_WINDOW_MS);
  const monitors = page.client.monitors;
  const clientMaintenanceWindows = page.client.maintenanceWindows || [];
  const publicMonitors = monitors.map((monitor) => {
    const maintenanceWindows = [
      ...clientMaintenanceWindows,
      ...(monitor.maintenanceWindows || []),
    ];
    const activeWindow = maintenanceWindows.find((window) => isMaintenanceActive(window, now));
    const publicMonitor = {
      displayName: monitor.name,
      status: activeWindow ? 'MAINTENANCE' : monitor.status,
      dailyUptime: buildDailyUptime(monitor.checkResults, now, maintenanceWindows),
    };
    if (activeWindow) {
      publicMonitor.maintenance = {
        active: true,
        startAt: activeWindow.startAt,
        endAt: activeWindow.endAt,
        timezone: activeWindow.timezone,
        reason: activeWindow.reason,
      };
    }
    return publicMonitor;
  });

  return {
    title: page.title,
    accentColor: page.accentColor,
    overallStatus: getOverallStatus(publicMonitors),
    monitors: publicMonitors,
    incidents: monitors.flatMap((monitor) => monitor.incidents
      .filter((incident) => incident.startedAt >= incidentSince)
      .map((incident) => ({
        title: `${monitor.name} incident`,
        status: incident.status,
        startedAt: incident.startedAt,
        resolvedAt: incident.resolvedAt,
      }))),
  };
}

module.exports = {
  UPTIME_WINDOW_MS,
  buildDailyUptime,
  getOverallStatus,
  toPublicStatusPage,
};
