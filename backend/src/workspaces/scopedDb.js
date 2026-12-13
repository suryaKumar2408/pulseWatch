'use strict';

const TENANT_MODELS = new Set([
  'monitor',
  'secret',
  'checkResult',
  'incident',
  'notificationChannelEndpoint',
  'notification',
  'membership',
  'workspaceInvitation',
  'client',
  'statusPage',
  'maintenanceWindow',
  'monthlyReportDelivery',
  'feedback',
  'onboardingProgress',
]);

const SCOPED_METHODS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
  'create',
  'createMany',
  'update',
  'updateMany',
  'upsert',
  'delete',
  'deleteMany',
]);

function withWorkspaceWhere(where, workspaceId) {
  const filters = { ...(where || {}) };
  delete filters.userId;
  delete filters.workspaceId;
  return { ...filters, workspaceId };
}

function withWorkspaceData(data, workspaceId) {
  return { ...data, workspaceId };
}

function scopeArguments(method, args, workspaceId) {
  const scoped = { ...args };
  if (method === 'create') {
    scoped.data = withWorkspaceData(args.data, workspaceId);
  } else if (method === 'createMany') {
    scoped.data = Array.isArray(args.data)
      ? args.data.map((item) => withWorkspaceData(item, workspaceId))
      : withWorkspaceData(args.data, workspaceId);
  } else if (method === 'upsert') {
    scoped.where = withWorkspaceWhere(args.where, workspaceId);
    scoped.create = withWorkspaceData(args.create, workspaceId);
    scoped.update = withWorkspaceData(args.update, workspaceId);
  } else if (SCOPED_METHODS.has(method)) {
    scoped.where = withWorkspaceWhere(args.where, workspaceId);
    if (args.data) scoped.data = withWorkspaceData(args.data, workspaceId);
  }
  return scoped;
}

function createWorkspaceDb(db, workspaceId) {
  if (typeof workspaceId !== 'string' || workspaceId.length === 0) {
    throw new Error('workspace id is required');
  }

  return new Proxy(db, {
    get(target, property, receiver) {
      if (property === '$transaction') {
        return (transaction, options) => {
          if (typeof transaction === 'function') {
            return target.$transaction(
              (tx) => transaction(createWorkspaceDb(tx, workspaceId)),
              options,
            );
          }
          return target.$transaction(transaction, options);
        };
      }

      if (
        property === '$queryRaw'
        || property === '$queryRawUnsafe'
        || property === '$executeRaw'
        || property === '$executeRawUnsafe'
        || property === '$extends'
        || property === '$use'
      ) {
        return () => {
          throw new Error('Raw SQL is unavailable in workspace-scoped data access');
        };
      }

      const model = Reflect.get(target, property, receiver);
      if (!TENANT_MODELS.has(property) || !model || typeof model !== 'object') return model;

      return new Proxy(model, {
        get(modelTarget, method, modelReceiver) {
          const operation = Reflect.get(modelTarget, method, modelReceiver);
          if (!SCOPED_METHODS.has(method) || typeof operation !== 'function') return operation;
          return (args = {}) => operation.call(
            modelTarget,
            scopeArguments(method, args, workspaceId),
          );
        },
      });
    },
  });
}

module.exports = { TENANT_MODELS, createWorkspaceDb };
