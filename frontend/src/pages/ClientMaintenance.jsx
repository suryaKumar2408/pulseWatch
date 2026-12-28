import { useEffect, useState } from 'react';
import api from '../lib/api';
import SandTimer from '../components/SandTimer';
import './ClientMaintenance.css';

const DEFAULT_TIMEZONE = 'Asia/Kolkata';
const MAX_WINDOW_DURATION_MS = 30 * 24 * 60 * 60 * 1000;

function getErrorMessage(error) {
  return error.response?.data?.error?.message || 'Could not load maintenance windows.';
}

function parseLocalDateTime(value) {
  if (!value) return Number.NaN;
  return new Date(`${value.length === 16 ? `${value}:00` : value}Z`).getTime();
}

function formatWindowTime(value, timezone) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: timezone || DEFAULT_TIMEZONE,
  }).format(new Date(value));
}

export default function ClientMaintenance({ clientId }) {
  const [windows, setWindows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [startAt, setStartAt] = useState('');
  const [endAt, setEndAt] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [currentTime] = useState(() => Date.now());

  useEffect(() => {
    let active = true;
    api.get(`/api/clients/${encodeURIComponent(clientId)}/maintenance-windows`)
      .then(({ data }) => {
        if (active) setWindows(data.data || []);
      })
      .catch((requestError) => {
        if (active) setError(getErrorMessage(requestError));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [clientId]);

  const scheduleWindow = async (event) => {
    event.preventDefault();
    setError('');
    setMessage('');
    const startTime = parseLocalDateTime(startAt);
    const endTime = parseLocalDateTime(endAt);
    if (!Number.isFinite(startTime) || !Number.isFinite(endTime)) {
      setError('Enter a valid start and end time.');
      return;
    }
    if (endTime <= startTime) {
      setError('End time must be after start time.');
      return;
    }
    if (endTime - startTime > MAX_WINDOW_DURATION_MS) {
      setError('Maintenance windows cannot exceed 30 days.');
      return;
    }

    setSaving(true);
    try {
      const { data } = await api.post(
        `/api/clients/${encodeURIComponent(clientId)}/maintenance-windows`,
        {
          startAt,
          endAt,
          timezone: DEFAULT_TIMEZONE,
          reason: reason.trim() || null,
        },
      );
      setWindows((current) => [...current, data.data]);
      setStartAt('');
      setEndAt('');
      setReason('');
      setMessage('Maintenance window scheduled.');
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setSaving(false);
    }
  };

  const upcoming = windows
    .filter((window) => new Date(window.endAt).getTime() >= currentTime)
    .sort((left, right) => new Date(left.startAt) - new Date(right.startAt));
  const past = windows
    .filter((window) => new Date(window.endAt).getTime() < currentTime)
    .sort((left, right) => new Date(right.startAt) - new Date(left.startAt));

  const renderWindowList = (items) => (items.length ? (
    <ul className="client-maintenance-list">
      {items.map((window) => (
        <li key={window.id}>
          <strong>{window.reason || 'Scheduled maintenance'}</strong>
          <span>
            {formatWindowTime(window.startAt, window.timezone)}
            {' – '}
            {formatWindowTime(window.endAt, window.timezone)}
            {` (${window.timezone || DEFAULT_TIMEZONE})`}
          </span>
        </li>
      ))}
    </ul>
  ) : <p className="client-maintenance-empty">No windows in this period.</p>);

  return (
    <section className="client-detail-section client-maintenance" aria-labelledby="client-maintenance-title">
      <div className="client-section-heading">
        <div>
          <h2 id="client-maintenance-title">Maintenance</h2>
          <p>Schedule a one-off maintenance window for this client’s monitors.</p>
        </div>
      </div>

      <form className="client-maintenance-form" onSubmit={scheduleWindow}>
        <label>
          Start time
          <input
            type="datetime-local"
            aria-label="Start time"
            value={startAt}
            required
            onChange={(event) => setStartAt(event.target.value)}
          />
        </label>
        <label>
          End time
          <input
            type="datetime-local"
            aria-label="End time"
            value={endAt}
            required
            onChange={(event) => setEndAt(event.target.value)}
          />
        </label>
        <label className="client-maintenance-reason">
          Reason
          <input
            aria-label="Reason"
            value={reason}
            maxLength={500}
            placeholder="Optional"
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
        <p className="client-maintenance-timezone">Times are scheduled in {DEFAULT_TIMEZONE}.</p>
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? 'Scheduling…' : 'Schedule maintenance'}
        </button>
      </form>

      {error && <p className="client-maintenance-feedback is-error" role="alert">{error}</p>}
      {message && <p className="client-maintenance-feedback is-success" role="status">{message}</p>}
      {loading ? (
        <SandTimer label="Loading maintenance windows" />
      ) : (
        <div className="client-maintenance-periods">
          <section aria-labelledby="upcoming-maintenance-title">
            <h3 id="upcoming-maintenance-title">Upcoming maintenance</h3>
            {renderWindowList(upcoming)}
          </section>
          <section aria-labelledby="past-maintenance-title">
            <h3 id="past-maintenance-title">Past maintenance</h3>
            {renderWindowList(past)}
          </section>
        </div>
      )}
    </section>
  );
}
