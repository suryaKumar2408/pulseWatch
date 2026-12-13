CREATE TABLE "Client" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contactEmail" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Client_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Client_workspaceId_idx" ON "Client"("workspaceId");
ALTER TABLE "Client"
    ADD CONSTRAINT "Client_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "Client" ("id", "workspaceId", "name", "createdAt", "updatedAt")
SELECT 'default_client_' || "id", "id", 'Default client', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Workspace";

ALTER TABLE "Monitor" ADD COLUMN "clientId" TEXT;
UPDATE "Monitor" AS monitor
SET "clientId" = 'default_client_' || monitor."workspaceId";
ALTER TABLE "Monitor" ALTER COLUMN "clientId" SET NOT NULL;
CREATE INDEX "Monitor_clientId_idx" ON "Monitor"("clientId");
ALTER TABLE "Monitor"
    ADD CONSTRAINT "Monitor_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
