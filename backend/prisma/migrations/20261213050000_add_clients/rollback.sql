ALTER TABLE "Monitor" DROP CONSTRAINT "Monitor_clientId_fkey";
DROP INDEX "Monitor_clientId_idx";
ALTER TABLE "Monitor" DROP COLUMN "clientId";
ALTER TABLE "Client" DROP CONSTRAINT "Client_workspaceId_fkey";
DROP INDEX "Client_workspaceId_idx";
DROP TABLE "Client";
