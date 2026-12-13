'use strict';

/**
 * HTTP Health-Check Engine
 *
 * Performs a single HTTP request against a monitor target and returns a
 * structured result describing the outcome.
 *
 * Design principles:
 *  - Never throws to the caller — all errors are captured and returned.
 *  - Monitors use GET or HEAD requests only.
 *  - Response bodies are bounded and drained; only a redacted snippet is retained.
 *  - Timing covers the full request lifecycle (DNS + connect + headers + body drain).
 *  - Error codes are normalised so the worker can make decisions without
 *    parsing raw error messages.
 *  - All outbound requests go through safeFetch, which resolves and pins
 *    destinations before connecting and validates every redirect.
 */

const { performance } = require('perf_hooks');
const logger = require('./logger');
const { safeFetch, SafeFetchError } = require('../net/safeFetch');
const { SecretString } = require('./secretVault');
const { evaluateRules, validateRules } = require('../rules/evaluateRules');
const { redactResponseSnippet } = require('./redact');

// ── Error code constants ───────────────────────────────────────────────────────

/**
 * Normalised error codes returned in CheckResult.errorCode.
 * These are stored in the database and used by the worker to classify failures.
 */
const ErrorCodes = Object.freeze({
  /** The request did not complete within the configured timeout. */
  TIMEOUT: 'TIMEOUT',

  /** The hostname could not be resolved (ENOTFOUND, EAI_AGAIN, etc.). */
  DNS_ERROR: 'DNS_ERROR',

  /** TCP connection could not be established (ECONNREFUSED, ECONNRESET, etc.). */
  CONNECTION_ERROR: 'CONNECTION_ERROR',

  /** TLS/SSL handshake or certificate validation failed. */
  TLS_ERROR: 'TLS_ERROR',

  /** HTTP response received but status code was not in expectedCodes. */
  HTTP_ERROR: 'HTTP_ERROR',

  /** Target URL or redirect blocked by SSRF policy. */
  SSRF_BLOCKED: 'SSRF_BLOCKED',

  /** Any other failure that does not fit the above categories. */
  UNKNOWN_ERROR: 'UNKNOWN_ERROR',
});

// ── Error code sets for classification ─────────────────────────────────────────

// These codes appear in err.cause.code from Node.js's native fetch (undici-backed).

const DNS_ERROR_CODES = new Set([
  'ENOTFOUND',   // Hostname not found in DNS
  'EAI_AGAIN',   // Temporary DNS failure (try again)
  'ESERVFAIL',   // DNS server returned SERVFAIL
  'ENODATA',     // DNS returned no data for the record type
  'EADDRINFO',   // Generic address resolution failure
  'EAI_NONAME',  // Hostname not known
  'EAI_FAIL',    // Non-recoverable failure in name resolution
  'EAI_NODATA',  // No address associated with hostname
]);

const TLS_ERROR_CODES = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'CERT_UNTRUSTED',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'ERR_TLS_HANDSHAKE_TIMEOUT',
  'ERR_SSL_WRONG_VERSION_NUMBER',
  'ERR_SSL_UNSUPPORTED_PROTOCOL',
]);

const CONNECTION_ERROR_CODES = new Set([
  'ECONNREFUSED',  // Port not listening
  'ECONNRESET',    // Connection forcibly closed by remote
  'ECONNABORTED',  // Connection aborted locally
  'ENETUNREACH',   // Network is unreachable
  'ENETDOWN',      // Network interface is down
  'EHOSTUNREACH',  // No route to host
  'EHOSTDOWN',     // Host is down
  'EPIPE',         // Broken pipe (remote closed before we finished)
  'ETIMEDOUT',     // OS-level connect timeout
  'UND_ERR_SOCKET',// Undici socket error
]);

// ── Error classifier ───────────────────────────────────────────────────────────

