# Operations

## Deploy on a VPS

Use a supported Linux VPS with Docker Engine and the Docker Compose v2 plugin.
Keep the repository's `.env` file and database backups out of version control.

1. Copy `.env.example` to `.env`. Set `POSTGRES_PASSWORD` and `JWT_SECRET` to
   separate random values (for example, `openssl rand -hex 32`). Generate a
   separate 32-byte vault key with
   `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
   Set `VAULT_KEYS` to a JSON object mapping `VAULT_CURRENT_KEY_ID` (for example
   `v1`) to that base64 value. Set `CORS_ORIGIN` to the public HTTPS origin of
   the frontend. Keep all secrets in the private `.env` file or a secrets
   manager; never commit them or bake them into images.
2. Start the stack and build the application images:

   ```sh
   docker compose up -d --build
   docker compose ps
   ```

   The API applies Prisma migrations before it starts. The scheduler and worker
   wait until the API's readiness check succeeds. All services use restart
   policies and persistent named volumes for PostgreSQL and Redis.
3. Check process liveness and dependency readiness:

   ```sh
   curl -fsS http://127.0.0.1:3000/health
   curl -fsS http://127.0.0.1:3000/ready
   ```

   `/health` confirms only that the API process is responding. `/ready` returns
   503 unless both PostgreSQL and Redis are reachable. Neither probe requires
   authentication or exposes dependency details.
4. Put a TLS reverse proxy such as Caddy in front of the frontend. The frontend
   is bound to `127.0.0.1:8080` by default; a Caddy site can proxy to
   `127.0.0.1:8080`. Open only ports 80 and 443 in the VPS firewall. PostgreSQL,
   Redis, and the API's host-mapped port are bound to loopback, not the public
   interface.

To deploy an update, pull the new revision and run `docker compose up -d --build`.
The API container runs `prisma migrate deploy` before accepting traffic. Review
`docker compose logs -f api scheduler worker` if a service is unhealthy.

## Database backups

Create a compressed, custom-format PostgreSQL dump from the running Compose
database:

```sh
node scripts/backup.js
```

By default, the script writes a timestamped `backups/pulsewatch-*.dump` file
with owner-only permissions. Set `BACKUP_DIR` to store backups on a mounted
volume or another protected disk. Copy backups off the VPS and test restores
regularly; a backup kept only on the database host does not protect against
host loss.

## Restore procedure

Restoring replaces database objects in the target database. Confirm the backup
file and target environment before proceeding.

1. Create a fresh backup of the current database with `node scripts/backup.js`.
2. Stop API traffic and background processing:

   ```sh
   docker compose stop frontend api scheduler worker
   ```

3. Restore a custom-format dump. Replace the path with the backup to restore:

   ```sh
   BACKUP_FILE=/secure/path/pulsewatch-20261213T120000Z.dump
   docker compose exec -T postgres sh -c \
     'exec pg_restore --exit-on-error --single-transaction --clean --if-exists --no-owner --no-acl -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
     < "$BACKUP_FILE"
   ```

4. Start the application services and verify readiness:

   ```sh
   docker compose up -d
   docker compose ps
   curl -fsS http://127.0.0.1:3000/ready
   ```

Do not use `docker compose down -v` for routine maintenance: it removes the
named database and Redis volumes.

## Secret vault and key rotation

The API accepts secrets of kind `MONITOR_AUTH_TOKEN`, `MONITOR_CUSTOM_HEADER`,
`SLACK_WEBHOOK_URL`, `NOTIFICATION_WEBHOOK_URL`, `TELEGRAM_BOT_SETTINGS`, or
`SIGNING_SECRET` at `/api/v1/secrets`. Secret values
are encrypted with AES-256-GCM before storage. Secret responses return only
`[REDACTED]`; monitor credentials can be linked by `authSecretId`, and are
decrypted only by the worker immediately before a check. Store structured
Telegram settings as a JSON string. Secret names are user-scoped and unique.

Monitor checks use `GET` or `HEAD`, with optional JSON rules. A bearer-token
secret uses `authSecretId`. A custom-header secret uses `headerSecretId` and a
JSON-string value shaped like `{"name":"X-API-Key","value":"the-secret"}`.
Configure one credential reference per monitor; secret values remain encrypted
at rest and are never included in check history. Latency-only rule failures set
the monitor to `DEGRADED` without creating downtime or an incident; the worker
alerts after three consecutive degraded checks and sends a recovery alert.
Stored response snippets are redacted and limited to 1 KiB.

## Notification channels and delivery

Notification channels belong to the authenticated user account (the current
single-owner workspace). Create and list channels through
`/api/v1/notifications/channels`; test a saved channel with
`POST /api/v1/notifications/channels/:id/test`. To use every account channel,
leave `notificationChannelIds` off the monitor. Set that field when creating or
patching a monitor to select specific channels for it; an empty list disables
notifications for that monitor.

- `EMAIL` accepts a destination email. In production, configure `EMAIL_API_URL`
  and optionally `EMAIL_API_KEY`. PulseWatch POSTs JSON `{ "to", "subject",
  "text" }` to that HTTPS endpoint through `safeFetch`. The API key is sent as a
  bearer credential and is not logged. Without an API URL, delivery fails
  explicitly rather than pretending to send mail (except in Jest's test
  environment, where email delivery is simulated).
- `SLACK` requires a vault secret of kind `SLACK_WEBHOOK_URL`; only
  `https://hooks.slack.com/services/...` destinations are accepted.
- `WEBHOOK` requires an HTTPS vault secret of kind `NOTIFICATION_WEBHOOK_URL` and a
  separate `SIGNING_SECRET`. Requests include `X-PulseWatch-Timestamp` (Unix
  seconds) and `X-PulseWatch-Signature` (`sha256=<hex>`), computed as
  HMAC-SHA256 over `<timestamp>.<exact request body>`.
- `TELEGRAM` uses a per-channel chat ID and the `TELEGRAM_BOT_TOKEN` environment
  variable. Messages use HTML mode with text escaped before sending.

All provider HTTP requests use `safeFetch`, have a five-second per-attempt
timeout, and are retried once only for network failures or HTTP 5xx responses.
HTTP 4xx responses are not retried. Repeated deliveries for the same monitor,
event, and channel are deduplicated during a five-minute cooldown. Delivery
records store endpoint names rather than webhook URLs or bot credentials.
Incident responses and DOWN/DEGRADED alerts include plain-English failure
hints that do not include response bodies or credentials.

`VAULT_KEYS` is a JSON object whose values are base64-encoded 32-byte keys.
`VAULT_CURRENT_KEY_ID` must name one of those keys. Every API, scheduler, and
worker process needs the same key set. Preserve old keys while any stored row
still uses them; losing a key makes those rows unrecoverable. Keep protected
copies of the keys with database backups.

Rotate without downtime in this order:

1. Add a newly generated key under a new ID in `VAULT_KEYS`, retain the old
   key, set `VAULT_CURRENT_KEY_ID` to the new ID, and deploy the updated
   environment to all services.
2. Run the rotation script from the worker image:

   ```sh
   docker compose exec worker node src/scripts/rotateVaultKeys.js
   ```

   It re-encrypts records in batches, emits only the number processed, and can
   be safely rerun if interrupted.
3. After successful rotation and a protected backup, remove the old key from
   `VAULT_KEYS` and redeploy all services. Do not remove a key before the
   script has completed.

Secret API values are write-only. To replace a value, send a new value with
`PATCH /api/v1/secrets/:id`; there is no endpoint that returns decrypted
values.
