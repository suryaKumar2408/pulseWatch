'use strict';

const SENSITIVE_KEY = /(authorization|password|token|cookie|secret|api.?key|webhook.?url|ciphertext|auth.?tag)/i;
const BEARER_TOKEN = /\bBearer\s+\S+/gi;
const SENSITIVE_ASSIGNMENT = /((?:authorization|password|access_token|refresh_token|token|cookie|secret|api[_-]?key)\s*[:=]\s*)["']?[^&\s"'`]*/gi;
const SENSITIVE_QUERY = /([?&](?:authorization|password|token|access_token|refresh_token|cookie|secret|api_key)=)[^&#]*/gi;

function redactSensitive(value, seen = new WeakSet()) {
  if (typeof value === 'string') {
    return value
      .replace(BEARER_TOKEN, 'Bearer [REDACTED]')
      .replace(SENSITIVE_ASSIGNMENT, '$1[REDACTED]');
  }
  if (!value || typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (seen.has(value)) return '[Circular]';

  const result = Array.isArray(value) ? [] : {};
  seen.add(value);

  const keys = value instanceof Error
    ? Object.getOwnPropertyNames(value)
    : Object.keys(value);

  for (const key of keys) {
    if (SENSITIVE_KEY.test(key)) {
      result[key] = '[REDACTED]';
    } else if (/^(url|originalUrl|href)$/i.test(key) && typeof value[key] === 'string') {
      result[key] = value[key].replace(SENSITIVE_QUERY, '$1[REDACTED]');
    } else {
      result[key] = redactSensitive(value[key], seen);
    }
  }

  seen.delete(value);
  return result;
}

module.exports = { redactSensitive };
