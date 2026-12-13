CREATE TABLE "StatusPage" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "accentColor" TEXT NOT NULL DEFAULT '#3b82f6',
    "supportEmail" TEXT,
    "published" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StatusPage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StatusPage_clientId_key" ON "StatusPage"("clientId");
CREATE UNIQUE INDEX "StatusPage_slug_key" ON "StatusPage"("slug");
CREATE INDEX "StatusPage_workspaceId_idx" ON "StatusPage"("workspaceId");

ALTER TABLE "StatusPage"
    ADD CONSTRAINT "StatusPage_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StatusPage"
    ADD CONSTRAINT "StatusPage_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
