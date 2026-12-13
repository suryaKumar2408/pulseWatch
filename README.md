# PulseWatch

**Application health and uptime monitoring platform.**

Monitor websites and APIs for availability and performance. Track response times, detect outages, manage incidents, and get notified when things go wrong.

---

## Quick Start (Docker)

### Prerequisites
- Docker ≥ 24
- Docker Compose v2

### 1. Clone and configure

```bash
git clone <repo-url>
cd pulseWatch
cp .env.example .env
```

Edit `.env` and set separate random `POSTGRES_PASSWORD` and `JWT_SECRET` values:

```bash
openssl rand -hex 32
openssl rand -hex 32
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Put the final value in `VAULT_KEYS` as a JSON object such as
`{"v1":"<base64-key>"}` and set `VAULT_CURRENT_KEY_ID=v1`. Keep vault keys
outside version control; see [docs/OPERATIONS.md](docs/OPERATIONS.md) for key
rotation.

### 2. Start services

```bash
docker compose up
```

Services start in dependency order:
1. PostgreSQL and Redis (with health checks)
2. API (runs migrations, then starts)
3. Scheduler and worker (start after the API is ready)
4. Frontend (nginx serving the React SPA)

| Service  | URL                      |
|----------|--------------------------|
| Frontend | http://localhost:8080     |
| Backend  | http://localhost:3000     |
| Health   | http://localhost:3000/health |
| Ready    | http://localhost:3000/ready |

### 3. Tear down

```bash
docker compose down        # Stop services
docker compose down -v     # Destructive: also removes database and Redis data
```

---

## Deploy on a VPS

Use a Linux VPS with Docker Engine and Compose v2. Copy `.env.example` to `.env`,
set strong, separate `POSTGRES_PASSWORD` and `JWT_SECRET` values, and set
`CORS_ORIGIN` to the frontend's public HTTPS origin. Keep `.env` private and
never bake credentials into an image.

Start and verify the production services:

```bash
docker compose up -d --build
docker compose ps
curl -fsS http://127.0.0.1:3000/health
curl -fsS http://127.0.0.1:3000/ready
```

The API, PostgreSQL, Redis, and frontend host ports bind to loopback by default;
PostgreSQL and Redis are not exposed publicly. Put a TLS reverse proxy such as
Caddy in front of `127.0.0.1:8080`, and allow only ports 80/443 through the VPS
firewall. PostgreSQL and Redis data persist in named volumes. Back up PostgreSQL
with `node scripts/backup.js`; see
[docs/OPERATIONS.md](docs/OPERATIONS.md) for deployment, backup, and restore
procedures.

---

## Local Development (without Docker)

### Prerequisites
- Node.js ≥ 20
- PostgreSQL 16
- Redis 7

### Backend

```bash
cd backend
cp .env.example .env
# Edit .env with your local DATABASE_URL and REDIS_URL

npm install
npm run db:migrate:dev   # Apply Prisma migrations
npm run dev              # Start with nodemon
```

### Frontend

```bash
cd frontend
npm install
npm run dev              # Vite dev server on :5173 with API proxy to :3000
```

---

For Windows local development with Docker Desktop, see
[docs/WINDOWS_SETUP.md](docs/WINDOWS_SETUP.md).

## Running Tests

```bash
cd backend
npm test                 # Run all tests
npm run test:coverage    # Run with coverage report

cd ../frontend
npm test                 # Run frontend tests
npm run test:coverage    # Run with coverage report
```

Backend tests use mocks except for the seeded workspace migration integration
test, which runs against PostgreSQL in GitHub Actions. Lint and tests run for
both packages on every push and pull request.

Workspace roles, API selection, migration backup, and rollback procedures are
documented in [docs/WORKSPACES.md](docs/WORKSPACES.md).
Launch safety limits, onboarding, feedback, and platform metrics are described
in [docs/LAUNCH_ESSENTIALS.md](docs/LAUNCH_ESSENTIALS.md).

## Clients and quick-add monitors

Clients are workspace-scoped records with a name, optional contact email, and
notes. Create and manage them through `POST`, `GET`, `PATCH`, and `DELETE`
`/api/clients` routes. Select a workspace with `X-Workspace-Id`; without it,
the personal workspace is used. Clients with monitors cannot be deleted.

Create a monitor for a client without writing rules by hand:

```http
POST /api/clients/{clientId}/monitors/quick-add
Authorization: Bearer <token>
Content-Type: application/json

{
  "preset": "website_contains_keyword",
  "url": "https://example.com",
  "options": { "keyword": "Welcome" }
}
```

Available presets and their options:

| Preset | Options |
|---|---|
| `website_is_up` | None |
| `website_contains_keyword` | `keyword` text |
| `api_returns_field` | `path` in dot notation and `expectedValue` |
| `ssl_expiring` | None; requires HTTPS and uses the existing certificate alerts |
| `slow_response` | `milliseconds` threshold |

Quick-add validates the generated rules through the regular monitor schema and
applies the same URL/SSRF checks as monitor creation. `GET /api/clients`
returns each client's worst current monitor status, total open incidents, and
lowest known SSL days in one batched query.

---

## Project Structure

```
pulseWatch/
├── backend/                 # Node.js / Express API
│   ├── prisma/
│   │   └── schema.prisma    # Database schema
│   ├── src/
│   │   ├── config/          # Env validation (Zod)
│   │   ├── lib/             # Singletons (logger, db, redis)
│   │   ├── middleware/      # requestId, errorHandler, rateLimiter
│   │   └── routes/          # health, (more in later stages)
│   └── tests/
├── frontend/                # React 19 / Vite SPA
│   ├── src/
│   │   ├── components/      # Sidebar, shared UI
│   │   ├── lib/             # axios API client
│   │   └── pages/           # Dashboard, (more in later stages)
│   └── nginx.conf           # Production nginx config
├── docker-compose.yml
└── .env.example
```

---

## Tech Stack

| Layer      | Technology |
|------------|------------|
| Backend    | Node.js, Express, Prisma, PostgreSQL |
| Queue      | BullMQ, Redis |
| Validation | Zod |
| Logging    | Pino |
| Frontend   | React 19, Vite, React Router v7 |
| Charts     | Recharts |
| Icons      | Lucide React |
| Testing    | Jest, Supertest |

---

## Build Stages

- **Stage 1** ✅ — Project foundation, health endpoint, design system, Docker setup
- **Stage 2** — Authentication (register, login, JWT)
- **Stage 3** — Monitor CRUD API + frontend management
- **Stage 4** — Monitoring worker (BullMQ), health checks, failure tracking
- **Stage 5** — Incidents, alerts, notifications
- **Stage 6** — Statistics, analytics, charts
- **Stage 7** — Full test suite
