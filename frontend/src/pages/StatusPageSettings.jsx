import { useRef, useState } from 'react';
import api from '../lib/api';
import './StatusPageSettings.css';

const RESERVED_SLUGS = new Set([
  'admin', 'api', 'assets', 'dashboard', 'health', 'help', 'login', 'privacy',
  'public', 'register', 'settings', 'status', 'support', 'terms', 'www',
]);

function defaultSlug(clientName) {
  const base = clientName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${base.slice(0, 33) || 'client'}-status`;
}

function validateSlug(slug) {
  if (slug.length < 3 || slug.length > 40 || !/^[a-z0-9-]+$/.test(slug)) {
    return 'Use 3–40 lowercase letters, numbers, or hyphens.';
  }
  if (RESERVED_SLUGS.has(slug)) return 'This slug is reserved.';
  return '';
}

function errorMessage(error) {
  return error.response?.data?.error?.message || error.message || 'Could not save status page settings.';
}

export default function StatusPageSettings({ clientId, clientName, statusPage, onSaved }) {
  const [savedPage, setSavedPage] = useState(statusPage);
  const [slug, setSlug] = useState(statusPage?.slug || defaultSlug(clientName));
  const [title, setTitle] = useState(statusPage?.title || `${clientName} status`);
  const [accentColor, setAccentColor] = useState(statusPage?.accentColor || '#00717A');
  const [supportEmail, setSupportEmail] = useState(statusPage?.supportEmail || '');
  const [published, setPublished] = useState(Boolean(statusPage?.published));
  const [slugMessage, setSlugMessage] = useState('');
  const [slugMessageType, setSlugMessageType] = useState('');
  const [checkingSlug, setCheckingSlug] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [saveError, setSaveError] = useState('');
  const availabilityRequestId = useRef(0);

  const publicUrl = `${window.location.origin}/status/${encodeURIComponent(slug)}`;

  const checkAvailability = async () => {
    const validationMessage = validateSlug(slug);
    if (validationMessage) {
      setSlugMessage(validationMessage);
      setSlugMessageType('error');
      return;
    }

    const requestId = availabilityRequestId.current + 1;
    availabilityRequestId.current = requestId;
    const checkedSlug = slug;
    setCheckingSlug(true);
    setSlugMessage('');
    setSlugMessageType('');
    try {
      const { data } = await api.get(
        `/api/clients/${encodeURIComponent(clientId)}/status-page/slug-availability`,
        { params: { slug: checkedSlug } },
      );
      if (requestId === availabilityRequestId.current) {
        setSlugMessage(data.data.available ? 'This slug is available.' : 'This slug is already in use.');
        setSlugMessageType(data.data.available ? 'success' : 'error');
      }
    } catch (requestError) {
      if (requestId === availabilityRequestId.current) {
        setSlugMessage(errorMessage(requestError));
        setSlugMessageType('error');
      }
    } finally {
      if (requestId === availabilityRequestId.current) setCheckingSlug(false);
    }
  };

  const saveSettings = async (event) => {
    event.preventDefault();
    const validationMessage = validateSlug(slug);
    if (validationMessage) {
      setSlugMessage(validationMessage);
      setSlugMessageType('error');
      return;
    }

    setSaving(true);
    setSaveMessage('');
    setSaveError('');
    const payload = {
      slug,
      title: title.trim(),
      accentColor,
      supportEmail: supportEmail.trim() || null,
      published,
    };
    try {
      const path = `/api/clients/${encodeURIComponent(clientId)}/status-page`;
      const response = savedPage
        ? await api.patch(path, payload)
        : await api.post(path, payload);
      const saved = response.data.data;
      setSavedPage(saved);
      if (saved) {
        setSlug(saved.slug || defaultSlug(clientName));
        setTitle(saved.title || `${clientName} status`);
        setAccentColor(saved.accentColor || '#00717A');
        setSupportEmail(saved.supportEmail || '');
        setPublished(Boolean(saved.published));
      }
      onSaved(saved);
      setSaveMessage('Status page settings saved.');
    } catch (requestError) {
      setSaveError(errorMessage(requestError));
    } finally {
      setSaving(false);
    }
  };

  const copyLink = async () => {
    setSaveMessage('');
    setSaveError('');
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable in this browser.');
      await navigator.clipboard.writeText(publicUrl);
      setSaveMessage('Public link copied.');
    } catch (requestError) {
      setSaveError(errorMessage(requestError));
    }
  };

  return (
    <section className="status-page-settings" aria-labelledby="status-settings-title">
      <div>
        <h2 id="status-settings-title">Status page settings</h2>
        <p className="status-settings-description">
          Share a live service summary with your customers. Page content is plain text.
        </p>
        <form className="status-settings-form" onSubmit={saveSettings}>
          <label className="status-settings-field" htmlFor="status-page-title">
            Status page title
            <input
              id="status-page-title"
              value={title}
              maxLength={100}
              required
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>

          <div className="status-settings-field">
            <label htmlFor="status-page-slug">Status page slug</label>
            <div className="status-slug-row">
              <input
                id="status-page-slug"
                value={slug}
                minLength={3}
                maxLength={40}
                autoComplete="off"
                aria-describedby="status-page-slug-message"
                onChange={(event) => {
                  availabilityRequestId.current += 1;
                  setCheckingSlug(false);
                  setSlug(event.target.value);
                  setSlugMessage('');
                  setSlugMessageType('');
                }}
              />
              <button type="button" className="btn btn-secondary" onClick={checkAvailability} disabled={checkingSlug}>
                {checkingSlug ? 'Checking…' : 'Check availability'}
              </button>
            </div>
            <span
              id="status-page-slug-message"
              className={`status-slug-message ${slugMessageType ? `is-${slugMessageType}` : ''}`}
              aria-live="polite"
            >
              {slugMessage}
            </span>
          </div>

          <label className="status-settings-field" htmlFor="status-page-accent">
            Accent color
            <input
              id="status-page-accent"
              type="color"
              value={accentColor}
              onChange={(event) => setAccentColor(event.target.value)}
            />
          </label>

          <label className="status-settings-field" htmlFor="status-page-email">
            Support email
            <input
              id="status-page-email"
              type="email"
              value={supportEmail}
              maxLength={254}
              placeholder="support@example.com"
              onChange={(event) => setSupportEmail(event.target.value)}
            />
          </label>

          <div className="status-publish-row">
            <span>Publish status page</span>
            <button
              type="button"
              className="status-publish-toggle"
              role="switch"
              aria-label="Publish status page"
              aria-checked={published}
              onClick={() => setPublished((value) => !value)}
            />
          </div>

          <div className="status-settings-actions">
            <button className="btn btn-primary" type="submit" disabled={saving}>
              {saving ? 'Saving…' : savedPage ? 'Save settings' : 'Create status page'}
            </button>
            <button type="button" className="btn btn-secondary" onClick={copyLink}>Copy public link</button>
          </div>
          {saveMessage && <p className="status-settings-message is-success" role="status">{saveMessage}</p>}
          {saveError && <p className="status-settings-message is-error" role="alert">{saveError}</p>}
        </form>
      </div>

      <aside className="status-live-preview" aria-label="Live preview">
        <h3>Live preview</h3>
        <div className="status-live-preview-card" style={{ '--status-accent': accentColor }}>
          <strong>{title || 'Your status page title'}</strong>
          <span>All systems operational</span>
        </div>
        <p className="status-settings-description">{publicUrl}</p>
      </aside>
    </section>
  );
}
