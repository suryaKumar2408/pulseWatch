import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import api from '../lib/api';
import SandTimer from '../components/SandTimer';
import { BRAND } from '../config/brand.js';
import '../styles/dh-fonts.css';
import './StatusPage.css';
import '../styles/dh-bridge.css';

const STATUS_LABELS = {
  UP: 'All systems operational',
  DEGRADED: 'Partial system outage',
  DOWN: 'Major system outage',
  MAINTENANCE: 'Maintenance in progress',
  UNKNOWN: 'Status unavailable',
};

const MONITOR_LABELS = {
  UP: 'Operational',
  DEGRADED: 'Degraded',
  DOWN: 'Down',
  MAINTENANCE: 'Maintenance',
};

function getErrorMessage(error) {
  return error.response?.data?.error?.message || 'This status page is unavailable.';
}

function formatTime(date) {
  return new Date(date).toLocaleString();
}

function UptimeHistory({ monitor }) {
  return (
    <div className="status-uptime">
      <div className="status-uptime-bars" aria-label={`${monitor.displayName} 90-day uptime history`}>
        {monitor.dailyUptime.map((day) => {
          const value = day.uptimePercentage;
          const level = value === null ? 'no-data' : value < 90 ? 'low' : value < 100 ? 'partial' : 'full';
          const tooltip = `${day.date}: ${value === null ? 'No data' : `${value}% uptime`}`;
          return (
            <span
              key={day.date}
              className={`status-uptime-bar is-${level}`}
              role="img"
              aria-label={`${monitor.displayName} uptime on ${tooltip}`}
              title={tooltip}
            />
          );
        })}
      </div>
      <div className="status-uptime-labels">
        <span>90 days ago</span>
        <strong>90-day uptime</strong>
        <span>Today</span>
      </div>
    </div>
  );
}

function MaintenanceNotice({ maintenance }) {
  if (!maintenance?.active) return null;
  return (
    <aside className="status-maintenance" aria-label="Maintenance notice">
      <strong>Scheduled maintenance</strong>
      {maintenance.reason && <p>{maintenance.reason}</p>}
      <p>
        {formatTime(maintenance.startAt)} – {formatTime(maintenance.endAt)}
        {maintenance.timezone ? ` (${maintenance.timezone})` : ''}
      </p>
    </aside>
  );
}

export default function StatusPage() {
  const { slug } = useParams();
  const [result, setResult] = useState({ slug: null, page: null, error: '' });

  useEffect(() => {
    let active = true;
    api.get(`/api/public/status/${encodeURIComponent(slug)}`)
      .then(({ data }) => {
        if (active) setResult({ slug, page: data.data, error: '' });
      })
      .catch((requestError) => {
        if (active) setResult({ slug, page: null, error: getErrorMessage(requestError) });
      });
    return () => {
      active = false;
    };
  }, [slug]);

  if (result.slug !== slug) {
    return <main className="public-status-page"><SandTimer label="Loading status page" fullScreen /></main>;
  }
  if (result.error || !result.page) {
    return (
      <main className="public-status-page">
        <p role="alert">{result.error || 'This status page is unavailable.'}</p>
      </main>
    );
  }

  const { page } = result;
  const overallStatus = page.overallStatus || 'UNKNOWN';
  return (
    <main className="public-status-page" style={{ '--status-accent': page.accentColor }}>
      <header className={`public-status-header is-${overallStatus.toLowerCase()}`}>
        <div className="public-status-brand">
          <span className="public-status-mark" aria-hidden="true" />
          <span>{BRAND.name} Status</span>
        </div>
        <h1>{page.title}</h1>
        <p className="public-status-subtitle">Live service health and recent updates</p>
        <div className="public-status-banner" role="status">
          <span className="public-status-indicator" aria-hidden="true" />
          <strong>{STATUS_LABELS[overallStatus] || STATUS_LABELS.UNKNOWN}</strong>
        </div>
      </header>

      <div className="public-status-content">
        <section className="public-status-section" aria-labelledby="public-services-title">
          <div className="public-status-section-heading">
            <h2 id="public-services-title">Services</h2>
            <span>{page.monitors.length} monitored</span>
          </div>
          {page.monitors.length ? (
            <ul className="public-service-list">
              {page.monitors.map((monitor, index) => {
                const status = MONITOR_LABELS[monitor.status] || 'Unknown';
                return (
                  <li className="public-service-card" key={`${monitor.displayName}-${index}`}>
                    <div className="public-service-heading">
                      <h3>{monitor.displayName}</h3>
                      <span className={`public-service-status is-${monitor.status.toLowerCase()}`}>
                        <span className="public-status-indicator" aria-hidden="true" />
                        {status}
                      </span>
                    </div>
                    <MaintenanceNotice maintenance={monitor.maintenance} />
                    <UptimeHistory monitor={monitor} />
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="public-status-empty">No services are being monitored yet.</p>
          )}
        </section>

        <section className="public-status-section" aria-labelledby="public-incidents-title">
          <div className="public-status-section-heading">
            <h2 id="public-incidents-title">Recent incidents</h2>
            <span>Last 30 days</span>
          </div>
          {page.incidents.length ? (
            <ul className="public-incident-list">
              {page.incidents.map((incident, index) => (
                <li key={`${incident.startedAt}-${index}`}>
                  <div>
                    <h3>{incident.title}</h3>
                    <p>{incident.status === 'OPEN' ? 'Ongoing' : 'Resolved'} · {formatTime(incident.startedAt)}</p>
                  </div>
                  {incident.resolvedAt && <span>Resolved {formatTime(incident.resolvedAt)}</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="public-status-empty">No recent incidents.</p>
          )}
        </section>
      </div>

      <footer className="public-status-footer">
        <Link to="/">Status page by {BRAND.name}</Link>
      </footer>
    </main>
  );
}
