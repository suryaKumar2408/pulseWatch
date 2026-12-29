'use strict';

const STATUS_PRIORITY = ['DOWN', 'DEGRADED', 'UNKNOWN', 'UP'];

function isHttpsMonitor(monitor) {
  if (monitor.certificateInfo?.status === 'NOT_APPLICABLE') return false;
  if (typeof monitor.url === 'string' && !monitor.url.toLowerCase().startsWith('https://')) {
    return false;
  }
  return true;
}

function summarizeClient({ monitors, ...client }) {
  const sslDays = monitors
    .filter(isHttpsMonitor)
    .map((monitor) => monitor.certificateInfo?.daysRemaining)
    .filter(Number.isFinite);
  const currentStatus = STATUS_PRIORITY.find(
    (status) => monitors.some((monitor) => monitor.status === status),
  ) || 'UNKNOWN';

  const downMonitors = monitors.filter((monitor) => monitor.status === 'DOWN').length;

  return {
    ...client,
    currentStatus,
    totalMonitors: monitors.length,
    downMonitors,
    openIncidents: monitors.reduce(
      (total, monitor) => total + monitor._count.incidents,
      0,
    ),
    lowestSslDays: sslDays.length ? Math.min(...sslDays) : null,
  };
}

module.exports = { summarizeClient };
