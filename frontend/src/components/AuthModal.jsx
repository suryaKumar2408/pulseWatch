import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { GoogleIcon } from './OAuthButtons';
import { markOAuthSignInStart } from '../utils/analytics.js';
import './AuthModal.css';

const DEFAULT_MESSAGE = 'To add a client or create a monitor, you have to sign up or log in.';

export default function AuthModal({
  isOpen = false,
  onClose,
  title = 'Sign in to continue',
  message = DEFAULT_MESSAGE,
}) {
  const dialogRef = useRef(null);
  const cancelBtnRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return undefined;

    const previouslyFocused = document.activeElement;
    cancelBtnRef.current?.focus();

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose?.();
        return;
      }

      if (e.key !== 'Tab' || !dialogRef.current) return;

      const focusable = Array.from(
        dialogRef.current.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'),
      );
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (previouslyFocused instanceof HTMLElement) {
        previouslyFocused.focus();
      }
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const baseUrl = import.meta.env.VITE_API_URL || '';
  const googleAuthUrl = `${baseUrl}/api/v1/auth/oauth/google`;

  return (
    <div
      className="auth-modal-backdrop"
      onClick={() => onClose?.()}
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      aria-describedby="auth-modal-description"
    >
      <div
        ref={dialogRef}
        className="auth-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="auth-modal__header">
          <h2 id="auth-modal-title" className="auth-modal__title">
            {title}
          </h2>
          <button
            type="button"
            className="auth-modal__close"
            onClick={() => onClose?.()}
            aria-label="Close dialog"
          >
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <div className="auth-modal__body">
          <p id="auth-modal-description" className="auth-modal__message">
            {message}
          </p>

          <a
            href={googleAuthUrl}
            className="auth-modal__google-btn"
            onClick={markOAuthSignInStart}
          >
            <GoogleIcon />
            <span>Continue with Google</span>
          </a>
        </div>

        <div className="auth-modal__footer">
          <button
            type="button"
            ref={cancelBtnRef}
            className="auth-modal__cancel-btn"
            onClick={() => onClose?.()}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
