CREATE TABLE "MaintenanceWindow" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "monitorId" TEXT,
    "clientId" TEXT,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "reason" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MaintenanceWindow_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "MaintenanceWindow_target_check" CHECK (
        ("monitorId" IS NOT NULL AND "clientId" IS NULL)
        OR ("monitorId" IS NULL AND "clientId" IS NOT NULL)
    ),
    CONSTRAINT "MaintenanceWindow_order_check" CHECK ("endAt" > "startAt"),
    CONSTRAINT "MaintenanceWindow_duration_check" CHECK (
        "endAt" <= "startAt" + INTERVAL '30 days'
    )
);

CREATE INDEX "MaintenanceWindow_workspaceId_startAt_endAt_idx"
    ON "MaintenanceWindow"("workspaceId", "startAt", "endAt");
CREATE INDEX "MaintenanceWindow_monitorId_startAt_endAt_idx"
    ON "MaintenanceWindow"("monitorId", "startAt", "endAt");
CREATE INDEX "MaintenanceWindow_clientId_startAt_endAt_idx"
    ON "MaintenanceWindow"("clientId", "startAt", "endAt");

ALTER TABLE "MaintenanceWindow"
    ADD CONSTRAINT "MaintenanceWindow_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MaintenanceWindow"
    ADD CONSTRAINT "MaintenanceWindow_monitorId_fkey"
    FOREIGN KEY ("monitorId") REFERENCES "Monitor"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MaintenanceWindow"
    ADD CONSTRAINT "MaintenanceWindow_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "Client"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
