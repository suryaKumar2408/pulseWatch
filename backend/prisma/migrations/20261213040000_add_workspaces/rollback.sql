-- Take a full PostgreSQL backup before running this rollback.
ALTER TABLE "Monitor" DROP CONSTRAINT "Monitor_workspaceId_fkey";
ALTER TABLE "Secret" DROP CONSTRAINT "Secret_workspaceId_fkey";
ALTER TABLE "CheckResult" DROP CONSTRAINT "CheckResult_workspaceId_fkey";
ALTER TABLE "Incident" DROP CONSTRAINT "Incident_workspaceId_fkey";
ALTER TABLE "NotificationChannelEndpoint" DROP CONSTRAINT "NotificationChannelEndpoint_workspaceId_fkey";
ALTER TABLE "Notification" DROP CONSTRAINT "Notification_workspaceId_fkey";

DROP INDEX "Monitor_workspaceId_idx";
DROP INDEX "Secret_workspaceId_idx";
DROP INDEX "CheckResult_workspaceId_idx";
DROP INDEX "Incident_workspaceId_idx";
DROP INDEX "NotificationChannelEndpoint_workspaceId_idx";
DROP INDEX "Notification_workspaceId_idx";
DROP INDEX "Secret_workspaceId_name_key";
DROP INDEX "NotificationChannelEndpoint_workspaceId_name_key";

ALTER TABLE "Monitor" DROP COLUMN "workspaceId";
ALTER TABLE "Secret" DROP COLUMN "workspaceId";
ALTER TABLE "CheckResult" DROP COLUMN "workspaceId";
ALTER TABLE "Incident" DROP COLUMN "workspaceId";
ALTER TABLE "NotificationChannelEndpoint" DROP COLUMN "workspaceId";
ALTER TABLE "Notification" DROP COLUMN "workspaceId";
CREATE UNIQUE INDEX "Secret_userId_name_key" ON "Secret"("userId", "name");
CREATE UNIQUE INDEX "NotificationChannelEndpoint_userId_name_key"
    ON "NotificationChannelEndpoint"("userId", "name");

ALTER TABLE "WorkspaceInvitation" DROP CONSTRAINT "WorkspaceInvitation_workspaceId_fkey";
ALTER TABLE "WorkspaceInvitation" DROP CONSTRAINT "WorkspaceInvitation_invitedById_fkey";
ALTER TABLE "Membership" DROP CONSTRAINT "Membership_workspaceId_fkey";
ALTER TABLE "Membership" DROP CONSTRAINT "Membership_userId_fkey";

DROP TABLE "WorkspaceInvitation";
DROP TABLE "Membership";
DROP TABLE "Workspace";
DROP TYPE "WorkspaceRole";
