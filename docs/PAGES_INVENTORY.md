# Pages inventory (frontend, analysis only)

Scope: read from `frontend/src/` only. No source file was changed to produce this document.
"Login" means the route is behind `ProtectedRoute` in `frontend/src/App.jsx` (lines 54-66), which redirects unauthenticated users to `/login`.
"Redesigned" means wrapped in the `.dh` class and using `frontend/src/styles/dh-theme.css` (`--dh-` tokens). Only the landing page and the dev-only theme preview meet that criterion today (see section 6).

General data pattern, for every route below: there are no per-page data hooks. `frontend/src/hooks/` contains only `useAuth.js` and `useToast.js`. Pages fetch data themselves with `useState`/`useEffect`/`useCallback` calls to the shared axios instance in `frontend/src/lib/api.js` (`withCredentials: true`, base URL from `VITE_API_URL` or empty, 401 interceptor redirects to `/login`). The only exceptions are the `dh` UI hooks in `frontend/src/components/dh/hooks.js`, used by the landing page and the dev preview. `AuthProvider` (`frontend/src/context/AuthContext.jsx`) runs on every route and calls `GET /api/v1/auth/me` on mount; it also exposes `login`, `register` and `logout`.

## 1. Router at a glance

Source: `frontend/src/App.jsx` lines 10-68. All page components are `React.lazy` except the guards and `Layout`.

| Path | Page file | Login | Redesigned |
|---|---|---|---|
| `/` | `frontend/src/pages/LandingPage.jsx` | No (authenticated users are redirected to `/dashboard`) | Yes |
| `/dev/theme` | `frontend/src/pages/DevThemePreview.jsx` | No. Route only registered when `import.meta.env.DEV` is true | Uses `.dh`, but dev-only preview, not a product page |
| `/status/demo` | `frontend/src/pages/DemoStatusPage.jsx` | No | No |
| `/status/:slug` | `frontend/src/pages/StatusPage.jsx` | No | No |
| `/login` | `frontend/src/pages/Login.jsx` | No, `PublicOnlyRoute` (authenticated users redirect to `/dashboard`) | No |
| `/register` | `frontend/src/pages/Register.jsx` | No, `PublicOnlyRoute` | No |
| `/dashboard` | No page component. Redirects to `/clients` | Yes | n/a |
| `/clients` | `frontend/src/pages/Clients.jsx` (list mode) | Yes | No |
| `/clients/:id` | `frontend/src/pages/Clients.jsx` (detail mode, same file) | Yes | No |
| `/monitors` | `frontend/src/pages/Monitors.jsx` | Yes | No |
| `/monitors/:id` | `frontend/src/pages/MonitorDetail.jsx` | Yes | No |
| `/incidents` | `frontend/src/pages/Incidents.jsx` | Yes | No |
| `/analytics` | `frontend/src/pages/Analytics.jsx` | Yes | No |
| `/reports` | `frontend/src/pages/MonthlyReports.jsx` | Yes | No |
| `/settings` | `frontend/src/pages/Settings.jsx` | Yes | No |
| `*` (catch-all) | No page component. Redirects to `/` | n/a | n/a |

Two page files exist but are not in the router: `frontend/src/pages/Dashboard.jsx` and `frontend/src/pages/PlaceholderPage.jsx` (section 5).

## 2. Route details

### `/` — Landing page

- Page file: `frontend/src/pages/LandingPage.jsx`. Imports `frontend/src/styles/dh-theme.css`, `frontend/src/styles/dh-fonts.css`, `frontend/src/components/water/water.css`, `frontend/src/pages/LandingPage.css`.
- Components used: `dh` primitives `Button`, `Card`, `Container`, `Section`, `StatusBadge`, `Wordmark` (`frontend/src/components/dh/primitives.jsx`); `dh` hooks `useInView`, `useIsCoarsePointer`, `usePrefersReducedMotion` (`frontend/src/components/dh/hooks.js`); lazy `RippleOverlay` (`frontend/src/components/water/RippleOverlay.jsx`, WebGL, mounted only after user interaction and not with reduced motion); `navigateWithLandingTransition` (`frontend/src/pages/routeTransitions.js`); content and `PRICING` from `frontend/src/content/landing.js`; `BRAND` from `frontend/src/config/brand.js`. Internal components in the same file: `Header`, `Hero`, `Story`, `Features`, `ClientStatus`, `Pricing`, `FAQ`, `Closing`, `Footer`, `CountUp`, `HeadingLines`, `Heartbeat`, `FeatureCard`, `UptimeHistory`.
- Hooks and API calls: `useAuth` only (redirects to `/dashboard` when a user is already signed in). No direct API calls in this file.
- Login: No.
- User-visible features: header with wordmark link to `/`, anchor nav links "Features" (`#features`), "Pricing" (`#pricing`), "Sample report" (`#sample-report`), "Log in" link to `/login`, "Start free" button to `/register` (header hides on scroll down, shows on scroll up); hero with eyebrow, headline, description, primary button "Add your first client" to `/register`, text link "See a sample report" to `#sample-report`, note line, sample monitor card (Patel Dental, "Up" status badge, animated 212 ms count-up, heartbeat SVG, pointer drift); story section with three beats (9 client cards with "Up" badges, a "Down" card, an incident alert card with recovery count-up); features section with 5 stacked feature cards (alert, keyword, certificate, status page, report visuals, pointer tilt); client status section with a mock status page (90-day bars, "All systems operational" banner) and button "Open a live example" to `/status/demo`; pricing card showing `PRICING` (INR 499/month, formatted `en-IN`) with included-items list and "Create your workspace" button to `/register`; FAQ accordion with 3 questions (expand/collapse buttons); closing section with CTA button to `/register`; footer with wordmark, links "Features", "Pricing", "Log in" (`/login`), "Privacy" (`/privacy`), "Terms" (`/terms`), and brand line. Unclear: `/privacy` and `/terms` have no matching route in `frontend/src/App.jsx`, so they fall through to the catch-all redirect to `/` (files looked: `App.jsx`, `frontend/src/content/landing.js`).

