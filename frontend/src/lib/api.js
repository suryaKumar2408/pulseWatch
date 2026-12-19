import axios from 'axios';

export const AUTH_UNAUTHORIZED_EVENT = 'pulsewatch:unauthorized';
let hasRedirectedToLogin = false;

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
      // Only redirect if not already on an auth page to avoid infinite loops
      if (
        !hasRedirectedToLogin
        && !window.location.pathname.startsWith('/login')
        && !window.location.pathname.startsWith('/register')
      ) {
        hasRedirectedToLogin = true;
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  },
);

export default api;
