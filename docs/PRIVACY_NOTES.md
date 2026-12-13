# Privacy and data lifecycle notes

This inventory describes data currently stored by PulseWatch. Review it with
qualified privacy counsel before offering the service commercially; it is an
engineering inventory, not legal advice.

## Stored data

| Data | Where it is stored | Purpose and handling |
| --- | --- | --- |
| Account email and password hash | `User` | Login and account administration. Passwords are bcrypt hashes; the email is personal data. |
| Workspace names, membership roles, user IDs | `Workspace`, `Membership` | Tenant access control and collaboration. Membership email is read from the related account only where shown to workspace users. |
| Invitee email and invitation token hash | `WorkspaceInvitation` | Sending and accepting workspace invitations. The raw invitation token is returned once and is not stored. |
| Client name, contact email, notes | `Client` | Client management and monthly report delivery. Contact email is used only for delivery and is not copied into notification delivery logs. |
| Monitor URL, method, rules and health state | `Monitor` | Performing and presenting availability checks. URLs may themselves contain identifiers; avoid putting credentials or personal data in URL query strings. |
| Check outcomes, error details and bounded response snippets | `CheckResult` | Monitoring history and analytics. Response snippets are redacted; records older than `DATA_RETENTION_DAYS` are deleted in batches. |
| Incident cause and status history | `Incident` | Incident tracking. These records are removed when the workspace is deleted; retention cleanup currently targets check results and delivery logs. |
| Channel recipient settings and encrypted webhook credentials | `NotificationChannelEndpoint`, `Secret` | Routing notifications. Vault values are encrypted at rest. Notification delivery logs retain a channel label, not a recipient email or secret value. |
| Notification subject, body, outcome and delivery error | `Notification` | Delivery history and recovery. Email addresses are redacted from stored delivery errors; records older than `DATA_RETENTION_DAYS` are deleted in batches. |
| Status-page title/support email and client configuration | `StatusPage`, `Client` | Public status page display and support contact. |
| Maintenance windows, monthly report delivery state, onboarding progress, feedback | `MaintenanceWindow`, `MonthlyReportDelivery`, `OnboardingProgress`, `Feedback` | Product operation and support. Monthly report delivery records are retention-cleaned; workspace deletion cascades these records. Feedback messages may contain information submitted by the user. |
| Queued jobs, revocation hashes, rate-limit counters and public status cache | Redis | BullMQ jobs carry internal IDs only; token revocation stores token hashes. Public status cache contains information already published on a status page and expires after 30 seconds. Docker Compose enables Redis AOF persistence. |

## Browser storage

The frontend stores the JWT (`pw_token`) and the authenticated user profile,
including account email (`pw_user`), in browser `localStorage`. Logout removes
both. Local preferences (`pw_pref_*`) and onboarding-dismissal flags remain in
`localStorage` until the user clears browser storage. There is no server-side
cleanup mechanism for browser-local values.

## Retention and deletion

`DATA_RETENTION_DAYS` defaults to 90 days, and `DATA_RETENTION_BATCH_SIZE`
defaults to 500 records per database delete operation. The scheduler runs
cleanup every `DATA_RETENTION_TICK_INTERVAL_MS` (default: 24 hours). The age
boundary is strict: a row exactly at the cutoff remains until a later run.
Cleanup covers check results/snippets, notification delivery logs, and monthly
report delivery records.

An authenticated workspace owner can request deletion by sending
`DELETE /api/v1/workspaces` with a `confirmation` value exactly matching the
workspace name. The API queues the request; a background worker removes the
workspace, its related data and workspace vault secrets. Owner-only JSON export
is available at `GET /api/v1/workspaces/export`. Exports include workspace
records and client contact details but omit encrypted vault material and
invitation token hashes.

Deleting one workspace does not delete shared user accounts or data belonging
to other workspaces; account-level data remains while the account is in use.

## Logging and service boundaries

Application logs do not intentionally include request bodies or contact email
addresses. Notification failure logs use generic messages; delivery records
store a channel label rather than the address used for delivery. Authentication
and invitation requests can still be visible to the configured email provider
and infrastructure operators as required to deliver the service. Secrets,
authorization headers, cookies and vault ciphertext are redacted from
application logs.

PostgreSQL backups contain database records and encrypted vault values.
Workspace deletion and retention cleanup do not rewrite existing backups;
operators must protect backup storage and set a separate backup retention and
deletion policy. The bundled backup script creates owner-readable dump files,
but does not encrypt them.
