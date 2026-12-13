ALTER TYPE "NotificationChannel" ADD VALUE 'TELEGRAM';
ALTER TYPE "NotificationChannel" ADD VALUE 'SLACK';
ALTER TYPE "SecretKind" ADD VALUE 'NOTIFICATION_WEBHOOK_URL';

ALTER TABLE "Monitor"
    ADD COLUMN "notificationChannelIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN "notificationChannelsConfigured" BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE "Incident"
    ADD COLUMN "responseBodyEmpty" BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE "NotificationChannelEndpoint" (
    "id"              TEXT                 NOT NULL,
    "userId"          TEXT                 NOT NULL,
    "name"            TEXT                 NOT NULL,
    "channel"         "NotificationChannel" NOT NULL,
    "recipient"       TEXT,
    "targetSecretId"  TEXT,
    "signingSecretId" TEXT,
    "createdAt"       TIMESTAMP(3)         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt"       TIMESTAMP(3)         NOT NULL,

    CONSTRAINT "NotificationChannelEndpoint_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "NotificationChannelEndpoint_userId_name_key"
    ON "NotificationChannelEndpoint"("userId", "name");
CREATE INDEX "NotificationChannelEndpoint_userId_channel_idx"
    ON "NotificationChannelEndpoint"("userId", "channel");

ALTER TABLE "Notification"
    ADD COLUMN "channelEndpointId" TEXT;
CREATE INDEX "Notification_channelEndpointId_idx"
    ON "Notification"("channelEndpointId");
CREATE INDEX "Notification_monitorId_event_channel_endpoint_createdAt_idx"
    ON "Notification"("monitorId", "event", "channel", "channelEndpointId", "createdAt");

ALTER TABLE "NotificationChannelEndpoint"
    ADD CONSTRAINT "NotificationChannelEndpoint_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NotificationChannelEndpoint"
    ADD CONSTRAINT "NotificationChannelEndpoint_targetSecretId_fkey"
    FOREIGN KEY ("targetSecretId") REFERENCES "Secret"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "NotificationChannelEndpoint"
    ADD CONSTRAINT "NotificationChannelEndpoint_signingSecretId_fkey"
    FOREIGN KEY ("signingSecretId") REFERENCES "Secret"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Notification"
    ADD CONSTRAINT "Notification_channelEndpointId_fkey"
    FOREIGN KEY ("channelEndpointId") REFERENCES "NotificationChannelEndpoint"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
