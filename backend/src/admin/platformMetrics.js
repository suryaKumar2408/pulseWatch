'use strict';

async function getPlatformMetrics(db, now = new Date()) {
  const lastWeek = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const [signups, monitoredWorkspaces, checks, recentChecks] = await Promise.all([
    db.user.count(),
    db.monitor.groupBy({
      by: ['workspaceId'],
      orderBy: { workspaceId: 'asc' },
      _count: { _all: true },
    }),
    db.checkResult.groupBy({
      by: ['workspaceId'],
      orderBy: { workspaceId: 'asc' },
      _count: { _all: true },
    }),
    db.checkResult.groupBy({
      by: ['workspaceId'],
      orderBy: { workspaceId: 'asc' },
      where: { checkedAt: { gte: lastWeek } },
      _count: { _all: true },
    }),
  ]);

  return {
    signups,
    workspacesWithMonitors: monitoredWorkspaces.length,
    activeWorkspacesLast7Days: recentChecks.length,
    checksPerWorkspace: checks.map(({ workspaceId, _count }) => ({
      workspaceId,
      checks: _count._all,
    })),
  };
}

module.exports = { getPlatformMetrics };
