# Launch essentials

## Workspace safety limits

Set these optional environment variables in `.env` to override the defaults.
They are validated at startup in `backend/src/config/envSchema.js`.

| Variable | Default | Scope |
|---|---:|---|
| `MAX_CLIENTS_PER_WORKSPACE` | 25 | Clients in one workspace |
| `MAX_MONITORS_PER_WORKSPACE` | 100 | Monitors in one workspace |
| `MIN_MONITOR_INTERVAL_SECONDS` | 30 | Minimum polling interval for create and update |
| `MAX_MEMBERS_PER_WORKSPACE` | 10 | Owners and members, including accepted invitations |
| `WORKSPACE_REQUEST_LIMIT` | 300 | Requests per workspace per window |
| `WORKSPACE_REQUEST_WINDOW_MS` | 60000 | Workspace request window in milliseconds |

Capacity errors are returned using the standard `error.code` field:
`MAX_CLIENTS_REACHED`, `MAX_MONITORS_REACHED`,
`MONITOR_INTERVAL_BELOW_MINIMUM`, `MAX_WORKSPACE_MEMBERS_REACHED`, and
`WORKSPACE_REQUEST_LIMIT_EXCEEDED`. Feedback submissions are separately limited
to five per authenticated user per hour and return
`FEEDBACK_RATE_LIMIT_EXCEEDED`.

## Onboarding and feedback

The authenticated `GET /api/v1/onboarding` response is calculated from the
selected workspace's clients, monitors, alert channels, published status pages,
and report-preview record. Viewing a report records the final checklist step.
The checklist's dismiss action is stored in browser local storage for that
workspace.

The authenticated `POST /api/v1/feedback` endpoint accepts a non-blank `message`
of at most 1000 characters. Feedback is associated with its workspace and user;
the application does not log the submitted message.

## Platform metrics

Platform administrators are configured separately from workspace roles through
the comma-separated `PLATFORM_ADMIN_USER_IDS` environment variable. A workspace
OWNER is not a platform administrator unless that account ID is explicitly
allowlisted.

To print aggregate metrics from the backend CLI, set `PLATFORM_ADMIN_USER_ID` to
an allowlisted account ID and run:

```sh
cd backend
PLATFORM_ADMIN_USER_ID=<allowlisted-user-id> npm run admin:metrics
```

The script prints signup count, workspaces with monitors, workspaces with checks
in the last seven days, and all-time check counts by workspace. The same metrics
are available to authenticated, allowlisted platform administrators at
`GET /api/v1/admin/metrics`; ordinary authenticated accounts receive `403`.

Apply the launch-essentials migration as part of the normal
`npm run db:migrate` deployment step.
