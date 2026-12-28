import { useEffect, useMemo, useState } from 'react';
import { Activity, Clock3, FileText, Gauge, ShieldCheck } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import api from '../lib/api';
import StatCard from '../components/ui/StatCard';
import ToggleSwitch from '../components/ui/ToggleSwitch';
import SandTimer from '../components/SandTimer';
import './MonthlyReports.css';

const DEFAULT_REPORT_TIMEZONE = 'Asia/Kolkata';

function errorMessage(error) {
  return error.response?.data?.error?.message || 'Unable to load monthly reports.';
}

function formatMonth(year, month) {
  return `${year}-${String(month).padStart(2, '0')}`;
}

function getCurrentMonthValue(date = new Date(), timezone = DEFAULT_REPORT_TIMEZONE) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}`;
}

export default function MonthlyReports() {
  const [searchParams] = useSearchParams();
  const [clients, setClients] = useState([]);
  const [clientId, setClientId] = useState(searchParams.get('clientId') || '');
  const [selectedMonth, setSelectedMonth] = useState(() => {
    const year = searchParams.get('year');
    const month = searchParams.get('month');
    return year && month ? formatMonth(year, month) : getCurrentMonthValue();
  });
  const [reportData, setReportData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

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

  const report = currentReportData?.report;
  const periodLabel = currentReportData
    ? new Intl.DateTimeFormat(undefined, {
      month: 'long',
      year: 'numeric',
      timeZone: currentReportData.period.timezone,
    }).format(new Date(currentReportData.period.from))
    : '';
  const isMonthToDate = Boolean(
    currentReportData && (
      currentReportData.period.isMonthToDate
      ?? (formatMonth(currentReportData.period.year, currentReportData.period.month)
        === getCurrentMonthValue(new Date(), currentReportData.period.timezone || DEFAULT_REPORT_TIMEZONE))
    ),
  );
  const fullPeriodLabel = isMonthToDate ? `${periodLabel} (month to date)` : periodLabel;
  const reportLoading = loading || Boolean(clientId && !currentReportData && !error);
  const hasNoChecks = report?.uptimePercentage === null;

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
        <div className="settings-section-body monthly-reports-controls">
          <div className="monthly-reports-selectors">
            <label className="monthly-reports-field">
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
            <label className="monthly-reports-field">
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
          </div>

          {currentReportData?.canManageReports && selectedClient && (
            <div className="monthly-reports-email-actions">
              <span className="monthly-reports-email-label">
                <span className="settings-row-label">Email reports</span>
                <span className="monthly-reports-coming-soon">Coming soon</span>
              </span>
              <ToggleSwitch
                checked={false}
                onChange={() => {}}
                disabled
                ariaLabel="Enable monthly client reports (Coming soon)"
              />
              <button
                type="button"
                className="btn btn-primary"
                disabled
              >
                <FileText size={14} />
                Send now (Coming soon)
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
      {reportLoading && <SandTimer label="Loading report" />}
      {!loading && !error && !clients.length && (
        <div className="empty-state">Create a client to view a monthly report.</div>
      )}

      {currentReportData && (
        <article className="settings-section-card" aria-label={`${fullPeriodLabel} client report`} style={{ marginTop: 'var(--space-4)' }}>
          <header className="settings-section-header">
            <div>
              <h2 className="card-title monthly-reports-period-meta">
                <span>{selectedClient?.name} — {periodLabel}</span>
                {isMonthToDate && (
                  <span className="monthly-reports-mtd-badge">Month to date</span>
                )}
              </h2>
              <p className="page-subtitle" style={{ marginBottom: 0 }}>
                Workspace: {currentReportData.workspaceName}
              </p>
            </div>
          </header>
          <div className="settings-section-body">
            <div className="monthly-reports-stats-grid">
              <StatCard
                label="Uptime"
                value={hasNoChecks ? 'No data' : `${report.uptimePercentage}%`}
                icon={Gauge}
                statusColor={hasNoChecks ? undefined : 'up'}
              />
              <StatCard
                label="Downtime"
                value={hasNoChecks ? 'No data' : `${report.downtimeMinutes} min`}
                icon={Clock3}
              />
              <StatCard
                label="Average latency"
                value={report.averageLatencyMs === null ? 'No data' : `${Math.round(report.averageLatencyMs)} ms`}
                icon={Activity}
              />
              <StatCard
                label="P95 latency"
                value={report.p95LatencyMs === null ? 'No data' : `${Math.round(report.p95LatencyMs)} ms`}
                icon={Activity}
              />
            </div>

            <section aria-labelledby="report-ssl-heading" style={{ marginBottom: 'var(--space-5)' }}>
              <h3 id="report-ssl-heading" className="settings-row-label">
                <ShieldCheck size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                SSL status
              </h3>
              {report.sslStatus.length ? (
                <ul className="monthly-reports-list">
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
                <ul className="monthly-reports-list">
                  {report.incidents.map((incident, index) => (
                    <li key={incident.id || `${incident.startedAt}-${index}`}>
                      {incident.monitorName && <strong>{incident.monitorName}: </strong>}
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
