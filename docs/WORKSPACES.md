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
  delete the workspace.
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
