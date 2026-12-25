import { useState } from 'react';
import { Menu } from 'lucide-react';
import { Outlet, useLocation } from 'react-router-dom';
import RouteErrorBoundary from './RouteErrorBoundary';
import Sidebar from './Sidebar';
import ToastContainer from './ui/ToastContainer';
import { Wordmark } from './dh/primitives.jsx';
import '../styles/dh-theme.css';
import '../styles/dh-fonts.css';
import './dh/appShell.css';
import '../styles/dh-bridge.css';

export default function Layout({ children }) {
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const closeSidebar = () => setSidebarOpen(false);

  return (
    <div className="dh dh-app" data-dh-palette="ocean">
      <a href="#main-content" className="dh-app-skip">
        Skip to main content
      </a>

      <ToastContainer />

      <div
        className={`dh-app-overlay${sidebarOpen ? ' open' : ''}`}
        onClick={closeSidebar}
        aria-hidden="true"
      />

      <Sidebar isOpen={sidebarOpen} onClose={closeSidebar} />

      <div className="dh-app-body">
        <header className="dh-app-topbar">
          <Wordmark />
          <button
            type="button"
            className="dh-app-menu-button"
            onClick={() => setSidebarOpen((prev) => !prev)}
            aria-label="Toggle navigation menu"
            aria-expanded={sidebarOpen}
          >
            <Menu size={20} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </header>

        <main id="main-content" className="dh-app-main">
          <div className="dh-app-content"><RouteErrorBoundary key={location.pathname}>{children || <Outlet />}</RouteErrorBoundary></div>
        </main>
      </div>
    </div>
  );
}
