'use strict';

const dns = require('dns').promises;
const net = require('net');
const tls = require('tls');
const { isBlockedAddress } = require('./safeFetch');
const { BLOCKED_PORTS } = require('../lib/ssrf');

const DEFAULT_TIMEOUT_MS = 10_000;
const EXPIRING_SOON_DAYS = 14;
const DAY_MS = 86_400_000;

const CERT_STATUS = Object.freeze({
  VALID: 'VALID',
  EXPIRING_SOON: 'EXPIRING_SOON',
  EXPIRED: 'EXPIRED',
  INVALID: 'INVALID',
  CHECK_FAILED: 'CHECK_FAILED',
  NOT_APPLICABLE: 'NOT_APPLICABLE',
});

function computeDaysRemaining(expiresAtMs, nowMs = Date.now()) {
  if (!Number.isFinite(expiresAtMs)) return null;
  const days = Math.ceil((expiresAtMs - nowMs) / DAY_MS);
  return days === 0 ? 0 : days;
}

function emptyCertificateInfo(error, errorCode = 'CHECK_FAILED', checkedAt = new Date().toISOString()) {
  return {
    status: CERT_STATUS.CHECK_FAILED,
    valid: false,
    expiresAt: null,
    validTo: null,
    validFrom: null,
    daysRemaining: null,
    issuer: null,
    errorCode,
    authorizationError: null,
    error,
    lastCheckedAt: checkedAt,
  };
}

function notApplicableCertificateInfo(now = new Date()) {
  const checkedAt = now instanceof Date ? now.toISOString() : new Date(now).toISOString();
  return {
    status: CERT_STATUS.NOT_APPLICABLE,
    valid: false,
    expiresAt: null,
    validTo: null,
    validFrom: null,
    daysRemaining: null,
    issuer: null,
    errorCode: null,
    authorizationError: null,
    error: null,
    lastCheckedAt: checkedAt,
  };
}

function normalizeAuthorizationError(authError) {
  if (!authError) return { code: null, message: null };
  if (typeof authError === 'string') return { code: authError, message: authError };
  const code = typeof authError.code === 'string' && authError.code
    ? authError.code
    : (authError.message || String(authError));
  return { code, message: authError.message || String(authError) };
}

function classifyTlsError(error) {
  const code = error?.code;
  if (code === 'BLOCKED_ADDRESS') {
    return { errorCode: 'BLOCKED_ADDRESS', error: 'Request destination blocked by security policy' };
  }
  if (code === 'BLOCKED_PORT') {
    return { errorCode: 'BLOCKED_PORT', error: 'Request port blocked by security policy' };
  }
  if (code === 'DNS_FAILURE') {
    return { errorCode: 'DNS_FAILURE', error: 'Destination name could not be resolved' };
  }
  if (code === 'TIMEOUT' || code === 'ETIMEDOUT') {
    return { errorCode: 'TIMEOUT', error: 'Certificate connection timed out' };
  }
  if (code === 'NO_CERTIFICATE') {
    return { errorCode: 'NO_CERTIFICATE', error: 'No certificate was presented' };
  }
  if (code === 'INVALID_CERTIFICATE_DATE') {
    return { errorCode: 'INVALID_CERTIFICATE_DATE', error: 'Certificate expiry date is invalid' };
  }
  if (typeof code === 'string' && code) {
    return { errorCode: code, error: 'Certificate TLS connection failed' };
  }
  return { errorCode: 'TLS_HANDSHAKE_FAILED', error: 'Certificate TLS connection failed' };
}

function createCodedError(code, message) {
  const error = new Error(message || code);
  error.code = code;
  return error;
}

function destroySocketSafely(socket) {
  if (socket && typeof socket.destroy === 'function' && !socket.destroyed) {
    try {
      socket.destroy();
    } catch {
      // Never throw while closing an inspection socket.
    }
  }
}

async function resolveAndValidateHost(host, resolve) {
  const literalFamily = net.isIP(host);
  let answers;
  if (literalFamily) {
    answers = [{ address: host, family: literalFamily }];
  } else {
    try {
      answers = await resolve(host);
    } catch {
      throw createCodedError('DNS_FAILURE', 'Destination name could not be resolved');
    }
  }

  if (!Array.isArray(answers) || answers.length === 0) {
    throw createCodedError('DNS_FAILURE', 'Destination name could not be resolved');
  }

  const validated = answers.map((answer) => {
    const rawAddress = typeof answer === 'string' ? answer : answer?.address || '';
    const address = String(rawAddress).replace(/^\[|\]$/g, '').toLowerCase();
    const family = net.isIP(address);
    if (!family) throw createCodedError('DNS_FAILURE', 'Destination name could not be resolved');
    if (isBlockedAddress(address)) {
      throw createCodedError('BLOCKED_ADDRESS', 'Request destination blocked by security policy');
    }
    return { address, family };
  });

  return validated[0];
}

function isInvalidSelfSignedCode(code) {
  return code === 'DEPTH_ZERO_SELF_SIGNED_CERT' || code === 'SELF_SIGNED_CERT_IN_CHAIN';
}

