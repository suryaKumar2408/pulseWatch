# Client status pages

Each client can have one status page. Create or read it at
`/api/clients/:clientId/status-page`, and update it with `PATCH` at the same path.
These management routes require workspace membership; writes require the
`client:manage` permission.

The client detail page provides the owner settings for the page: slug
availability check, title, accent color, support email, publish toggle, public
link copy, and a live preview. The authenticated availability check is
`GET /api/clients/:clientId/status-page/slug-availability?slug=...`; it returns
only an `available` boolean and treats the client's current slug as available.

The create and update fields are:

- `slug`: 3-40 lowercase letters, digits, or hyphens. Reserved route names cannot
  be used.
- `title`: non-empty page title (maximum 100 characters).
- `accentColor`: six-digit hex color such as `#12abcf`.
- `supportEmail`: optional email address.
- `published`: whether the page is publicly accessible; new pages default to false.

`GET /api/public/status/:slug` is public. Unpublished pages return 404. Published
responses contain only the title, accent color, overall status, monitor display
names and statuses, each monitor's 90 UTC daily uptime values, and incident
titles, statuses, and start/resolution times for the preceding 30 days. A day
without checks has a `null` uptime percentage; otherwise uptime is calculated
from checks recorded during that UTC day, excluding checks during maintenance
windows, including incomplete days. A monitor under an active monitor- or
client-level maintenance window has status `MAINTENANCE` and a `maintenance`
object with its time range, timezone, and optional reason. The response is
cached in Redis for 30 seconds.

The public frontend route is `/status/:slug`; it shows a text-labelled overall
status, service statuses, tooltip-labelled 90-day uptime bars, active
maintenance notices, recent incidents, and a small PulseWatch footer link.
Statuses are conveyed with text as well as color, and the page is responsive
on narrow screens. All page and monitor names are rendered as plain text.

Public responses never include monitor URLs, internal IDs, support email,
workspace/client/user data, failure hints, response snippets, or incident causes.
Status page content is plain text; image uploads and raw HTML are not supported.
