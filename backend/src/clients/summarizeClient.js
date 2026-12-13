'use strict';

const STATUS_PRIORITY = ['DOWN', 'DEGRADED', 'UNKNOWN', 'UP'];

function summarizeClient({ monitors, ...client }) {
  const sslDays = monitors
    .map((monitor) => monitor.certificateInfo?.daysRemaining)
    .filter(Number.isFinite);
  const currentStatus = STATUS_PRIORITY.find(
    (status) => monitors.some((monitor) => monitor.status === status),
  ) || 'UNKNOWN';

  return {
    ...client,
    currentStatus,
    openIncidents: monitors.reduce(
      (total, monitor) => total + monitor._count.incidents,
      0,
    ),
    lowestSslDays: sslDays.length ? Math.min(...sslDays) : null,
  };
}

module.exports = { summarizeClient };
