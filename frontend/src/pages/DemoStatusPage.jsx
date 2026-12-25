import { Link } from 'react-router-dom';
import { BRAND } from '../config/brand.js';
import '../styles/dh-fonts.css';
import './StatusPage.css';
import '../styles/dh-bridge.css';

const HISTORY_DAYS = 90;

function UptimeHistory() {
  return (
    <div className="status-uptime">
      <div
        className="status-uptime-bars"
        aria-label="90-day uptime history"
        data-days={HISTORY_DAYS}
      >
        {Array.from({ length: HISTORY_DAYS }, (_, index) => (
          <span
            className="status-uptime-bar is-full"
            key={index}
            role="img"
            aria-label={`Uptime on day ${index + 1}`}
          />
        ))}
      </div>
      <div className="status-uptime-labels">
        <span>90 days ago</span>
        <strong>90-day uptime</strong>
        <span>Today</span>
      </div>
    </div>
  );
}

export default function DemoStatusPage() {
  return (
    <main className="public-status-page">
      <header className="public-status-header is-up" style={{ '--status-accent': '#00AEBB' }}>
        <div className="public-status-brand">
          <span className="public-status-mark" aria-hidden="true" />
          <span>{BRAND.name} Status</span>
        </div>
        <h1>Patel Dental</h1>
        <p className="public-status-subtitle">A read-only example of a client status page</p>
        <div className="public-status-banner" role="status" aria-label="All systems operational">
          <span className="public-status-indicator" aria-hidden="true" />
          <strong>All systems operational</strong>
        </div>
      </header>

      <div className="public-status-content">
        <section className="public-status-section" aria-labelledby="demo-services-title">
          <div className="public-status-section-heading">
            <h2 id="demo-services-title">Services</h2>
            <span>1 monitored</span>
          </div>
          <ul className="public-service-list">
            <li className="public-service-card">
              <div className="public-service-heading">
                <h3>Patient website</h3>
                <span className="public-service-status is-up">
                  <span className="public-status-indicator" aria-hidden="true" />
                  Operational
                </span>
              </div>
              <UptimeHistory />
            </li>
          </ul>
        </section>
      </div>

      <footer className="public-status-footer">
        <Link to="/">Status page by {BRAND.name}</Link>
      </footer>
    </main>
  );
}
