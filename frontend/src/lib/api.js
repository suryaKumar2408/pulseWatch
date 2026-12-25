import axios from 'axios';

export const AUTH_UNAUTHORIZED_EVENT = 'pulsewatch:unauthorized';
let hasRedirectedToLogin = false;

// Pages that visitors can open without an account. A failed session check must never
// send them to the login page.
// AUTH_PAGES_DISABLED: keep /clients accessible to signed-out visitors without hard redirect loops
const PUBLIC_PATH_PREFIXES = ['/login', '/register', '/status/'];

function isPublicPath(pathname) {
  return pathname === '/' || PUBLIC_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/**
 * Pre-configured axios instance.
 *
 * Base URL comes from the VITE_API_URL env var when deployed.
 * In development, the Vite dev server proxies /api → http://localhost:3000
 * so no explicit base URL is needed locally.
 */
const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '',
  timeout: 10_000,
  headers: {
    'Content-Type': 'application/json',
  },
  withCredentials: true,
});

// ── Response interceptor ───────────────────────────────────────────────────
api.interceptors.response.use(
  (response) => response,
  (error) => {
    // 401 → clear stored credentials and redirect to login
    if (error.response?.status === 401) {
      // Remove credentials left by older localStorage-based releases.
      localStorage.removeItem('pw_token');
      localStorage.removeItem('pw_user');
      window.dispatchEvent(new Event(AUTH_UNAUTHORIZED_EVENT));
      // The startup session check (/auth/me) is expected to fail for visitors who are not
      // logged in. Protected routes redirect to the home page themselves, so no hard redirect.
      const isSessionCheck = String(error.config?.url || '').includes('/api/v1/auth/me');
      // AUTH_PAGES_DISABLED: redirect private pages to home page (/clients) instead of disabled /login
      if (!hasRedirectedToLogin && !isSessionCheck && !isPublicPath(window.location.pathname)) {
        hasRedirectedToLogin = true;
        window.location.href = '/clients';
      }
    }
    return Promise.reject(error);
  },
);

export default api;
