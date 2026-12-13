# Alert channels

The authenticated Settings page supports Email, Telegram, Slack, and webhook
channels. Workspace members with channel-management permission can add, edit,
delete, and send a test message to a channel.

Channel management endpoints:

- `GET /api/v1/notifications/channels`
- `POST /api/v1/notifications/channels`
- `PATCH /api/v1/notifications/channels/:id`
- `DELETE /api/v1/notifications/channels/:id`
- `POST /api/v1/notifications/channels/:id/test`

Email recipients and Telegram chat IDs are stored on their channel. Slack
webhook URLs, generic webhook URLs, and webhook signing secrets are submitted
to the vault-backed secrets API and referenced by secret ID. Channel responses
expose only secret references and whether a secret is configured; they never
return secret values or webhook destinations.

The Settings page also shows the latest delivery attempts from
`GET /api/v1/notifications?limit=100`. It displays failed delivery reasons and
statuses, but omits recipient fields and redacts common credential and URL
patterns from error text.
