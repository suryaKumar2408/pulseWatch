const OAUTH_ERROR_MESSAGES = {
  provider_unavailable: "That sign-in option isn't available.",
  access_denied: 'Sign-in was cancelled.',
  session_expired: 'The sign-in took too long. Try again.',
  invalid_state: "We couldn't verify that sign-in. Try again.",
  email_not_verified: "That provider hasn't verified your email address.",
  provider_error: 'The sign-in provider returned an error. Try again.',
};

export function oauthErrorMessage(code) {
  if (!code) return '';
  return OAUTH_ERROR_MESSAGES[code] || "We couldn't sign you in. Try again.";
}
