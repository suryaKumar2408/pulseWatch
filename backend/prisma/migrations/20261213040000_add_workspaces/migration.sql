CREATE TYPE "WorkspaceRole" AS ENUM ('OWNER', 'MEMBER');

CREATE TABLE "Workspace" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isPersonal" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Workspace_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Membership" (
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "WorkspaceRole" NOT NULL DEFAULT 'MEMBER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Membership_pkey" PRIMARY KEY ("workspaceId", "userId")
);

CREATE TABLE "WorkspaceInvitation" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "invitedById" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WorkspaceInvitation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WorkspaceInvitation_tokenHash_key" ON "WorkspaceInvitation"("tokenHash");
CREATE INDEX "Membership_userId_idx" ON "Membership"("userId");
CREATE INDEX "WorkspaceInvitation_workspaceId_email_idx" ON "WorkspaceInvitation"("workspaceId", "email");
CREATE INDEX "WorkspaceInvitation_expiresAt_idx" ON "WorkspaceInvitation"("expiresAt");

INSERT INTO "Workspace" ("id", "name", "isPersonal", "createdAt", "updatedAt")
SELECT 'personal_' || "id", "email" || ' workspace', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "User";

INSERT INTO "Membership" ("workspaceId", "userId", "role")
SELECT 'personal_' || "id", "id", 'OWNER'::"WorkspaceRole"
FROM "User";

ALTER TABLE "Monitor" ADD COLUMN "workspaceId" TEXT;
ALTER TABLE "Secret" ADD COLUMN "workspaceId" TEXT;
ALTER TABLE "CheckResult" ADD COLUMN "workspaceId" TEXT;
ALTER TABLE "Incident" ADD COLUMN "workspaceId" TEXT;
ALTER TABLE "NotificationChannelEndpoint" ADD COLUMN "workspaceId" TEXT;
ALTER TABLE "Notification" ADD COLUMN "workspaceId" TEXT;

UPDATE "Monitor" AS resource SET "workspaceId" = 'personal_' || resource."userId";
UPDATE "Secret" AS resource SET "workspaceId" = 'personal_' || resource."userId";
UPDATE "CheckResult" AS resource SET "workspaceId" = 'personal_' || resource."userId";
UPDATE "Incident" AS resource SET "workspaceId" = 'personal_' || resource."userId";
UPDATE "NotificationChannelEndpoint" AS resource SET "workspaceId" = 'personal_' || resource."userId";
UPDATE "Notification" AS resource SET "workspaceId" = 'personal_' || resource."userId";

ALTER TABLE "Monitor" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "Secret" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "CheckResult" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "Incident" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "NotificationChannelEndpoint" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "Notification" ALTER COLUMN "workspaceId" SET NOT NULL;

CREATE INDEX "Monitor_workspaceId_idx" ON "Monitor"("workspaceId");
CREATE INDEX "Secret_workspaceId_idx" ON "Secret"("workspaceId");
CREATE INDEX "CheckResult_workspaceId_idx" ON "CheckResult"("workspaceId");
CREATE INDEX "Incident_workspaceId_idx" ON "Incident"("workspaceId");
CREATE INDEX "NotificationChannelEndpoint_workspaceId_idx" ON "NotificationChannelEndpoint"("workspaceId");
CREATE INDEX "Notification_workspaceId_idx" ON "Notification"("workspaceId");
DROP INDEX "Secret_userId_name_key";
CREATE UNIQUE INDEX "Secret_workspaceId_name_key" ON "Secret"("workspaceId", "name");
DROP INDEX "NotificationChannelEndpoint_userId_name_key";
CREATE UNIQUE INDEX "NotificationChannelEndpoint_workspaceId_name_key"
    ON "NotificationChannelEndpoint"("workspaceId", "name");

ALTER TABLE "WorkspaceInvitation"
    ADD CONSTRAINT "WorkspaceInvitation_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceInvitation"
    ADD CONSTRAINT "WorkspaceInvitation_invitedById_fkey"
    FOREIGN KEY ("invitedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Membership"
    ADD CONSTRAINT "Membership_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Membership"
    ADD CONSTRAINT "Membership_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Monitor" ADD CONSTRAINT "Monitor_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Secret" ADD CONSTRAINT "Secret_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CheckResult" ADD CONSTRAINT "CheckResult_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Incident" ADD CONSTRAINT "Incident_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NotificationChannelEndpoint" ADD CONSTRAINT "NotificationChannelEndpoint_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
