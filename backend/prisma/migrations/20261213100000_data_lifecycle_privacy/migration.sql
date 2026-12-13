CREATE INDEX "CheckResult_checkedAt_idx" ON "CheckResult"("checkedAt");
CREATE INDEX "MonthlyReportDelivery_createdAt_idx" ON "MonthlyReportDelivery"("createdAt");

UPDATE "Notification"
SET "recipient" = "channel"::text
WHERE "channel" = 'EMAIL';

UPDATE "Notification"
SET "error" = regexp_replace(
    "error",
    '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}',
    '[REDACTED]',
    'g'
)
WHERE "channel" = 'EMAIL' AND "error" IS NOT NULL;
