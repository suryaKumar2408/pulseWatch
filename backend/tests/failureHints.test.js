'use strict';

const { explainFailure } = require('../src/lib/explainFailure');

const cases = [
  ['HTTP 401', { statusCode: 401 }, /credentials|authentication/i],
  ['HTTP 403', { statusCode: 403 }, /permission|access/i],
  ['HTTP 404', { statusCode: 404 }, /URL|endpoint|route/i],
  ['HTTP 429', { statusCode: 429 }, /rate limit|retry/i],
  ['HTTP 500', { statusCode: 500 }, /server|service/i],
  ['HTTP 502', { statusCode: 502 }, /upstream|proxy/i],
  ['HTTP 503', { statusCode: 503 }, /unavailable|server/i],
  ['HTTP 504', { statusCode: 504 }, /timeout|upstream/i],
  ['DNS failure code', { errorCode: 'DNS_ERROR' }, /DNS|hostname/i],
  ['DNS failure message', { errorMessage: 'DNS resolution failed' }, /DNS|hostname/i],
  ['connection refused', { errorCode: 'ECONNREFUSED' }, /connection|service/i],
  ['connection error', { errorCode: 'CONNECTION_ERROR' }, /connection|network/i],
  ['request timeout', { errorCode: 'TIMEOUT' }, /timed out|timeout/i],
  ['TLS error', { errorCode: 'TLS_ERROR' }, /certificate|TLS/i],
  ['expired certificate', { errorMessage: 'certificate has expired' }, /expired|certificate/i],
  ['invalid certificate', { errorMessage: 'certificate is invalid' }, /certificate|TLS/i],
  ['blocked address', { errorCode: 'BLOCKED_ADDRESS' }, /safety rule|private|address/i],
  ['blocked port', { errorCode: 'BLOCKED_PORT' }, /safety rule|port/i],
  ['SSRF blocked', { errorCode: 'SSRF_BLOCKED' }, /safety rule/i],
  ['empty 200 body', { statusCode: 200, errorCode: 'RULE_FAILED', errorMessage: 'Response body is empty' }, /empty|body/i],
  ['empty 200 live check', { statusCode: 200, errorCode: 'RULE_FAILED', errorMessage: 'Response body does not contain the text.', responseSnippet: '' }, /empty|body/i],
  ['empty 200 body from persisted incident', { statusCode: 200, responseBodyEmpty: true }, /empty|body/i],
  ['missing keyword', { errorCode: 'RULE_FAILED', errorMessage: 'Response body does not contain the required keyword' }, /keyword|response/i],
  ['missing JSON field', { errorCode: 'RULE_FAILED', errorMessage: 'JSON path $.status was not found' }, /JSON|field/i],
  ['slow response code', { errorCode: 'LATENCY_THRESHOLD', responseTimeMs: 1800 }, /slow|latency/i],
  ['slow response duration', { responseTimeMs: 1800, latencyThresholdMs: 1000 }, /slow|latency/i],
  ['unknown error code', { errorCode: 'NEW_UNKNOWN_ERROR' }, /check|information/i],
  ['null result', null, /check|information/i],
];

describe('explainFailure', () => {
  it.each(cases)('explains %s in plain English', (_name, result, expected) => {
    const hint = explainFailure(result);

    expect(Object.keys(hint)).toEqual(['summary', 'likelyCause', 'firstSteps']);
    expect(`${hint.summary} ${hint.likelyCause} ${hint.firstSteps}`).toMatch(expected);
    for (const value of Object.values(hint)) {
      expect(typeof value).toBe('string');
      expect(value).not.toContain('top-secret-token');
      expect(value).not.toContain('private response body');
    }
  });

  it('does not expose secret-like details or response bodies', () => {
    const hint = explainFailure({
      errorCode: 'HTTP_ERROR',
      errorMessage: 'HTTP 503 with token=top-secret-token and body: private response body',
      responseSnippet: 'private response body',
    });

    expect(JSON.stringify(hint)).not.toContain('top-secret-token');
    expect(JSON.stringify(hint)).not.toContain('private response body');
  });
});
