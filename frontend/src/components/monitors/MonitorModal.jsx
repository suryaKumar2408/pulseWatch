import { useState, useEffect, useMemo, useRef } from 'react';
import { Activity, AlertCircle, AlertTriangle, CheckCircle2, Globe, Loader2, X } from 'lucide-react';
import api from '../../lib/api';
import ToggleSwitch from '../ui/ToggleSwitch';
import { BRAND } from '../../config/brand.js';
import { trackEvent } from '../../utils/analytics.js';

const HTTP_METHODS = ['GET', 'HEAD'];

const MONITOR_PRESETS = [
  { value: 'website_is_up', label: 'Website is up' },
  { value: 'website_contains_keyword', label: 'Website contains a keyword' },
  { value: 'api_returns_field', label: 'API returns a field' },
  { value: 'slow_response', label: 'Slow response' },
  { value: 'ssl_expiring', label: 'SSL certificate expiring' },
];

const SSL_PRESET_HELPER_TEXT = 'We check the certificate every 12 hours and alert you 30, 14, 7 and 1 days before expiry.';

const INTERVAL_PRESETS = [
  { label: '30s', value: 30 },
  { label: '1m', value: 60 },
  { label: '5m', value: 300 },
  { label: '15m', value: 900 },
  { label: '1h', value: 3600 },
];

const TIMEOUT_PRESETS = [
  { label: '5s', value: 5 },
  { label: '10s', value: 10 },
  { label: '15s', value: 15 },
  { label: '30s', value: 30 },
];

const STATUS_CODE_PRESETS = [
  { label: '200 OK', codes: '200' },
  { label: '2xx Success', codes: '200, 201, 202, 204' },
  { label: '200 + Redirects', codes: '200, 301, 302, 307, 308' },
];

const MANAGED_RULE_TYPES = new Set([
  'status_code_in',
  'body_contains',
  'json_path_equals',
  'latency_under',
]);

function deriveInitialPresetState(initialMonitor) {
  const rules = Array.isArray(initialMonitor?.rules) ? initialMonitor.rules : [];
  const keywordRule = rules.find((r) => r?.type === 'body_contains' && typeof r.value === 'string');
  const jsonRule = rules.find((r) => r?.type === 'json_path_equals' && typeof r.path === 'string');
  const latencyRule = rules.find((r) => r?.type === 'latency_under' && Number.isFinite(r.value));
  const statusRule = rules.find((r) => r?.type === 'status_code_in' && Array.isArray(r.value) && r.value.length > 0);

  let preset = 'website_is_up';
  let keyword = '';
  let path = '';
  let expectedValue = '';
  let milliseconds = '800';

  if (keywordRule) {
    preset = 'website_contains_keyword';
    keyword = keywordRule.value;
  } else if (jsonRule) {
    preset = 'api_returns_field';
    path = jsonRule.path;
    try {
      expectedValue = JSON.stringify(jsonRule.value);
    } catch {
      expectedValue = '';
    }
  } else if (latencyRule) {
    preset = 'slow_response';
    milliseconds = String(latencyRule.value);
  }

  const expectedCodes = statusRule
    ? statusRule.value
    : Array.isArray(initialMonitor?.expectedCodes) && initialMonitor.expectedCodes.length > 0
      ? initialMonitor.expectedCodes
      : [200];

  const hasCustomRules = rules.some((r) => !MANAGED_RULE_TYPES.has(r?.type));

  return {
    preset,
    keyword,
    path,
    expectedValue,
    milliseconds,
    expectedCodesText: expectedCodes.join(', '),
    hasCustomRules,
  };
}

function parseExpectedCodes(text) {
  const parts = String(text || '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) return null;

  const codes = [];
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    const num = Number(p);
    if (num < 100 || num > 599) return null;
    if (!codes.includes(num)) codes.push(num);
  }
  return codes;
}

