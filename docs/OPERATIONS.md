# Operations

## Deploy on a VPS

Use a supported Linux VPS with Docker Engine and the Docker Compose v2 plugin.
Keep the repository's `.env` file and database backups out of version control.

1. Copy `.env.example` to `.env`. Set `POSTGRES_PASSWORD` and `JWT_SECRET` to
   separate random values (for example, `openssl rand -hex 32`). Set
   `CORS_ORIGIN` to the public HTTPS origin of the frontend.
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
bash scripts/backup.sh
```

By default, the script writes a timestamped `backups/pulsewatch-*.dump` file
with owner-only permissions. Set `BACKUP_DIR` to store backups on a mounted
volume or another protected disk. Copy backups off the VPS and test restores
regularly; a backup kept only on the database host does not protect against
host loss.

## Restore procedure

Restoring replaces database objects in the target database. Confirm the backup
file and target environment before proceeding.

1. Create a fresh backup of the current database with `bash scripts/backup.sh`.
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
