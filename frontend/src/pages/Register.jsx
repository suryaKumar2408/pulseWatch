import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { Button, Heading } from '../components/dh/primitives.jsx';
import OAuthButtons from '../components/OAuthButtons';
import AuthLayout from './AuthLayout';

export default function Register() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [succeeded, setSucceeded] = useState(false);

  const { register } = useAuth();
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage('');

    if (!email.trim() || !password) {
      setErrorMessage('Please fill in all required fields.');
      return;
    }

    if (password.length < 8) {
      setErrorMessage('Password must be at least 8 characters long.');
      return;
    }

    if (password !== confirmPassword) {
      setErrorMessage('Passwords do not match.');
      return;
    }

    try {
      setIsSubmitting(true);
      await register(email.trim(), password);
      setSucceeded(true);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      const serverMessage =
        err.response?.data?.error?.message ||
        err.response?.data?.message ||
        'Failed to register account. Please try again.';
      setErrorMessage(serverMessage);
      setIsSubmitting(false);
    }
  };

  const busy = isSubmitting || succeeded;

  return (
    <AuthLayout>
      <Heading as="h1" accentWord="account." className="dh-auth__title">
        Create your account.
      </Heading>
      <p className="dh-auth__subtitle">
        Add a client and your first monitor in about two minutes.
      </p>

      {succeeded && (
        <p className="dh-auth__success" role="status" aria-live="polite">
          Account created. Redirecting…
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
          <label className="dh-auth__label" htmlFor="register-email">Email</label>
          <input
            id="register-email"
            type="email"
            className="dh-auth__input"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={busy}
          />
        </div>

        <div className="dh-auth__field">
          <label className="dh-auth__label" htmlFor="register-password">Password</label>
          <div className="dh-auth__input-wrap">
            <input
              id="register-password"
              type={showPassword ? 'text' : 'password'}
              className="dh-auth__input"
              autoComplete="new-password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy}
              aria-describedby="register-password-hint"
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
          <p className="dh-auth__hint" id="register-password-hint">At least 8 characters.</p>
        </div>

        <div className="dh-auth__field">
          <label className="dh-auth__label" htmlFor="register-confirm-password">
            Confirm password
          </label>
          <input
            id="register-confirm-password"
            type={showPassword ? 'text' : 'password'}
            className="dh-auth__input"
            autoComplete="new-password"
            required
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            disabled={busy}
          />
        </div>

        <Button
          type="submit"
          className="dh-auth__submit"
          id="register-submit-btn"
          disabled={busy}
          aria-busy={isSubmitting}
        >
          {isSubmitting ? 'Creating account…' : 'Create account'}
        </Button>
      </form>

      <OAuthButtons />

      <p className="dh-auth__footer">
        Already have an account? <Link to="/login">Log in</Link>
      </p>
    </AuthLayout>
  );
}
