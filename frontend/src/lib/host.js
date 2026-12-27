export const APP_ORIGIN = 'https://app.downhint.tech';

const MARKETING_HOSTS = new Set(['downhint.tech', 'www.downhint.tech']);
const APP_HOSTS = new Set(['app.downhint.tech']);

function normalizeHostname(hostname) {
  return String(hostname || '').toLowerCase().replace(/\.$/, '');
}

export function getHostname() {
  if (typeof window === 'undefined') return '';
  return normalizeHostname(window.location.hostname);
}

export function isMarketingHost(hostname = getHostname()) {
  return MARKETING_HOSTS.has(normalizeHostname(hostname));
}

export function isAppHost(hostname = getHostname()) {
  return APP_HOSTS.has(normalizeHostname(hostname));
}

export function buildAppUrl(path = '/') {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${APP_ORIGIN}${normalizedPath}`;
}
