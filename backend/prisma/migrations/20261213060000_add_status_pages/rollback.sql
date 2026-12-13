ALTER TABLE "StatusPage" DROP CONSTRAINT "StatusPage_clientId_fkey";
ALTER TABLE "StatusPage" DROP CONSTRAINT "StatusPage_workspaceId_fkey";
DROP INDEX "StatusPage_workspaceId_idx";
DROP INDEX "StatusPage_slug_key";
DROP INDEX "StatusPage_clientId_key";
DROP TABLE "StatusPage";