export default function MonitorModal({
  isOpen = false,
  onClose,
  onSuccess,
  clientId = null,
  initialMonitor = null,
}) {
  const isEditing = Boolean(initialMonitor);
  const resolvedClientId = clientId || initialMonitor?.clientId || '';
  const nameInputRef = useRef(null);
  const initialPresetState = useMemo(() => deriveInitialPresetState(initialMonitor), [initialMonitor]);

  const [name, setName] = useState(initialMonitor?.name || '');
  const [preset, setPreset] = useState(initialPresetState.preset);
  const [url, setUrl] = useState(initialMonitor?.url || 'https://');
  const [method, setMethod] = useState(
    initialPresetState.preset === 'ssl_expiring' ? 'GET' : (initialMonitor?.method || 'GET'),
  );
  const [intervalSeconds, setIntervalSeconds] = useState(initialMonitor?.intervalSeconds ?? 60);
  const [timeoutSeconds, setTimeoutSeconds] = useState(initialMonitor?.timeoutSeconds ?? 10);
  const [expectedCodesText, setExpectedCodesText] = useState(initialPresetState.expectedCodesText);
  const [keyword, setKeyword] = useState(initialPresetState.keyword);
  const [jsonPath, setJsonPath] = useState(initialPresetState.path);
  const [expectedValue, setExpectedValue] = useState(initialPresetState.expectedValue);
  const [milliseconds, setMilliseconds] = useState(initialPresetState.milliseconds);
  const [enabled, setEnabled] = useState(initialMonitor?.enabled !== false);

  // Track whether check settings were explicitly modified during edit so existing
  // rules and expectedCodes are never altered when editing unrelated fields.
  const [presetChanged, setPresetChanged] = useState(false);
  const [expectedCodesChanged, setExpectedCodesChanged] = useState(false);

  const [errorMessage, setErrorMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);

  useEffect(() => {
    if (isOpen) {
      nameInputRef.current?.focus();
      const handleEscape = (e) => {
        if (e.key === 'Escape' && !isSubmitting) {
          onClose();
        }
      };
      window.addEventListener('keydown', handleEscape);
      return () => window.removeEventListener('keydown', handleEscape);
    }
    return undefined;
  }, [isOpen, isSubmitting, onClose]);

  if (!isOpen) return null;

  const validateUrl = () => {
    const trimmedUrl = url.trim();
    if (!trimmedUrl) {
      return { error: 'Target URL is required.' };
    }
    if (!trimmedUrl.startsWith('http://') && !trimmedUrl.startsWith('https://')) {
      return { error: 'Target URL must begin with http:// or https://' };
    }
    try {
      const parsed = new URL(trimmedUrl);
      if (preset === 'ssl_expiring' && parsed.protocol !== 'https:') {
        return { error: 'The SSL certificate preset requires an https:// URL.' };
      }
    } catch {
      return { error: 'Please enter a valid URL (e.g., https://api.example.com/health).' };
    }
    return { url: trimmedUrl };
  };

  const getPresetOptions = () => {
    if (preset === 'website_contains_keyword') {
      const trimmedKeyword = keyword.trim();
      if (!trimmedKeyword) return { error: 'Enter the keyword to look for.' };
      return { options: { keyword: trimmedKeyword } };
    }
    if (preset === 'api_returns_field') {
      const trimmedPath = jsonPath.trim();
      if (!trimmedPath || !expectedValue.trim()) {
        return { error: 'Enter a JSON path and expected JSON value.' };
      }
      try {
        return {
          options: {
            path: trimmedPath,
            expectedValue: JSON.parse(expectedValue),
          },
        };
      } catch {
        return { error: 'Enter a valid JSON value, such as "ok" or 200.' };
      }
    }
    if (preset === 'slow_response') {
      const ms = Number(milliseconds);
      if (!Number.isInteger(ms) || ms < 1 || ms > 30000) {
        return { error: 'Enter a response time between 1 and 30000 milliseconds.' };
      }
      return { options: { milliseconds: ms } };
    }
    return { options: {} };
  };

  const buildRules = (parsedCodes, options) => {
    const existingRules = Array.isArray(initialMonitor?.rules) ? initialMonitor.rules : [];
    const preservedExtraRules = existingRules.filter((r) => !MANAGED_RULE_TYPES.has(r?.type));
    const existingStatusRule = existingRules.find((r) => r?.type === 'status_code_in');

    if (preset === 'website_contains_keyword') {
      const rules = [];
      if (expectedCodesChanged) {
        rules.push({ type: 'status_code_in', value: parsedCodes });
      } else if (existingStatusRule) {
        rules.push(existingStatusRule);
      }
      rules.push({ type: 'body_contains', value: options.keyword });
      return [...rules, ...preservedExtraRules];
    }

    if (preset === 'api_returns_field') {
      const rules = [];
      if (expectedCodesChanged) {
        rules.push({ type: 'status_code_in', value: parsedCodes });
      } else if (existingStatusRule) {
        rules.push(existingStatusRule);
      }
      rules.push({
        type: 'json_path_equals',
        path: options.path,
        value: options.expectedValue,
      });
      return [...rules, ...preservedExtraRules];
    }

    if (preset === 'slow_response') {
      const rules = [];
      if (expectedCodesChanged) {
        rules.push({ type: 'status_code_in', value: parsedCodes });
      } else if (existingStatusRule) {
        rules.push(existingStatusRule);
      }
      rules.push({ type: 'latency_under', value: options.milliseconds });
      return [...rules, ...preservedExtraRules];
    }

    if (preset === 'ssl_expiring') {
      return preservedExtraRules;
    }

    return [{ type: 'status_code_in', value: parsedCodes }, ...preservedExtraRules];
  };

  const handleTestNow = async () => {
    setErrorMessage('');
    const urlCheck = validateUrl();
    if (urlCheck.error) {
      setErrorMessage(urlCheck.error);
      return;
    }

    const timeout = Number(timeoutSeconds);
    if (Number.isNaN(timeout) || timeout < 1 || timeout > 30) {
      setErrorMessage('Timeout must be between 1 and 30 seconds.');
      return;
    }

    const parsedCodes = parseExpectedCodes(expectedCodesText);
    if (!parsedCodes) {
      setErrorMessage('Expected status codes must be valid HTTP numbers between 100 and 599 (e.g. 200, 204).');
      return;
    }

    const optionsCheck = getPresetOptions();
    if (optionsCheck.error) {
      setErrorMessage(optionsCheck.error);
      return;
    }

    setIsTesting(true);
    setTestResult(null);
    try {
      const { data } = await api.post('/api/v1/monitors/test', {
        preset,
        url: urlCheck.url,
        method: preset === 'ssl_expiring' ? 'GET' : method,
        timeoutSeconds: timeout,
        expectedCodes: parsedCodes,
        options: optionsCheck.options,
      });
      setTestResult(data?.data || { passed: false, message: 'No test result returned.' });
    } catch (err) {
      setTestResult({
        passed: false,
        message:
          err.response?.data?.error?.message
          || err.message
          || 'Could not test this endpoint right now.',
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage('');

    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMessage('Monitor name is required.');
      return;
    }
    if (trimmedName.length > 100) {
      setErrorMessage('Monitor name must be 100 characters or fewer.');
      return;
    }

    if (!isEditing && !resolvedClientId) {
      setErrorMessage('A client is required for every new monitor.');
      return;
    }

    const urlCheck = validateUrl();
    if (urlCheck.error) {
      setErrorMessage(urlCheck.error);
      return;
    }

    const interval = Number(intervalSeconds);
    if (Number.isNaN(interval) || interval < 30 || interval > 86400) {
      setErrorMessage('Check interval must be between 30 and 86400 seconds (24 hours).');
      return;
    }

    const timeout = Number(timeoutSeconds);
    if (Number.isNaN(timeout) || timeout < 1 || timeout > 30) {
      setErrorMessage('Timeout must be between 1 and 30 seconds.');
      return;
    }

    if (timeout >= interval) {
      setErrorMessage('Timeout must be strictly less than the monitoring interval.');
      return;
    }

    const payload = {
      name: trimmedName,
      url: urlCheck.url,
      method: preset === 'ssl_expiring' ? 'GET' : method,
      intervalSeconds: interval,
      timeoutSeconds: timeout,
      enabled,
    };

    const shouldUpdateCheckSettings = !isEditing || presetChanged || expectedCodesChanged;
    if (shouldUpdateCheckSettings) {
      const parsedCodes = parseExpectedCodes(expectedCodesText);
      if (!parsedCodes) {
        setErrorMessage('Expected status codes must be valid HTTP numbers between 100 and 599 (e.g. 200, 204).');
        return;
      }

      const optionsCheck = getPresetOptions();
      if (optionsCheck.error) {
        setErrorMessage(optionsCheck.error);
        return;
      }

      if (!isEditing || expectedCodesChanged) {
        payload.expectedCodes = parsedCodes;
      }

      if (!isEditing || presetChanged || (expectedCodesChanged && preset === 'website_is_up')) {
        payload.rules = buildRules(parsedCodes, optionsCheck.options);
      } else if (expectedCodesChanged) {
        const existingRules = Array.isArray(initialMonitor?.rules) ? initialMonitor.rules : [];
        if (existingRules.some((r) => r?.type === 'status_code_in')) {
          payload.rules = existingRules.map((r) => (
            r?.type === 'status_code_in' ? { type: 'status_code_in', value: parsedCodes } : r
          ));
        }
      }
    }

    if (!isEditing) {
      payload.clientId = resolvedClientId;
    }

    try {
      setIsSubmitting(true);
      const response = isEditing
        ? await api.patch(`/api/v1/monitors/${initialMonitor.id}`, payload)
        : await api.post('/api/v1/monitors', payload);

      if (!isEditing) {
        trackEvent('monitor_created', { type: preset });
      }

      const saved = response.data?.data;
      if (onSuccess) {
        onSuccess(saved, isEditing);
      }
      onClose();
    } catch (err) {
      const serverMsg =
        err.response?.data?.error?.message
        || err.response?.data?.message
        || err.message
        || 'Failed to save monitor configuration.';
      setErrorMessage(serverMsg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!isSubmitting) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="monitor-modal-title"
    >
      <div
        className="modal-container"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="modal-title" id="monitor-modal-title">
            <div
              style={{
                width: 32,
                height: 32,
                borderRadius: 'var(--radius-md)',
                background: 'var(--color-brand-muted)',
                border: '1px solid var(--color-border-brand)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--color-brand-hover)',
              }}
            >
              <Activity size={18} />
            </div>
            <span>{isEditing ? 'Edit Monitor' : 'Create New Monitor'}</span>
          </div>

          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close dialog"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body">
            {errorMessage && (
              <div
                className="alert alert-danger"
                role="alert"
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 'var(--space-2)',
                  fontSize: 'var(--text-sm)',
                  padding: 'var(--space-3)',
                }}
              >
                <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Monitor Name */}
            <div className="form-group">
              <label className="form-label" htmlFor="monitor-name">
                Monitor Name <span style={{ color: 'var(--color-down)' }}>*</span>
              </label>
              <input
                ref={nameInputRef}
                id="monitor-name"
                type="text"
                className="form-input"
                placeholder="Production API Health"
                maxLength={100}
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={isSubmitting}
              />
            </div>

            {/* Preset */}
            <div className="form-group">
              <label className="form-label" htmlFor="monitor-preset">
                Check Preset
              </label>
              <select
                id="monitor-preset"
                className="form-select"
                value={preset}
                onChange={(e) => {
                  const nextPreset = e.target.value;
                  setPreset(nextPreset);
                  if (nextPreset === 'ssl_expiring') {
                    setMethod('GET');
                  }
                  setPresetChanged(true);
                  setTestResult(null);
                  setErrorMessage('');
                }}
                disabled={isSubmitting}
              >
                {MONITOR_PRESETS.map((item) => (
                  <option key={item.value} value={item.value} disabled={Boolean(item.disabled)}>
                    {item.label}
                  </option>
                ))}
              </select>
              {preset === 'ssl_expiring' && (
                <div className="form-hint">
                  {SSL_PRESET_HELPER_TEXT}
                </div>
              )}
              {isEditing && initialPresetState.hasCustomRules && !presetChanged && (
                <div className="form-hint">
                  This monitor has additional custom rules. They are kept unless you change them.
                </div>
              )}
            </div>

            {/* HTTP Method & Target URL */}
            <div className="form-row">
              <div className="form-group" style={{ maxWidth: 120 }}>
                <label className="form-label" htmlFor="monitor-method">
                  Method
                </label>
                <select
                  id="monitor-method"
                  className="form-select"
                  value={preset === 'ssl_expiring' ? 'GET' : method}
                  onChange={(e) => {
                    setMethod(e.target.value);
                    setTestResult(null);
                  }}
                  disabled={isSubmitting || preset === 'ssl_expiring'}
                >
                  {(!HTTP_METHODS.includes(method) && method ? [...HTTP_METHODS, method] : HTTP_METHODS).map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group" style={{ flex: 1 }}>
                <label className="form-label" htmlFor="monitor-url">
                  Target Endpoint URL <span style={{ color: 'var(--color-down)' }}>*</span>
                </label>
                <div className="input-group">
                  <span className="input-group-icon">
                    <Globe size={16} />
                  </span>
                  <input
                    id="monitor-url"
                    type="url"
                    className="form-input"
                    placeholder="https://api.example.com/health"
                    required
                    value={url}
                    onChange={(e) => {
                      setUrl(e.target.value);
                      setTestResult(null);
                    }}
                    disabled={isSubmitting}
                  />
                </div>
              </div>
            </div>

            {/* Preset-specific fields */}
            {preset === 'website_contains_keyword' && (
              <div className="form-group">
                <label className="form-label" htmlFor="monitor-keyword">
                  Keyword <span style={{ color: 'var(--color-down)' }}>*</span>
                </label>
                <input
                  id="monitor-keyword"
                  type="text"
                  className="form-input"
                  placeholder="Welcome"
                  value={keyword}
                  onChange={(e) => {
                    setKeyword(e.target.value);
                    setPresetChanged(true);
                    setTestResult(null);
                    setErrorMessage('');
                  }}
                  disabled={isSubmitting}
                />
              </div>
            )}

            {preset === 'api_returns_field' && (
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label" htmlFor="monitor-json-path">
                    JSON path <span style={{ color: 'var(--color-down)' }}>*</span>
                  </label>
                  <input
                    id="monitor-json-path"
                    type="text"
                    className="form-input"
                    placeholder="data.status"
                    value={jsonPath}
                    onChange={(e) => {
                      setJsonPath(e.target.value);
                      setPresetChanged(true);
                      setTestResult(null);
                      setErrorMessage('');
                    }}
                    disabled={isSubmitting}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label" htmlFor="monitor-expected-value">
                    Expected value (JSON) <span style={{ color: 'var(--color-down)' }}>*</span>
                  </label>
                  <input
                    id="monitor-expected-value"
                    type="text"
                    className="form-input"
                    placeholder={'"ok"'}
                    value={expectedValue}
                    onChange={(e) => {
                      setExpectedValue(e.target.value);
                      setPresetChanged(true);
                      setTestResult(null);
                      setErrorMessage('');
                    }}
                    disabled={isSubmitting}
                  />
                </div>
              </div>
            )}

            {preset === 'slow_response' && (
              <div className="form-group">
                <label className="form-label" htmlFor="monitor-milliseconds">
                  Response time limit (milliseconds) <span style={{ color: 'var(--color-down)' }}>*</span>
                </label>
                <input
                  id="monitor-milliseconds"
                  type="number"
                  className="form-input"
                  min={1}
                  max={30000}
                  value={milliseconds}
                  onChange={(e) => {
                    setMilliseconds(e.target.value);
                    setPresetChanged(true);
                    setTestResult(null);
                    setErrorMessage('');
                  }}
                  disabled={isSubmitting}
                />
              </div>
            )}

            {/* Check Interval & Timeout */}
            <div className="form-row">
              <div className="form-group">
                <label className="form-label" htmlFor="monitor-interval">
                  Check Interval (seconds)
                </label>
                <input
                  id="monitor-interval"
                  type="number"
                  className="form-input"
                  min={30}
                  max={86400}
                  required
                  value={intervalSeconds}
                  onChange={(e) => setIntervalSeconds(Number(e.target.value))}
                  disabled={isSubmitting}
                />
                <div className="preset-pills">
                  {INTERVAL_PRESETS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={`preset-pill ${intervalSeconds === item.value ? 'active' : ''}`}
                      onClick={() => setIntervalSeconds(item.value)}
                      disabled={isSubmitting}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <div className="form-hint">Minimum 30s, maximum 24h</div>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="monitor-timeout">
                  Timeout (seconds)
                </label>
                <input
                  id="monitor-timeout"
                  type="number"
                  className="form-input"
                  min={1}
                  max={30}
                  required
                  value={timeoutSeconds}
                  onChange={(e) => {
                    setTimeoutSeconds(Number(e.target.value));
                    setTestResult(null);
                  }}
                  disabled={isSubmitting}
                />
                <div className="preset-pills">
                  {TIMEOUT_PRESETS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={`preset-pill ${timeoutSeconds === item.value ? 'active' : ''}`}
                      onClick={() => {
                        setTimeoutSeconds(item.value);
                        setTestResult(null);
                      }}
                      disabled={isSubmitting}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <div className="form-hint">Must be less than interval (1-30s)</div>
              </div>
            </div>

            {/* Expected Status Codes */}
            <div className="form-group">
              <label className="form-label" htmlFor="monitor-codes">
                Expected HTTP Status Codes
              </label>
              <input
                id="monitor-codes"
                type="text"
                className="form-input"
                placeholder="200, 201, 204"
                value={expectedCodesText}
                onChange={(e) => {
                  setExpectedCodesText(e.target.value);
                  setExpectedCodesChanged(true);
                  setTestResult(null);
                }}
                disabled={isSubmitting}
              />
              <div className="preset-pills">
                {STATUS_CODE_PRESETS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    className={`preset-pill ${expectedCodesText === item.codes ? 'active' : ''}`}
                    onClick={() => {
                      setExpectedCodesText(item.codes);
                      setExpectedCodesChanged(true);
                      setTestResult(null);
                    }}
                    disabled={isSubmitting}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <div className="form-hint">Comma-separated list of expected status codes</div>
            </div>

            {/* Enabled State */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: 'var(--space-3) var(--space-4)',
                background: 'var(--color-bg-primary)',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-lg)',
                marginTop: 'var(--space-2)',
              }}
            >
              <div>
                <div style={{ fontWeight: 'var(--weight-medium)', fontSize: 'var(--text-sm)' }}>
                  Active Polling
                </div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                  When enabled, the {BRAND.name} worker continuously probes this endpoint.
                </div>
              </div>

              <ToggleSwitch
                checked={enabled}
                onChange={setEnabled}
                disabled={isSubmitting}
                ariaLabel="Enable or disable monitoring"
              />
            </div>

            {/* Optional Test Result */}
            {testResult && (
              <div
                className={`monitor-test-result ${testResult.passed ? 'is-passed' : 'is-failed'}`}
                role="status"
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 'var(--space-2)',
                  marginTop: 'var(--space-3)',
                  padding: 'var(--space-3)',
                  borderRadius: 'var(--radius-md)',
                  border: `1px solid ${testResult.passed ? 'rgba(15, 166, 122, 0.3)' : 'rgba(217, 154, 31, 0.4)'}`,
                  background: testResult.passed ? 'rgba(15, 166, 122, 0.08)' : 'rgba(217, 154, 31, 0.1)',
                  fontSize: 'var(--text-sm)',
                }}
              >
                {testResult.passed ? (
                  <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 2, color: 'var(--color-up)' }} />
                ) : (
                  <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2, color: '#b45309' }} />
                )}
                <span>
                  <strong>{testResult.passed ? 'Test passed.' : 'Test failed (warning).'}</strong>{' '}
                  {testResult.message}
                  {!testResult.passed && ' You can still save this monitor.'}
                </span>
              </div>
            )}
          </div>

          <div className="modal-footer">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onClose}
              disabled={isSubmitting}
            >
              Cancel
            </button>

            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleTestNow}
              disabled={isSubmitting || isTesting}
            >
              {isTesting ? (
                <>
                  <Loader2 size={16} className="spin" />
                  Testing...
                </>
              ) : (
                'Test now'
              )}
            </button>

            <button
              type="submit"
              className="btn btn-primary"
              disabled={isSubmitting}
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={16} className="spin" />
                  {isEditing ? 'Updating...' : 'Creating...'}
                </>
              ) : isEditing ? (
                'Save Changes'
              ) : (
                'Create Monitor'
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