/**
 * Translates a raw caught error from fetch() into a structured
 * { errorCode, errorMessage } pair.
 *
 * Node.js native fetch (undici-backed) error shapes (verified on v22):
 *  - Abort/timeout:       DOMException { name: 'AbortError' } or TimeoutError
 *  - DNS failure:         TypeError    { cause: { code: 'ENOTFOUND', ... } }
 *  - Connection refused:  TypeError    { cause: { code: 'ECONNREFUSED', ... } }
 *  - TLS error:           TypeError    { cause: { code: 'CERT_HAS_EXPIRED', ... } }
 *
 * Exported so it can be independently unit-tested against mock error objects.
 *
 * @param {Error|any} err
 * @returns {{ errorCode: string, errorMessage: string }}
 */
function classifyError(err) {
  if (!err) {
    return {
      errorCode: ErrorCodes.UNKNOWN_ERROR,
      errorMessage: 'Unknown error',
    };
  }

  if (err instanceof SafeFetchError || err.name === 'SafeFetchError') {
    if (err.code === 'TIMEOUT') {
      return { errorCode: ErrorCodes.TIMEOUT, errorMessage: 'Request timed out before a response was received' };
    }
    if (err.code === 'DNS_FAILURE') {
      return { errorCode: ErrorCodes.DNS_ERROR, errorMessage: 'DNS resolution failed' };
    }
    if (err.code === 'TLS_ERROR') {
      return { errorCode: ErrorCodes.TLS_ERROR, errorMessage: 'TLS/SSL connection failed' };
    }
    if (err.code === 'CONNECTION_ERROR') {
      return { errorCode: ErrorCodes.CONNECTION_ERROR, errorMessage: 'Connection to target failed' };
    }
    if (['BLOCKED_ADDRESS', 'BLOCKED_PORT', 'INVALID_URL'].includes(err.code)) {
      return { errorCode: ErrorCodes.SSRF_BLOCKED, errorMessage: 'Target URL blocked by security policy' };
    }
    if (err.code === 'TOO_MANY_REDIRECTS') {
      return { errorCode: ErrorCodes.HTTP_ERROR, errorMessage: 'Maximum redirect limit (3) exceeded' };
    }
    return { errorCode: ErrorCodes.UNKNOWN_ERROR, errorMessage: 'Request failed' };
  }

  // ── AbortController signal fired / timeout errors ──────────────────────────
  if (
    err.name === 'AbortError' ||
    err.name === 'TimeoutError' ||
    err.name === 'ConnectTimeoutError' ||
    err.cause?.name === 'ConnectTimeoutError' ||
    err.cause?.name === 'HeadersTimeoutError' ||
    err.cause?.name === 'BodyTimeoutError' ||
    err.code === 'UND_ERR_CONNECT_TIMEOUT' ||
    err.cause?.code === 'UND_ERR_CONNECT_TIMEOUT'
  ) {
    return {
      errorCode: ErrorCodes.TIMEOUT,
      errorMessage: 'Request timed out before a response was received',
    };
  }

  // ── Extract system error code from Node.js fetch's cause chain ────────────
  const code = err.code ?? err.cause?.code ?? err.cause?.cause?.code;
  const causeMessage = err.cause?.message ?? err.message ?? String(err);

  if (code && (DNS_ERROR_CODES.has(code) || String(code).startsWith('EAI_'))) {
    return {
      errorCode: ErrorCodes.DNS_ERROR,
      errorMessage: `DNS resolution failed (${code}): ${causeMessage}`,
    };
  }

  if (
    code &&
    (TLS_ERROR_CODES.has(code) ||
      (typeof code === 'string' &&
        (code.startsWith('ERR_TLS_') ||
          code.startsWith('ERR_SSL_') ||
          code.includes('CERT'))))
  ) {
    return {
      errorCode: ErrorCodes.TLS_ERROR,
      errorMessage: `TLS/SSL error (${code}): ${causeMessage}`,
    };
  }

  if (code && CONNECTION_ERROR_CODES.has(code)) {
    return {
      errorCode: ErrorCodes.CONNECTION_ERROR,
      errorMessage: `Connection failed (${code}): ${causeMessage}`,
    };
  }

  // ── Fallback ───────────────────────────────────────────────────────────────
  return {
    errorCode: ErrorCodes.UNKNOWN_ERROR,
    errorMessage: err.message ?? 'Unknown error',
  };
}

// ── Headers ───────────────────────────────────────────────────────────────────

