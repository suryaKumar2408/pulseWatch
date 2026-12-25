import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { BRAND } from '../config/brand.js';
import { Button, Heading } from '../components/dh/primitives.jsx';
import OAuthButtons from '../components/OAuthButtons';
import { oauthErrorMessage } from '../lib/oauthErrors';
import AuthLayout from './AuthLayout';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [searchParams] = useSearchParams();
  const [errorMessage, setErrorMessage] = useState(() => oauthErrorMessage(searchParams.get('oauth_error')));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [succeeded, setSucceeded] = useState(false);

  const { login } = useAuth();
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage('');

    if (!email.trim() || !password) {
      setErrorMessage('Please fill in both email and password.');
      return;
    }

    try {
      setIsSubmitting(true);
      await login(email.trim(), password);
      setSucceeded(true);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      const serverMessage =
        err.response?.data?.error?.message ||
        err.response?.data?.message ||
        "That email or password doesn't match.";
      setErrorMessage(serverMessage);
      setIsSubmitting(false);
    }
  };

  const busy = isSubmitting || succeeded;

  return (
    <AuthLayout>
      <Heading as="h1" accentWord="back." className="dh-auth__title">
        Welcome back.
      </Heading>
      <p className="dh-auth__subtitle">Log in to see how your clients are doing.</p>

      {succeeded && (
        <p className="dh-auth__success" role="status" aria-live="polite">
          Logged in. Redirecting…
        </p>
      )}

      {errorMessage && (
        <div className="dh-auth__error" role="alert" aria-live="assertive">
          <AlertCircle size={18} strokeWidth={1.5} aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      <form className="dh-auth__form" onSubmit={handleSubmit} noValidate>
        <div className="dh-auth__field">
          <label className="dh-auth__label" htmlFor="login-email">Email</label>
          <input
            id="login-email"
            type="email"
            className="dh-auth__input"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={busy}
            aria-invalid={Boolean(errorMessage) && !email.trim()}
          />
        </div>

        <div className="dh-auth__field">
          <label className="dh-auth__label" htmlFor="login-password">Password</label>
          <div className="dh-auth__input-wrap">
            <input
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              className="dh-auth__input"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy}
              aria-invalid={Boolean(errorMessage) && !password}
            />
            <button
              type="button"
              className="dh-auth__toggle"
              onClick={() => setShowPassword((value) => !value)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword}
            >
              {showPassword
                ? <EyeOff size={18} strokeWidth={1.5} aria-hidden="true" />
                : <Eye size={18} strokeWidth={1.5} aria-hidden="true" />}
            </button>
          </div>
        </div>

        <Button
          type="submit"
          className="dh-auth__submit"
          id="login-submit-btn"
          disabled={busy}
          aria-busy={isSubmitting}
        >
          {isSubmitting ? 'Logging in…' : 'Log in'}
        </Button>
      </form>

      <OAuthButtons />

      <p className="dh-auth__footer">
        New to {BRAND.name}? <Link to="/register">Create an account</Link>
      </p>
    </AuthLayout>
  );
}
