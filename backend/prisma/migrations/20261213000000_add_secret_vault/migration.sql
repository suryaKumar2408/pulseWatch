CREATE TYPE "SecretKind" AS ENUM (
    'MONITOR_AUTH_TOKEN',
    'SLACK_WEBHOOK_URL',
    'TELEGRAM_BOT_SETTINGS',
    'SIGNING_SECRET'
);

CREATE TABLE "Secret" (
    "id"         TEXT        NOT NULL,
    "userId"     TEXT        NOT NULL,
    "name"       TEXT        NOT NULL,
    "kind"       "SecretKind" NOT NULL,
    "ciphertext" TEXT        NOT NULL,
    "iv"         TEXT        NOT NULL,
    "authTag"    TEXT        NOT NULL,
    "keyId"      TEXT        NOT NULL,
    "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt"  TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Secret_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "Monitor" ADD COLUMN "authSecretId" TEXT;

CREATE UNIQUE INDEX "Monitor_authSecretId_key" ON "Monitor"("authSecretId");
CREATE UNIQUE INDEX "Secret_userId_name_key" ON "Secret"("userId", "name");
CREATE INDEX "Secret_userId_kind_idx" ON "Secret"("userId", "kind");
CREATE INDEX "Secret_keyId_idx" ON "Secret"("keyId");

ALTER TABLE "Secret"
    ADD CONSTRAINT "Secret_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Monitor"
    ADD CONSTRAINT "Monitor_authSecretId_fkey"
    FOREIGN KEY ("authSecretId") REFERENCES "Secret"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