const MONITOR_HEADERS = Object.freeze({
  'User-Agent': 'PulseWatch/1.0',
  Accept:       '*/*',
});

function resolveCustomHeader(customHeader) {
  if (customHeader === undefined || customHeader === null) return null;

  let value = customHeader;
  if (customHeader instanceof SecretString) {
    value = customHeader.withValue((serialized) => JSON.parse(serialized));
  }
  if (
    !value
    || typeof value !== 'object'
    || Array.isArray(value)
    || Object.keys(value).length !== 2
    || !Object.prototype.hasOwnProperty.call(value, 'name')
    || !Object.prototype.hasOwnProperty.call(value, 'value')
    || typeof value.name !== 'string'
    || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(value.name)
    || ['connection', 'content-length', 'cookie', 'host', 'set-cookie', 'transfer-encoding', 'user-agent']
      .includes(value.name.toLowerCase())
    || typeof value.value !== 'string'
    || /[\r\n]/.test(value.value)
  ) throw new Error('Configured custom header is invalid');

  return { name: value.name, value: value.value };
}

function boundedReason(message) {
  return typeof message === 'string' ? message.slice(0, 500) : null;
}

// ── Main check function ────────────────────────────────────────────────────────

/**
 * @typedef {object} CheckResult
 * @property {boolean}     success          True when the request and all non-latency rules pass.
 * @property {boolean}     degraded         True when only one or more latency rules fail.
 * @property {number|null} statusCode       HTTP status, or null on network-level failure.
 * @property {number|null} responseTimeMs   Total ms from sending request to headers received, or null on complete failure (preserved on TIMEOUT).
 * @property {string|null} errorCode        One of ErrorCodes, or null on success.
 * @property {string|null} errorMessage     Human-readable failure detail, or null on success.
 */

/**
 * Performs one HTTP health check for a monitor configuration.
 *
 * NEVER throws. All failures — including programmer errors during response
 * handling — are captured and returned as a failed CheckResult so the worker
 * can safely continue processing other monitors.
 *
 * @param {object}   monitor
 * @param {string}   monitor.url             Target URL
 * @param {string}   [monitor.method]        HTTP verb (GET or HEAD), defaults to GET
 * @param {number}   [monitor.timeoutSeconds] Per-request timeout (seconds) defaults to 30
 * @param {number[]} [monitor.expectedCodes] HTTP status codes considered successful defaults to [200]
 * @param {object}   [options]
 * @param {Function} [options._safeFetch]    Override safeFetch for integration tests
 * @param {object}   [options._safeFetchOptions] Injectable safeFetch dependencies for tests
 * @returns {Promise<CheckResult>}
 */
