'use strict';

const REQUEST_TIMEOUT_MS = 5000;
const RETRYABLE_ERROR_CODES = new Set([
  'TIMEOUT',
  'DNS_FAILURE',
  'DNS_ERROR',
  'CONNECTION_ERROR',
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'EPIPE',
  'ETIMEDOUT',
  'REQUEST_FAILED',
]);

function retryableNetworkError(error) {
  const code = error?.code || error?.cause?.code;
  return RETRYABLE_ERROR_CODES.has(code);
}

async function requestWithRetry(safeFetch, url, options) {
  if (typeof safeFetch !== 'function') throw new Error('safeFetch is required');

  for (let attempt = 0; attempt < 2; attempt++) {
    let response;
    try {
      response = await safeFetch(url, {
        ...options,
        timeoutMs: REQUEST_TIMEOUT_MS,
        maxResponseBytes: 8192,
      });
    } catch (error) {
      if (attempt === 0 && retryableNetworkError(error)) continue;
      throw error;
    }

    const status = Number(response?.status);
    if (status >= 500 && status <= 599 && attempt === 0) continue;
    if (status < 200 || status >= 300) {
      throw new Error(`Notification delivery failed with HTTP ${status || 'unknown'}`);
    }
    return response;
  }

  throw new Error('Notification delivery failed after retry');
}

async function operationWithRetry(operation) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    let timeoutHandle;
    try {
      const result = await Promise.race([
        Promise.resolve().then(() => operation({ signal: controller.signal })),
        new Promise((_, reject) => {
          timeoutHandle = setTimeout(() => {
            controller.abort();
            reject(Object.assign(new Error('Notification request timed out'), { code: 'TIMEOUT' }));
          }, REQUEST_TIMEOUT_MS);
        }),
      ]);
      const status = Number(result?.status);
      if (status >= 500 && status <= 599 && attempt === 0) continue;
      if (status >= 400) {
        throw new Error(`Notification delivery failed with HTTP ${status}`);
      }
      return result;
    } catch (error) {
      if (attempt === 0 && retryableNetworkError(error)) continue;
      throw error;
    } finally {
      clearTimeout(timeoutHandle);
    }
  }
  throw new Error('Notification delivery failed after retry');
}

module.exports = {
  REQUEST_TIMEOUT_MS,
  requestWithRetry,
  operationWithRetry,
};
