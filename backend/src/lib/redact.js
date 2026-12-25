'use strict';

const SENSITIVE_KEY = /(authorization|password|token|cookie|secret|api.?key|webhook.?url|ciphertext|auth.?tag|bot.?token)/i;
const TELEGRAM_BOT_URL_TOKEN = /\bbot\d+:[A-Za-z0-9_-]+/gi;
const BEARER_TOKEN = /\bBearer\s+\S+/gi;
const SENSITIVE_ASSIGNMENT = /((?:authorization|password|access_token|refresh_token|token|cookie|secret|api[_-]?key)\s*[:=]\s*)["']?[^&\s"'`]*/gi;
const SENSITIVE_QUERY = /([?&](?:authorization|password|token|access_token|refresh_token|cookie|secret|api_key)=)[^&#]*/gi;
const RESPONSE_EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const RESPONSE_KEY_ASSIGNMENT = /\b((?:api[-_ ]?key|key|token|secret|password)["']?\s*[:=]\s*)(["']?)([^"'\s,;&]+)(["']?)/gi;
const RESPONSE_JWT = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;
const RESPONSE_KNOWN_TOKEN = /\b(?:AKIA[0-9A-Z]{16}|(?:gh[pousr]|github_pat)_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|sk_(?:live|test)_[A-Za-z0-9]{10,})\b/g;
const RESPONSE_OPAQUE_TOKEN = /(?<![A-Za-z0-9._~-])(?=[A-Za-z0-9._~-]{24,}(?![A-Za-z0-9._~-]))(?=[A-Za-z0-9._~-]*[A-Za-z])(?=[A-Za-z0-9._~-]*\d)[A-Za-z0-9._~-]+(?![A-Za-z0-9._~-])/g;
const RESPONSE_PHONE = /(?:\+?\d[\d\s().-]{7,}\d)/g;

function truncateUtf8(value, maxBytes) {
  const bytes = Buffer.from(value, 'utf8');
  if (bytes.length <= maxBytes) return value;
  let truncated = bytes.subarray(0, maxBytes).toString('utf8');
  while (Buffer.byteLength(truncated, 'utf8') > maxBytes) {
    truncated = truncated.slice(0, -1);
  }
  return truncated;
}

function redactResponseSnippet(value, maxBytes = 1024, sensitiveValues = []) {
  if (typeof value !== 'string') return null;
  const withSecretsRedacted = sensitiveValues
    .filter((secret) => typeof secret === 'string' && secret.length > 0)
    .reduce((text, secret) => text.split(secret).join('[REDACTED]'), value);
  const redacted = withSecretsRedacted
    .replace(TELEGRAM_BOT_URL_TOKEN, 'bot[REDACTED]')
    .replace(BEARER_TOKEN, 'Bearer [REDACTED]')
    .replace(RESPONSE_JWT, '[REDACTED]')
    .replace(RESPONSE_KNOWN_TOKEN, '[REDACTED]')
    .replace(RESPONSE_KEY_ASSIGNMENT, (_match, prefix, quote) => `${prefix}${quote}[REDACTED]${quote}`)
    .replace(RESPONSE_EMAIL, '[REDACTED]')
    .replace(RESPONSE_OPAQUE_TOKEN, '[REDACTED]')
    .replace(RESPONSE_PHONE, (match) => (match.replace(/\D/g, '').length >= 10 ? '[REDACTED]' : match));
  return truncateUtf8(redacted, maxBytes);
}

function redactSensitive(value, seen = new WeakSet()) {
  if (typeof value === 'string') {
    return value
      .replace(TELEGRAM_BOT_URL_TOKEN, 'bot[REDACTED]')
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
      result[key] = value[key]
        .replace(TELEGRAM_BOT_URL_TOKEN, 'bot[REDACTED]')
        .replace(SENSITIVE_QUERY, '$1[REDACTED]');
    } else {
      result[key] = redactSensitive(value[key], seen);
    }
  }

  seen.delete(value);
  return result;
}

module.exports = { redactSensitive, redactResponseSnippet };
