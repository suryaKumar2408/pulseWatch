'use strict';

/**
 * Factory that returns a fresh Jest mock of the Prisma client.
 * Call this in beforeEach so mocks don't bleed between tests.
 */
function createMockDb() {
  const mockClient = {
    user: {
      create:     jest.fn(),
      findUnique: jest.fn(),
      findFirst:  jest.fn(),
      count: jest.fn().mockResolvedValue(0),
    },
    workspace: {
      create: jest.fn(async ({ data }) => ({ id: 'workspace-test', ...data })),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    client: {
      create: jest.fn(async ({ data }) => ({ id: 'mock-client-id', ...data })),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      update: jest.fn(),
      delete: jest.fn(),
    },
    feedback: {
      create: jest.fn(async ({ data }) => ({ id: 'mock-feedback-id', ...data })),
    },
    onboardingProgress: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn(async ({ create, update }) => ({ ...create, ...update })),
    },
    statusPage: {
      create: jest.fn(async ({ data }) => ({ id: 'mock-status-page-id', ...data })),
      findFirst: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      update: jest.fn(),
      delete: jest.fn(),
    },
    maintenanceWindow: {
      create: jest.fn(async ({ data }) => ({ id: 'mock-maintenance-window-id', ...data })),
      findUnique: jest.fn(),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      delete: jest.fn(),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    membership: {
      create: jest.fn(async ({ data }) => data),
      findUnique: jest.fn(),
      findFirst: jest.fn().mockImplementation(({ where } = {}) => Promise.resolve({
        workspaceId: where?.workspaceId || `personal_${where?.userId || 'user-test'}`,
        userId: where?.userId || 'user-test',
        role: 'OWNER',
        workspace: {
          id: where?.workspaceId || `personal_${where?.userId || 'user-test'}`,
          isPersonal: true,
        },
      })),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(1),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      update: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    workspaceInvitation: {
      create: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    monitor: {
      create:     jest.fn(),
      findUnique: jest.fn(),
      findFirst:  jest.fn(),
      findMany:   jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      update:     jest.fn(),
      delete:     jest.fn(),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      count:      jest.fn(),
      groupBy:    jest.fn().mockResolvedValue([]),
    },
    secret: {
      create:     jest.fn(),
      findUnique: jest.fn(),
      findFirst:  jest.fn(),
      findMany:   jest.fn(),
      update:     jest.fn(),
      delete:     jest.fn(),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    checkResult: {
      create:   jest.fn(({ data } = {}) => Promise.resolve({ id: 'mock-check-id', ...data })),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn(({ data } = {}) => Promise.resolve({ id: 'mock-check-id', ...data })),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      delete: jest.fn(),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      count:    jest.fn().mockResolvedValue(0),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    incident: {
      create:     jest.fn(({ data } = {}) => Promise.resolve({ id: 'mock-inc-id', ...data })),
      findUnique: jest.fn(),
      findFirst:  jest.fn().mockResolvedValue(null),
      findMany:   jest.fn().mockResolvedValue([]),
      update:     jest.fn(({ data } = {}) => Promise.resolve({ id: 'mock-inc-id', ...data })),
      delete:     jest.fn(),
      count:      jest.fn().mockResolvedValue(0),
    },
    notification: {
      create:     jest.fn(({ data } = {}) => Promise.resolve({ id: 'mock-notif-id', ...data })),
      findUnique: jest.fn(),
      findFirst:  jest.fn().mockResolvedValue(null),
      findMany:   jest.fn().mockResolvedValue([]),
      update:     jest.fn(({ data } = {}) => Promise.resolve({ id: 'mock-notif-id', ...data })),
      delete:     jest.fn(),
      count:      jest.fn().mockResolvedValue(0),
    },
    notificationChannelEndpoint: {
      create:     jest.fn(({ data } = {}) => Promise.resolve({ id: 'mock-channel-id', ...data })),
      findFirst:  jest.fn(),
      findMany:   jest.fn().mockResolvedValue([]),
      count:      jest.fn().mockResolvedValue(0),
      update:     jest.fn(({ data } = {}) => Promise.resolve({ id: 'mock-channel-id', ...data })),
      delete:     jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn(async (cb) => {
      if (typeof cb === 'function') {
        return cb(mockClient);
      }
      return Promise.all(cb);
    }),
  };

  return mockClient;
}

module.exports = createMockDb;
