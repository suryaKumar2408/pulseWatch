# Maintenance windows

One-off maintenance windows can be created for a monitor or for every monitor
belonging to a client. Recurring schedules are not supported. The API is
workspace-scoped; reads require `monitor:read` or `client:read`, and writes
require the corresponding `:manage` permission.

## Endpoints

- `GET /api/v1/monitors/:monitorId/maintenance-windows`
- `POST /api/v1/monitors/:monitorId/maintenance-windows`
- `DELETE /api/v1/monitors/:monitorId/maintenance-windows/:windowId`
- `GET /api/clients/:clientId/maintenance-windows`
- `POST /api/clients/:clientId/maintenance-windows`
- `DELETE /api/clients/:clientId/maintenance-windows/:windowId`

Client detail includes a scheduling form and separate upcoming and past window
lists. The form uses `Asia/Kolkata` and validates the end time and 30-day limit
before submitting.

Create requests accept `startAt`, `endAt`, optional `reason` (up to 500
characters), and optional IANA `timezone`. Timezone-free ISO-8601 local date
times use `Asia/Kolkata` by default; timestamps with an explicit UTC offset
represent absolute instants. `endAt` must be after `startAt`, and a window may
not exceed 30 days. Start is inclusive and end is exclusive. Overlapping
windows for the same monitor or client are rejected; touching windows are
allowed.

Checks continue during maintenance. Health state continues to update, while
state-change, degraded, and certificate notifications are suppressed and new
incidents are not opened. A persistent outage is opened and alerted from the
maintenance end if the monitor is still failing; a degraded alert is likewise
deferred until the window ends. A public status page reports an active monitor as
`MAINTENANCE` (including an optional reason). Check samples inside maintenance
and incident downtime overlapping maintenance are excluded from analytics and
daily uptime.
