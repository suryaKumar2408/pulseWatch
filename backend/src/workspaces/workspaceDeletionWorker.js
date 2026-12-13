'use strict';

const { Worker } = require('bullmq');
const { WORKSPACE_DELETION_QUEUE } = require('./workspaceDeletionQueue');
const { getRedisConnectionOptions } = require('../lib/redis');
const { deleteWorkspaceData } = require('./dataLifecycle');
const logger = require('../lib/logger');

async function processWorkspaceDeletionJob(job, dependencies = {}) {
  const workspaceId = job.data?.workspaceId;
  if (typeof workspaceId !== 'string' || workspaceId.length === 0) {
    throw new Error('Invalid workspace deletion job');
  }
  return (dependencies.deleteWorkspaceData ?? deleteWorkspaceData)({
    db: dependencies.db,
    workspaceId,
  });
}

function createWorkspaceDeletionWorker(options = {}) {
  const worker = new Worker(
    WORKSPACE_DELETION_QUEUE,
    (job) => processWorkspaceDeletionJob(job, options.dependencies),
    {
      connection: options.connection ?? getRedisConnectionOptions(),
      concurrency: 1,
    },
  );

  worker.on('completed', () => {
    logger.info('Workspace deletion job completed');
  });
  worker.on('failed', () => {
    logger.error('Workspace deletion job failed and will be retried');
  });
  worker.on('error', () => {
    logger.error({ queue: WORKSPACE_DELETION_QUEUE }, 'Workspace deletion worker error');
  });
  return worker;
}

module.exports = { processWorkspaceDeletionJob, createWorkspaceDeletionWorker };
