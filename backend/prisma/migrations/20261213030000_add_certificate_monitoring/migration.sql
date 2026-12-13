ALTER TABLE "Monitor"
    ADD COLUMN "certificateCheckedAt" TIMESTAMP(3),
    ADD COLUMN "certificateInfo" JSONB,
    ADD COLUMN "certificateAlertState" JSONB;

ALTER TYPE "NotificationEvent" ADD VALUE 'MONITOR_CERTIFICATE';
