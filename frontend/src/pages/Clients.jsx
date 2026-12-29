import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Filter,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import api from '../lib/api';
import { oauthErrorMessage } from '../lib/oauthErrors';
import StatusBadge from '../components/ui/StatusBadge';
import ConfirmModal from '../components/ui/ConfirmModal';
import ToggleSwitch from '../components/ui/ToggleSwitch';
import AuthModal from '../components/AuthModal';
import MonitorModal from '../components/monitors/MonitorModal';
import SandTimer from '../components/SandTimer';
import { useRequireAuth } from '../hooks/useRequireAuth';
import { trackEvent } from '../utils/analytics.js';
import { getNearestSslExpiryDays, getSslDisplay } from '../utils/ssl.js';
import StatusPageSettings from './StatusPageSettings';
import ClientMaintenance from './ClientMaintenance';
import './Clients.css';
import './ClientDetail.css';

function getErrorMessage(error, fallback) {
  return error.response?.data?.error?.message || error.message || fallback;
}

function sslDaysLabel(days) {
  if (days === null || days === undefined) return 'Not checked';
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

function formatRelativeTime(dateString) {
  if (!dateString) return 'Never checked';
  const now = new Date();
  const past = new Date(dateString);
  const diffSec = Math.floor((now - past) / 1000);

  if (diffSec < 5) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}h ago`;
  return past.toLocaleDateString();
}

function formatDuration(incident) {
  if (incident.status === 'OPEN') return 'Ongoing';
  let seconds = incident.durationSeconds;
  if (seconds == null && incident.startedAt && incident.resolvedAt) {
    seconds = Math.max(0, Math.round((new Date(incident.resolvedAt) - new Date(incident.startedAt)) / 1000));
  }
  if (seconds == null || seconds < 0) return '—';
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  return remMinutes ? `${hours}h ${remMinutes}m` : `${hours}h`;
}

const CLIENT_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'status-page', label: 'Status page' },
  { id: 'maintenance', label: 'Maintenance' },
  { id: 'settings', label: 'Settings' },
];

const VALID_CLIENT_TABS = new Set(CLIENT_TABS.map((tab) => tab.id));

function incidentHint(incident) {
  const hint = incident.failureHint ?? incident.cause;
  if (hint && typeof hint === 'object') {
    return {
      summary: typeof hint.summary === 'string' && hint.summary ? hint.summary : 'An issue was detected.',
      firstSteps: typeof hint.firstSteps === 'string' ? hint.firstSteps : '',
    };
  }
  return { summary: typeof hint === 'string' && hint ? hint : 'An issue was detected.', firstSteps: '' };
}

const STATUS_RANK = { DOWN: 0, DEGRADED: 1, UNKNOWN: 2, UP: 3 };
const STATUS_TEXT = { UP: 'Up', DOWN: 'Down', DEGRADED: 'Degraded', UNKNOWN: 'Unknown' };

function normalizeStatus(status) {
  const value = String(status || 'UNKNOWN').toUpperCase();
  return STATUS_TEXT[value] ? value : 'UNKNOWN';
}

function sortClients(items) {
  return [...items].sort((a, b) => {
    const rank = STATUS_RANK[normalizeStatus(a.currentStatus)] - STATUS_RANK[normalizeStatus(b.currentStatus)];
    return rank || String(a.name).localeCompare(String(b.name));
  });
}

function summarizeClients(items) {
  const needAttention = items.filter((item) => ['DOWN', 'DEGRADED'].includes(normalizeStatus(item.currentStatus))).length;
  const openIncidents = items.reduce((total, item) => total + (item.openIncidents || 0), 0);
  const sslValues = items
    .map((item) => item.lowestSslDays)
    .filter((days) => days !== null && days !== undefined);
  return {
    needAttention,
    openIncidents,
    lowestSsl: sslValues.length ? Math.min(...sslValues) : null,
  };
}

function ClientCard({ client }) {
  const status = normalizeStatus(client.currentStatus);
  const totalMonitors = client.totalMonitors ?? 0;
  const downMonitors = client.downMonitors ?? 0;
  const hasIncidents = client.openIncidents > 0;
  const hasDown = downMonitors > 0;
  const sslSoon = client.lowestSslDays !== null && client.lowestSslDays !== undefined && client.lowestSslDays <= 14;

  return (
    <Link
      className={`dh-client-card dh-client-card--${status.toLowerCase()}`}
      to={`/clients/${encodeURIComponent(client.id)}`}
    >
      <span className="dh-client-card__top">
        <span
          className={`dh-client-pill dh-client-pill--${status.toLowerCase()}`}
          aria-label={`Status: ${client.currentStatus || 'UNKNOWN'}`}
        >
          <span className="dh-client-pill__dot" aria-hidden="true" />
          <span>{STATUS_TEXT[status]}</span>
        </span>
        <ArrowUpRight className="dh-client-card__arrow" size={18} strokeWidth={1.5} aria-hidden="true" />
      </span>
      <h2>{client.name}</h2>
      <span className="dh-client-card__stats">
        <span className={`dh-client-stat${hasDown ? ' is-alert' : ''}`}>
          <Activity size={16} strokeWidth={1.5} aria-hidden="true" />
          <span>{totalMonitors} {totalMonitors === 1 ? 'monitor' : 'monitors'}</span>
          <strong className={hasDown ? 'is-alert' : undefined}>
            {downMonitors} down
          </strong>
        </span>
        <span className={`dh-client-stat${hasIncidents ? ' is-alert' : ''}`}>
          <AlertTriangle size={16} strokeWidth={1.5} aria-hidden="true" />
          <span>{client.openIncidents} {client.openIncidents === 1 ? 'open incident' : 'open incidents'}</span>
        </span>
        <span className={`dh-client-stat${sslSoon ? ' is-warn' : ''}`}>
          <ShieldCheck size={16} strokeWidth={1.5} aria-hidden="true" />
          <span className="dh-client-stat__label">SSL certificate</span>
          <strong>{sslDaysLabel(client.lowestSslDays)}</strong>
        </span>
      </span>
    </Link>
  );
}

function ClientList({ onAddClient, authLoading, isAuthenticated }) {
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchParams, setSearchParams] = useSearchParams();
  const oauthError = oauthErrorMessage(searchParams.get('oauth_error'));

  const dismissOauthError = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('oauth_error');
    setSearchParams(next, { replace: true });
  };

  const fetchClients = useCallback(async () => {
    const { data } = await api.get('/api/clients');
    return data.data || [];
  }, []);

  const loadClients = useCallback(async (isRetry = false) => {
    if (!isAuthenticated) return;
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
  }, [fetchClients, isAuthenticated]);

  useEffect(() => {
    if (authLoading || !isAuthenticated) return undefined;
    let active = true;
    fetchClients()
      .then((items) => {
        if (active) {
          setError('');
          setClients(items);
        }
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
  }, [authLoading, isAuthenticated, fetchClients]);

  const visibleClients = isAuthenticated ? clients : [];
  const visibleError = isAuthenticated ? error : '';
  const visibleLoading = authLoading || (isAuthenticated && loading);
  if (visibleLoading) return <SandTimer label="Loading clients" />;
  const summary = summarizeClients(visibleClients);
  const sortedClients = sortClients(visibleClients);

  return (
    <section className="clients-page dh-clients" aria-labelledby="clients-title">
      <header className="dh-clients-heading dh-clients-fade">
        <div>
          <h1 id="clients-title" className="dh-clients-title">Clients</h1>
          <p className="dh-clients-summary">
            {visibleClients.length === 0
              ? 'Keep an eye on every client website and service.'
              : summary.needAttention === 0
                ? `${visibleClients.length} ${visibleClients.length === 1 ? 'client' : 'clients'} monitored. All responding.`
                : `${summary.needAttention} ${summary.needAttention === 1 ? 'client needs' : 'clients need'} attention.`}
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={onAddClient} disabled={authLoading}>
          <Plus size={16} aria-hidden="true" />
          Add client
        </button>
      </header>

      {oauthError && (
        <div className="clients-error" role="alert">
          <span>{oauthError}</span>
          <button type="button" className="btn btn-outline" onClick={dismissOauthError}>
            Dismiss
          </button>
        </div>
      )}

      {visibleError && (
        <div className="clients-error" role="alert">
          <span>{visibleError}</span>
          <button type="button" className="btn btn-outline" onClick={() => loadClients(true)}>
            <RefreshCw size={14} aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {visibleClients.length === 0 && !visibleError ? (
        <div className="clients-empty">
          <h2>Add your first client</h2>
          <p>Add your first client to start monitoring.</p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              trackEvent('cta_click', { location: 'clients_empty' });
              onAddClient();
            }}
            disabled={authLoading}
          >
            <Plus size={16} aria-hidden="true" />
            Add your first client
          </button>
        </div>
      ) : visibleClients.length > 0 ? (
        <div className="dh-clients-fade">
          <dl className="dh-clients-figures" aria-label="Summary">
            <div className="dh-clients-figure">
              <dt className="dh-clients-figure__label">Clients</dt>
              <dd className="dh-clients-figure__value">{visibleClients.length}</dd>
            </div>
            <div className="dh-clients-figure">
              <dt className="dh-clients-figure__label">Open incidents in total</dt>
              <dd className="dh-clients-figure__value">{summary.openIncidents}</dd>
            </div>
            <div className="dh-clients-figure">
              <dt className="dh-clients-figure__label">Days until the first SSL expiry</dt>
              <dd className="dh-clients-figure__value">{summary.lowestSsl === null ? '—' : summary.lowestSsl}</dd>
            </div>
          </dl>
          <div className="dh-clients-grid">
            {sortedClients.map((client) => (
              <ClientCard key={client.id} client={client} />
            ))}
          </div>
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
      trackEvent('client_created');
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

function ClientDetail({ clientId, openWizard, authLoading, requireAuth }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get('tab');
  const activeTab = VALID_CLIENT_TABS.has(rawTab) ? rawTab : 'overview';

  const selectTab = useCallback((tabId) => {
    const next = new URLSearchParams(searchParams);
    next.set('tab', tabId);
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const [client, setClient] = useState(null);
  const [monitors, setMonitors] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const [statusPage, setStatusPage] = useState(null);
  const [statusPageVersion, setStatusPageVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [monitorError, setMonitorError] = useState('');

  // Expanded resolved incident IDs (open incidents always show First step)
  const [expandedIncidentIds, setExpandedIncidentIds] = useState(new Set());

  const toggleIncidentExpanded = (incidentId) => {
    setExpandedIncidentIds((prev) => {
      const next = new Set(prev);
      if (next.has(incidentId)) next.delete(incidentId);
      else next.add(incidentId);
      return next;
    });
  };

  // Search & status filter (no enabled filter)
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Create / Edit monitor modal
  const [monitorModalOpen, setMonitorModalOpen] = useState(openWizard);
  const [editingMonitor, setEditingMonitor] = useState(null);

  // Monitor delete modal
  const [monitorToDelete, setMonitorToDelete] = useState(null);
  const [isDeletingMonitor, setIsDeletingMonitor] = useState(false);

  // Track which monitor IDs are currently toggling enabled state
  const [togglingIds, setTogglingIds] = useState(new Set());

  // Delete client modal
  const navigate = useNavigate();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const fetchClient = useCallback(async () => {
    const [clientResponse, monitorResponse, incidentResponse, statusPageResponse] = await Promise.all([
      api.get(`/api/clients/${encodeURIComponent(clientId)}`),
      api.get('/api/v1/monitors', { params: { limit: 100, clientId } }),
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
    setStatusPageVersion((version) => version + 1);
  }, []);

  const loadClient = useCallback(async ({ showSpinner = false } = {}) => {
    if (showSpinner) {
      setLoading(true);
    } else {
      setIsRefreshing(true);
    }
    setError('');
    setMonitorError('');
    try {
      updateClientData(await fetchClient());
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Could not load this client.'));
    } finally {
      setLoading(false);
      setIsRefreshing(false);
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

  const handleAddMonitorClick = () => {
    requireAuth(() => {
      setEditingMonitor(null);
      setMonitorModalOpen(true);
    });
  };

  const handleEditMonitorClick = (monitor) => {
    setEditingMonitor(monitor);
    setMonitorModalOpen(true);
  };

  const handleSaveMonitor = (savedMonitor, isEditing) => {
    if (isEditing) {
      setMonitors((current) => current.map((m) => (m.id === savedMonitor.id ? savedMonitor : m)));
    } else {
      setMonitors((current) => [savedMonitor, ...current]);
    }
    setMonitorError('');
  };

  const handleToggleEnabled = async (monitor, nextEnabled) => {
    if (togglingIds.has(monitor.id)) return;
    setMonitorError('');
    setTogglingIds((prev) => new Set(prev).add(monitor.id));
    setMonitors((current) => current.map((m) => (m.id === monitor.id ? { ...m, enabled: nextEnabled } : m)));

    try {
      const response = await api.patch(`/api/v1/monitors/${encodeURIComponent(monitor.id)}`, {
        enabled: nextEnabled,
      });
      const updated = response.data?.data;
      if (updated) {
        setMonitors((current) => current.map((m) => (m.id === monitor.id ? updated : m)));
      }
    } catch (requestError) {
      setMonitors((current) => current.map((m) => (m.id === monitor.id ? { ...m, enabled: !nextEnabled } : m)));
      setMonitorError(getErrorMessage(requestError, 'Could not update monitor state.'));
    } finally {
      setTogglingIds((prev) => {
        const next = new Set(prev);
        next.delete(monitor.id);
        return next;
      });
    }
  };

  const handleConfirmDeleteMonitor = async () => {
    if (!monitorToDelete) return;
    setIsDeletingMonitor(true);
    setMonitorError('');
    try {
      await api.delete(`/api/v1/monitors/${encodeURIComponent(monitorToDelete.id)}`);
      setMonitors((current) => current.filter((m) => m.id !== monitorToDelete.id));
      setIncidents((current) => current.filter((inc) => inc.monitorId !== monitorToDelete.id));
      setMonitorToDelete(null);
    } catch (requestError) {
      setMonitorError(getErrorMessage(requestError, 'Could not delete monitor.'));
      setMonitorToDelete(null);
    } finally {
      setIsDeletingMonitor(false);
    }
  };

  const filteredMonitors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return monitors.filter((monitor) => {
      if (statusFilter !== 'ALL' && monitor.status !== statusFilter) return false;
      if (q) {
        const matchesName = monitor.name?.toLowerCase().includes(q);
        const matchesUrl = monitor.url?.toLowerCase().includes(q);
        if (!matchesName && !matchesUrl) return false;
      }
      return true;
    });
  }, [monitors, searchQuery, statusFilter]);

  if (loading) return <SandTimer label="Loading client" />;
  if (error) {
    return (
      <section className="clients-page">
        <Link className="clients-back-link" to="/clients"><ArrowLeft size={16} /> Clients</Link>
        <div className="clients-error" role="alert">
          <span>{error}</span>
          <button type="button" className="btn btn-outline" onClick={() => loadClient({ showSpinner: true })}>
            <RefreshCw size={14} aria-hidden="true" /> Retry
          </button>
        </div>
      </section>
    );
  }
  if (!client) return null;

  const handleDeleteClient = async () => {
    setDeleting(true);
    setDeleteError('');
    try {
      await api.delete(`/api/clients/${encodeURIComponent(clientId)}`, { params: { deleteMonitors: true } });
      navigate('/clients', { replace: true });
    } catch (requestError) {
      setDeleteError(requestError.response?.data?.error?.message || 'We could not delete this client. Try again.');
      setDeleting(false);
      setDeleteOpen(false);
    }
  };

  const downMonitorCount = monitors.filter((monitor) => monitor.status === 'DOWN').length;
  const openIncidentCount = incidents.filter((incident) => incident.status === 'OPEN').length;
  const lowestMonitorSsl = getNearestSslExpiryDays(monitors);

  const statusPageTabUrl = `/clients/${encodeURIComponent(clientId)}?tab=status-page`;

  return (
    <section className="clients-page dh-client-detail" aria-labelledby="client-detail-title">
      <Link className="clients-back-link" to="/clients"><ArrowLeft size={16} /> All clients</Link>

      <header className="clients-heading client-detail-heading">
        <div className="client-detail-heading__info">
          <h1 id="client-detail-title">{client.name}</h1>
          <div className="client-status-note">
            {statusPage?.slug && statusPage.published && (
              <Link to={`/status/${encodeURIComponent(statusPage.slug)}`} className="client-status-note__link">
                <ExternalLink size={14} aria-hidden="true" />
                View status page
              </Link>
            )}
            {statusPage?.slug && !statusPage.published && (
              <Link
                to={statusPageTabUrl}
                className="client-status-note__link"
                onClick={(event) => {
                  event.preventDefault();
                  selectTab('status-page');
                }}
              >
                Status page is not published yet.
              </Link>
            )}
            {!statusPage && (
              <Link
                to={statusPageTabUrl}
                className="client-status-note__link"
                onClick={(event) => {
                  event.preventDefault();
                  selectTab('status-page');
                }}
              >
                No status page set up yet.
              </Link>
            )}
          </div>
        </div>
        <div className="client-detail-actions">
          <Link
            to={`/reports?clientId=${encodeURIComponent(clientId)}`}
            className="btn btn-outline"
          >
            <ExternalLink size={15} aria-hidden="true" />
            Monthly report
          </Link>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => loadClient()}
            disabled={isRefreshing}
          >
            <RefreshCw size={15} className={isRefreshing ? 'spin' : undefined} aria-hidden="true" />
            {isRefreshing ? 'Refreshing…' : 'Refresh'}
          </button>
          <button type="button" className="btn btn-primary" onClick={handleAddMonitorClick} disabled={authLoading}>
            <Plus size={16} aria-hidden="true" />
            Add monitor
          </button>
        </div>
      </header>

      <div className="client-tabs" role="tablist" aria-label="Client sections">
        {CLIENT_TABS.map((tab) => {
          const isSelected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              id={`client-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={`client-panel-${tab.id}`}
              className={`client-tab-btn${isSelected ? ' is-active' : ''}`}
              onClick={() => selectTab(tab.id)}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeTab === 'overview' && (
        <div
          id="client-panel-overview"
          role="tabpanel"
          aria-labelledby="client-tab-overview"
          className="client-tab-panel"
        >
          <dl className="dh-clients-figures dh-detail-figures" aria-label="Summary">
            <div className="dh-clients-figure">
              <dt className="dh-clients-figure__label">Monitors</dt>
              <dd className="dh-clients-figure__value">{monitors.length}</dd>
            </div>
            <div className="dh-clients-figure">
              <dt className="dh-clients-figure__label">Down</dt>
              <dd className={`dh-clients-figure__value${downMonitorCount > 0 ? ' is-alert' : ''}`}>{downMonitorCount}</dd>
            </div>
            <div className="dh-clients-figure">
              <dt className="dh-clients-figure__label">Open incidents</dt>
              <dd className={`dh-clients-figure__value${openIncidentCount > 0 ? ' is-alert' : ''}`}>{openIncidentCount}</dd>
            </div>
            <div className="dh-clients-figure">
              <dt className="dh-clients-figure__label">Days until the first SSL expiry</dt>
              <dd className="dh-clients-figure__value">{lowestMonitorSsl === null ? '—' : lowestMonitorSsl}</dd>
            </div>
          </dl>

          <section className="client-detail-section" aria-labelledby="client-monitors-title">
            <div className="client-monitors-toolbar">
              <div className="client-monitors-toolbar__heading">
                <h2 id="client-monitors-title">Monitors</h2>
                <span className="client-section-count">{monitors.length}</span>
              </div>

              {monitors.length > 0 && (
                <div className="client-monitors-toolbar__controls">
                  <div className="input-group client-monitors-search">
                    <span className="input-group-icon">
                      <Search size={15} aria-hidden="true" />
                    </span>
                    <input
                      type="text"
                      className="form-input"
                      aria-label="Search monitors"
                      placeholder="Search by name or URL..."
                      value={searchQuery}
                      onChange={(event) => setSearchQuery(event.target.value)}
                    />
                  </div>

                  <div className="client-monitors-filter">
                    <Filter size={14} aria-hidden="true" />
                    <select
                      className="form-select"
                      aria-label="Filter by status"
                      value={statusFilter}
                      onChange={(event) => setStatusFilter(event.target.value)}
                    >
                      <option value="ALL">All Statuses</option>
                      <option value="UP">UP Only</option>
                      <option value="DEGRADED">DEGRADED Only</option>
                      <option value="DOWN">DOWN Only</option>
                      <option value="UNKNOWN">UNKNOWN Only</option>
                    </select>
                  </div>
                </div>
              )}
            </div>

            {monitorError && (
              <div className="clients-error" role="alert">
                <span>{monitorError}</span>
                <button type="button" className="btn btn-outline" onClick={() => setMonitorError('')}>
                  Dismiss
                </button>
              </div>
            )}

            {monitors.length === 0 ? (
              <div className="clients-empty compact">
                <p>No monitors yet. Add one to start checking this client’s website.</p>
                <button type="button" className="btn btn-primary" onClick={handleAddMonitorClick} disabled={authLoading}>
                  <Plus size={16} aria-hidden="true" /> Add monitor
                </button>
              </div>
            ) : filteredMonitors.length === 0 ? (
              <div className="clients-empty compact">
                <p>No monitors match your search or status filter.</p>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => {
                    setSearchQuery('');
                    setStatusFilter('ALL');
                  }}
                >
                  Clear filters
                </button>
              </div>
            ) : (
              <ul className="client-monitor-list">
                {filteredMonitors.map((monitor) => {
                  const methodLower = (monitor.method || 'get').toLowerCase();
                  const isToggling = togglingIds.has(monitor.id);
                  const detailPath = `/clients/${encodeURIComponent(clientId)}/monitors/${encodeURIComponent(monitor.id)}`;
                  const ssl = getSslDisplay(monitor);
                  const sslClass = ssl.tone === 'danger'
                    ? ' is-danger'
                    : ssl.tone === 'warn'
                      ? ' is-warn'
                      : '';

                  return (
                    <li key={monitor.id} data-status={String(monitor.status || 'unknown').toLowerCase()}>
                      <div className="client-monitor-row__main">
                        <div className="client-monitor-row__title">
                          <span className={`badge-method badge-method-${methodLower}`}>
                            {monitor.method || 'GET'}
                          </span>
                          <Link to={detailPath} className="client-monitor-link">
                            <strong>{monitor.name}</strong>
                          </Link>
                        </div>
                        <a
                          href={monitor.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="client-monitor-url"
                        >
                          <span>{monitor.url}</span>
                          <ExternalLink size={12} aria-hidden="true" />
                        </a>
                        <div className="client-monitor-meta">
                          {monitor.intervalSeconds != null && (
                            <span>Every {monitor.intervalSeconds}s</span>
                          )}
                          {monitor.timeoutSeconds != null && (
                            <span>{monitor.timeoutSeconds}s timeout</span>
                          )}
                          {monitor.lastCheckedAt && (
                            <span>{formatRelativeTime(monitor.lastCheckedAt)}</span>
                          )}
                          {monitor.lastResponseTimeMs != null && (
                            <span>{monitor.lastResponseTimeMs} ms</span>
                          )}
                        </div>
                      </div>

                      <div className="client-monitor-row__status">
                        <StatusBadge status={monitor.status} />
                        {ssl.status !== 'NOT_APPLICABLE' && (
                          <span className={`client-ssl-days${sslClass}`} title={ssl.detailText}>
                            {ssl.cardText}
                          </span>
                        )}
                      </div>

                      <div className="client-monitor-row__actions">
                        <div className="client-monitor-toggle">
                          <ToggleSwitch
                            checked={monitor.enabled !== false}
                            onChange={(nextChecked) => handleToggleEnabled(monitor, nextChecked)}
                            disabled={isToggling}
                            ariaLabel={`Toggle ${monitor.name}`}
                          />
                          {isToggling && <Loader2 size={14} className="spin" aria-hidden="true" />}
                        </div>

                        <button
                          type="button"
                          className="icon-action-btn"
                          onClick={() => handleEditMonitorClick(monitor)}
                          title="Edit monitor"
                          aria-label={`Edit ${monitor.name}`}
                        >
                          <Pencil size={15} aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          className="icon-action-btn btn-danger"
                          onClick={() => setMonitorToDelete(monitor)}
                          title="Delete monitor"
                          aria-label={`Delete ${monitor.name}`}
                        >
                          <Trash2 size={15} aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="client-detail-section" aria-labelledby="client-incidents-title">
            <div className="client-section-heading">
              <h2 id="client-incidents-title">Recent incidents</h2>
              <Link to="/incidents">View alerts</Link>
            </div>
            {incidents.length ? (
              <ul className="client-incident-list">
                {incidents.map((incident) => {
                  const hint = incidentHint(incident);
                  const isOpen = incident.status === 'OPEN';
                  const isExpanded = expandedIncidentIds.has(incident.id);
                  const canExpand = !isOpen && Boolean(hint.firstSteps);
                  const showFirstStep = Boolean(hint.firstSteps) && (isOpen || isExpanded);
                  const monitorName = incident.monitor?.name
                    || monitors.find((monitor) => monitor.id === incident.monitorId)?.name
                    || 'Monitor';

                  return (
                    <li key={incident.id} data-status={isOpen ? 'down' : 'up'}>
                      <div className="client-incident-row">
                        <div className="client-incident-row__monitor">
                          {canExpand && (
                            <button
                              type="button"
                              className="client-incident-expand"
                              onClick={() => toggleIncidentExpanded(incident.id)}
                              aria-expanded={isExpanded}
                              aria-label={`${isExpanded ? 'Collapse' : 'Expand'} incident for ${monitorName}`}
                            >
                              {isExpanded
                                ? <ChevronDown size={14} aria-hidden="true" />
                                : <ChevronRight size={14} aria-hidden="true" />}
                            </button>
                          )}
                          <strong>{monitorName}</strong>
                        </div>
                        <span className="client-incident-row__cause">{hint.summary}</span>
                        <span className="client-incident-row__time">
                          {new Date(incident.startedAt).toLocaleString()}
                        </span>
                        <span className="client-incident-row__duration">
                          {formatDuration(incident)}
                        </span>
                        <div className="client-incident-row__status">
                          <StatusBadge status={isOpen ? 'DOWN' : 'UP'} label={isOpen ? 'Open' : 'Resolved'} />
                        </div>
                      </div>
                      {showFirstStep && (
                        <p className="client-incident-step">First step: {hint.firstSteps}</p>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="client-no-incidents">No recent incidents. Alerts will appear here if a monitor needs attention.</p>
            )}
          </section>
        </div>
      )}

      {activeTab === 'status-page' && (
        <div
          id="client-panel-status-page"
          role="tabpanel"
          aria-labelledby="client-tab-status-page"
          className="client-tab-panel"
        >
          <StatusPageSettings
            key={`${clientId}:${statusPageVersion}`}
            clientId={clientId}
            clientName={client.name}
            statusPage={statusPage}
            onSaved={setStatusPage}
          />
        </div>
      )}

      {activeTab === 'maintenance' && (
        <div
          id="client-panel-maintenance"
          role="tabpanel"
          aria-labelledby="client-tab-maintenance"
          className="client-tab-panel"
        >
          <ClientMaintenance clientId={clientId} />
        </div>
      )}

      {activeTab === 'settings' && (
        <div
          id="client-panel-settings"
          role="tabpanel"
          aria-labelledby="client-tab-settings"
          className="client-tab-panel"
        >
          <section className="client-detail-section client-danger-zone" aria-labelledby="client-danger-title">
            <div className="client-section-heading">
              <h2 id="client-danger-title">Delete client</h2>
            </div>
            <div className="client-danger-card">
              <p>
                Deleting {client.name} also deletes its {monitors.length === 1 ? '1 monitor' : `${monitors.length} monitors`},
                their incident history, the status page and maintenance windows. This cannot be undone.
              </p>
              {deleteError && <p className="client-danger-error" role="alert">{deleteError}</p>}
              <button type="button" className="btn btn-danger" onClick={() => setDeleteOpen(true)}>
                Delete client
              </button>
            </div>
          </section>
        </div>
      )}

      <ConfirmModal
        isOpen={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={handleDeleteClient}
        title={`Delete ${client.name}?`}
        message={`This permanently deletes ${client.name} with ${monitors.length === 1 ? '1 monitor' : `${monitors.length} monitors`}, their incident history, the status page and maintenance windows.`}
        confirmText="Delete client"
        confirmVariant="danger"
        isLoading={deleting}
      />

      <ConfirmModal
        isOpen={Boolean(monitorToDelete)}
        onClose={() => {
          if (!isDeletingMonitor) setMonitorToDelete(null);
        }}
        onConfirm={handleConfirmDeleteMonitor}
        title="Delete Monitor"
        message={
          monitorToDelete
            ? `Are you sure you want to permanently delete "${monitorToDelete.name}" (${monitorToDelete.url})? All associated health check history will be permanently deleted. This action cannot be undone.`
            : 'Are you sure you want to proceed?'
        }
        confirmText="Delete Monitor"
        confirmVariant="danger"
        isLoading={isDeletingMonitor}
      />

      {monitorModalOpen && (
        <MonitorModal
          key={editingMonitor ? editingMonitor.id : 'create'}
          isOpen={monitorModalOpen}
          onClose={() => {
            setMonitorModalOpen(false);
            setEditingMonitor(null);
          }}
          onSuccess={handleSaveMonitor}
          clientId={clientId}
          initialMonitor={editingMonitor}
        />
      )}
    </section>
  );
}

export default function Clients() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const {
    authLoading,
    isAuthenticated,
    authModalOpen,
    closeAuthModal,
    requireAuth,
  } = useRequireAuth();
  const [addClientOpen, setAddClientOpen] = useState(false);
  const openWizard = Boolean(location.state?.openWizard);

  const handleClientCreated = (client) => {
    setAddClientOpen(false);
    navigate(`/clients/${encodeURIComponent(client.id)}`, { state: { openWizard: true } });
  };

  const handleAddClientClick = () => {
    requireAuth(() => setAddClientOpen(true));
  };

  return (
    <>
      {id
        ? (
          <ClientDetail
            clientId={id}
            openWizard={openWizard}
            authLoading={authLoading}
            requireAuth={requireAuth}
          />
        )
        : (
          <ClientList
            onAddClient={handleAddClientClick}
            authLoading={authLoading}
            isAuthenticated={isAuthenticated}
          />
        )}
      {addClientOpen && (
        <AddClientDialog
          onClose={() => setAddClientOpen(false)}
          onCreated={handleClientCreated}
        />
      )}
      <AuthModal
        isOpen={authModalOpen}
        onClose={closeAuthModal}
      />
    </>
  );
}
