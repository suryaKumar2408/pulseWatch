import { useState } from 'react';
import { LogOut } from 'lucide-react';
import { BRAND } from '../config/brand.js';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import ConfirmModal from '../components/ui/ConfirmModal';
import NotificationChannels from './NotificationChannels';
import './Settings.css';

const APP_VERSION = '1.0.0';

function readPreferences() {
  return {
    interval: localStorage.getItem('pw_pref_interval') || '60',
    timeout: localStorage.getItem('pw_pref_timeout') || '10',
    live: localStorage.getItem('pw_pref_live') !== 'false',
  };
}

export default function Settings() {
  const { user, logout } = useAuth();
  const { toast } = useToast();

  const [logoutModalOpen, setLogoutModalOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  // Monitoring defaults are stored locally in the browser.
  const [savedPreferences, setSavedPreferences] = useState(readPreferences);
  const [defaultInterval, setDefaultInterval] = useState(savedPreferences.interval);
  const [defaultTimeout, setDefaultTimeout] = useState(savedPreferences.timeout);
  const [autoRefresh, setAutoRefresh] = useState(savedPreferences.live);

  const hasChanges =
    defaultInterval !== savedPreferences.interval ||
    defaultTimeout !== savedPreferences.timeout ||
    autoRefresh !== savedPreferences.live;

  const handleSavePreferences = () => {
    localStorage.setItem('pw_pref_interval', defaultInterval);
    localStorage.setItem('pw_pref_timeout', defaultTimeout);
    localStorage.setItem('pw_pref_live', String(autoRefresh));
    setSavedPreferences({ interval: defaultInterval, timeout: defaultTimeout, live: autoRefresh });
    toast.success('Monitoring defaults saved.');
  };

  const handleConfirmLogout = async () => {
    setIsLoggingOut(true);
    try {
      await logout();
      toast.info(`Signed out of ${BRAND.name}.`);
    } catch {
      // The local session is cleared even if the network request fails.
    } finally {
      setIsLoggingOut(false);
      setLogoutModalOpen(false);
    }
  };

  const monitoringDefaults = (
    <section className="settings-section-card" aria-labelledby="monitoring-defaults-title">
      <div className="settings-section-header">
        <h2 id="monitoring-defaults-title" className="settings-card-title">Monitoring defaults</h2>
        <button
          type="button"
          className="btn btn-primary"
          onClick={handleSavePreferences}
          disabled={!hasChanges}
        >
          Save defaults
        </button>
      </div>

      <div className="settings-section-body">
        <div className="settings-row">
          <div>
            <label className="settings-row-label" htmlFor="settings-check-frequency">Check frequency</label>
            <div className="settings-row-desc">How often a new monitor is checked by default.</div>
          </div>
          <select
            id="settings-check-frequency"
            className="analytics-scope-select"
            value={defaultInterval}
            onChange={(event) => setDefaultInterval(event.target.value)}
          >
            <option value="30">Every 30 seconds</option>
            <option value="60">Every minute</option>
            <option value="300">Every 5 minutes</option>
            <option value="900">Every 15 minutes</option>
          </select>
        </div>

        <div className="settings-row">
          <div>
            <label className="settings-row-label" htmlFor="settings-request-timeout">Request timeout</label>
            <div className="settings-row-desc">How long to wait for a response before a check counts as failed.</div>
          </div>
          <select
            id="settings-request-timeout"
            className="analytics-scope-select"
            value={defaultTimeout}
            onChange={(event) => setDefaultTimeout(event.target.value)}
          >
            <option value="5">5 seconds</option>
            <option value="10">10 seconds</option>
            <option value="15">15 seconds</option>
            <option value="30">30 seconds</option>
          </select>
        </div>

        <div className="settings-row">
          <div>
            <span className="settings-row-label" id="settings-auto-refresh-label">Auto-refresh dashboard</span>
            <div className="settings-row-desc">Refresh live data every 15 seconds on the Clients and Analytics pages.</div>
          </div>
          <button
            type="button"
            className={`period-btn ${autoRefresh ? 'active' : ''}`}
            aria-labelledby="settings-auto-refresh-label"
            aria-pressed={autoRefresh}
            onClick={() => setAutoRefresh((value) => !value)}
          >
            {autoRefresh ? 'On' : 'Off'}
          </button>
        </div>
      </div>
    </section>
  );

  return (
    <div className="settings-container">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-subtitle">Manage your account, alert channels, and monitoring defaults.</p>
        </div>
      </div>

      <NotificationChannels variant="cards" between={monitoringDefaults} />

      <section className="settings-section-card" aria-labelledby="account-profile-title">
        <div className="settings-section-header">
          <h2 id="account-profile-title" className="settings-card-title">Account &amp; profile</h2>
        </div>

        <div className="settings-section-body">
          <div className="settings-row">
            <div className="settings-row-label">Email</div>
            <span className="settings-value-mono">{user?.email || 'user@downhint.live'}</span>
          </div>

          <div className="settings-row">
            <div className="settings-row-label">Role</div>
            <span className="tag">Account administrator</span>
          </div>

          <div className="settings-account-actions">
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => setLogoutModalOpen(true)}
            >
              <LogOut size={14} aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </section>

      <p className="settings-version">{BRAND.name} v{APP_VERSION}</p>

      <ConfirmModal
        isOpen={logoutModalOpen}
        onClose={() => setLogoutModalOpen(false)}
        onConfirm={handleConfirmLogout}
        title={`Sign out of ${BRAND.name}`}
        // AUTH_PAGES_DISABLED: logout returns user to the app home page
        message="Are you sure you want to sign out? You will be returned to the home screen."
        confirmText="Sign out"
        confirmVariant="danger"
        isLoading={isLoggingOut}
      />
    </div>
  );
}
