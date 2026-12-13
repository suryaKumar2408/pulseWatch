'use strict';

const dns = require('dns').promises;
const net = require('net');
const tls = require('tls');
const { isBlockedAddress } = require('./safeFetch');

const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_PORTS = [443];

function emptyCertificateInfo(error) {
  return {
    validTo: null,
    daysRemaining: null,
    issuer: null,
    valid: false,
    error,
  };
}

function allowedPorts() {
  const extras = process.env.NODE_ENV === 'development'
    ? (process.env.SAFE_FETCH_ALLOWED_PORTS || '')
      .split(',')
      .map((port) => Number(port.trim()))
      .filter((port) => Number.isInteger(port) && port > 0 && port <= 65535)
    : [];
  return new Set([...DEFAULT_PORTS, ...extras]);
}

async function getCertificateInfo(hostname, port, options = {}) {
  const host = String(hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  const targetPort = Number(port || 443);
  if (!host || !Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
    return emptyCertificateInfo('Certificate target is invalid');
  }
  if (!allowedPorts().has(targetPort)) {
    return emptyCertificateInfo('Request port blocked by security policy');
  }

  const resolve = options.resolve
    || ((name) => dns.lookup(name, { all: true, verbatim: true }));
  const tlsConnect = options.tlsConnect || tls.connect;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return emptyCertificateInfo('Certificate connection timed out');
  }

  let socket;
  let timeoutHandle;
  let timedOut = false;
  try {
    const operation = new Promise((resolveResult, reject) => {
      (async () => {
        let answers;
        const literalFamily = net.isIP(host);
        if (literalFamily) {
          answers = [{ address: host, family: literalFamily }];
        } else {
          try {
            answers = await resolve(host);
          } catch {
            throw new Error('Destination name could not be resolved');
          }
        }

        if (timedOut) throw new Error('Certificate connection timed out');
        if (!Array.isArray(answers) || answers.length === 0) {
          throw new Error('Destination name could not be resolved');
        }

        const addresses = answers.map((answer) => {
          const address = String(typeof answer === 'string' ? answer : answer.address || '')
            .replace(/^\[|\]$/g, '');
          const family = net.isIP(address);
          if (!family) throw new Error('Destination name could not be resolved');
          if (isBlockedAddress(address)) {
            throw new Error('Request destination blocked by security policy');
          }
          return { address, family };
        });

        const chosen = addresses[0];
        const isIp = net.isIP(host) !== 0;
        socket = tlsConnect({
          host: chosen.address,
          port: targetPort,
          servername: isIp ? undefined : host,
          rejectUnauthorized: false,
        });
        socket.once('error', reject);
        socket.once('secureConnect', () => {
          const certificate = socket.getPeerCertificate();
          if (!certificate || !certificate.valid_to) {
            reject(new Error('No certificate was presented'));
            return;
          }

          const validToMs = Date.parse(certificate.valid_to);
          if (!Number.isFinite(validToMs)) {
            reject(new Error('Certificate expiry date is invalid'));
            return;
          }
          const validTo = new Date(validToMs).toISOString();
          const daysRemaining = Math.ceil((validToMs - Date.now()) / 86400000);
          const hostnameError = tls.checkServerIdentity(host, certificate);
          const expired = validToMs <= Date.now();
          const valid = !hostnameError && socket.authorized === true && !expired;
          let error = null;
          if (expired) error = 'Certificate has expired';
          else if (hostnameError) error = 'Certificate hostname does not match';
          else if (!socket.authorized) error = 'Certificate chain is not trusted';

          resolveResult({
            validTo,
            daysRemaining,
            issuer: certificate.issuer || null,
            valid,
            error,
          });
        });
      })().catch(reject);
    });

    const timeout = new Promise((_, reject) => {
      timeoutHandle = setTimeout(() => {
        timedOut = true;
        if (socket && typeof socket.destroy === 'function') socket.destroy();
        reject(new Error('Certificate connection timed out'));
      }, timeoutMs);
    });
    return await Promise.race([operation, timeout]);
  } catch (error) {
    const message = [
      'Request destination blocked by security policy',
      'Request port blocked by security policy',
      'Destination name could not be resolved',
      'Certificate connection timed out',
    ].includes(error.message)
      ? error.message
      : 'Certificate TLS connection failed';
    return emptyCertificateInfo(message);
  } finally {
    clearTimeout(timeoutHandle);
    if (socket && typeof socket.destroy === 'function' && !socket.destroyed) socket.destroy();
  }
}

module.exports = { getCertificateInfo, DEFAULT_TIMEOUT_MS };
