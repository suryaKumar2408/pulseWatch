import { useEffect, useState } from 'react';
import api from '../lib/api';
import './NotificationChannels.css';

const CHANNEL_LABELS = {
  EMAIL: 'Email',
  TELEGRAM: 'Telegram',
  SLACK: 'Slack',
  WEBHOOK: 'Webhook',
};

const CHANNEL_OPTIONS = Object.entries(CHANNEL_LABELS);

function getErrorMessage(error, fallback) {
  return error.response?.data?.error?.message || error.message || fallback;
}

function cleanDeliveryError(error) {
  return (error || 'The notification could not be delivered.')
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/\b(token|secret|authorization|password|api[_-]?key)\s*[:=]\s*\S+/gi, '$1=[REDACTED]')
    .replace(/https?:\/\/\S+/gi, '[redacted URL]');
}

function channelPayload(channel) {
  return {
    name: channel.name.trim(),
    ...(channel.channel === 'EMAIL' || channel.channel === 'TELEGRAM'
      ? { recipient: channel.recipient.trim() }
      : {}),
  };
}

export default function NotificationChannels() {
  const [channels, setChannels] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState('');
  const [deletingId, setDeletingId] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    Promise.all([
      api.get('/api/v1/notifications/channels'),
      api.get('/api/v1/notifications?limit=100'),
    ])
      .then(([channelResponse, notificationResponse]) => {
        if (!active) return;
        setChannels(channelResponse.data.data || []);
        setNotifications(notificationResponse.data.data || []);
      })
      .catch((requestError) => {
        if (active) setError(getErrorMessage(requestError, 'Could not load alert channels.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const startCreate = () => {
    setError('');
    setMessage('');
    setForm({
      channel: 'EMAIL',
      name: '',
      recipient: '',
      targetUrl: '',
      signingSecret: '',
      editing: null,
    });
  };

  const startEdit = (channel) => {
    setError('');
    setMessage('');
    setForm({
      channel: channel.channel,
      name: channel.name,
      recipient: channel.recipient === '[REDACTED]' ? '' : channel.recipient || '',
      targetUrl: '',
      signingSecret: '',
      editing: channel,
    });
  };

  const updateForm = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }));
  };

  const saveSecret = async ({ name, kind, value }) => {
    const { data } = await api.post('/api/secrets', { name, kind, value });
    return data.data.id;
  };

  const saveChannel = async (event) => {
    event.preventDefault();
    if (!form) return;

    setSaving(true);
    setError('');
    setMessage('');
    try {
      const payload = channelPayload(form);
      if (form.channel === 'SLACK' || form.channel === 'WEBHOOK') {
        if (form.editing) {
          if (form.targetUrl.trim()) payload.webhookUrl = form.targetUrl.trim();
          else if (!form.editing.targetSecretId) throw new Error('Provide a webhook URL for this channel.');
          if (form.channel === 'WEBHOOK') {
            if (form.signingSecret) payload.signingSecret = form.signingSecret;
            else if (!form.editing.signingSecretId) throw new Error('Provide a signing secret for this webhook.');
          }
        } else {
          payload.targetSecretId = await saveSecret({
            name: `${form.name.trim()} webhook URL`,
            kind: form.channel === 'SLACK' ? 'SLACK_WEBHOOK_URL' : 'NOTIFICATION_WEBHOOK_URL',
            value: form.targetUrl.trim(),
          });
          if (form.channel === 'WEBHOOK') {
            payload.signingSecretId = await saveSecret({
              name: `${form.name.trim()} signing secret`,
              kind: 'SIGNING_SECRET',
              value: form.signingSecret,
            });
          }
        }
      }

      const saved = form.editing
        ? await api.patch(`/api/v1/notifications/channels/${encodeURIComponent(form.editing.id)}`, payload)
        : await api.post('/api/v1/notifications/channels', { channel: form.channel, ...payload });
      const savedChannel = saved.data.data;
      setChannels((current) => form.editing
        ? current.map((channel) => (channel.id === savedChannel.id ? savedChannel : channel))
        : [savedChannel, ...current]);
      setForm(null);
      setMessage(form.editing ? 'Channel updated.' : 'Channel created.');
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Could not save this alert channel.'));
    } finally {
      setSaving(false);
    }
  };

  const sendTest = async (channel) => {
    setTestingId(channel.id);
    setError('');
    setMessage('');
    try {
      const { data } = await api.post(
        `/api/v1/notifications/channels/${encodeURIComponent(channel.id)}/test`,
      );
      if (!data.data.delivered) throw new Error('The notification provider did not confirm delivery.');
      setMessage(`Test message delivered to ${channel.name}.`);
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Test message delivery failed.'));
    } finally {
      setTestingId('');
    }
  };

  const deleteChannel = async (channel) => {
    setDeletingId(channel.id);
    setError('');
    setMessage('');
    try {
      await api.delete(`/api/v1/notifications/channels/${encodeURIComponent(channel.id)}`);
      setChannels((current) => current.filter((item) => item.id !== channel.id));
      setMessage(`${channel.name} channel deleted.`);
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Could not delete this alert channel.'));
    } finally {
      setDeletingId('');
    }
  };

  if (loading) return <p className="notification-loading" role="status">Loading alert channels…</p>;

  return (
    <div className="notification-manager">
      <div className="notification-manager-heading">
        <div>
          <h3>Alert channels</h3>
          <p>Configure where monitor alerts are delivered. Secrets are stored encrypted.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={startCreate}>Add channel</button>
      </div>

      {error && <p className="notification-feedback is-error" role="alert">{error}</p>}
      {message && <p className="notification-feedback is-success" role="status">{message}</p>}

      {form && (
        <form className="notification-form" onSubmit={saveChannel}>
          <label>
            Channel type
            <select
              aria-label="Channel type"
              value={form.channel}
              disabled={Boolean(form.editing)}
              onChange={(event) => updateForm('channel', event.target.value)}
            >
              {CHANNEL_OPTIONS.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
          <label>
            Channel name
            <input
              aria-label="Channel name"
              value={form.name}
              maxLength={100}
              required
              onChange={(event) => updateForm('name', event.target.value)}
            />
          </label>

          {(form.channel === 'EMAIL' || form.channel === 'TELEGRAM') && (
            <label>
              {form.channel === 'EMAIL' ? 'Email recipient' : 'Telegram chat ID'}
              <input
                aria-label={form.channel === 'EMAIL' ? 'Email recipient' : 'Telegram chat ID'}
                type={form.channel === 'EMAIL' ? 'email' : 'text'}
                value={form.recipient}
                maxLength={form.channel === 'EMAIL' ? 320 : 100}
                required
                onChange={(event) => updateForm('recipient', event.target.value)}
              />
            </label>
          )}

          {(form.channel === 'SLACK' || form.channel === 'WEBHOOK') && (
            <>
              <label>
                {form.channel === 'SLACK' ? 'Slack webhook URL' : 'Webhook URL'}
                <input
                  aria-label={form.channel === 'SLACK' ? 'Slack webhook URL' : 'Webhook URL'}
                  type="url"
                  value={form.targetUrl}
                  required={!form.editing}
                  placeholder={form.editing ? 'Leave blank to keep the current URL' : 'https://…'}
                  onChange={(event) => updateForm('targetUrl', event.target.value)}
                />
              </label>
              {form.channel === 'WEBHOOK' && (
                <label>
                  Signing secret
                  <input
                    aria-label="Signing secret"
                    type="password"
                    value={form.signingSecret}
                    required={!form.editing}
                    placeholder={form.editing ? 'Leave blank to keep the current secret' : ''}
                    onChange={(event) => updateForm('signingSecret', event.target.value)}
                  />
                </label>
              )}
            </>
          )}

          <div className="notification-form-actions">
            <button type="button" className="btn btn-outline" onClick={() => setForm(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : form.editing ? 'Save channel' : 'Create channel'}
            </button>
          </div>
        </form>
      )}

      {channels.length ? (
        <ul className="notification-channel-list">
          {channels.map((channel) => (
            <li key={channel.id}>
              <div className="notification-channel-info">
                <strong>{channel.name}</strong>
                <span>{CHANNEL_LABELS[channel.channel] || channel.channel}</span>
                {['EMAIL', 'TELEGRAM'].includes(channel.channel) && <span>{channel.recipient}</span>}
              </div>
              <div className="notification-channel-actions">
                <button
                  type="button"
                  className="btn btn-outline"
                  aria-label={`Send test to ${channel.name}`}
                  disabled={testingId === channel.id}
                  onClick={() => sendTest(channel)}
                >
                  {testingId === channel.id ? 'Sending…' : 'Send test'}
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  aria-label={`Edit ${channel.name}`}
                  onClick={() => startEdit(channel)}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  aria-label={`Delete ${channel.name}`}
                  disabled={deletingId === channel.id}
                  onClick={() => deleteChannel(channel)}
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="notification-empty">No alert channels yet. Add one to start receiving alerts.</p>
      )}

      <section className="notification-delivery-log" aria-labelledby="notification-log-title">
        <div className="notification-manager-heading">
          <div>
            <h3 id="notification-log-title">Delivery log</h3>
            <p>Recent notification attempts and any delivery errors.</p>
          </div>
        </div>
        {notifications.length ? (
          <ul className="notification-log-list">
            {notifications.map((notification) => (
              <li key={notification.id}>
                <div>
                  <strong>{notification.monitor?.name || notification.event || 'Monitor alert'}</strong>
                  <span>{CHANNEL_LABELS[notification.channel] || notification.channel}</span>
                </div>
                <span className={`notification-log-status is-${notification.status.toLowerCase()}`}>
                  {notification.status === 'FAILED'
                    ? 'Failed'
                    : notification.status === 'DELIVERED' ? 'Delivered' : 'Pending'}
                </span>
                {notification.status === 'FAILED' && (
                  <p>{cleanDeliveryError(notification.error)}</p>
                )}
                <time dateTime={notification.createdAt}>{new Date(notification.createdAt).toLocaleString()}</time>
              </li>
            ))}
          </ul>
        ) : (
          <p className="notification-empty">No alert deliveries yet.</p>
        )}
      </section>
    </div>
  );
}
