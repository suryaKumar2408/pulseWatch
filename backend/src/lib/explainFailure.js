'use strict';

const DEFAULT_HINT = Object.freeze({
  summary: 'The monitor check failed for an unexpected reason.',
  likelyCause: 'The available check details do not identify a common failure cause.',
  firstSteps: 'Review the monitor configuration and recent check details, then run the check again.',
});

function hint(summary, likelyCause, firstSteps) {
  return { summary, likelyCause, firstSteps };
}

function explainFailure(result = {}) {
  const status = Number(result?.statusCode);
  const code = String(result?.errorCode || '').toUpperCase();
  const message = String(result?.errorMessage || result?.cause || '').toLowerCase();

  if (status === 401) {
    return hint('The endpoint rejected the request because it was not authenticated.',
      'The configured credentials may be missing, expired, or incorrect.',
      'Check the endpoint authentication requirements and refresh the monitor credential in the vault.');
  }
  if (status === 403) {
    return hint('The endpoint denied access to the request.',
      'The monitor may lack permission, or the endpoint may restrict its source.',
      'Check the endpoint access policy and grant the monitoring service the required permission.');
  }
  if (status === 404) {
    return hint('The requested endpoint was not found.',
      'The URL path may have changed or may not identify a health-check route.',
      'Verify the monitor URL and confirm that the health-check route is deployed.');
  }
  if (status === 429) {
    return hint('The endpoint is rate-limiting monitor requests.',
      'The check frequency may exceed the endpoint rate limit.',
      'Check the endpoint rate-limit policy and consider increasing the monitor interval.');
  }
  if (status >= 500 && status <= 599) {
    return hint(`The endpoint returned a server error (HTTP ${status}).`,
      'The service or an upstream dependency may be unavailable.',
      'Check the service and upstream health, then review its server-side error logs.');
  }
  if (['DNS_ERROR', 'DNS_FAILURE', 'ENOTFOUND', 'EAI_AGAIN'].includes(code) || /dns resolution|hostname.*resolve/.test(message)) {
    return hint('The monitor could not resolve the endpoint hostname.',
      'DNS may be unavailable, or the hostname may be incorrect.',
      'Verify the hostname and its DNS records, then check DNS availability from the monitoring environment.');
  }
  if (
    ['ECONNREFUSED', 'CONNECTION_REFUSED'].includes(code)
    || /connection refused|econnrefused/.test(message)
  ) {
    return hint('The endpoint refused the network connection.',
      'The service may be stopped or not listening on the requested port.',
      'Confirm the service is running and accepting connections on the configured port.');
  }
  if (code === 'CONNECTION_ERROR') {
    return hint('The monitor could not establish a network connection to the endpoint.',
      'A network path, firewall, or service availability problem may be preventing the connection.',
      'Check endpoint reachability, firewall rules, and service availability from the monitoring environment.');
  }
  if (['TIMEOUT', 'ETIMEDOUT'].includes(code) || /timed out|timeout/.test(message)) {
    return hint('The monitor request timed out.',
      'The service may be overloaded, unreachable, or taking longer than the configured timeout.',
      'Check service load and network connectivity; increase the timeout only if a longer response is expected.');
  }
  if (/certificate.*expired|expired.*certificate/.test(message)) {
    return hint('The endpoint certificate has expired.',
      'The TLS certificate was not renewed before its expiry date.',
      'Renew and deploy the certificate, then verify the complete certificate chain.');
  }
  if (code === 'TLS_ERROR' || /certificate|tls|ssl/.test(message)) {
    return hint('The secure connection could not validate the endpoint certificate.',
      'The certificate may be invalid, untrusted, or incorrectly configured.',
      'Check the certificate dates, hostname, issuer, and complete TLS chain.');
  }
  if (['BLOCKED_ADDRESS', 'BLOCKED_PORT', 'SSRF_BLOCKED'].includes(code)) {
    const portBlocked = code === 'BLOCKED_PORT';
    return hint(
      portBlocked ? 'The endpoint port was blocked by PulseWatch.' : 'The endpoint address was blocked by PulseWatch.',
      'This request was stopped by a PulseWatch safety rule to prevent access to private or restricted network destinations.',
      portBlocked
        ? 'Use a publicly reachable endpoint on an allowed port; do not route monitoring through a restricted port.'
        : 'Use a publicly reachable endpoint; PulseWatch intentionally blocks private and reserved addresses.',
    );
  }
  if (
    status === 200
    && (
      /empty|no content/.test(message)
      || result?.bodyEmpty === true
      || result?.responseBodyEmpty === true
      || result?.responseSnippet === ''
    )
  ) {
    return hint('The endpoint returned HTTP 200 with an empty response body.',
      'The health route may not be returning the content required by the configured rules.',
      'Confirm that the health route returns the expected response content or adjust the monitor rules.');
  }
  if (/keyword|contain/.test(message)) {
    return hint('The response did not contain the configured keyword.',
      'The health response may have changed, or the rule may not match its current text.',
      'Review the expected keyword and update either the endpoint response or the monitor rule.');
  }
  if (/json|field|path/.test(message)) {
    return hint('A required JSON field was missing or had an unexpected value.',
      'The response schema may have changed or the configured JSON path may be incorrect.',
      'Compare the endpoint schema with the configured JSON rule and correct the field path or expected value.');
  }
  if (code === 'LATENCY_THRESHOLD'
    || (result?.responseTimeMs != null
      && result?.latencyThresholdMs != null
      && Number.isFinite(Number(result.responseTimeMs))
      && Number.isFinite(Number(result?.latencyThresholdMs))
      && Number(result.responseTimeMs) >= Number(result.latencyThresholdMs))) {
    return hint('The endpoint responded more slowly than the configured latency limit.',
      'The service or one of its dependencies may be under load.',
      'Review service and dependency latency metrics, then check whether the latency limit is appropriate.');
  }

  return { ...DEFAULT_HINT };
}

module.exports = { explainFailure };