### `/dev/theme` — Theme preview (dev only)

- Page file: `frontend/src/pages/DevThemePreview.jsx`. Imports `dh-theme.css`, `dh-fonts.css`, `DevThemePreview.css`.
- Components used: `dh` primitives `Badge`, `Button`, `Card`, `Container`, `Heading`, `StatusBadge`, `Wordmark`; internal `WaterLab` component in the same file.
- Hooks and API calls: none. Palette choice stored in `localStorage` key `dh-theme-preview-palette`.
- Login: No (outside both route guards). Only exists in dev builds.
- User-visible features: palette `<select>` (ocean, cocoa, forest) that switches `data-dh-palette` on the page and on three preset sections shown side by side; each preset shows wordmark, heading, primary/secondary/accent buttons, sample card with Up/Degraded/Down badges, an email input, and two note rows; "Water lab" section with three range sliders (Ripple strength, Decay, Wave speed) and a "Fire test ripple" button that dispatches a window `ripple` event and renders a CSS wave preview. Unclear: this file does not import `RippleOverlay`, so whether the WebGL ripple appears on this page is unclear (file looked: `DevThemePreview.jsx`).

### `/status/demo` — Demo status page

- Page file: `frontend/src/pages/DemoStatusPage.jsx`. Imports `frontend/src/pages/StatusPage.css`.
- Components used: `Link` from `react-router-dom`, `BRAND`, internal `UptimeHistory` (90 hard-coded full bars) in the same file.
- Hooks and API calls: none. All content is hard-coded (Patel Dental, 1 monitored service).
- Login: No. Registered before `/status/:slug`, so `demo` wins over the slug parameter.
- User-visible features: header "Downhint Status", heading "Patel Dental", subtitle "A read-only example of a client status page", banner "All systems operational"; Services section ("1 monitored") with one service card "Patient website", "Operational" status, 90-day uptime bars with "90 days ago / 90-day uptime / Today" labels; footer link "Status page by Downhint" to `/`.
- Redesigned: No. Uses `public-status-*` classes and an inline `--status-accent: #00AEBB`; no `.dh` wrapper.

### `/status/:slug` — Public client status page

- Page file: `frontend/src/pages/StatusPage.jsx`. Imports `StatusPage.css`.
- Components used: `Link`, `useParams`; internal `UptimeHistory` and `MaintenanceNotice` in the same file; `BRAND`.
- Hooks and API calls: `GET /api/public/status/:slug` (`api.get` with `encodeURIComponent(slug)`).
- Login: No (public route; the request still goes through the shared axios instance with credentials).
- User-visible features: loading text "Loading status page…"; error alert when the page cannot be loaded; header with brand mark "Downhint Status", page title, subtitle "Live service health and recent updates", overall banner mapped from status (UP "All systems operational", DEGRADED "Partial system outage", DOWN "Major system outage", MAINTENANCE "Maintenance in progress", UNKNOWN "Status unavailable"); accent colour from `page.accentColor` applied as inline `--status-accent`; Services section with "{n} monitored" count, per-service card (display name, status label Operational/Degraded/Down/Maintenance, optional maintenance notice with reason and start–end times plus timezone, 90-day uptime bars whose level is no-data/low/partial/full with tooltip and `aria-label` per day); Recent incidents section ("Last 30 days") listing incident title, Ongoing/Resolved, started and resolved times, empty state "No recent incidents."; footer link "Status page by Downhint" to `/`.
- Redesigned: No `.dh` wrapper.

### `/login` — Sign in

- Page file: `frontend/src/pages/Login.jsx`, wrapped in `frontend/src/pages/AuthLayout.jsx` (imports `frontend/src/pages/AuthPage.css`).
- Components used: `AuthLayout` (animated network SVG background, floating particles, mouse parallax on background glows, two side panels with hard-coded node cards and heartbeat SVGs, "Back to home" link to `/`); `Link`, `useNavigate`, `useLocation`; `BRAND`; lucide icons (`Mail`, `Lock`, `Eye`, `EyeOff`, `AlertCircle`, `CheckCircle`).
- Hooks and API calls: `useAuth().login`, which calls `POST /api/v1/auth/login` in `AuthContext.jsx`.
- Login: No. `PublicOnlyRoute` redirects already-authenticated users to `/dashboard` (which then redirects to `/clients`).
- User-visible features: logo link to `/`; heading "Welcome back"; error banner (`role="alert"`) for validation/server errors; form with "Email Address" input, "Password" input with show/hide password button, submit button "Sign In" / "Signing in…" with spinner, inputs disabled while submitting; success overlay "Signed in — redirecting…" before navigating to `/dashboard`; footer text "Don't have an account? Create one" linking to `/register`. No "forgot password" link exists in this file. Note: the file reads a `destination` from `location.state.from`, but submit always navigates to `/dashboard` (observed in `Login.jsx` lines 20 and 35).

### `/register` — Create account

- Page file: `frontend/src/pages/Register.jsx`, wrapped in the same `AuthLayout`.
- Components used: same as Login, plus `CheckCircle` for the passwords-match indicator.
- Hooks and API calls: `useAuth().register`, which calls `POST /api/v1/auth/register` in `AuthContext.jsx`.
- Login: No, `PublicOnlyRoute`.
- User-visible features: logo link to `/`; heading "Create an account"; error banner; form with "Email Address", "Password" (hint "min. 8 characters", client-side check for length 8), "Confirm Password" (match check icon when equal), one show/hide toggle shared by both password fields, submit "Create Account" / "Creating account…"; success overlay "Account created — redirecting…" then navigate to `/dashboard`; footer "Already have an account? Sign in" linking to `/login`.

### `/dashboard` — Redirect only

