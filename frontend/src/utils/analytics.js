export const OAUTH_SIGNIN_FLAG = 'dh_oauth_signin_pending';

export function trackEvent(name, data, attempt = 0) {
  if (typeof window === 'undefined') return;
  try {
    if (window.umami?.track) {
      const result = data ? window.umami.track(name, data) : window.umami.track(name);
      result?.catch?.(() => {});
    } else if (attempt < 10) {
      setTimeout(() => trackEvent(name, data, attempt + 1), 500);
    }
  } catch {
    // Analytics errors must not affect the app.
  }
}

export function markOAuthSignInStart() {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(OAUTH_SIGNIN_FLAG, '1');
  } catch {
    // Ignore storage errors so sign-in is never blocked.
  }
}

export function consumeOAuthSignInFlag() {
  if (typeof window === 'undefined') return false;
  try {
    const pending = window.sessionStorage.getItem(OAUTH_SIGNIN_FLAG) === '1';
    window.sessionStorage.removeItem(OAUTH_SIGNIN_FLAG);
    return pending;
  } catch {
    return false;
  }
}
