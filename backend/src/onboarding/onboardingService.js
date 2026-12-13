'use strict';

function buildOnboardingChecklist({
  clientCount,
  monitorCount,
  notificationChannelCount,
  publishedStatusPageCount,
  reportPreviewed,
}) {
  return [
    { id: 'add-client', label: 'Add a client', completed: clientCount > 0 },
    { id: 'add-monitor', label: 'Add a monitor', completed: monitorCount > 0 },
    {
      id: 'connect-alert-channel',
      label: 'Connect an alert channel',
      completed: notificationChannelCount > 0,
    },
    {
      id: 'publish-status-page',
      label: 'Publish a status page',
      completed: publishedStatusPageCount > 0,
    },
    { id: 'preview-report', label: 'Preview a report', completed: reportPreviewed },
  ];
}

async function getOnboardingChecklist(db, workspaceId) {
  const [
    clientCount,
    monitorCount,
    notificationChannelCount,
    publishedStatusPageCount,
    progress,
  ] = await Promise.all([
    db.client.count(),
    db.monitor.count(),
    db.notificationChannelEndpoint.count(),
    db.statusPage.count({ where: { published: true } }),
    db.onboardingProgress.findUnique({ where: { workspaceId } }),
  ]);

  return {
    workspaceId,
    items: buildOnboardingChecklist({
      clientCount,
      monitorCount,
      notificationChannelCount,
      publishedStatusPageCount,
      reportPreviewed: Boolean(progress?.reportPreviewedAt),
    }),
  };
}

module.exports = { buildOnboardingChecklist, getOnboardingChecklist };
