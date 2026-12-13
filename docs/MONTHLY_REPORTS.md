# Monthly client reports

Monthly reports are available from the authenticated **Reports** page. Members can view reports for clients in their current workspace; only workspace owners can enable or disable email delivery and send a report immediately. Each client uses its existing contact email.

## Report calculations

The report period is a calendar month in `Asia/Kolkata`, from local midnight on the first day up to (but not including) the first day of the next month. Scheduled reports cover the previous complete month. The owner **Send now** action sends the month currently selected on the report page (which defaults to the latest completed month).

- Uptime is the percentage of successful recorded checks, excluding checks inside client or monitor maintenance windows. If the period has no checks, uptime and latency values are shown as unavailable rather than 100%.
- Downtime is the union of incident intervals clipped to the report period, with overlapping incidents counted once and maintenance intervals removed.
- Average and p95 latency use available response-time samples from reportable checks.
- SSL status reflects the latest certificate information recorded for each client monitor. HTTP monitors are marked not applicable; monitors without certificate information are unknown.
- Incident timestamps are clipped to the report period and show downtime after maintenance exclusion.

## Delivery and unsubscribe

The scheduler checks once per minute and sends enabled clients' reports on the first `Asia/Kolkata` calendar day. A database unique key on `(clientId, year, month)` claims a report before email delivery, so repeated scheduler ticks, process restarts, and retries cannot send that client-month twice. A failed delivery remains recorded as failed and is not automatically resent; this preserves at-most-once delivery if the mail provider's response is uncertain.

The email includes the workspace name, report metrics, a link to the authenticated report page, and a client-bound HMAC-SHA256 unsubscribe link signed with `JWT_SECRET`. Unsubscribe turns off future monthly reports for that client; malformed or modified links do not change settings.

Apply the Prisma migration `20261213080000_add_monthly_reports` before enabling the scheduler in a deployment.
