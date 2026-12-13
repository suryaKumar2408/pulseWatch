import { useEffect, useMemo, useState } from 'react';
import { Activity, Clock3, FileText, Gauge, ShieldCheck } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import api from '../lib/api';
import { useToast } from '../hooks/useToast';
import StatCard from '../components/ui/StatCard';
import ToggleSwitch from '../components/ui/ToggleSwitch';

function errorMessage(error) {
  return error.response?.data?.error?.message || 'Unable to load monthly reports.';
}

function formatMonth(year, month) {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export default function MonthlyReports() {
  const [searchParams] = useSearchParams();
  const [clients, setClients] = useState([]);
  const [clientId, setClientId] = useState(searchParams.get('clientId') || '');
  const [selectedMonth, setSelectedMonth] = useState(() => {
    const year = searchParams.get('year');
    const month = searchParams.get('month');
    return year && month ? formatMonth(year, month) : '';
  });
  const [reportData, setReportData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { toast } = useToast();

  const selectedClient = useMemo(
    () => clients.find((client) => client.id === clientId) || null,
    [clients, clientId],
  );
  const reportMatchesMonth = !selectedMonth
    || (reportData && formatMonth(reportData.period.year, reportData.period.month) === selectedMonth);
  const currentReportData = reportData?.client.id === clientId && reportMatchesMonth
    ? reportData
    : null;

  useEffect(() => {
    let active = true;
    api.get('/api/clients')
      .then(({ data }) => {
        if (!active) return;
        const workspaceClients = data.data || [];
        setClients(workspaceClients);
        setClientId((current) => (
          workspaceClients.some((client) => client.id === current)
            ? current
            : workspaceClients[0]?.id || ''
        ));
      })
      .catch((requestError) => {
        if (active) setError(errorMessage(requestError));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!clientId) {
      return undefined;
    }

    let active = true;
    const [year, month] = selectedMonth ? selectedMonth.split('-') : [];
    const query = year ? `?year=${year}&month=${month}` : '';
    api.get(`/api/reports/clients/${encodeURIComponent(clientId)}${query}`)
      .then(({ data }) => {
        if (!active) return;
        setReportData(data.data);
        api.post('/api/v1/onboarding/report-previewed')
          .then(() => window.dispatchEvent(new Event('pw:onboarding-updated')))
          .catch((requestError) => {
            if (active) setError(errorMessage(requestError));
          });
        setClients((current) => current.map((client) => (
          client.id === data.data.client.id
            ? { ...client, monthlyReportsEnabled: data.data.client.monthlyReportsEnabled }
            : client
        )));
        if (!selectedMonth) {
          setSelectedMonth(formatMonth(data.data.period.year, data.data.period.month));
        }
      })
      .catch((requestError) => {
        if (active) {
          setReportData(null);
          setError(errorMessage(requestError));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [clientId, selectedMonth]);

  const updateEnabled = async (enabled) => {
    if (!selectedClient) return;
    setSaving(true);
    setError('');
    try {
      const { data } = await api.patch(
        `/api/reports/clients/${encodeURIComponent(selectedClient.id)}/settings`,
        { enabled },
      );
      setClients((current) => current.map((client) => (
        client.id === selectedClient.id
          ? { ...client, monthlyReportsEnabled: data.data.monthlyReportsEnabled }
          : client
      )));
      setReportData((current) => current && ({
        ...current,
        client: { ...current.client, monthlyReportsEnabled: data.data.monthlyReportsEnabled },
      }));
      toast.success(`Monthly reports ${enabled ? 'enabled' : 'disabled'}`);
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setSaving(false);
    }
  };

  const sendNow = async () => {
    if (!selectedClient) return;
    setSaving(true);
    setError('');
    try {
      const [year, month] = selectedMonth.split('-').map(Number);
      const { data } = await api.post(
        `/api/reports/clients/${encodeURIComponent(selectedClient.id)}/send`,
        { year, month },
      );
      if (data.data.sent) toast.success('Monthly report sent');
      else toast.info('This client report has already been claimed for the month');
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setSaving(false);
    }
  };

  const report = reportData?.report;
  const periodLabel = reportData
    ? new Intl.DateTimeFormat(undefined, {
      month: 'long',
      year: 'numeric',
      timeZone: reportData.period.timezone,
    }).format(new Date(reportData.period.from))
    : '';
  const reportLoading = loading || Boolean(clientId && !currentReportData && !error);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Monthly client reports</h1>
          <p className="page-subtitle">
            {currentReportData?.workspaceName || 'Availability and reliability for your workspace clients'}
          </p>
        </div>
      </div>

      <section className="settings-section-card" aria-label="Report selection and settings">
        <div className="settings-section-body" style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-4)', alignItems: 'end' }}>
          <label style={{ display: 'grid', gap: 6 }}>
            <span className="settings-row-label">Client</span>
            <select
              className="analytics-scope-select"
              aria-label="Client"
              value={clientId}
              onChange={(event) => {
                setLoading(true);
                setError('');
                setClientId(event.target.value);
              }}
              disabled={!clients.length}
            >
              {clients.length === 0 && <option value="">No clients</option>}
              {clients.map((client) => (
                <option key={client.id} value={client.id}>{client.name}</option>
              ))}
            </select>
          </label>
          <label style={{ display: 'grid', gap: 6 }}>
            <span className="settings-row-label">Report month</span>
            <input
              className="analytics-scope-select"
              aria-label="Report month"
              type="month"
              value={selectedMonth}
              onChange={(event) => {
                setLoading(true);
                setError('');
                setSelectedMonth(event.target.value);
              }}
            />
          </label>

          {currentReportData?.canManageReports && selectedClient && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', marginLeft: 'auto' }}>
              <span className="settings-row-label">Email reports</span>
              <ToggleSwitch
                checked={Boolean(selectedClient.monthlyReportsEnabled)}
                onChange={updateEnabled}
                disabled={saving}
                ariaLabel="Enable monthly client reports"
              />
              <button
                type="button"
                className="btn btn-primary"
                onClick={sendNow}
                disabled={saving || !selectedClient.monthlyReportsEnabled}
              >
                <FileText size={14} />
                Send now
              </button>
            </div>
          )}
        </div>
      </section>

      {error && (
        <div role="alert" className="error-banner" style={{ marginTop: 'var(--space-4)' }}>
          {error}
        </div>
      )}
      {reportLoading && <div role="status">Loading report…</div>}
      {!loading && !error && !clients.length && (
        <div className="empty-state">Create a client to view a monthly report.</div>
      )}

      {currentReportData && (
        <article className="settings-section-card" aria-label={`${periodLabel} client report`} style={{ marginTop: 'var(--space-4)' }}>
          <header className="settings-section-header">
            <div>
              <h2 className="card-title">{selectedClient?.name} — {periodLabel}</h2>
              <p className="page-subtitle" style={{ marginBottom: 0 }}>
                Workspace: {currentReportData.workspaceName}
              </p>
            </div>
          </header>
          <div className="settings-section-body">
            <div className="stats-grid" style={{ marginBottom: 'var(--space-5)' }}>
              <StatCard
                label="Uptime"
                value={report.uptimePercentage === null ? 'No data' : `${report.uptimePercentage}%`}
                icon={Gauge}
                statusColor={report.uptimePercentage === null ? undefined : 'up'}
              />
              <StatCard label="Downtime" value={`${report.downtimeMinutes} min`} icon={Clock3} />
              <StatCard
                label="Average latency"
                value={report.averageLatencyMs === null ? 'No data' : `${report.averageLatencyMs} ms`}
                icon={Activity}
              />
              <StatCard
                label="P95 latency"
                value={report.p95LatencyMs === null ? 'No data' : `${report.p95LatencyMs} ms`}
                icon={Activity}
              />
            </div>

            <section aria-labelledby="report-ssl-heading" style={{ marginBottom: 'var(--space-5)' }}>
              <h3 id="report-ssl-heading" className="settings-row-label">
                <ShieldCheck size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                SSL status
              </h3>
              {report.sslStatus.length ? (
                <ul>
                  {report.sslStatus.map((ssl) => (
                    <li key={ssl.monitorId}>
                      {ssl.monitorName}: {ssl.status}
                      {ssl.daysRemaining !== null ? ` (${ssl.daysRemaining} days remaining)` : ''}
                    </li>
                  ))}
                </ul>
              ) : <p>No monitored SSL certificates for this client.</p>}
            </section>

            <section aria-labelledby="report-incidents-heading">
              <h3 id="report-incidents-heading" className="settings-row-label">Incidents ({report.incidents.length})</h3>
              {report.incidents.length ? (
                <ul>
                  {report.incidents.map((incident, index) => (
                    <li key={incident.id || `${incident.startedAt}-${index}`}>
                      {incident.cause || 'Service outage'} — {new Date(incident.startedAt).toLocaleString()} to{' '}
                      {new Date(incident.resolvedAt).toLocaleString()} ({incident.downtimeMinutes} minutes)
                    </li>
                  ))}
                </ul>
              ) : <p>No incidents recorded for this period.</p>}
            </section>
          </div>
        </article>
      )}
    </div>
  );
}
