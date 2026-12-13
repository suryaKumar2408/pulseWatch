'use strict';

const { getDb } = require('../lib/db');

const DAY_MS = 24 * 60 * 60 * 1000;

async function deleteExpiredRows(model, dateField, cutoff, batchSize) {
  let deleted = 0;
  let rows = await model.findMany({
    where: { [dateField]: { lt: cutoff } },
    orderBy: { [dateField]: 'asc' },
    take: batchSize,
    select: { id: true },
  });
  while (rows.length > 0) {
    const result = await model.deleteMany({
      where: {
        id: { in: rows.map(({ id }) => id) },
        [dateField]: { lt: cutoff },
      },
    });
    deleted += result.count;
    rows = await model.findMany({
      where: { [dateField]: { lt: cutoff } },
      orderBy: { [dateField]: 'asc' },
      take: batchSize,
      select: { id: true },
    });
  }
  return deleted;
}

async function runRetentionCleanup(options = {}) {
  const db = options.db ?? getDb();
  const clock = options.now ?? (() => new Date());
  const retentionDays = options.retentionDays ?? 90;
  const batchSize = options.batchSize ?? 500;
  if (!Number.isInteger(retentionDays) || retentionDays < 1) {
    throw new Error('retentionDays must be a positive integer');
  }
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw new Error('batchSize must be a positive integer');
  }

  const cutoff = new Date(clock().getTime() - retentionDays * DAY_MS);
  const checkResultsDeleted = await deleteExpiredRows(
    db.checkResult,
    'checkedAt',
    cutoff,
    batchSize,
  );
  const deliveryLogsDeleted = await deleteExpiredRows(
    db.notification,
    'createdAt',
    cutoff,
    batchSize,
  );
  const monthlyReportDeliveriesDeleted = await deleteExpiredRows(
    db.monthlyReportDelivery,
    'createdAt',
    cutoff,
    batchSize,
  );
  return {
    checkResultsDeleted,
    deliveryLogsDeleted,
    monthlyReportDeliveriesDeleted,
  };
}

async function deleteWorkspaceData(options = {}) {
  const db = options.db ?? getDb();
  const { workspaceId } = options;
  if (typeof workspaceId !== 'string' || workspaceId.length === 0) {
    throw new Error('workspaceId is required');
  }

  return db.$transaction(async (transactionDb) => {
    const workspace = await transactionDb.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true },
    });
    if (!workspace) return { deleted: false };

    await transactionDb.secret.deleteMany({ where: { workspaceId } });
    await transactionDb.monitor.deleteMany({ where: { workspaceId } });
    await transactionDb.workspace.delete({ where: { id: workspaceId } });
    return { deleted: true };
  });
}

async function createWorkspaceExport(options = {}) {
  const db = options.db ?? getDb();
  const { workspaceId } = options;
  if (typeof workspaceId !== 'string' || workspaceId.length === 0) {
    throw new Error('workspaceId is required');
  }

  const workspace = await db.workspace.findUnique({
    where: { id: workspaceId },
    include: {
      memberships: {
        select: {
          workspaceId: true,
          userId: true,
          role: true,
          createdAt: true,
          user: { select: { email: true } },
        },
      },
      invitations: {
        select: {
          id: true,
          email: true,
          expiresAt: true,
          acceptedAt: true,
          createdAt: true,
        },
      },
      monitors: true,
      secrets: {
        select: { id: true, name: true, kind: true, createdAt: true, updatedAt: true },
      },
      checkResults: true,
      incidents: true,
      notifications: true,
      notificationChannels: {
        select: {
          id: true,
          name: true,
          channel: true,
          recipient: true,
          targetSecretId: true,
          signingSecretId: true,
          createdAt: true,
          updatedAt: true,
        },
      },
      clients: true,
      statusPages: true,
      maintenanceWindows: true,
      monthlyReportDeliveries: true,
      feedbacks: true,
      onboardingProgress: true,
    },
  });

  if (!workspace) return null;
  return { exportedAt: new Date().toISOString(), ...workspace };
}

module.exports = {
  DAY_MS,
  runRetentionCleanup,
  deleteWorkspaceData,
  createWorkspaceExport,
};
