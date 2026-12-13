import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import api from '../lib/api';
import StatusBadge from '../components/ui/StatusBadge';
import './Clients.css';

export default function StatusPage() {
  const { slug } = useParams();
  const [page, setPage] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api.get(`/api/public/status/${encodeURIComponent(slug)}`)
      .then(({ data }) => {
        if (active) setPage(data.data);
      })
      .catch((requestError) => {
        if (active) {
          setError(requestError.response?.data?.error?.message || 'This status page is unavailable.');
        }
      });
    return () => {
      active = false;
    };
  }, [slug]);

  if (error) return <main className="clients-page"><p role="alert">{error}</p></main>;
  if (!page) return <main className="clients-page"><p role="status">Loading status page…</p></main>;

  return (
    <main className="clients-page public-status-page">
      <header className="clients-heading">
        <div>
          <h1>{page.title}</h1>
          <p>Current service status</p>
        </div>
        <StatusBadge status={page.overallStatus} />
      </header>
      <section className="client-detail-section" aria-labelledby="public-monitors-title">
        <h2 id="public-monitors-title">Services</h2>
        <ul className="client-monitor-list">
          {page.monitors.map((monitor) => (
            <li key={monitor.displayName}>
              <div><strong>{monitor.displayName}</strong></div>
              <StatusBadge status={monitor.status} />
            </li>
          ))}
        </ul>
      </section>
      <section className="client-detail-section" aria-labelledby="public-incidents-title">
        <h2 id="public-incidents-title">Recent incidents</h2>
        {page.incidents.length ? (
          <ul className="client-incident-list">
            {page.incidents.map((incident, index) => (
              <li key={`${incident.startedAt}-${index}`}>
                <strong>{incident.title}</strong>
                <span>{incident.status} · {new Date(incident.startedAt).toLocaleString()}</span>
              </li>
            ))}
          </ul>
        ) : <p className="client-no-incidents">No recent incidents.</p>}
      </section>
    </main>
  );
}