- Route in `App.jsx` line 56: `<Navigate to="/clients" replace />` inside `ProtectedRoute` + `Layout`. There is no page component for this path. It exists as the post-login and post-register landing target. The separate file `frontend/src/pages/Dashboard.jsx` is not imported by the router (section 5).

### `/clients` — Client list

- Page file: `frontend/src/pages/Clients.jsx`, list mode (`ClientList` internal component). Imports `frontend/src/pages/Clients.css`.
- Components used: internal `ClientList`, `AddClientDialog`, `MonitorWizard`, `ClientDetail` (same file); `StatusBadge` from `frontend/src/components/ui/StatusBadge.jsx` (detail mode); `StatusPageSettings` and `ClientMaintenance` (detail mode); lucide icons (`ArrowLeft`, `ExternalLink`, `Plus`, `RefreshCw`).
- Hooks and API calls: `GET /api/clients` (list). `POST /api/clients` with `{ name }` (create dialog).
- Login: Yes (protected, inside `Layout`).
- User-visible features (list): heading "Clients", subtitle, "Add client" button (also in empty state); loading text "Loading clients…"; error banner with "Retry" button; empty state "No clients yet" with "Add client" button; otherwise a table with columns Client, Status, Open incidents, Lowest SSL. Each client name links to `/clients/:id`. Status shows a coloured dot plus text (`currentStatus` or "UNKNOWN"). Open incidents cell shows count with singular/plural wording. Lowest SSL shows "Not checked" or "{n} days".
- User-visible features (Add client dialog): modal dialog (`role="dialog"`, `aria-modal="true"`) titled "Add a client", text input "Client name" (autofocus, maxlength 100), validation error "Enter a client name.", Cancel and Continue ("Creating…" while saving) buttons. On success it navigates to `/clients/:id` with router state that opens the monitor wizard.

### `/clients/:id` — Client detail

