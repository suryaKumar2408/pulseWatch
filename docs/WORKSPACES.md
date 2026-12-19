# Workspaces

Every account has a personal workspace. Existing users are assigned one during
the workspace migration, and new accounts create a personal workspace and
OWNER membership in the same transaction as registration.

Authenticated workspace APIs use the caller's personal workspace by default.
Send `X-Workspace-Id` to select another workspace where the caller has a
membership. Tenant repositories add that workspace ID to reads and writes;
resource IDs outside that workspace are treated as not found.

## Roles

The policy is defined in `backend/src/workspaces/permissions.js`.

- `OWNER` can manage monitors, members, channels and workspace deletion.
- `MEMBER` can view and manage monitors and view the membership roster; members
  cannot invite/remove/change member roles, change notification channels, or
  delete the workspace. Members can read notification history but cannot send
  channel test deliveries or retry a notification delivery.
- The last OWNER cannot be removed or demoted.

Clients, monitors, channels, published status pages, and report previews are
tracked per workspace. See [Launch essentials](./LAUNCH_ESSENTIALS.md) for
workspace capacity limits and the onboarding checklist.

## Invitations

Owners create invitations with `POST /api/v1/workspaces/invitations`. The API
returns the opaque token once so it can be delivered to the invitee; only its
SHA-256 hash is stored. Tokens expire after seven days, are single-use, and can
only be accepted by an authenticated account with the invited email address
using `POST /api/v1/workspaces/invitations/accept`. Invitation creation is
limited to 10 requests per hour per user using Redis.

Workspace membership and deletion endpoints are mounted under
`/api/v1/workspaces`. Channel configuration changes require OWNER access.

## Route authorization and tenant-isolation matrix

All authenticated workspace routes resolve the selected membership before
handling the request. The resulting `req.db` scopes ORM reads and writes to that
workspace; resource IDs outside the selected workspace return not found. The
route-registration checks in `backend/tests/apiSecurity.test.js` iterate every
registered API route to verify authentication (except explicitly public
routes) and request validation.

| Route family | Authentication / workspace scope | OWNER | MEMBER | Tenant boundary / regression evidence |
|---|---|---|---|---|
| `/api/v1/monitors/*` and monitor maintenance windows | JWT + workspace membership | Read/manage | Read/manage | Workspace-scoped Prisma client; monitor ownership checks; `monitors.test.js`, `monitorTest.test.js`, `workspaceRoutes.test.js` |
| `/api/clients/*` and client maintenance windows | JWT + workspace membership | Read/manage | Read/manage | Workspace-scoped client and status-page operations; `clients.test.js`, `statusPages.test.js` |
| `/api/v1/incidents/*` | JWT + workspace membership | Read | Read | Workspace-scoped incident queries; `incidents.test.js` |
| `/api/v1/analytics/*` | JWT + workspace membership | Read | Read | Workspace-scoped analytics; `analytics.test.js` |
| `/api/v1/notifications/channels*` | JWT + workspace membership | Read/manage/test | Read only | Channel lookup checks user and workspace; MEMBER test-delivery denial and cross-workspace 404 in `workspaceRoutes.test.js` |
| `/api/v1/notifications` and `/:id/retry` | JWT + workspace membership | Read/retry | Read only | Notification queries scoped by workspace; MEMBER retry denial and cross-workspace retry 404 in `workspaceRoutes.test.js` and `notifications.test.js` |
| `/api/v1/secrets/*` | JWT + workspace membership | Read/manage | Read only | Secret lookups include owner and workspace; values masked; `secrets.test.js`, `vault.test.js` |
| `/api/v1/workspaces` | JWT + selected workspace membership | Roster/export/invite/member management/delete | Roster only | Membership operations include selected workspace; last-owner protection and cross-workspace invitation tests in `workspaceRoutes.test.js` |
| `/api/reports/clients/:id*` (except unsubscribe) | JWT + workspace membership | Read/manage/send | Read only | Client is selected through workspace-scoped DB; report route tests in `monthlyReportRoutes.test.js` |
| `/api/v1/onboarding/*`, `/api/v1/feedback/*` | JWT + workspace membership | Allowed | Allowed | Workspace-scoped DB; `workspaceRoutes.test.js` and `apiSecurity.test.js` |
| `/api/v1/admin/metrics` | JWT + platform-admin allowlist | Platform admin only | Denied | `apiSecurity.test.js` |
| `/api/v1/auth/logout`, `/api/v1/auth/me` | JWT/session cookie | Authenticated account | Authenticated account | Token subject scopes user lookup; `auth.test.js` |
| `/api/health/*`, auth register/login, `/api/public/status/:slug`, signed report unsubscribe | Public by design; unsubscribe requires a signed client-bound token | N/A | N/A | Public response shape/validation covered by `health.test.js`, `statusPages.test.js`, `monthlyReportRoutes.test.js` |

`POST /api/v1/notifications/channels/:id/test` and
`POST /api/v1/notifications/:id/retry` are outbound side effects and therefore
require OWNER-only `channel:update` and `notification:retry` permissions.

The HttpOnly session cookie uses the `/api` path so it is sent to both versioned
API routes and authenticated routes mounted directly under `/api`.

## Migration backup and rollback

**Before deploying the workspace migration, take and verify a full PostgreSQL
backup.** For example:

```sh
pg_dump --format=custom "$DATABASE_URL" --file=pulsewatch-before-workspaces.dump
pg_restore --list pulsewatch-before-workspaces.dump
```

The migration creates each user's personal workspace, creates an OWNER
membership, and backfills `workspaceId` on monitors, secrets, check results,
incidents, notification channels and notifications. It retains existing
`userId` values.

Prisma Migrate does not apply down migrations automatically. If rolling back
the application, stop workspace-aware services and, after taking another
backup, apply the paired rollback SQL manually:

```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -f backend/prisma/migrations/20261213040000_add_workspaces/rollback.sql
```

The rollback removes workspace metadata and `workspaceId` columns while
retaining legacy user-owned rows. Restore the pre-migration backup instead if
workspace memberships or data changes made after deployment must be undone.