function evaluatePeerCertificate(host, certificate, socketAuthorized, rawAuthError, nowMs) {
  if (!certificate || !certificate.valid_to) {
    throw createCodedError('NO_CERTIFICATE', 'No certificate was presented');
  }

  const validToMs = Date.parse(certificate.valid_to);
  if (!Number.isFinite(validToMs)) {
    throw createCodedError('INVALID_CERTIFICATE_DATE', 'Certificate expiry date is invalid');
  }

  const validFromMs = certificate.valid_from ? Date.parse(certificate.valid_from) : NaN;
  const validTo = new Date(validToMs).toISOString();
  const validFrom = Number.isFinite(validFromMs) ? new Date(validFromMs).toISOString() : null;
  const daysRemaining = computeDaysRemaining(validToMs, nowMs);
  const checkedAt = new Date(nowMs).toISOString();

  const hostnameError = tls.checkServerIdentity(host, certificate);
  const expired = validToMs <= nowMs;
  const auth = normalizeAuthorizationError(rawAuthError);
  const authorized = socketAuthorized === true;

  let status;
  let valid = false;
  let errorCode = null;
  let error = null;

  if (expired) {
    status = CERT_STATUS.EXPIRED;
    errorCode = 'CERT_EXPIRED';
    error = 'Certificate has expired';
  } else if (hostnameError) {
    status = CERT_STATUS.INVALID;
    errorCode = hostnameError.code || 'ERR_TLS_CERT_ALTNAME_INVALID';
    error = 'Certificate hostname does not match';
  } else if (!authorized) {
    status = CERT_STATUS.INVALID;
    errorCode = auth.code || 'CERT_UNTRUSTED';
    error = isInvalidSelfSignedCode(auth.code)
      ? 'Certificate is self-signed'
      : 'Certificate chain is not trusted';
  } else if (daysRemaining !== null && daysRemaining <= EXPIRING_SOON_DAYS) {
    status = CERT_STATUS.EXPIRING_SOON;
    valid = true;
  } else {
    status = CERT_STATUS.VALID;
    valid = true;
  }

  const result = {
    status,
    valid,
    expiresAt: validTo,
    validTo,
    validFrom,
    daysRemaining,
    issuer: certificate.issuer || null,
    errorCode,
    authorizationError: auth.code,
    error,
    lastCheckedAt: checkedAt,
  };

  if (typeof certificate.fingerprint256 === 'string' && certificate.fingerprint256) {
    result.fingerprint256 = certificate.fingerprint256;
  }

  return result;
}

async function getCertificateInfo(hostname, port, options = {}) {
  const nowMs = options.now
    ? new Date(typeof options.now === 'function' ? options.now() : options.now).getTime()
    : Date.now();
  const checkedAt = new Date(nowMs).toISOString();

  const host = String(hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  const targetPort = Number(port || 443);
  if (!host || !Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
    return emptyCertificateInfo('Certificate target is invalid', 'INVALID_TARGET', checkedAt);
  }
  if (BLOCKED_PORTS.has(targetPort)) {
    return emptyCertificateInfo('Request port blocked by security policy', 'BLOCKED_PORT', checkedAt);
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return emptyCertificateInfo('Certificate connection timed out', 'TIMEOUT', checkedAt);
  }

  const resolve = options.resolve
    || ((name) => dns.lookup(name, { all: true, verbatim: true }));
  const tlsConnect = options.tlsConnect || tls.connect;

  let socket;
  let timeoutHandle;
  let timedOut = false;

  try {
    const operation = (async () => {
      const chosen = await resolveAndValidateHost(host, resolve);
      if (timedOut) throw createCodedError('TIMEOUT', 'Certificate connection timed out');

      const isIp = net.isIP(host) !== 0;
      return new Promise((resolveResult, reject) => {
        let settled = false;
        const finish = (fn, value) => {
          if (settled) return;
          settled = true;
          fn(value);
        };

        try {
          // rejectUnauthorized: false is used ONLY here so expired/invalid certs can be inspected.
          // socket.authorizationError and tls.checkServerIdentity are explicitly checked below.
          socket = tlsConnect({
            host: chosen.address,
            port: targetPort,
            servername: isIp ? undefined : host,
            rejectUnauthorized: false,
          });
        } catch (err) {
          finish(reject, err);
          return;
        }

        if (typeof socket.setTimeout === 'function') {
          socket.setTimeout(timeoutMs, () => {
            timedOut = true;
            destroySocketSafely(socket);
            finish(reject, createCodedError('TIMEOUT', 'Certificate connection timed out'));
          });
        }

        socket.once('error', (err) => {
          finish(reject, err);
        });

        socket.once('secureConnect', () => {
          try {
            const certificate = typeof socket.getPeerCertificate === 'function'
              ? socket.getPeerCertificate(false)
              : null;
            const evaluated = evaluatePeerCertificate(
              host,
              certificate,
              socket.authorized === true,
              socket.authorizationError,
              nowMs,
            );
            finish(resolveResult, evaluated);
          } catch (err) {
            finish(reject, err);
          } finally {
            destroySocketSafely(socket);
          }
        });
      });
    })();

    const timeout = new Promise((_, reject) => {
      timeoutHandle = setTimeout(() => {
        timedOut = true;
        destroySocketSafely(socket);
        reject(createCodedError('TIMEOUT', 'Certificate connection timed out'));
      }, timeoutMs);
      if (typeof timeoutHandle.unref === 'function') timeoutHandle.unref();
    });

    return await Promise.race([operation, timeout]);
  } catch (error) {
    const { errorCode, error: message } = classifyTlsError(error);
    return emptyCertificateInfo(message, errorCode, checkedAt);
  } finally {
    clearTimeout(timeoutHandle);
    destroySocketSafely(socket);
  }
}

module.exports = {
  getCertificateInfo,
  notApplicableCertificateInfo,
  computeDaysRemaining,
  CERT_STATUS,
  DEFAULT_TIMEOUT_MS,
  EXPIRING_SOON_DAYS,
};
