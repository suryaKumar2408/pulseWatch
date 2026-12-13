'use strict';

const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');

const migrationRoot = path.join(__dirname, '..', 'prisma', 'migrations');
const workspaceMigration = '20261213040000_add_workspaces';
const clientsMigration = '20261213050000_add_clients';
const tenantTables = [
  'Monitor',
  'Secret',
  'CheckResult',
  'Incident',
  'NotificationChannelEndpoint',
  'Notification',
];
const integrationUrl = process.env.WORKSPACE_MIGRATION_TEST_DATABASE_URL;
const describeWithDatabase = integrationUrl ? describe : describe.skip;

jest.setTimeout(60_000);

function withSchema(databaseUrl, schema) {
  const url = new URL(databaseUrl);
  url.searchParams.set('schema', schema);
  return url.toString();
}

async function runSqlFile(db, filePath) {
  const sql = fs.readFileSync(filePath, 'utf8');
  await runSql(db, sql);
}

async function runSql(db, sql) {
  for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
    await db.$executeRawUnsafe(statement);
  }
}

describeWithDatabase('workspace migration on seeded legacy PostgreSQL data', () => {
  let admin;
  let database;
  const schema = `workspace_migration_${process.pid}`;

  beforeAll(async () => {
    admin = new PrismaClient({
      datasources: { db: { url: withSchema(integrationUrl, 'public') } },
    });
    await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    database = new PrismaClient({
      datasources: { db: { url: withSchema(integrationUrl, schema) } },
    });

    const migrations = fs.readdirSync(migrationRoot)
      .filter((name) => name < workspaceMigration && fs.statSync(path.join(migrationRoot, name)).isDirectory())
      .sort();
    for (const migration of migrations) {
      await runSqlFile(database, path.join(migrationRoot, migration, 'migration.sql'));
    }

    await runSql(database, `
      INSERT INTO "User" ("id", "email", "password", "updatedAt") VALUES
        ('user-a', 'a@example.com', 'hash-a', CURRENT_TIMESTAMP),
        ('user-b', 'b@example.com', 'hash-b', CURRENT_TIMESTAMP);
      INSERT INTO "Monitor" ("id", "userId", "name", "url", "updatedAt") VALUES
        ('monitor-a', 'user-a', 'A', 'https://a.example', CURRENT_TIMESTAMP),
        ('monitor-b', 'user-b', 'B', 'https://b.example', CURRENT_TIMESTAMP);
      INSERT INTO "Secret" ("id", "userId", "name", "kind", "ciphertext", "iv", "authTag", "keyId", "updatedAt") VALUES
        ('secret-a', 'user-a', 'a', 'MONITOR_AUTH_TOKEN', 'cipher', 'iv', 'tag', 'v1', CURRENT_TIMESTAMP),
        ('secret-b', 'user-b', 'b', 'MONITOR_AUTH_TOKEN', 'cipher', 'iv', 'tag', 'v1', CURRENT_TIMESTAMP);
      INSERT INTO "CheckResult" ("id", "monitorId", "userId", "success") VALUES
        ('check-a', 'monitor-a', 'user-a', true),
        ('check-b', 'monitor-b', 'user-b', true);
      INSERT INTO "Incident" ("id", "monitorId", "userId", "updatedAt") VALUES
        ('incident-a', 'monitor-a', 'user-a', CURRENT_TIMESTAMP),
        ('incident-b', 'monitor-b', 'user-b', CURRENT_TIMESTAMP);
      INSERT INTO "NotificationChannelEndpoint" ("id", "userId", "name", "channel", "updatedAt") VALUES
        ('channel-a', 'user-a', 'a', 'EMAIL', CURRENT_TIMESTAMP),
        ('channel-b', 'user-b', 'b', 'EMAIL', CURRENT_TIMESTAMP);
      INSERT INTO "Notification" ("id", "userId", "monitorId", "event", "recipient", "updatedAt") VALUES
        ('notification-a', 'user-a', 'monitor-a', 'MONITOR_DOWN', 'a@example.com', CURRENT_TIMESTAMP),
        ('notification-b', 'user-b', 'monitor-b', 'MONITOR_DOWN', 'b@example.com', CURRENT_TIMESTAMP);
    `);
  });

  afterAll(async () => {
    if (database) await database.$disconnect();
    if (admin) {
      await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.$disconnect();
    }
  });

  it('backfills each user and all tenant rows, and restores legacy rows on rollback', async () => {
    await runSqlFile(database, path.join(migrationRoot, workspaceMigration, 'migration.sql'));

    const memberships = await database.$queryRawUnsafe(`
      SELECT "workspaceId", "userId", "role"::text AS role
      FROM "Membership"
      ORDER BY "userId"
    `);
    expect(memberships).toEqual([
      { workspaceId: 'personal_user-a', userId: 'user-a', role: 'OWNER' },
      { workspaceId: 'personal_user-b', userId: 'user-b', role: 'OWNER' },
    ]);

    for (const table of tenantTables) {
      const rows = await database.$queryRawUnsafe(
        `SELECT "id", "userId", "workspaceId" FROM "${table}" ORDER BY "userId"`,
      );
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(row.workspaceId).toBe(`personal_${row.userId}`);
      }
    }

    await runSqlFile(database, path.join(migrationRoot, clientsMigration, 'migration.sql'));
    const clients = await database.$queryRawUnsafe(
      'SELECT "id", "workspaceId" FROM "Client" ORDER BY "workspaceId"',
    );
    expect(clients).toEqual([
      { id: 'default_client_personal_user-a', workspaceId: 'personal_user-a' },
      { id: 'default_client_personal_user-b', workspaceId: 'personal_user-b' },
    ]);
    const monitorClients = await database.$queryRawUnsafe(
      'SELECT "id", "clientId" FROM "Monitor" ORDER BY "id"',
    );
    expect(monitorClients).toEqual([
      { id: 'monitor-a', clientId: 'default_client_personal_user-a' },
      { id: 'monitor-b', clientId: 'default_client_personal_user-b' },
    ]);
    await runSqlFile(database, path.join(migrationRoot, clientsMigration, 'rollback.sql'));

    await runSqlFile(database, path.join(migrationRoot, workspaceMigration, 'rollback.sql'));
    const workspaceColumns = await database.$queryRawUnsafe(`
      SELECT COUNT(*)::int AS count
      FROM information_schema.columns
      WHERE table_schema = current_schema() AND column_name = 'workspaceId'
    `);
    expect(workspaceColumns[0].count).toBe(0);

    const monitors = await database.$queryRawUnsafe('SELECT COUNT(*)::int AS count FROM "Monitor"');
    expect(monitors[0].count).toBe(2);
    const users = await database.$queryRawUnsafe('SELECT COUNT(*)::int AS count FROM "User"');
    expect(users[0].count).toBe(2);
  });
});
