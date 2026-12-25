import { useEffect, useRef } from 'react';
import { Activity, Bell, LogOut, Settings, Users, X } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { Wordmark } from './dh/primitives.jsx';

const navItems = [
  { to: '/clients', icon: Users, label: 'Clients' },
  { to: '/monitors', icon: Activity, label: 'Monitors' },
  { to: '/incidents', icon: Bell, label: 'Alerts' },
  { to: '/settings', icon: Settings, label: 'Settings' },
];

export default function Sidebar({ isOpen = false, onClose }) {
  const { user, logout } = useAuth();
  const asideRef = useRef(null);
  const closeButtonRef = useRef(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!isOpen) return undefined;

    const aside = asideRef.current;
    if (!aside) return undefined;

    const previouslyFocused = document.activeElement;
    closeButtonRef.current?.focus();

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current?.();
        return;
      }

      if (event.key !== 'Tab') return;

      const focusable = Array.from(aside.querySelectorAll('a[href], button:not([disabled])'));
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (previouslyFocused instanceof HTMLElement) previouslyFocused.focus();
    };
  }, [isOpen]);

  const handleLogout = async () => {
    try {
      await logout();
    } catch {
      // Local session is cleared even if network fails
    }
  };

  return (
    <aside
      ref={asideRef}
      className={`dh-app-sidebar${isOpen ? ' open' : ''}`}
      aria-label="Sidebar navigation"
    >
      <div className="dh-app-brand">
        <Wordmark />
        <button
          ref={closeButtonRef}
          type="button"
          className="dh-app-close-button"
          onClick={onClose}
          aria-label="Close navigation"
        >
          <X size={18} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>

      <nav className="dh-app-nav" aria-label="Main navigation">
        {navItems.map(({ to, icon: Icon, label }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) => `dh-app-nav-link${isActive ? ' is-active' : ''}`}
            onClick={onClose}
          >
            <Icon size={18} strokeWidth={1.5} aria-hidden="true" />
            {label}
          </NavLink>
        ))}
      </nav>

      {user && (
        <div className="dh-app-footer">
          {user.email && <p className="dh-app-user-email">{user.email}</p>}
          <button
            type="button"
            className="dh-app-nav-link dh-app-signout"
            onClick={handleLogout}
          >
            <LogOut size={18} strokeWidth={1.5} aria-hidden="true" />
            Sign out
          </button>
        </div>
      )}
    </aside>
  );
}
