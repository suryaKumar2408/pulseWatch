import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ExternalLink, Plus, RefreshCw } from 'lucide-react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import api from '../lib/api';
import StatusBadge from '../components/ui/StatusBadge';
import StatusPageSettings from './StatusPageSettings';
import ClientMaintenance from './ClientMaintenance';
import './Clients.css';

const PRESETS = [
  { value: 'website_is_up', label: 'Website is up' },
  { value: 'website_contains_keyword', label: 'Website contains a keyword' },
  { value: 'api_returns_field', label: 'API returns a field' },
  { value: 'slow_response', label: 'Slow response' },
  { value: 'ssl_expiring', label: 'SSL certificate expiring' },
];

function getErrorMessage(error, fallback) {
  return error.response?.data?.error?.message || error.message || fallback;
}

function sslDaysLabel(days) {
  if (days === null || days === undefined) return 'Not checked';
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

function ClientList({ onAddClient }) {
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchClients = useCallback(async () => {
    const { data } = await api.get('/api/clients');
    return data.data || [];
  }, []);

  const loadClients = useCallback(async (isRetry = false) => {
    if (isRetry) {
      setLoading(true);
      setError('');
    }
    try {
      setClients(await fetchClients());
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Could not load clients.'));
    } finally {
      setLoading(false);
    }
  }, [fetchClients]);

  useEffect(() => {
    let active = true;
    fetchClients()
      .then((items) => {
        if (active) setClients(items);
      })
      .catch((requestError) => {
        if (active) setError(getErrorMessage(requestError, 'Could not load clients.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchClients]);

  return (
    <section className="clients-page" aria-labelledby="clients-title">
      <header className="clients-heading">
        <div>
          <h1 id="clients-title">Clients</h1>
          <p>Keep an eye on every client website and service.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={onAddClient}>
          <Plus size={16} aria-hidden="true" />
          Add client
        </button>
      </header>

      {error && (
        <div className="clients-error" role="alert">
          <span>{error}</span>
          <button type="button" className="btn btn-outline" onClick={() => loadClients(true)}>
            <RefreshCw size={14} aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <p className="clients-loading" role="status">Loading clients…</p>
      ) : clients.length === 0 && !error ? (
        <div className="clients-empty">
          <h2>No clients yet</h2>
          <p>Add your first client to start monitoring.</p>
          <button type="button" className="btn btn-primary" onClick={onAddClient}>
            <Plus size={16} aria-hidden="true" />
            Add client
          </button>
        </div>
      ) : clients.length > 0 ? (
        <div className="clients-table-wrap">
          <table className="clients-table">
            <thead>
              <tr>
                <th scope="col">Client</th>
                <th scope="col">Status</th>
                <th scope="col">Open incidents</th>
                <th scope="col">Lowest SSL</th>
              </tr>
            </thead>
            <tbody>
              {clients.map((client) => (
                <tr key={client.id}>
                  <th scope="row">
                    <Link className="client-name-link" to={`/clients/${encodeURIComponent(client.id)}`}>
                      {client.name}
                    </Link>
                  </th>
                  <td>
                    <span
                      className={`client-status-dot client-status-${String(client.currentStatus || 'UNKNOWN').toLowerCase()}`}
                      aria-label={`Status: ${client.currentStatus || 'UNKNOWN'}`}
                    />
                    <span>{client.currentStatus || 'UNKNOWN'}</span>
                  </td>
                  <td>{client.openIncidents} {client.openIncidents === 1 ? 'open incident' : 'open incidents'}</td>
                  <td>{sslDaysLabel(client.lowestSslDays)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

function AddClientDialog({ onClose, onCreated }) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event) => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Enter a client name.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      const { data } = await api.post('/api/clients', { name: trimmedName });
      onCreated(data.data);
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Could not create this client.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="clients-modal-backdrop">
      <section
        className="clients-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-client-title"
      >
        <h2 id="add-client-title">Add a client</h2>
        <p>Create a client, then add its first monitor.</p>
        <form onSubmit={submit}>
          <label htmlFor="new-client-name">Client name</label>
          <input
            id="new-client-name"
            autoFocus
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          {error && <p className="clients-form-error" role="alert">{error}</p>}
          <div className="clients-dialog-actions">
            <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Creating…' : 'Continue'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

function MonitorWizard({ clientId, onSaved, onClose }) {
  const [preset, setPreset] = useState(PRESETS[0].value);
  const [url, setUrl] = useState('');
  const [keyword, setKeyword] = useState('');
  const [path, setPath] = useState('');
  const [expectedValue, setExpectedValue] = useState('');
  const [milliseconds, setMilliseconds] = useState('800');
  const [testResult, setTestResult] = useState(null);
  const [validationError, setValidationError] = useState('');
  const [saving, setSaving] = useState(false);

  const getOptions = () => {
    if (preset === 'website_contains_keyword') return { keyword: keyword.trim() };
    if (preset === 'api_returns_field') {
      return { path: path.trim(), expectedValue: JSON.parse(expectedValue) };
    }
    if (preset === 'slow_response') return { milliseconds: Number(milliseconds) };
    return {};
  };

  const validate = () => {
    let parsedUrl;
    try {
      parsedUrl = new URL(url.trim());
    } catch {
      setValidationError('Enter a valid website URL.');
      return null;
    }
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      setValidationError('Use a URL that starts with http:// or https://.');
      return null;
    }
    if (preset === 'ssl_expiring' && parsedUrl.protocol !== 'https:') {
      setValidationError('The SSL certificate preset requires an https:// URL.');
      return null;
    }
    try {
      const options = getOptions();
      if (preset === 'website_contains_keyword' && !options.keyword) {
        setValidationError('Enter the keyword to look for.');
        return null;
      }
      if (preset === 'api_returns_field' && (!options.path || !expectedValue.trim())) {
        setValidationError('Enter a JSON path and expected JSON value.');
        return null;
      }
      if (preset === 'slow_response' && (!Number.isInteger(options.milliseconds) || options.milliseconds < 1 || options.milliseconds > 30000)) {
        setValidationError('Enter a response time between 1 and 30000 milliseconds.');
        return null;
      }
      setValidationError('');
      return options;
    } catch {
      setValidationError('Enter a valid JSON value, such as "ok" or 200.');
      return null;
    }
  };

  const update = (setter) => (event) => {
    setter(event.target.value);
    setTestResult(null);
    setValidationError('');
  };

  const testNow = async () => {
    const options = validate();
    if (!options) return;
    try {
      const { data } = await api.post('/api/v1/monitors/test', {
        preset,
        url: url.trim(),
        options,
      });
      setTestResult(data.data);
    } catch (requestError) {
      setTestResult({
        passed: false,
        message: getErrorMessage(requestError, 'Could not test this website. Try again.'),
      });
    }
  };

  const save = async (event) => {
    event.preventDefault();
    const options = validate();
    if (!options || !testResult?.passed) return;
    setSaving(true);
    setValidationError('');
    try {
      const { data } = await api.post(`/api/clients/${encodeURIComponent(clientId)}/monitors/quick-add`, {
        preset,
        url: url.trim(),
        options,
      });
      onSaved(data.data);
    } catch (requestError) {
      setValidationError(getErrorMessage(requestError, 'Could not save this monitor.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="clients-modal-backdrop">
      <section
        className="clients-dialog monitor-wizard"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-monitor-title"
      >
        <h2 id="add-monitor-title">Add a monitor</h2>
        <p>Choose what to check, test it once, then save.</p>
        <form onSubmit={save}>
          <label htmlFor="monitor-preset">Preset</label>
          <select
            id="monitor-preset"
            value={preset}
            onChange={(event) => {
              setPreset(event.target.value);
              setTestResult(null);
              setValidationError('');
            }}
          >
            {PRESETS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>

          <label htmlFor="monitor-url">Website URL</label>
          <input
            id="monitor-url"
            type="url"
            inputMode="url"
            placeholder="https://example.com/health"
            value={url}
            onChange={update(setUrl)}
          />

          {preset === 'website_contains_keyword' && (
            <>
              <label htmlFor="monitor-keyword">Keyword</label>
              <input id="monitor-keyword" value={keyword} onChange={update(setKeyword)} />
            </>
          )}
          {preset === 'api_returns_field' && (
            <>
              <label htmlFor="monitor-json-path">JSON path</label>
              <input
                id="monitor-json-path"
                placeholder="data.status"
                value={path}
                onChange={update(setPath)}
              />
              <label htmlFor="monitor-expected-value">Expected value (JSON)</label>
              <input
                id="monitor-expected-value"
                placeholder={'"ok"'}
                value={expectedValue}
                onChange={update(setExpectedValue)}
              />
            </>
          )}
          {preset === 'slow_response' && (
            <>
              <label htmlFor="monitor-milliseconds">Response time limit (milliseconds)</label>
              <input
                id="monitor-milliseconds"
                type="number"
                min="1"
                max="30000"
                value={milliseconds}
                onChange={update(setMilliseconds)}
              />
            </>
          )}

          {validationError && <p className="clients-form-error" role="alert">{validationError}</p>}
          {testResult && (
            <p className={`monitor-test-result ${testResult.passed ? 'is-passed' : 'is-failed'}`} role="status">
              <strong>{testResult.passed ? 'Test passed' : 'Test failed'}.</strong> {testResult.message}
            </p>
          )}
          <div className="clients-dialog-actions">
            <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
            <button type="button" className="btn btn-outline" onClick={testNow}>Test now</button>
            {testResult?.passed && (
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Saving…' : 'Save monitor'}
              </button>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}

function ClientDetail({ clientId, openWizard }) {
  const [client, setClient] = useState(null);
  const [monitors, setMonitors] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const [statusPage, setStatusPage] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [wizardOpen, setWizardOpen] = useState(openWizard);

  const fetchClient = useCallback(async () => {
    const [clientResponse, monitorResponse, incidentResponse, statusPageResponse] = await Promise.all([
      api.get(`/api/clients/${encodeURIComponent(clientId)}`),
      api.get('/api/v1/monitors', { params: { limit: 100 } }),
      api.get('/api/v1/incidents', { params: { limit: 100, order: 'desc' } }),
      api.get(`/api/clients/${encodeURIComponent(clientId)}/status-page`).catch((requestError) => {
        if (requestError.response?.status === 404) return null;
        throw requestError;
      }),
    ]);
    const clientMonitors = (monitorResponse.data.data || [])
      .filter((monitor) => monitor.clientId === clientId);
    return {
      client: clientResponse.data.data,
      monitors: clientMonitors,
      incidents: (incidentResponse.data.data || [])
        .filter((incident) => clientMonitors.some((monitor) => monitor.id === incident.monitorId))
        .slice(0, 5),
      statusPage: statusPageResponse?.data.data || null,
    };
  }, [clientId]);

  const updateClientData = useCallback((data) => {
    setClient(data.client);
    setMonitors(data.monitors);
    setIncidents(data.incidents);
    setStatusPage(data.statusPage);
  }, []);

  const loadClient = useCallback(async (isRetry = false) => {
    if (isRetry) {
      setLoading(true);
      setError('');
    }
    try {
      updateClientData(await fetchClient());
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Could not load this client.'));
    } finally {
      setLoading(false);
    }
  }, [fetchClient, updateClientData]);

  useEffect(() => {
    let active = true;
    fetchClient()
      .then((data) => {
        if (active) updateClientData(data);
      })
      .catch((requestError) => {
        if (active) setError(getErrorMessage(requestError, 'Could not load this client.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchClient, updateClientData]);

  const addMonitor = (monitor) => {
    setMonitors((current) => [monitor, ...current]);
    setWizardOpen(false);
  };

  if (loading) return <p className="clients-loading" role="status">Loading client…</p>;
  if (error) {
    return (
      <section className="clients-page">
        <Link className="clients-back-link" to="/clients"><ArrowLeft size={16} /> Clients</Link>
        <div className="clients-error" role="alert">
          <span>{error}</span>
          <button type="button" className="btn btn-outline" onClick={() => loadClient(true)}>
            <RefreshCw size={14} aria-hidden="true" /> Retry
          </button>
        </div>
      </section>
    );
  }
  if (!client) return null;

  return (
    <section className="clients-page" aria-labelledby="client-detail-title">
      <Link className="clients-back-link" to="/clients"><ArrowLeft size={16} /> All clients</Link>
      <header className="clients-heading client-detail-heading">
        <div>
          <h1 id="client-detail-title">{client.name}</h1>
          <p>Monitors, incidents, and client links.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setWizardOpen(true)}>
          <Plus size={16} aria-hidden="true" />
          Add monitor
        </button>
      </header>

      <div className="client-links">
        {statusPage?.slug && statusPage.published && (
          <Link to={`/status/${encodeURIComponent(statusPage.slug)}`}>
            <ExternalLink size={15} aria-hidden="true" />
            Status page
          </Link>
        )}
        <Link to={`/reports?clientId=${encodeURIComponent(clientId)}`}>
          <ExternalLink size={15} aria-hidden="true" />
          Monthly report
        </Link>
        {statusPage?.slug && !statusPage.published && <span>Status page is not published yet.</span>}
        {!statusPage && <span>No status page set up yet.</span>}
      </div>

      <StatusPageSettings
        clientId={clientId}
        clientName={client.name}
        statusPage={statusPage}
        onSaved={setStatusPage}
      />
      <ClientMaintenance clientId={clientId} />

      <section className="client-detail-section" aria-labelledby="client-monitors-title">
        <div className="client-section-heading">
          <h2 id="client-monitors-title">Monitors</h2>
          <span>{monitors.length}</span>
        </div>
        {monitors.length ? (
          <ul className="client-monitor-list">
            {monitors.map((monitor) => (
              <li key={monitor.id}>
                <div>
                  <strong>{monitor.name}</strong>
                  <span>{monitor.url}</span>
                </div>
                <StatusBadge status={monitor.status} />
                <span className="client-ssl-days">SSL · {sslDaysLabel(monitor.certificateInfo?.daysRemaining ?? null)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="clients-empty compact">
            <p>No monitors yet. Add one to start checking this client’s website.</p>
            <button type="button" className="btn btn-primary" onClick={() => setWizardOpen(true)}>
              <Plus size={16} aria-hidden="true" /> Add monitor
            </button>
          </div>
        )}
      </section>

      <section className="client-detail-section" aria-labelledby="client-incidents-title">
        <div className="client-section-heading">
          <h2 id="client-incidents-title">Recent incidents</h2>
          <Link to="/incidents">View alerts</Link>
        </div>
        {incidents.length ? (
          <ul className="client-incident-list">
            {incidents.map((incident) => (
              <li key={incident.id}>
                <div>
                  <strong>{incident.failureHint || incident.cause || 'An issue was detected.'}</strong>
                  <span>{incident.monitor?.name || monitors.find((monitor) => monitor.id === incident.monitorId)?.name || 'Monitor'} · {new Date(incident.startedAt).toLocaleString()}</span>
                </div>
                <StatusBadge status={incident.status === 'OPEN' ? 'DOWN' : 'UP'} label={incident.status === 'OPEN' ? 'Open' : 'Resolved'} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="client-no-incidents">No recent incidents. Alerts will appear here if a monitor needs attention.</p>
        )}
      </section>

      {wizardOpen && (
        <MonitorWizard
          clientId={clientId}
          onClose={() => setWizardOpen(false)}
          onSaved={addMonitor}
        />
      )}
    </section>
  );
}

export default function Clients() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [addClientOpen, setAddClientOpen] = useState(false);
  const openWizard = Boolean(location.state?.openWizard);

  const handleClientCreated = (client) => {
    setAddClientOpen(false);
    navigate(`/clients/${encodeURIComponent(client.id)}`, { state: { openWizard: true } });
  };

  return (
    <>
      {id
        ? (
          <ClientDetail
            clientId={id}
            openWizard={openWizard}
          />
        )
        : <ClientList onAddClient={() => setAddClientOpen(true)} />}
      {addClientOpen && (
        <AddClientDialog
          onClose={() => setAddClientOpen(false)}
          onCreated={handleClientCreated}
        />
      )}
    </>
  );
}
