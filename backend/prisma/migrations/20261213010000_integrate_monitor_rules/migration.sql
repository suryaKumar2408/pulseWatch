ALTER TYPE "MonitorStatus" ADD VALUE 'DEGRADED';
ALTER TYPE "SecretKind" ADD VALUE 'MONITOR_CUSTOM_HEADER';
ALTER TYPE "NotificationEvent" ADD VALUE 'MONITOR_DEGRADED';

ALTER TABLE "Monitor"
    ADD COLUMN "rules" JSONB NOT NULL DEFAULT '[]',
    ADD COLUMN "headerSecretId" TEXT,
    ADD COLUMN "consecutiveDegradedChecks" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "degradedAlerted" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "CheckResult"
    ADD COLUMN "responseSnippet" TEXT;

CREATE UNIQUE INDEX "Monitor_headerSecretId_key" ON "Monitor"("headerSecretId");

ALTER TABLE "Monitor"
    ADD CONSTRAINT "Monitor_headerSecretId_fkey"
    FOREIGN KEY ("headerSecretId") REFERENCES "Secret"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
