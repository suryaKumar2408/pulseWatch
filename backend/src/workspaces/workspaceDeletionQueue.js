'use strict';

const { Queue } = require('bullmq');
const { getRedisConnectionOptions } = require('../lib/redis');
const logger = require('../lib/logger');

const WORKSPACE_DELETION_QUEUE = 'workspace-deletions';
const DEFAULT_JOB_OPTIONS = Object.freeze({
  attempts: 5,
  backoff: { type: 'exponential', delay: 1000 },
  removeOnComplete: true,
  removeOnFail: { count: 1000 },
});

let workspaceDeletionQueue;

function getWorkspaceDeletionQueue(options = {}) {
  if (workspaceDeletionQueue) return workspaceDeletionQueue;
  workspaceDeletionQueue = new Queue(WORKSPACE_DELETION_QUEUE, {
    connection: options.connection ?? getRedisConnectionOptions(),
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });
  workspaceDeletionQueue.on('error', () => {
    logger.error({ queue: WORKSPACE_DELETION_QUEUE }, 'Workspace deletion queue error');
  });
  return workspaceDeletionQueue;
}

async function enqueueWorkspaceDeletion(workspaceId, options = {}) {
  if (typeof workspaceId !== 'string' || workspaceId.length === 0) {
    throw new Error('workspaceId is required');
  }
  const queue = options.queue ?? getWorkspaceDeletionQueue();
  return queue.add('delete-workspace', { workspaceId }, {
    jobId: `workspace-delete-${workspaceId}`,
  });
}

async function closeWorkspaceDeletionQueue() {
  if (!workspaceDeletionQueue) return;
  await workspaceDeletionQueue.close();
  workspaceDeletionQueue = null;
}

module.exports = {
  WORKSPACE_DELETION_QUEUE,
  DEFAULT_JOB_OPTIONS,
  getWorkspaceDeletionQueue,
  enqueueWorkspaceDeletion,
  closeWorkspaceDeletionQueue,
};
