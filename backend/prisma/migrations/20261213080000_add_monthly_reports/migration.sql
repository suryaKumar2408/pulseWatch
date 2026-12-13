CREATE TYPE "MonthlyReportDeliveryStatus" AS ENUM ('CLAIMED', 'SENT', 'FAILED');

ALTER TABLE "Client"
ADD COLUMN "monthlyReportsEnabled" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "MonthlyReportDelivery" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "status" "MonthlyReportDeliveryStatus" NOT NULL DEFAULT 'CLAIMED',
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MonthlyReportDelivery_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MonthlyReportDelivery_clientId_year_month_key"
ON "MonthlyReportDelivery"("clientId", "year", "month");

CREATE INDEX "MonthlyReportDelivery_workspaceId_year_month_idx"
ON "MonthlyReportDelivery"("workspaceId", "year", "month");

ALTER TABLE "MonthlyReportDelivery"
ADD CONSTRAINT "MonthlyReportDelivery_workspaceId_fkey"
FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "MonthlyReportDelivery"
ADD CONSTRAINT "MonthlyReportDelivery_clientId_fkey"
FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
