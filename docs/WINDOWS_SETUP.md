# Windows local setup

## Prerequisites

- Windows 10/11 with PowerShell
- Node.js 20 or newer and npm
- Docker Desktop using Linux containers, with Docker Compose v2

Run all commands from the repository root unless a step says otherwise.

## Configure the local environment

Keep the existing root `.env`; do not copy it to another path. If no `.env`
exists, create one from the placeholder template:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```

In `.env`, set a PostgreSQL password, and ensure `DATABASE_URL` points to the
local PostgreSQL container and `REDIS_URL` points to local Redis. The password
inside `DATABASE_URL` must be URL-encoded and match `POSTGRES_PASSWORD`.
`VAULT_KEYS` and `VAULT_CURRENT_KEY_ID` are required by the API. Generate a JWT
secret and a base64-encoded vault key with Node.js:

```powershell
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Put generated values only in `.env`. Leave optional provider credentials blank
unless you have credentials for those providers.

## Install dependencies

```powershell
Push-Location .\backend
npm ci
Pop-Location

Push-Location .\frontend
npm ci
Pop-Location
```

## Start PostgreSQL and Redis

```powershell
docker compose -p pulsewatch-local -f .\docker-compose.local.yml up -d
docker compose -p pulsewatch-local -f .\docker-compose.local.yml ps
```

Wait until both containers report healthy before continuing.

## Apply Prisma migrations

Run Prisma from the repository root so it can load the root `.env`:

```powershell
& .\backend\node_modules\.bin\prisma.cmd migrate dev --schema .\backend\prisma\schema.prisma
```

## Start the application

Open four PowerShell terminals, each starting in the repository root.

API:

```powershell
npm --prefix .\backend run dev
```

Worker:

```powershell
npm --prefix .\backend run worker
```

Scheduler:

```powershell
npm --prefix .\backend run scheduler
```

Frontend:

```powershell
npm --prefix .\frontend run dev
```

The frontend is served at `http://localhost:5173`; the API listens on port
`3000`. Press Ctrl+C in each terminal to stop its process. Stop local data
services when finished:

```powershell
docker compose -p pulsewatch-local -f .\docker-compose.local.yml down
```

This keeps named database volumes. Do not add `-v` unless you intend to delete
local PostgreSQL and Redis data.

## Run tests

```powershell
Push-Location .\backend
npm test
npm run lint
Pop-Location

Push-Location .\frontend
npm test
npm run lint
Pop-Location
```

The workspace migration integration test is skipped unless
`WORKSPACE_MIGRATION_TEST_DATABASE_URL` is configured.