async function checkMonitor(monitor, options = {}) {
  const startTime = performance.now();

  if (!monitor || typeof monitor !== 'object') {
    return {
      success: false,
      statusCode: null,
      responseTimeMs: null,
      errorCode: ErrorCodes.UNKNOWN_ERROR,
      errorMessage: 'Invalid monitor configuration provided',
    };
  }

  const url = monitor.url;
  if (!url || typeof url !== 'string') {
    return {
      success: false,
      statusCode: null,
      responseTimeMs: null,
      errorCode: ErrorCodes.UNKNOWN_ERROR,
      errorMessage: 'Monitor URL is required and must be a string',
    };
  }

  const method = (monitor.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD'].includes(method)) {
    return {
      success: false,
      degraded: false,
      statusCode: null,
      responseTimeMs: null,
      errorCode: ErrorCodes.UNKNOWN_ERROR,
      errorMessage: 'Monitor method must be GET or HEAD',
      responseSnippet: null,
    };
  }
  const timeoutSeconds = monitor.timeoutSeconds ?? 30;
  const expectedCodes = Array.isArray(monitor.expectedCodes) && monitor.expectedCodes.length > 0
    ? monitor.expectedCodes
    : [200];
  const rules = monitor.rules ?? [];
  const ruleValidation = validateRules(rules);
  if (!ruleValidation.valid) {
    return {
      success: false,
      degraded: false,
      statusCode: null,
      responseTimeMs: null,
      errorCode: 'RULE_FAILED',
      errorMessage: boundedReason(ruleValidation.errors[0]?.message || 'Monitor rules are invalid.'),
      responseSnippet: null,
    };
  }

  try {
    const fetchImpl = options._safeFetch ?? safeFetch;
    const customHeader = resolveCustomHeader(options.customHeader);
    if (customHeader && options.authorizationToken instanceof SecretString) {
      throw new Error('Only one monitor credential may be configured');
    }
    const requestOptions = {
      method,
      timeoutMs: Math.max(1, timeoutSeconds * 1000),
      maxResponseBytes: options.maxResponseBytes,
      headers: MONITOR_HEADERS,
      sensitiveHeaders: customHeader ? [customHeader.name] : [],
      signal: options.signal,
      ...(options._safeFetchOptions || {}),
    };
    let responseSnippet = null;
    const makeRequest = async (authorizationToken) => {
      const response = await fetchImpl(url, {
        ...requestOptions,
        headers: {
          ...requestOptions.headers,
          ...(authorizationToken ? { Authorization: `Bearer ${authorizationToken}` } : {}),
          ...(customHeader ? { [customHeader.name]: customHeader.value } : {}),
        },
      });
      const responseBody = typeof response.bodyText === 'string' ? response.bodyText : '';
      responseSnippet = redactResponseSnippet(
        responseBody,
        1024,
        [authorizationToken, customHeader?.value],
      );
      return response;
    };
    const finalResponse = options.authorizationToken instanceof SecretString
      ? await options.authorizationToken.withValue(makeRequest)
      : await makeRequest(null);

    const responseTimeMs = Math.round(performance.now() - startTime);
    const statusCode     = finalResponse.status;
    const bodyText = typeof finalResponse.bodyText === 'string' ? finalResponse.bodyText : '';
    const ruleEvaluation = evaluateRules({ statusCode, latencyMs: responseTimeMs, bodyText }, rules);
    const failedRules = ruleEvaluation.results.filter((result) => !result.passed);
    const failedLatencyRules = failedRules.filter((result) => result.rule?.type === 'latency_under');
    const failedNonLatencyRules = failedRules.filter((result) => result.rule?.type !== 'latency_under');
    const hasStatusRule = rules.some((rule) => rule?.type === 'status_code_in');
    const legacyStatusFailure = !hasStatusRule && !expectedCodes.includes(statusCode);
    const success = !legacyStatusFailure && failedNonLatencyRules.length === 0;
    const degraded = success && failedLatencyRules.length > 0;
    const errorCode = degraded
      ? 'LATENCY_THRESHOLD'
      : success
        ? null
        : legacyStatusFailure ? ErrorCodes.HTTP_ERROR : 'RULE_FAILED';
    const failureReasons = [
      ...(legacyStatusFailure ? [`Received HTTP ${statusCode}; expected one of [${expectedCodes.join(', ')}]`] : []),
      ...failedNonLatencyRules.map((result) => result.message),
    ];
    const errorMessage = degraded
      ? failedLatencyRules.map((result) => result.message).join('; ')
      : success
        ? null
        : failureReasons.join('; ') || 'Configured rules failed.';

    return {
      success,
      degraded,
      statusCode,
      responseTimeMs,
      errorCode,
      errorMessage: boundedReason(errorMessage),
      responseSnippet,
    };
  } catch (err) {
    const responseTimeMs     = Math.round(performance.now() - startTime);
    const { errorCode, errorMessage } = classifyError(err);

    logger.debug(
      { method, errorCode, errorMessage, responseTimeMs },
      'Monitor check failed',
    );

    return {
      success:      false,
      statusCode:   null,
      // Preserve timing for timeout results — useful to confirm the timeout
      // fired close to the configured value. Null for other failures where
      // the timing has no useful meaning (no bytes were exchanged).
      responseTimeMs: errorCode === ErrorCodes.TIMEOUT ? responseTimeMs : null,
      errorCode,
      errorMessage: boundedReason(errorMessage),
      responseSnippet: null,
    };
  }
}

module.exports = { checkMonitor, classifyError, ErrorCodes };
