# Redesign notes

Changed in this version (presentation and copy only; no API, route or auth logic changed):

- Login and Register (`src/pages/Login.jsx`, `Register.jsx`, `AuthLayout.jsx`, `AuthPage.css`): new split layout, new copy, labelled fields, a keyboard-focusable show/hide password button, same validation and API calls.
- `src/styles/dh-bridge.css` (new): moves the older page styles onto the Downhint tokens for the logged-in app and the public status page. Alerts, Settings, Monitors, Monitor detail, Analytics, Monthly reports and the status page use it.
- Hard-coded old colours (indigo, blue, purple, old status greens and reds) replaced with the palette in Analytics, Monitor detail, Settings, Incidents and shared modals.
- Wording: "Platform Settings" is now "Settings", "Incidents & Alerts" is now "Alerts", "Monitoring Analytics" is now "Analytics".
- Default accent colour for new client status pages is now the brand teal (#00717A). The related test was updated.
- New tests: `src/pages/Auth.test.jsx`.

Not changed: the landing page, `Clients.jsx` and the app shell (already redesigned), backend code, routes.
Not done: there are no forgot-password, reset-password or 404 pages in the app today, so none were created.
