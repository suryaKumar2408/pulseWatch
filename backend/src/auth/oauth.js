'use strict';

const crypto = require('crypto');
const { safeFetch } = require('../net/safeFetch');

const REQUEST_TIMEOUT_MS = 8000;
const MAX_RESPONSE_BYTES = 256 * 1024;

const PROVIDERS = Object.freeze({
  google: {
    label: 'Google',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: 'openid email profile',
    pkce: true,
  },
  github: {
    label: 'GitHub',
    authorizeUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    scope: 'read:user user:email',
    pkce: false,
  },
});

function providerCredentials(config, provider) {
  const prefix = provider.toUpperCase();
  const clientId = config[`${prefix}_CLIENT_ID`];
  const clientSecret = config[`${prefix}_CLIENT_SECRET`];
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

function isKnownProvider(provider) {
  return Object.prototype.hasOwnProperty.call(PROVIDERS, provider);
}

function enabledProviders(config) {
  return Object.keys(PROVIDERS).filter((provider) => providerCredentials(config, provider));
}

function redirectUri(config, provider) {
  const base = config.OAUTH_REDIRECT_BASE_URL.replace(/\/+$/, '');
  return `${base}/api/v1/auth/oauth/${provider}/callback`;
}

function base64Url(buffer) {
  return buffer.toString('base64url');
}

function createPkcePair() {
  const verifier = base64Url(crypto.randomBytes(48));
  const challenge = base64Url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

function createState() {
  return base64Url(crypto.randomBytes(24));
}

function buildAuthorizeUrl(config, provider, { state, codeChallenge }) {
  const { clientId } = providerCredentials(config, provider);
  const definition = PROVIDERS[provider];
  const url = new URL(definition.authorizeUrl);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri(config, provider));
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', definition.scope);
  url.searchParams.set('state', state);
  if (definition.pkce) {
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
  }
  if (provider === 'google') url.searchParams.set('prompt', 'select_account');
  return url.toString();
}

async function requestJson(fetchImpl, url, options) {
  const response = await fetchImpl(url, {
    ...options,
    timeoutMs: REQUEST_TIMEOUT_MS,
    maxResponseBytes: MAX_RESPONSE_BYTES,
  });
  if (!response.ok) {
    const error = new Error('The sign-in provider rejected the request');
    error.code = 'OAUTH_PROVIDER_ERROR';
    throw error;
  }
  try {
    return JSON.parse(response.bodyText);
  } catch {
    const error = new Error('The sign-in provider returned an unreadable response');
    error.code = 'OAUTH_PROVIDER_ERROR';
    throw error;
  }
}

async function exchangeCode(config, provider, { code, codeVerifier }, fetchImpl) {
  const { clientId, clientSecret } = providerCredentials(config, provider);
  const definition = PROVIDERS[provider];
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    code,
    redirect_uri: redirectUri(config, provider),
    grant_type: 'authorization_code',
  });
  if (definition.pkce) body.set('code_verifier', codeVerifier);

  const token = await requestJson(fetchImpl, definition.tokenUrl, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': String(Buffer.byteLength(body.toString())),
    },
    body: body.toString(),
  });
  if (!token?.access_token) {
    const error = new Error('The sign-in provider did not return an access token');
    error.code = 'OAUTH_PROVIDER_ERROR';
    throw error;
  }
  return token.access_token;
}

async function fetchGoogleEmail(accessToken, fetchImpl) {
  const profile = await requestJson(fetchImpl, 'https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
  });
  return { email: profile?.email, verified: profile?.email_verified === true };
}

async function fetchGithubEmail(accessToken, fetchImpl) {
  const emails = await requestJson(fetchImpl, 'https://api.github.com/user/emails', {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Downhint',
    },
  });
  const verified = Array.isArray(emails) ? emails.filter((item) => item?.verified === true) : [];
  const chosen = verified.find((item) => item.primary) || verified[0];
  return { email: chosen?.email, verified: Boolean(chosen) };
}

/**
 * Exchanges an authorization code for the user's verified email address.
 * An unverified email is never accepted, because the email is used to link accounts.
 */
async function fetchVerifiedEmail(config, provider, { code, codeVerifier }, fetchImpl = safeFetch) {
  const accessToken = await exchangeCode(config, provider, { code, codeVerifier }, fetchImpl);
  const result = provider === 'google'
    ? await fetchGoogleEmail(accessToken, fetchImpl)
    : await fetchGithubEmail(accessToken, fetchImpl);

  const email = String(result.email || '').trim().toLowerCase();
  if (!email || !result.verified) {
    const error = new Error('The sign-in provider did not return a verified email address');
    error.code = 'OAUTH_EMAIL_NOT_VERIFIED';
    throw error;
  }
  return email;
}

module.exports = {
  PROVIDERS,
  isKnownProvider,
  enabledProviders,
  providerCredentials,
  redirectUri,
  createPkcePair,
  createState,
  buildAuthorizeUrl,
  fetchVerifiedEmail,
};
