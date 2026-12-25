'use strict';

const dns = require('dns').promises;
const http = require('http');
const https = require('https');
const net = require('net');
const zlib = require('zlib');
const { URL } = require('url');

const USER_AGENT = 'PulseWatch/1.0';
const DEFAULT_MAX_RESPONSE_BYTES = 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_PORTS = [80, 443];

const ERROR_MESSAGES = Object.freeze({
  BLOCKED_ADDRESS: 'Request destination blocked by security policy',
  BLOCKED_PORT: 'Request port blocked by security policy',
  TIMEOUT: 'Request timed out',
  TOO_LARGE: 'Response exceeded the configured size limit',
  TOO_MANY_REDIRECTS: 'Response exceeded the redirect limit',
  DNS_FAILURE: 'Destination name could not be resolved',
  TLS_ERROR: 'Secure connection failed',
  INVALID_URL: 'Request URL is invalid',
  REQUEST_FAILED: 'Request failed',
  CONNECTION_ERROR: 'Connection failed',
});

class SafeFetchError extends Error {
  constructor(code) {
    super(ERROR_MESSAGES[code] || ERROR_MESSAGES.REQUEST_FAILED);
    this.name = 'SafeFetchError';
    this.code = ERROR_MESSAGES[code] ? code : 'REQUEST_FAILED';
  }
}

const ipv4Ranges = [
  ['0.0.0.0', '0.255.255.255'],
  ['10.0.0.0', '10.255.255.255'],
  ['100.64.0.0', '100.127.255.255'],
  ['127.0.0.0', '127.255.255.255'],
  ['169.254.0.0', '169.254.255.255'],
  ['172.16.0.0', '172.31.255.255'],
  ['192.0.0.0', '192.0.0.255'],
  ['192.0.2.0', '192.0.2.255'],
  ['192.88.99.0', '192.88.99.255'],
  ['192.168.0.0', '192.168.255.255'],
  ['198.18.0.0', '198.19.255.255'],
  ['198.51.100.0', '198.51.100.255'],
  ['203.0.113.0', '203.0.113.255'],
  ['224.0.0.0', '239.255.255.255'],
  ['240.0.0.0', '255.255.255.255'],
].map(([start, end]) => [ipv4ToNumber(start), ipv4ToNumber(end)]);

function ipv4ToNumber(address) {
  return address.split('.').reduce((value, part) => (value * 256) + Number(part), 0);
}