- Page file: `frontend/src/pages/Clients.jsx`, detail mode (`ClientDetail` internal component), switched by `useParams().id`.
- Components used: internal `MonitorWizard`; `frontend/src/pages/StatusPageSettings.jsx`; `frontend/src/pages/ClientMaintenance.jsx` (imports `ClientMaintenance.css`); `StatusBadge` (ui).
- Hooks and API calls: `GET /api/clients/:id`; `GET /api/v1/monitors` (`limit: 100`, filtered client-side to this client); `GET /api/v1/incidents` (`limit: 100, order: desc`, filtered to this client's monitors, first 5 shown); `GET /api/clients/:id/status-page` (404 treated as "no status page"). Wizard: `POST /api/v1/monitors/test`, then `POST /api/clients/:id/monitors/quick-add`. `StatusPageSettings`: `GET /api/clients/:id/status-page/slug-availability?slug=…`, `POST`/`PATCH /api/clients/:id/status-page`. `ClientMaintenance`: `GET`/`POST /api/clients/:id/maintenance-windows`.
- Login: Yes.
- User-visible features: back link "All clients" to `/clients`; heading with client name; "Add monitor" button; link row (status page link to `/status/:slug` when published, "Monthly report" link to `/reports?clientId=…`, otherwise text "Status page is not published yet." or "No status page set up yet."); sections described next; loading and error-with-Retry states.
- Status page settings (embedded form): inputs for status page title, slug (with "Check availability" button and inline availability message, reserved-slug validation), accent colour (`<input type="color">`), support email; publish switch (`role="switch"`); "Create status page" / "Save settings" submit button; "Copy public link" button (clipboard); success/error messages; live preview card showing title and "All systems operational" plus the public URL. Unclear: the classes used here (`status-page-settings`, `status-settings-*`) are defined in `frontend/src/pages/StatusPage.css`, which this page does not import (files looked: `Clients.jsx`, `StatusPageSettings.jsx`, `StatusPage.css`); styling on this route is therefore unclear.
- Maintenance (embedded form): start and end `datetime-local` inputs, optional reason input, fixed timezone note "Times are scheduled in Asia/Kolkata.", "Schedule maintenance" submit button with client-side validation (valid range, end after start, max 30 days); success/error messages; "Upcoming maintenance" and "Past maintenance" lists showing reason and formatted times with timezone; loading text.
- Monitors section: count, list rows with monitor name, URL, `StatusBadge`, and "SSL · {n} days / Not checked"; empty state with "Add monitor" button.
- Recent incidents section: "View alerts" link to `/incidents`; rows with failure-hint/cause summary, monitor name, started time, and a badge labelled Open/Resolved; empty text when none.
- Monitor wizard (modal, also auto-opened after creating a client): preset `<select>` with 5 options (Website is up; Website contains a keyword; API returns a field; Slow response; SSL certificate expiring); URL input; conditional fields per preset (keyword text; JSON path plus expected JSON value; milliseconds number 1–30000); validation errors; "Test now" button with pass/fail result line; "Save monitor" button shown only after a passed test; Cancel button.
- Redesigned: No. Uses `clients-*` classes from `Clients.css` and global `btn` classes; no `.dh`.

### `/monitors` — Monitor list

- Page file: `frontend/src/pages/Monitors.jsx`.
- Components used: `StatusBadge`, `StatCard`, `EmptyState`, `ErrorBanner`, `ToggleSwitch`, `ConfirmModal` (all under `frontend/src/components/ui/`); `MonitorModal` (`frontend/src/components/monitors/MonitorModal.jsx`); `TableRowSkeleton` from `LoadingSkeleton`; `useToast`.
- Hooks and API calls: `GET /api/v1/monitors` (`limit: 100, sort: createdAt, order: desc`) on load and on Refresh; `PATCH /api/v1/monitors/:id` with `{ enabled }` (optimistic toggle); `DELETE /api/v1/monitors/:id`; create/edit goes through `MonitorModal` (`POST /api/v1/monitors` or `PATCH /api/v1/monitors/:id`).
- Login: Yes.
- User-visible features: header "Monitors" with Refresh button and "Create Monitor" button; error banner with retry/dismiss; 4 stat cards (Total Endpoints, Operational (UP), Outages (DOWN), Paused / Disabled); search input "Search by name or URL..." (placeholder only, no visible label element); status filter select (All Statuses, UP Only, DEGRADED Only, DOWN Only, UNKNOWN Only); enabled filter select (All States, Active Only, Paused Only); loading skeleton table; two empty states (no monitors, no matches with "Clear Filters"); monitors table with columns Status, Target Endpoint, Interval / Timeout, Expected Codes, Last Checked, Active, Actions — rows show method badge, name linking to `/monitors/:id`, external URL link, interval/timeout, expected-code tags, relative last-checked time plus response ms and TLS days remaining, enable/disable `ToggleSwitch`, edit (pencil) and delete (trash) icon buttons; create/edit modal (`MonitorModal`); delete confirmation modal (`ConfirmModal`).
- `MonitorModal` fields (shared with Monitor detail): monitor name, method select (GET, HEAD), target URL, check interval number with preset pills (30s, 1m, 5m, 15m, 1h), timeout number with preset pills (5s, 10s, 15s, 30s), expected HTTP status codes text with preset pills (200 OK; 2xx Success; 200 + Redirects), "Active Polling" toggle, validation errors, Cancel and Create Monitor / Save Changes buttons, Escape/backdrop close.
- Redesigned: No. Global classes from `frontend/src/index.css`; no `.dh`.

### `/monitors/:id` — Monitor detail

- Page file: `frontend/src/pages/MonitorDetail.jsx`.
- Components used: `StatusBadge`, `StatCard`, `EmptyState`, `ErrorBanner`, `ToggleSwitch`, `ConfirmModal`, `MonitorModal`, `TableRowSkeleton`; `recharts` (`ResponsiveContainer`, `AreaChart`, custom tooltip); `useToast`.
- Hooks and API calls: five parallel GETs — `GET /api/v1/monitors/:id`, `GET /api/v1/monitors/:id/analytics` (`period`), `GET /api/v1/monitors/:id/checks` (`limit: 100`), `GET /api/v1/monitors/:id/incidents` (`limit: 20`), `GET /api/v1/monitors/:id/notifications` (`limit: 50`) — refetched on period change and on Refresh; `PATCH /api/v1/monitors/:id` `{ enabled }`; `DELETE /api/v1/monitors/:id`; `POST /api/v1/notifications/:id/retry`; edit via `MonitorModal`.
- Login: Yes.
- User-visible features: breadcrumb ("Monitors" link, separator, monitor name); not-found state with "View All Monitors" button when the monitor GET returns 404; error banner with retry; success alert line (used for notification retry); hero card with method badge, name, status badge, URL pill with external-open link and copy-to-clipboard button (tick feedback plus toast), meta chips (polling interval, timeout, expected codes, TLS days remaining for https, consecutive successes/failures); toolbar with period buttons (24h, 7d, 30d), Enabled/Paused `ToggleSwitch`, refresh icon button, Edit button, delete icon button; 4 stat cards (Availability, Avg Latency with P95/P99 subtext, Downtime, Last Probe Latency); "Recent Check Outcomes" strip of up to 40 success/failure ticks with legend; "Response Time Latency Trend" area chart (recharts, indigo gradient fill hard-coded in the file) with custom tooltip (time, latency, HTTP status) and empty state; tabs "Monitoring History (n)", "Incident Log (n)", "Alert History (n)"; checks tab with outcome filter pills (All Checks, Success, Failed) and table (Outcome, HTTP Status, Latency, Failure Details, Timestamp) with skeleton rows and empty state; incidents tab table (Status, Outage Started, Recovery Time, Duration, Failure Reason & Code); notifications tab table (Status, Event, Recipient, Attempts, Sent At, Actions) with Retry button on failed notifications; edit modal; delete confirmation modal.
- Redesigned: No.

### `/incidents` — Incidents and alerts

- Page file: `frontend/src/pages/Incidents.jsx`.
- Components used: `StatCard`, `EmptyState`, `ErrorBanner`, `TableRowSkeleton`; `useToast`. (No `StatusBadge` import; badges are inline classed spans.)
- Hooks and API calls: `GET /api/v1/incidents` (`limit: 100, order: desc`); `GET /api/v1/notifications` (`limit: 100, order: desc`); `POST /api/v1/notifications/:id/retry`.
- Login: Yes.
- User-visible features: header "Incidents & Alerts" with Refresh button; ongoing-outage banner when open incidents exist, with "Inspect Open Incidents" button (switches to incidents tab and OPEN filter); error banner and success alert; 4 stat cards (Active Outages, Resolved Incidents, Cumulative Downtime, Alert Delivery Rate); tabs "Outage Incidents (n)" and "Alert Notifications (n)"; incidents tab with search input (placeholder "Search by monitor or failure cause…"), status filter select with counts (All, Open, Resolved), loading placeholder blocks, empty states, and incident cards (monitor name linking to `/monitors/:id`, ONGOING OUTAGE/RESOLVED badge, HTTP status and error-code tags, cause text, external monitor URL, duration/started info, meta grid with started/recovery/downtime times and "Monitor Telemetry" link); notifications tab with status filter select (All Outcomes, Delivered, Failed, Pending) and event filter select (All Events, MONITOR_DOWN, MONITOR_RECOVERED), and a table (Delivery Status, Event Type, Target Monitor, Recipient, Attempts, Sent At, Actions) with Retry button on failed deliveries, skeleton rows and empty state.
- Redesigned: No.

### `/analytics` — Analytics

- Page file: `frontend/src/pages/Analytics.jsx`.
- Components used: `StatusBadge`, `StatCard`, `EmptyState`, `ErrorBanner`, `ToggleSwitch`, `TableRowSkeleton`; `recharts` (`AreaChart`, `BarChart`, tooltips, legend).
- Hooks and API calls: `GET /api/v1/monitors` (`limit: 100`); `GET /api/v1/analytics` (`period`); when a single monitor is selected also `GET /api/v1/monitors/:id/analytics` (`period`) and `GET /api/v1/monitors/:id/checks` (`limit: 100`). Refresh repeats the same calls; optional auto-refresh every 15 seconds via `setInterval`.
- Login: Yes.
- User-visible features: header "Monitoring Analytics" with a "TELEMETRY" pill; scope select ("Fleet Overview (All Targets)" or one monitor per option); period buttons (24 Hours, 7 Days, 30 Days); "Auto (15s)" `ToggleSwitch`; Refresh button; single-monitor banner with status badge, "Monitor Detail" link to `/monitors/:id`, and "Reset to Fleet View" button; error banner; 6 stat cards (Uptime, Downtime, Avg Latency, Tail Latency P95/P99, Probe Reliability, Outages & Duration); reliability strip showing pass/fail counts and percentage bar; two charts that change by scope (fleet: grouped bar chart of avg/P95/P99 latency per monitor with hard-coded blue/purple fills, stacked bar chart of passed/failed checks; single: latency area chart over time, bar chart of successful/failed probe counts); fleet-only "Target Performance Matrix" table (Target Monitor, Uptime, Downtime, Avg Latency, P95/P99, Checks pass/fail, Incidents, Actions) with an "Analyze" button per row that switches scope, skeleton rows and empty state with "Go to Monitors" button; single-monitor incident summary card (zero-outage message or outage count/downtime with "View Incident Log" link).
- Redesigned: No.

### `/reports` — Monthly client reports

- Page file: `frontend/src/pages/MonthlyReports.jsx`.
- Components used: `StatCard`, `ToggleSwitch`; `useToast`; `useSearchParams`.
- Hooks and API calls: `GET /api/clients`; `GET /api/reports/clients/:id` (optional `?year=&month=` from the month picker or the `year`/`month` search params); `POST /api/v1/onboarding/report-previewed` (fired after a successful report load, then dispatches a `pw:onboarding-updated` window event); `PATCH /api/reports/clients/:id/settings` with `{ enabled }`; `POST /api/reports/clients/:id/send` with `{ year, month }`.
- Login: Yes.
- User-visible features: heading "Monthly client reports" with workspace name subtitle; "Client" select (defaults to the `clientId` search param or the first client); "Report month" month input; when the API returns `canManageReports`, an "Email reports" `ToggleSwitch` and a "Send now" button (disabled while saving or when reports are off); error alert (`role="alert"`), "Loading report…" status, empty text "Create a client to view a monthly report."; report article with heading "{client} — {period}", workspace line, 4 stat cards (Uptime, Downtime minutes, Average latency, P95 latency), "SSL status" list (monitor name, status, days remaining) or "No monitored SSL certificates for this client.", and "Incidents (n)" list (cause, started-to-resolved times, downtime minutes) or "No incidents recorded for this period."
- Redesigned: No. Uses shared `settings-*` classes from `index.css`.

### `/settings` — Settings

- Page file: `frontend/src/pages/Settings.jsx`, with `frontend/src/pages/NotificationChannels.jsx` embedded in the webhooks section (imports `NotificationChannels.css`).
- Components used: `ConfirmModal`; `NotificationChannels` (internal to `/settings`, not a route); `useAuth`, `useToast`; `BRAND`.
- Hooks and API calls: `GET /api/health` on mount; sign-out via `useAuth().logout` (`POST /api/v1/auth/logout` in `AuthContext.jsx`). `NotificationChannels`: `GET /api/v1/notifications/channels`, `GET /api/v1/notifications?limit=100`, `POST /api/secrets`, `POST /api/v1/notifications/channels`, `PATCH /api/v1/notifications/channels/:id`, `DELETE /api/v1/notifications/channels/:id`, `POST /api/v1/notifications/channels/:id/test`.
- Login: Yes.
- User-visible features: header "Platform Settings" with "CORE CONFIG" pill; Section 1 "Account & Workspace Profile": rows for Authenticated Email (signed-in email, fallback text `user@downhint.live`), Workspace Access Role (hard-coded tag "Account Administrator"), Authentication Token (text claiming a JWT bearer is active), and a "Sign Out of Downhint" danger button opening a confirmation modal; Section 2 "Monitoring Presets & Defaults": Default Probe Interval select (30/60/300/900 seconds), Default Request Timeout select (5/10/15/30 seconds), Auto-Refresh Live Telemetry toggle button ("Enabled (15s)" / "Disabled (Manual)"), "Save Defaults" button — all persisted only to `localStorage` keys `pw_pref_interval`, `pw_pref_timeout`, `pw_pref_live` (no other reader of these keys was found in `frontend/src`; files looked: whole `frontend/src` tree via search for `pw_pref_`); Section 3 "Outage Alerting & Webhooks": "Copy JSON Schema" button (copies a sample webhook payload to the clipboard, tick feedback), MONITOR_DOWN and MONITOR_RECOVERED trigger cards, the sample payload in a `<pre>`, then the embedded alert channels manager; Section 4 "Platform Infrastructure & Security": health status line (CHECKING / API ONLINE / API CONNECTING with spinning icon), Engine Version row ("Downhint v1.0.0 (Production Core)"), SSRF Protection row ("Hardened Active"), Concurrent Capacity row ("50+ Endpoints Concurrent"), API Gateway Target row (`VITE_API_URL` or "Direct Origin (/api/v1)"); sign-out confirmation modal (also triggers a toast; the `logout` call swallows network errors in `AuthContext.jsx`).
- Alert channels manager (embedded): heading "Alert channels" with "Add channel" button; loading text; create/edit form with Channel type select (Email, Telegram, Slack, Webhook; disabled while editing), Channel name input, conditional Email recipient / Telegram chat ID input, conditional Slack webhook URL / Webhook URL input, conditional Signing secret password input for webhooks (on create, URL and secret are first saved via `POST /api/secrets`, then referenced by id), Cancel and Create channel / Save channel buttons; channel list rows with name, type, recipient where applicable, and "Send test", "Edit", "Delete" buttons; empty text "No alert channels yet…"; Delivery log section listing recent notifications (monitor/event name, channel, status Failed/Delivered/Pending, sanitised error text for failures, timestamp) or "No alert deliveries yet."
- Redesigned: No.

### `*` — Catch-all

Any unmatched path renders `<Navigate to="/" replace />` (`App.jsx` line 68). No page file exists for it.

## 3. App shell and navigation

Entry: `frontend/src/main.jsx` renders `BrowserRouter` + `StrictMode` + `App`, and imports `@fontsource-variable/inter`, `@fontsource-variable/jetbrains-mono` and `./index.css` globally. `App.jsx` wraps routes in `ToastProvider` > `AuthProvider` > `Suspense` (fallback: a `role="status"` div reading "Loading page"), and preloads the Fraunces font file only when the path is `/`.

Protected shell — `frontend/src/components/Layout.jsx`, used only for the protected routes in `App.jsx`:

- Skip link "Skip to main content" to `#main-content`.
- `ToastContainer` (renders the toast region for all protected pages).
- Mobile sidebar overlay (click to close) and mobile menu toggle button (lucide `Menu`, aria-label "Toggle navigation menu", `aria-expanded`).
- Top bar: visible subtitle text "Enterprise Uptime & Observability"; `FeedbackButton`; a pill showing a green dot and the signed-in email (or "Downhint Core"); a circular avatar with the first letter of the email.
- Content area: `OnboardingChecklist` above the routed page (`<Outlet />`).
- `OnboardingChecklist` (`frontend/src/components/OnboardingChecklist.jsx`): `GET /api/v1/onboarding`; card titled "Getting started" listing steps with completed/incomplete icons, label links, and "Complete"/"Start" text; destinations: add-client → `/clients`, add-monitor → `/monitors`, connect-alert-channel → `/settings`, publish-status-page → `/clients`, preview-report → `/reports`; Dismiss button persisted per workspace in `localStorage` (`pw_onboarding_dismissed:{workspaceId}`); refreshes on the `pw:onboarding-updated` window event; error text with `role="alert"` when the fetch fails. Styles: `frontend/src/components/launchEssentials.css` (also styles the feedback dialog).
- `FeedbackButton` (`frontend/src/components/FeedbackButton.jsx`): "Feedback" button in the top bar opening a modal dialog with a textarea (maxlength 1000, character count), error text, and "Send feedback" submit calling `POST /api/v1/feedback`; close button and a sent confirmation message.

Sidebar navigation — `frontend/src/components/Sidebar.jsx` (brand mark: lucide `Activity` icon plus `BRAND.name` text, not a link; mobile close button with aria-label "Close navigation sidebar"):

| Section label | Item label | Route | Icon |
|---|---|---|---|
| Monitoring | Clients | `/clients` | `Users` |
| Monitoring | Alerts | `/incidents` | `Bell` |
| System | Settings | `/settings` | `Settings` |

Sidebar footer: text "{Brand} Engine" with version "v1.0.0", and a "Sign out" button (`LogOut` icon) calling `useAuth().logout`.

Important routing fact: `/monitors`, `/monitors/:id`, `/analytics` and `/reports` have no sidebar item. They are reached by in-page links (for example client detail → report link, monitor tables → monitor detail, onboarding checklist destinations) and by the `/dashboard` redirect. Files looked: `Sidebar.jsx`, `Layout.jsx`, `App.jsx`.

Landing navigation (separate from the app shell): header nav "Features" → `#features`, "Pricing" → `#pricing`, "Sample report" → `#sample-report`, plus "Log in" → `/login` and "Start free" → `/register`; footer links "Features", "Pricing", "Log in", "Privacy" → `/privacy`, "Terms" → `/terms` (all from `frontend/src/content/landing.js`). Public status pages have only a footer link "Status page by Downhint" → `/`. Auth pages have a "Back to home" link to `/` (in `AuthLayout.jsx`).

Route guards: `frontend/src/components/ProtectedRoute.jsx` (loading spinner with text "Validating session...", else redirect to `/login` with `state.from`), `frontend/src/components/PublicOnlyRoute.jsx` (loading spinner, else redirect authenticated users to `/dashboard`).

## 4. Shared components

Old app components (used by all non-landing pages; styled by `frontend/src/index.css` global classes such as `.btn`, `.card`, `.form-input`, `.form-select` — there is no shared old `Button`/`Input` component; pages use native `<button>`/`<input>`/`<select>` elements with those classes):

| Component | File | Purpose / props as defined | Used by |
|---|---|---|---|
| `StatusBadge` (ui) | `frontend/src/components/ui/StatusBadge.jsx` | Status dot + text label. Props: `status`, `label` only. Maps UP/DOWN/DEGRADED/UNKNOWN/PENDING to Up/Down/Degraded/Unknown/Pending | Clients detail, Monitors, MonitorDetail, Analytics |
| `StatCard` | `frontend/src/components/ui/StatCard.jsx` | Label, value, `sub`, icon, `loading`, `statusColor`. Renders `StatCardSkeleton` while loading | Monitors, MonitorDetail, Incidents, Analytics, MonthlyReports |
| `EmptyState` | `frontend/src/components/ui/EmptyState.jsx` | Icon in a box, title, description, optional action button. Props: `icon`, `title`, `description`, `actionLabel`, `onAction`, `actionIcon` | Monitors, MonitorDetail, Incidents, Analytics, PlaceholderPage |
| `ErrorBanner` | `frontend/src/components/ui/ErrorBanner.jsx` | Alert with title, message, optional Retry button. Props: `title`, `message`, `onRetry`, `retrying` | Monitors, MonitorDetail, Incidents, Analytics |
| `LoadingSkeleton` | `frontend/src/components/ui/LoadingSkeleton.jsx` | Exports `SkeletonBlock`, `StatCardSkeleton`, `TableRowSkeleton`, `PulseSpinner`. `TableRowSkeleton` prop is `columns` (default 5) | Monitors, MonitorDetail, Incidents, Analytics |
| `ToggleSwitch` | `frontend/src/components/ui/ToggleSwitch.jsx` | Button with `role="switch"`, `aria-checked`. Props: `checked`, `onChange`, `disabled`, `ariaLabel`, `title` | Monitors, MonitorDetail, Analytics, MonthlyReports, MonitorModal |
| `ConfirmModal` | `frontend/src/components/ui/ConfirmModal.jsx` | Dialog with title, message, Cancel + confirm button (variant `danger` default), Escape/backdrop close, focus on Cancel | Monitors, MonitorDetail, Settings |
| `ToastContainer` | `frontend/src/components/ui/ToastContainer.jsx` | Renders toasts from `ToastContext` (`role="region"`, `aria-live="polite"`), each with icon, title, message, dismiss button | Layout (all protected pages) |
| `MonitorModal` | `frontend/src/components/monitors/MonitorModal.jsx` | Create/edit monitor dialog form (see `/monitors` above). Calls `POST`/`PATCH /api/v1/monitors` itself | Monitors, MonitorDetail |
| `FeedbackButton` | `frontend/src/components/FeedbackButton.jsx` | Top-bar feedback button + modal; `POST /api/v1/feedback` | Layout |
| `OnboardingChecklist` | `frontend/src/components/OnboardingChecklist.jsx` | Getting-started checklist card; `GET /api/v1/onboarding` | Layout |
| `ProtectedRoute` / `PublicOnlyRoute` | `frontend/src/components/ProtectedRoute.jsx`, `PublicOnlyRoute.jsx` | Auth guards described in section 3 | App |
| `Layout` / `Sidebar` | `frontend/src/components/Layout.jsx`, `Sidebar.jsx` | Protected app shell and navigation (section 3) | App (protected routes) |
| `AuthLayout` | `frontend/src/pages/AuthLayout.jsx` | Decorative animated wrapper for auth pages (see `/login`) | Login, Register |

New `dh` components (landing system; used only by `/` and `/dev/theme`):

| Component | File | Purpose |
|---|---|---|
| `Button` | `frontend/src/components/dh/primitives.jsx` | Polymorphic (`as` prop) button; variants `primary` (default), `secondary`, `accent` |
| `Card` | same | Bordered card div (forwarded ref) |
| `Badge` | same | Pill badge span (used only in the dev preview) |
| `StatusBadge` (dh) | same | Status dot + label for lowercase `up`/`degraded`/`down`, optional `label` override. Distinct from the ui `StatusBadge` above |
| `Container`, `Section`, `Heading` | same | Layout/heading primitives; `Heading` can italicise one `accentWord` |
| `Wordmark` | same | "down" + italic "hint" wordmark with concentric-circles SVG mark |
| `usePrefersReducedMotion`, `useIsCoarsePointer`, `useInView` | `frontend/src/components/dh/hooks.js` | Media-query and intersection-observer hooks |
| `RippleOverlay`, `rippleModel` | `frontend/src/components/water/RippleOverlay.jsx`, `rippleModel.js` | WebGL ripple overlay listening to pointer/scroll and window `ripple` events; lazy-loaded by the landing page only |

Embedded (not routes, but page-level components): `StatusPageSettings` and `ClientMaintenance` inside `/clients/:id`; `NotificationChannels` inside `/settings`.

Prop mismatches found between the ui components above and several callers (runtime visual effect unclear without running the app; files looked are the component file and each caller):

- `StatCard` callers in `Monitors.jsx`, `MonitorDetail.jsx`, `Incidents.jsx` and `Analytics.jsx` pass `variant` and `subtext`, which `StatCard.jsx` does not declare (it declares `sub` and `statusColor`). `MonthlyReports.jsx` passes `statusColor`, which matches.
- `EmptyState` callers pass `actionText`, but `EmptyState.jsx` expects `actionLabel`; the action button renders only when `actionLabel && onAction`.
- `StatusBadge` (ui) callers pass `showDot` and `size`, which `StatusBadge.jsx` does not declare.
- `TableRowSkeleton` callers pass `cols`, but `LoadingSkeleton.jsx` declares `columns` (default 5).
- `ErrorBanner` in `Monitors.jsx` passes `onDismiss`, which `ErrorBanner.jsx` does not declare.

## 5. Page files not in the router

- `frontend/src/pages/Dashboard.jsx`: a full monitoring dashboard page (period buttons, auto-refresh toggle, stat cards, endpoints table, recent incidents, latency percentiles, recent activity stream; calls `GET /api/v1/monitors`, `GET /api/v1/analytics`, `GET /api/v1/incidents`, `GET /api/v1/monitors/:id/checks`). It is not imported in `App.jsx`; `/dashboard` redirects to `/clients` instead. Unclear whether this file is intended to be restored or removed (file looked: `App.jsx`).
- `frontend/src/pages/PlaceholderPage.jsx`: renders an `EmptyState` "Coming Soon" style placeholder per path (`/monitors`, `/incidents`, `/analytics`, `/settings`). Not imported by any routed file found (files looked: `App.jsx`, `frontend/src` imports of `PlaceholderPage`).

Both files are not redesigned (global `index.css` classes, no `.dh`).

## 6. Global CSS files

| File | Lines | Loaded by | Scope |
|---|---|---|---|
| `frontend/src/index.css` | 2340 | `main.jsx` (all routes, including the landing page) | Old dark theme: `:root` `--color-*` tokens (background `#0a0f1e`, brand indigo `#6366f1`, up `#10b981`, down `#ef4444`), plus global classes for buttons (`.btn*`), cards, tables (`.monitors-table`), modals, sidebar/topbar layout, settings sections, analytics and dashboard-specific rules. Not `dh` tokens |
| `frontend/src/styles/dh-theme.css` | 234 | Landing page and dev preview only | `.dh` scoped `--dh-` tokens for palettes ocean (default values on `.dh`), cocoa, forest; fixed status colours `--dh-up/degraded/down`; `dh` primitive styles (`.dh-button`, `.dh-card`, `.dh-heading`, `.dh-wordmark`, status badge) |
| `frontend/src/styles/dh-fonts.css` | 15 | Landing page and dev preview only | `@font-face` for Fraunces Variable (normal + italic) |
| `frontend/src/components/water/water.css` | 22 | Landing page only | Ripple overlay positioning for `.dh-landing` |
| `frontend/src/pages/LandingPage.css` | 1221 | Landing page only | All landing section styles (`.dh-*`) |
| `frontend/src/pages/DevThemePreview.css` | 283 | Dev preview only | Theme preview and water-lab styles |
| `frontend/src/pages/AuthPage.css` | 722 | `AuthLayout.jsx` (Login, Register) | `pa-*` auth card, animated background, node cards |
| `frontend/src/pages/Clients.css` | 334 | `Clients.jsx` | `clients-*` list, dialogs, wizard, detail sections |
| `frontend/src/pages/ClientMaintenance.css` | 132 | `ClientMaintenance.jsx` | Maintenance form and lists |
| `frontend/src/pages/NotificationChannels.css` | 206 | `NotificationChannels.jsx` | Alert channel form, list, delivery log |
| `frontend/src/pages/StatusPage.css` | 458 | `StatusPage.jsx` and `DemoStatusPage.jsx` | `public-status-*` public pages; also defines the `status-page-settings` classes used by the embedded settings form on `/clients/:id` (see unclear note there) |
| `frontend/src/components/launchEssentials.css` | 66 | `Layout.jsx` (all protected pages) | Onboarding checklist and feedback dialog styles |

Note: the landing page also loads the global `index.css` (via `main.jsx`); its approved look comes from the `.dh` scoped rules in `dh-theme.css` and `LandingPage.css` layered on top.

## 7. Redesign status summary

Already redesigned (approved, `.dh` + `--dh-` tokens):

- `/` landing page, including its header/footer and the lazy WebGL ripple overlay.
- Supporting `dh` system files: `frontend/src/styles/dh-theme.css`, `frontend/src/styles/dh-fonts.css`, `frontend/src/components/dh/primitives.jsx`, `frontend/src/components/dh/hooks.js`, `frontend/src/content/landing.js`, `frontend/src/pages/routeTransitions.js`, `frontend/src/components/water/*`.
- `/dev/theme` uses the same `dh` system, but it is a dev-only preview page, not a product page.

Not redesigned (old dark theme via `frontend/src/index.css` and per-page CSS, no `.dh` wrapper found):

- App shell: `Layout.jsx`, `Sidebar.jsx`, `ProtectedRoute`/`PublicOnlyRoute` loading screens, `FeedbackButton`, `OnboardingChecklist`, `launchEssentials.css`.
- Auth: `/login`, `/register`, `AuthLayout.jsx`, `AuthPage.css`.
- Clients: `/clients` list and `/clients/:id` detail, including `AddClientDialog`, `MonitorWizard`, `StatusPageSettings`, `ClientMaintenance`.
- Monitors: `/monitors`, `/monitors/:id`, and `MonitorModal`.
- `/incidents`, `/analytics`, `/reports`, `/settings` (including embedded `NotificationChannels`).
- Public status: `/status/:slug` and `/status/demo`.
- Unrouted files: `Dashboard.jsx`, `PlaceholderPage.jsx`.
- All old shared UI components in `frontend/src/components/ui/` (`StatusBadge`, `StatCard`, `EmptyState`, `ErrorBanner`, `LoadingSkeleton`, `ToggleSwitch`, `ConfirmModal`, `ToastContainer`).

## 8. Unclear items

- `/privacy` and `/terms` footer links on the landing page have no route in `frontend/src/App.jsx` and land on the catch-all redirect to `/`. Whether dedicated pages are planned is unclear (files looked: `App.jsx`, `frontend/src/content/landing.js`).
- `frontend/src/pages/Dashboard.jsx` and `frontend/src/pages/PlaceholderPage.jsx` exist but are unreachable through the current router. Whether they should be restored, redesigned or deleted is unclear (file looked: `App.jsx`).
- Whether the `ripple` events fired by the dev preview's WaterLab produce a visible WebGL ripple is unclear, because `DevThemePreview.jsx` does not mount `RippleOverlay` (file looked: `DevThemePreview.jsx`).
- Styling of the embedded status page settings form on `/clients/:id`: its classes are defined in `StatusPage.css`, which `Clients.jsx`/`StatusPageSettings.jsx` do not import; whether those styles apply on that route is unclear (files looked: `Clients.jsx`, `StatusPageSettings.jsx`, `StatusPage.css`).
- The `pw_pref_*` localStorage preferences written by `/settings` have no reader elsewhere in `frontend/src` (searched the whole tree for `pw_pref_`), so whether the interval/timeout/live-telemetry defaults affect any other page is unclear (file looked: `Settings.jsx`).
- The ui prop mismatches listed at the end of section 4 (`StatCard` `variant`/`subtext`, `EmptyState` `actionText`, ui `StatusBadge` `showDot`/`size`, `TableRowSkeleton` `cols`, `ErrorBanner` `onDismiss`): the exact rendered result is unclear without running the app (files looked: each component in `frontend/src/components/ui/` and its callers in `frontend/src/pages/`).
- `Login.jsx` computes a post-login `destination` from router state but always navigates to `/dashboard`; whether returning users were meant to land on the originally requested page is unclear (file looked: `Login.jsx`).
