import { Link } from 'react-router-dom';
import { BRAND } from '../config/brand.js';
import { StatusBadge, Wordmark } from '../components/dh/primitives.jsx';
import '../styles/dh-theme.css';
import '../styles/dh-fonts.css';
import './AuthPage.css';

export default function AuthLayout({ children }) {
  return (
    <div className="dh dh-auth" data-dh-palette="ocean">
      <main className="dh-auth__main">
        <Link to="/" className="dh-auth__brand" aria-label={`${BRAND.name} home`}>
          <Wordmark />
        </Link>
        <div className="dh-auth__form-wrap">{children}</div>
      </main>

      <aside className="dh-auth__panel" aria-label="Example alert">
        <div className="dh-auth__alert-card">
          <StatusBadge status="down" />
          <p>
            {BRAND.name}: Patel Dental is down. The server did not answer within 10 seconds.
            Likely cause: hosting or DNS. First step: open your hosting panel and check the
            server status.
          </p>
        </div>
      </aside>
    </div>
  );
}