function expandIpv6(address) {
  let value = address.toLowerCase();
  if (value.includes('.')) {
    const lastColon = value.lastIndexOf(':');
    const ipv4 = value.slice(lastColon + 1);
    if (net.isIPv4(ipv4)) {
      const number = ipv4ToNumber(ipv4);
      value = `${value.slice(0, lastColon)}:${(number >>> 16).toString(16)}:${(number & 0xffff).toString(16)}`;
    }
  }

  const halves = value.split('::');
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves[1] ? halves[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  return [...left, ...Array(missing).fill('0'), ...right]
    .map((part) => parseInt(part || '0', 16));
}

function ipv6ToBigInt(address) {
  const parts = expandIpv6(address);
  if (!parts || parts.length !== 8 || parts.some(Number.isNaN)) return null;
  return parts.reduce((value, part) => (value << 16n) | BigInt(part), 0n);
}

function isBlockedAddress(address) {
  const version = net.isIP(address);
  if (version === 4) {
    const number = ipv4ToNumber(address);
    return ipv4Ranges.some(([start, end]) => number >= start && number <= end);
  }
  if (version !== 6) return true;

  const value = ipv6ToBigInt(address);
  if (value === null) return true;

  const mappedPrefix = value >> 32n;
  if (mappedPrefix === 0xffffn) {
    const mappedIpv4 = Number(value & 0xffffffffn);
    const mappedAddress = [
      (mappedIpv4 >>> 24) & 255,
      (mappedIpv4 >>> 16) & 255,
      (mappedIpv4 >>> 8) & 255,
      mappedIpv4 & 255,
    ].join('.');
    return isBlockedAddress(mappedAddress);
  }

  const globalUnicastStart = ipv6ToBigInt('2000::');
  const globalUnicastEnd = ipv6ToBigInt('3fff:ffff:ffff:ffff:ffff:ffff:ffff:ffff');
  if (value < globalUnicastStart || value > globalUnicastEnd) return true;

  return [
    ['2001::', '2001:1ff:ffff:ffff:ffff:ffff:ffff:ffff'],
    ['2001:db8::', '2001:db8:ffff:ffff:ffff:ffff:ffff:ffff'],
    ['2002::', '2002:ffff:ffff:ffff:ffff:ffff:ffff:ffff'],
    ['3fff::', '3fff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'],
  ].some(([start, end]) => value >= ipv6ToBigInt(start) && value <= ipv6ToBigInt(end));
}

function normalizedIp(address) {
  if (net.isIP(address)) return address.toLowerCase();
  try {
    const parsed = new URL(`http://${address}/`);
    const candidate = parsed.hostname.replace(/^\[|\]$/g, '');
    return net.isIP(candidate) ? candidate.toLowerCase() : null;
  } catch {
    return null;
  }
}

function parseAllowedPorts(options) {
  if (options.allowedPorts) return new Set(options.allowedPorts.map(Number));
  const extra = process.env.NODE_ENV === 'development'
    ? (process.env.SAFE_FETCH_ALLOWED_PORTS || '')
      .split(',')
      .map((port) => Number(port.trim()))
      .filter((port) => Number.isInteger(port) && port > 0 && port <= 65535)
    : [];
  return new Set([...DEFAULT_PORTS, ...extra]);
}

function hasCredentials(url, rawUrl) {
  const authority = String(rawUrl).trim().match(/^(?:[a-z][a-z\d+.-]*:)?\/\/([^/?#]*)/i)?.[1];
  return Boolean(url.username || url.password || (authority && authority.includes('@')));
}

function headerValue(headers, name) {
  if (typeof headers.get === 'function') return headers.get(name);
  const key = Object.keys(headers).find((candidate) => candidate.toLowerCase() === name);
  return key ? headers[key] : undefined;
}

function responseHeaders(headers = {}) {
  const normalized = {};
  const entries = [];
  if (typeof headers.forEach === 'function') headers.forEach((value, name) => entries.push([name, value]));
  else entries.push(...Object.entries(headers));
  for (const [name, value] of entries) {
    const key = name.toLowerCase();
    if (key !== 'set-cookie') normalized[key] = value;
  }
  return {
    get(name) {
      const value = normalized[name.toLowerCase()];
      return Array.isArray(value) ? value.join(', ') : (value ?? null);
    },
  };
}

function makeRequestOptions(url, address, family, method, headers, options) {
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const isIp = net.isIP(hostname) !== 0;
  return {
    protocol: url.protocol,
    hostname,
    port: Number(url.port || (url.protocol === 'https:' ? 443 : 80)),
    path: `${url.pathname}${url.search}`,
    method,
    headers: {
      ...headers,
      'accept-encoding': headers['accept-encoding'] || 'gzip, deflate, br',
      host: url.host,
      'user-agent': USER_AGENT,
    },
    family,
    servername: url.protocol === 'https:' && !isIp ? hostname : undefined,
    rejectUnauthorized: options.allowInvalidCertificate ? false : undefined,
    captureCertificate: Boolean(options.captureCertificate),
    // A resumed TLS session has no peer certificate. Certificate checks therefore use a
    // fresh connection instead of the shared agent, which caches sessions per host.
    ...(options.captureCertificate ? { agent: false } : {}),
    lookup(_hostname, lookupOptions, callback) {
      if (typeof lookupOptions === 'function') callback = lookupOptions;
      callback(null, address, family);
    },
  };
}

function requestOnce(_url, requestOptions, signal) {
  return new Promise((resolve, reject) => {
    const requestModule = requestOptions.protocol === 'https:' ? https : http;
    const nativeOptions = { ...requestOptions };
    const captureCertificate = nativeOptions.captureCertificate;
    delete nativeOptions.body;
    delete nativeOptions.captureCertificate;
    let incomingResponse;
    const cleanup = () => signal.removeEventListener('abort', abort);
    const request = requestModule.request(nativeOptions, (incoming) => {
      incomingResponse = incoming;
      incoming.once('error', cleanup);
      incoming.once('end', cleanup);
      incoming.once('close', cleanup);
      const peerCertificate = captureCertificate && typeof incoming.socket?.getPeerCertificate === 'function'
        ? incoming.socket.getPeerCertificate(true)
        : undefined;
      resolve({
        statusCode: incoming.statusCode,
        headers: incoming.headers,
        body: incoming,
        ...(captureCertificate ? {
          certificate: peerCertificate,
          certificateAuthorized: incoming.socket?.authorized === true,
        } : {}),
      });
    });

    const abort = () => {
      const error = new SafeFetchError('TIMEOUT');
      request.destroy(error);
      if (incomingResponse && !incomingResponse.destroyed) incomingResponse.destroy(error);
    };
    request.once('error', (error) => {
      cleanup();
      reject(error);
    });
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener('abort', abort, { once: true });
    request.once('close', () => {
      if (!incomingResponse) cleanup();
    });

    const body = requestOptions.body;
    if (body !== undefined && body !== null) request.write(body);
    request.end();
  });
}

async function readResponseBody(rawResponse, maxBytes) {
  let bodyStream = rawResponse.body;
  if (!bodyStream) return '';
  if (typeof bodyStream[Symbol.asyncIterator] !== 'function') {
    if (typeof bodyStream.cancel === 'function') await bodyStream.cancel();
    return '';
  }

  const encoding = String(headerValue(rawResponse.headers || {}, 'content-encoding') || '').toLowerCase();
  const encodings = encoding.split(',').map((item) => item.trim()).filter(Boolean).reverse();
  for (const item of encodings) {
    if (item === 'gzip' || item === 'x-gzip') bodyStream = bodyStream.pipe(zlib.createGunzip());
    else if (item === 'deflate') bodyStream = bodyStream.pipe(zlib.createInflate());
    else if (item === 'br') bodyStream = bodyStream.pipe(zlib.createBrotliDecompress());
    else if (item !== 'identity') throw new SafeFetchError('REQUEST_FAILED');
  }

  let size = 0;
  const chunks = [];
  try {
    for await (const chunk of bodyStream) {
      const buffer = Buffer.from(chunk);
      size += buffer.length;
      if (size > maxBytes) {
        if (typeof rawResponse.body.destroy === 'function') rawResponse.body.destroy();
        else if (typeof rawResponse.body.cancel === 'function') rawResponse.body.cancel().catch(() => {});
        if (bodyStream !== rawResponse.body) bodyStream.destroy();
        throw new SafeFetchError('TOO_LARGE');
      }
      chunks.push(buffer);
    }
  } catch (error) {
    if (error instanceof SafeFetchError) throw error;
    if (size > maxBytes) throw new SafeFetchError('TOO_LARGE');
    throw error;
  }
  return Buffer.concat(chunks).toString('utf8');
}

function sanitizeError(error) {
  if (error instanceof SafeFetchError) return error;
  const code = error?.code || error?.cause?.code;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || String(code || '').startsWith('EAI_')) {
    return new SafeFetchError('DNS_FAILURE');
  }
  if (
    String(code || '').startsWith('ERR_TLS_') ||
    String(code || '').startsWith('ERR_SSL_') ||
    String(code || '').includes('CERT')
  ) return new SafeFetchError('TLS_ERROR');
  if ([
    'ECONNREFUSED',
    'ECONNRESET',
    'ECONNABORTED',
    'ENETUNREACH',
    'ENETDOWN',
    'EHOSTUNREACH',
    'EHOSTDOWN',
    'EPIPE',
    'ETIMEDOUT',
  ].includes(code)) return new SafeFetchError('CONNECTION_ERROR');
  return new SafeFetchError('REQUEST_FAILED');
}

async function safeFetch(rawUrl, options = {}) {
  let initialUrl;
  try {
    initialUrl = new URL(rawUrl);
  } catch {
    throw new SafeFetchError('INVALID_URL');
  }

  if (
    !['http:', 'https:'].includes(initialUrl.protocol) ||
    hasCredentials(initialUrl, rawUrl)
  ) throw new SafeFetchError('INVALID_URL');

  const controller = new AbortController();
  const externalSignal = options.signal;
  let timedOut = false;
  let timeoutHandle;
  let rejectExternalAbort;
  const timeoutMs = Number(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const maxBytes = Number(options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || !Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new SafeFetchError('REQUEST_FAILED');
  }
  if (externalSignal?.aborted) throw new SafeFetchError('TIMEOUT');
  const forwardAbort = () => {
    controller.abort();
    rejectExternalAbort(new SafeFetchError('TIMEOUT'));
  };
  const externalAbort = new Promise((_, reject) => {
    rejectExternalAbort = reject;
  });
  if (externalSignal) externalSignal.addEventListener('abort', forwardAbort, { once: true });

  const operation = (async () => {
    let url = initialUrl;
    let method = String(options.method || 'GET').toUpperCase();
    let body = options.body;
    let headers = {};
    for (const [name, value] of Object.entries(options.headers || {})) {
      const key = name.toLowerCase();
      if (!['cookie', 'host', 'user-agent', 'set-cookie'].includes(key)) headers[key] = value;
    }
    const allowedPorts = parseAllowedPorts(options);
    const sensitiveHeaders = new Set(
      (Array.isArray(options.sensitiveHeaders) ? options.sensitiveHeaders : [])
        .map((name) => String(name).toLowerCase()),
    );
    const resolver = options.resolve || ((hostname) => dns.lookup(hostname, { all: true, verbatim: true }));
    const requestImpl = options._request || requestOnce;

    for (let redirects = 0; ; redirects++) {
      if (controller.signal.aborted) throw new SafeFetchError('TIMEOUT');

      const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
      if (!allowedPorts.has(port)) throw new SafeFetchError('BLOCKED_PORT');

      const hostname = url.hostname.replace(/^\[|\]$/g, '');
      let answers;
      const literal = normalizedIp(hostname);
      if (literal) {
        answers = [{ address: literal, family: net.isIP(literal) }];
      } else {
        try {
          answers = await resolver(hostname);
        } catch {
          throw new SafeFetchError('DNS_FAILURE');
        }
      }

      if (controller.signal.aborted) throw new SafeFetchError('TIMEOUT');
      if (!Array.isArray(answers) || answers.length === 0) throw new SafeFetchError('DNS_FAILURE');
      const validated = answers.map((answer) => {
        const address = normalizedIp(typeof answer === 'string' ? answer : answer.address);
        if (!address) throw new SafeFetchError('DNS_FAILURE');
        if (isBlockedAddress(address)) throw new SafeFetchError('BLOCKED_ADDRESS');
        return { address, family: net.isIP(address) };
      });

      const chosen = validated[0];
      const requestOptions = makeRequestOptions(
        url,
        chosen.address,
        chosen.family,
        method,
        headers,
        options,
      );
      requestOptions.body = body;
      const rawResponse = await requestImpl(url.toString(), requestOptions, controller.signal);
      const bodyText = await readResponseBody(rawResponse, maxBytes);

      const status = Number(rawResponse.statusCode ?? rawResponse.status);
      const location = headerValue(rawResponse.headers || {}, 'location');
      if (
        options.followRedirects !== false
        && [301, 302, 303, 307, 308].includes(status)
        && location
      ) {
        if (redirects >= 3) throw new SafeFetchError('TOO_MANY_REDIRECTS');
        const nextUrl = new URL(location, url);
        if (!['http:', 'https:'].includes(nextUrl.protocol) || hasCredentials(nextUrl, location)) {
          throw new SafeFetchError('INVALID_URL');
        }
        if (nextUrl.origin !== url.origin) {
          delete headers.authorization;
          delete headers['proxy-authorization'];
          for (const name of sensitiveHeaders) delete headers[name];
        }
        if ([301, 302, 303].includes(status) && method !== 'GET' && method !== 'HEAD') {
          method = 'GET';
          body = undefined;
          delete headers['content-length'];
          delete headers['content-type'];
        }
        url = nextUrl;
        continue;
      }

      return {
        status,
        ok: status >= 200 && status < 300,
        headers: responseHeaders(rawResponse.headers),
        body: null,
        bodyText,
        ...(options.captureCertificate ? {
          certificate: rawResponse.certificate,
          certificateAuthorized: rawResponse.certificateAuthorized === true,
        } : {}),
      };
    }
  })();

  const timeout = new Promise((_, reject) => {
    timeoutHandle = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new SafeFetchError('TIMEOUT'));
    }, timeoutMs);
  });

  try {
    return await Promise.race([operation, timeout, externalAbort]);
  } catch (error) {
    if (timedOut || controller.signal.aborted) throw new SafeFetchError('TIMEOUT');
    throw sanitizeError(error);
  } finally {
    clearTimeout(timeoutHandle);
    if (externalSignal) externalSignal.removeEventListener('abort', forwardAbort);
  }
}

module.exports = { safeFetch, SafeFetchError, isBlockedAddress };
