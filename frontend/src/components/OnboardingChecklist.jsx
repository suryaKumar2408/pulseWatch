import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Circle, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import api from '../lib/api';

const DESTINATIONS = {
  'add-client': '/clients',
  'add-monitor': '/monitors',
  'connect-alert-channel': '/settings',
  'publish-status-page': '/clients',
  'preview-report': '/reports',
};

function getErrorMessage(error) {
  return error.response?.data?.error?.message || 'Unable to load your onboarding checklist.';
}

export default function OnboardingChecklist() {
  const [checklist, setChecklist] = useState(null);
  const [dismissed, setDismissed] = useState(false);
  const [error, setError] = useState('');

  const fetchChecklist = useCallback(async () => {
    const { data } = await api.get('/api/v1/onboarding');
    return data.data;
  }, []);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      fetchChecklist()
        .then((data) => {
          if (!active) return;
          setChecklist(data);
          setDismissed(
            localStorage.getItem(`pw_onboarding_dismissed:${data.workspaceId}`) === 'true',
          );
          setError('');
        })
        .catch((requestError) => {
          if (active) setError(getErrorMessage(requestError));
        });
    };

    refresh();
    window.addEventListener('pw:onboarding-updated', refresh);
    return () => {
      active = false;
      window.removeEventListener('pw:onboarding-updated', refresh);
    };
  }, [fetchChecklist]);

  const dismiss = () => {
    if (checklist?.workspaceId) {
      localStorage.setItem(`pw_onboarding_dismissed:${checklist.workspaceId}`, 'true');
    }
    setDismissed(true);
  };

  if (dismissed || (!checklist && !error)) return null;

  return (
    <section className="settings-section-card" aria-label="Getting started checklist">
      <header className="settings-section-header">
        <div>
          <h2 className="card-title">Getting started</h2>
          <p className="page-subtitle">A few steps to get your workspace ready.</p>
        </div>
        <button
          type="button"
          className="btn btn-outline"
          aria-label="Dismiss onboarding checklist"
          onClick={dismiss}
        >
          <X size={15} aria-hidden="true" />
          Dismiss
        </button>
      </header>
      <div className="settings-section-body">
        {error ? <p role="alert">{error}</p> : (
          <ol className="onboarding-checklist">
            {checklist.items.map((item) => {
              const Icon = item.completed ? CheckCircle2 : Circle;
              return (
                <li key={item.id} data-completed={String(item.completed)}>
                  <Icon size={18} aria-hidden="true" />
                  <Link to={DESTINATIONS[item.id]}>{item.label}</Link>
                  <span>{item.completed ? 'Complete' : 'Start'}</span>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </section>
  );
}
