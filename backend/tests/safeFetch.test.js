'use strict';

const { Readable } = require('stream');
const zlib = require('zlib');
const { promisify } = require('util');

const gzip = promisify(zlib.gzip);
const { safeFetch, SafeFetchError } = require('../src/net/safeFetch');

function response(status, headers = {}, body = '') {
  return {
    statusCode: status,
    headers,
    body: Readable.from([Buffer.from(body)]),
  };
}

function publicResolver(address = '93.184.216.34') {
  return jest.fn(async () => [{ address, family: address.includes(':') ? 6 : 4 }]);
}

describe('safeFetch URL policy', () => {
  const blockedAddresses = [
    ['unspecified IPv4', 'http://0.0.0.0/'],
    ['loopback IPv4', 'http://127.1/'],
    ['decimal loopback IPv4', 'http://2130706433/'],
    ['octal loopback IPv4', 'http://0177.0.0.1/'],
    ['hex loopback IPv4', 'http://0x7f.1/'],
    ['RFC1918 10/8', 'http://10.1.2.3/'],
    ['RFC1918 172.16/12', 'http://172.31.255.255/'],
    ['RFC1918 192.168/16', 'http://192.168.1.1/'],
    ['link-local', 'http://169.254.1.2/'],
    ['cloud metadata', 'http://169.254.169.254/'],
    ['CGNAT', 'http://100.64.0.1/'],
    ['protocol assignment', 'http://192.0.0.9/'],
    ['documentation', 'http://198.51.100.1/'],
    ['benchmark', 'http://198.18.0.1/'],
    ['multicast', 'http://224.0.0.1/'],
    ['reserved IPv4', 'http://240.0.0.1/'],
    ['broadcast', 'http://255.255.255.255/'],
    ['IPv6 unspecified', 'http://[::]/'],
    ['IPv6 loopback', 'http://[::1]/'],
    ['IPv6 unique-local', 'http://[fd12:3456::1]/'],
    ['IPv6 link-local', 'http://[fe80::1]/'],
    ['IPv6 multicast', 'http://[ff02::1]/'],
    ['IPv6 documentation', 'http://[2001:db8::1]/'],
    ['mapped loopback', 'http://[::ffff:127.0.0.1]/'],
    ['mapped private', 'http://[::ffff:10.0.0.1]/'],
  ];

  test.each(blockedAddresses)('blocks %s', async (_label, url) => {
    await expect(safeFetch(url, { _request: jest.fn() }))
      .rejects.toMatchObject({ code: 'BLOCKED_ADDRESS' });
  });

  test.each([
    'ftp://example.com/',
    'file:///etc/passwd',
    'http://user:pass@example.com/',
    'http://@example.com/',
  ])('rejects disallowed URL %s', async (url) => {
    await expect(safeFetch(url, { _request: jest.fn() }))
      .rejects.toBeInstanceOf(SafeFetchError);
  });

  it('only allows ports 80 and 443 unless an explicit local allowlist is supplied', async () => {
    const request = jest.fn();
    await expect(safeFetch('https://example.com:8443/', {
      resolve: publicResolver(),
      _request: request,
    })).rejects.toMatchObject({ code: 'BLOCKED_PORT' });
    expect(request).not.toHaveBeenCalled();

    const allowed = await safeFetch('http://example.com:8080/', {
      resolve: publicResolver(),
      allowedPorts: [8080],
      _request: async () => response(200),
    });
    expect(allowed.status).toBe(200);
  });

  it('uses the environment port allowlist only in development', async () => {
    const previousEnvironment = process.env.NODE_ENV;
    const previousPorts = process.env.SAFE_FETCH_ALLOWED_PORTS;
    process.env.NODE_ENV = 'development';
    process.env.SAFE_FETCH_ALLOWED_PORTS = '8081, 9090';
    try {
      const result = await safeFetch('http://example.com:8081/', {
        resolve: publicResolver(),
        _request: async () => response(200),
      });
      expect(result.status).toBe(200);
    } finally {
      if (previousEnvironment === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousEnvironment;
      if (previousPorts === undefined) delete process.env.SAFE_FETCH_ALLOWED_PORTS;
      else process.env.SAFE_FETCH_ALLOWED_PORTS = previousPorts;
    }
  });

  it('rejects if any DNS answer is blocked and fails closed on DNS errors', async () => {
    await expect(safeFetch('https://mixed.example/', {
      resolve: jest.fn(async () => [
        { address: '93.184.216.34', family: 4 },
        { address: '10.0.0.4', family: 4 },
      ]),
      _request: jest.fn(),
    })).rejects.toMatchObject({ code: 'BLOCKED_ADDRESS' });

    await expect(safeFetch('https://missing.example/', {
      resolve: jest.fn().mockRejectedValue(new Error('private resolver detail')),
      _request: jest.fn(),
    })).rejects.toMatchObject({
      code: 'DNS_FAILURE',
      message: expect.not.stringContaining('private resolver detail'),
    });
  });

  it('resolves once and connects to the validated IP with original Host and TLS name', async () => {
    const resolve = publicResolver('93.184.216.34');
    let requestOptions;
    await safeFetch('https://example.com/status', {
      resolve,
      _request: async (_url, options) => {
        requestOptions = options;
        return response(200);
      },
    });

    expect(resolve).toHaveBeenCalledTimes(1);
    expect(requestOptions.hostname).toBe('example.com');
    expect(requestOptions.servername).toBe('example.com');
    expect(requestOptions.headers.host).toBe('example.com');
    expect(requestOptions.lookup).toEqual(expect.any(Function));
    const lookupResult = await new Promise((resolveLookup, reject) => {
      requestOptions.lookup('example.com', {}, (error, address, family) => {
        if (error) reject(error);
        else resolveLookup({ address, family });
      });
    });
    expect(lookupResult).toEqual({ address: '93.184.216.34', family: 4 });
  });

  it('re-resolves and rejects a redirect to a private address', async () => {
    const request = jest.fn()
      .mockResolvedValueOnce(response(302, { location: 'http://redirect.example/private' }))
      .mockResolvedValueOnce(response(200));
    const resolve = jest.fn()
      .mockResolvedValueOnce([{ address: '93.184.216.34', family: 4 }])
      .mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }]);

    await expect(safeFetch('https://start.example/', { resolve, _request: request }))
      .rejects.toMatchObject({ code: 'BLOCKED_ADDRESS' });
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('can inspect a TLS certificate while returning redirects without following them', async () => {
    const certificate = {
      valid_to: 'Dec 31 23:59:59 2030 GMT',
      issuer: { CN: 'Test CA' },
    };
    const request = jest.fn(async (_url, options) => ({
      ...response(302, { location: 'https://other.example/next' }),
      certificate,
      certificateAuthorized: false,
      authorizationError: new Error('certificate expired'),
      requestOptions: options,
    }));

    const result = await safeFetch('https://example.com:443/', {
      captureCertificate: true,
      allowInvalidCertificate: true,
      followRedirects: false,
      resolve: publicResolver(),
      _request: request,
    });

    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][1].rejectUnauthorized).toBe(false);
    expect(request.mock.calls[0][1].agent).toBe(false);
    expect(result).toEqual(expect.objectContaining({
      status: 302,
      certificate,
      certificateAuthorized: false,
    }));
  });

  it('follows no more than three redirects', async () => {
    const request = jest.fn(async () => response(302, { location: '/next' }));
    await expect(safeFetch('https://example.com/start', {
      resolve: publicResolver(),
      _request: request,
    })).rejects.toMatchObject({ code: 'TOO_MANY_REDIRECTS' });
    expect(request).toHaveBeenCalledTimes(4);
  });

  it('drops authorization and configured credential headers across origins and never sends cookies', async () => {
    const request = jest.fn()
      .mockResolvedValueOnce(response(302, { location: 'https://other.example/next' }))
      .mockResolvedValueOnce(response(200));
    await safeFetch('https://example.com/start', {
      headers: {
        Authorization: 'Bearer sensitive',
        Cookie: 'session=sensitive',
        'X-API-Key': 'private-custom-key',
        'X-Trace': 'kept',
      },
      sensitiveHeaders: ['X-API-Key'],
      resolve: publicResolver(),
      _request: request,
    });

    expect(request.mock.calls[0][1].headers.authorization).toBe('Bearer sensitive');
    expect(request.mock.calls[0][1].headers['x-api-key']).toBe('private-custom-key');
    expect(request.mock.calls[0][1].headers.cookie).toBeUndefined();
    expect(request.mock.calls[1][1].headers.authorization).toBeUndefined();
    expect(request.mock.calls[1][1].headers.cookie).toBeUndefined();
    expect(request.mock.calls[1][1].headers['x-api-key']).toBeUndefined();
    expect(request.mock.calls[1][1].headers['x-trace']).toBe('kept');
    expect(request.mock.calls[0][1].headers['user-agent']).toBe('PulseWatch/1.0');
  });

  it('caps the fully-read response body', async () => {
    const body = Readable.from([Buffer.from('12345')]);
    const destroy = jest.spyOn(body, 'destroy');
    await expect(safeFetch('https://example.com/', {
      maxResponseBytes: 4,
      resolve: publicResolver(),
      _request: async () => ({ statusCode: 200, headers: {}, body }),
    })).rejects.toMatchObject({ code: 'TOO_LARGE' });
    expect(destroy).toHaveBeenCalled();
  });

  it('returns the fully-read bounded response body for rule evaluation', async () => {
    const result = await safeFetch('https://example.com/', {
      resolve: publicResolver(),
      _request: async () => response(200, {}, 'status=ready'),
    });

    expect(result.bodyText).toBe('status=ready');
    expect(result.body).toBeNull();
  });

  it('rejects invalid limits instead of accidentally disabling them', async () => {
    await expect(safeFetch('https://example.com/', {
      maxResponseBytes: Infinity,
      resolve: publicResolver(),
      _request: jest.fn(),
    })).rejects.toMatchObject({ code: 'REQUEST_FAILED' });
  });

  it('caps decompressed response bytes', async () => {
    const compressed = await gzip(Buffer.from('a'.repeat(2048)));
    await expect(safeFetch('https://example.com/', {
      maxResponseBytes: 128,
      resolve: publicResolver(),
      _request: async () => ({
        statusCode: 200,
        headers: { 'content-encoding': 'gzip' },
        body: Readable.from([compressed]),
      }),
    })).rejects.toMatchObject({ code: 'TOO_LARGE' });
  });

  it('applies a hard timeout and exposes no internal error details', async () => {
    await expect(safeFetch('https://example.com/', {
      timeoutMs: 20,
      resolve: publicResolver(),
      _request: () => new Promise(() => {}),
    })).rejects.toMatchObject({
      code: 'TIMEOUT',
      message: expect.not.stringMatching(/example\.com|internal/i),
    });
  });

  it('returns a sanitized typed TLS error', async () => {
    const failure = new Error('certificate details should not escape');
    failure.code = 'ERR_TLS_CERT_ALTNAME_INVALID';
    await expect(safeFetch('https://example.com/', {
      resolve: publicResolver(),
      _request: async () => { throw failure; },
    })).rejects.toMatchObject({
      code: 'TLS_ERROR',
      message: expect.not.stringContaining('certificate details'),
    });
  });
});
