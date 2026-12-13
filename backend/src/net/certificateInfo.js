'use strict';

const net = require('net');
const tls = require('tls');
const { safeFetch } = require('./safeFetch');

const DEFAULT_TIMEOUT_MS = 5000;

function emptyCertificateInfo(error) {
  return {
    validTo: null,
    daysRemaining: null,
    issuer: null,
    valid: false,
    error,
  };
}

async function getCertificateInfo(hostname, port, options = {}) {
  const host = String(hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  const targetPort = Number(port || 443);
  if (!host || !Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
    return emptyCertificateInfo('Certificate target is invalid');
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return emptyCertificateInfo('Certificate connection timed out');
  }

  const urlHost = net.isIP(host) === 6 ? `[${host}]` : host;
  const fetch = options.safeFetch ?? safeFetch;
  const fetchOptions = {
    method: 'HEAD',
    timeoutMs,
    maxResponseBytes: 0,
    captureCertificate: true,
    allowInvalidCertificate: true,
    followRedirects: false,
  };
  if (options.resolve) fetchOptions.resolve = options.resolve;
  if (options._request) fetchOptions._request = options._request;

  try {
    const response = await fetch(`https://${urlHost}:${targetPort}/`, fetchOptions);
    const certificate = response.certificate;
    if (!certificate || !certificate.valid_to) {
      return emptyCertificateInfo('No certificate was presented');
    }

    const validToMs = Date.parse(certificate.valid_to);
    if (!Number.isFinite(validToMs)) {
      return emptyCertificateInfo('Certificate expiry date is invalid');
    }

    const validTo = new Date(validToMs).toISOString();
    const daysRemaining = Math.ceil((validToMs - Date.now()) / 86400000);
    const hostnameError = tls.checkServerIdentity(host, certificate);
    const expired = validToMs <= Date.now();
    const valid = !hostnameError && response.certificateAuthorized && !expired;
    let error = null;
    if (expired) error = 'Certificate has expired';
    else if (hostnameError) error = 'Certificate hostname does not match';
    else if (!response.certificateAuthorized) error = 'Certificate chain is not trusted';

    return {
      validTo,
      daysRemaining,
      issuer: certificate.issuer || null,
      valid,
      error,
    };
  } catch (error) {
    const messages = {
      BLOCKED_ADDRESS: 'Request destination blocked by security policy',
      BLOCKED_PORT: 'Request port blocked by security policy',
      DNS_FAILURE: 'Destination name could not be resolved',
      TIMEOUT: 'Certificate connection timed out',
    };
    return emptyCertificateInfo(messages[error?.code] || 'Certificate TLS connection failed');
  }
}

module.exports = { getCertificateInfo, DEFAULT_TIMEOUT_MS };
