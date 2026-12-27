import { lazy, Suspense, useEffect } from 'react';
import frauncesDisplayUrl from '@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2?url';
import { Loader2 } from 'lucide-react';
import { Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext.jsx';
import { ToastProvider } from './context/ToastContext';
import { useAuth } from './hooks/useAuth';
import { buildAppUrl, isAppHost, isMarketingHost } from './lib/host.js';
import ProtectedRoute from './components/ProtectedRoute';
// AUTH_PAGES_DISABLED: temporarily disabled standalone Login and Register routes
// import PublicOnlyRoute from './components/PublicOnlyRoute';
import Layout from './components/Layout';

const AuthModal = lazy(() => import('./components/AuthModal.jsx'));
const LandingPage = lazy(() => import('./pages/LandingPage.jsx'));
const MonitorDetail = lazy(() => import('./pages/MonitorDetail.jsx'));
const LegacyMonitorRedirect = lazy(() => import('./components/LegacyMonitorRedirect.jsx'));
const Incidents = lazy(() => import('./pages/Incidents.jsx'));
const Analytics = lazy(() => import('./pages/Analytics.jsx'));
const MonthlyReports = lazy(() => import('./pages/MonthlyReports.jsx'));
const Settings = lazy(() => import('./pages/Settings.jsx'));
// AUTH_PAGES_DISABLED: temporarily disabled standalone Login and Register pages
// const Login = lazy(() => import('./pages/Login.jsx'));
// const Register = lazy(() => import('./pages/Register.jsx'));
const Clients = lazy(() => import('./pages/Clients.jsx'));
const StatusPage = lazy(() => import('./pages/StatusPage.jsx'));
const DemoStatusPage = lazy(() => import('./pages/DemoStatusPage.jsx'));
const DevThemePreview = import.meta.env.DEV
  ? lazy(() => import('./pages/DevThemePreview.jsx'))
  : null;

function useNoIndexMeta(enabled) {
  useEffect(() => {
    if (!enabled) return undefined;

    const existing = document.head.querySelector('meta[name="robots"]');
    if (existing) {
      const previousContent = existing.getAttribute('content');
      existing.setAttribute('content', 'noindex');
      return () => {
        if (previousContent === null) {
          existing.removeAttribute('content');
        } else {
          existing.setAttribute('content', previousContent);
        }
      };
    }

    const meta = document.createElement('meta');
    meta.setAttribute('name', 'robots');
    meta.setAttribute('content', 'noindex');
    document.head.appendChild(meta);
    return () => {
      meta.remove();
    };
  }, [enabled]);
}

function RedirectToApp() {
  const { pathname, search, hash } = useLocation();
  const targetUrl = buildAppUrl(`${pathname}${search}${hash}`);

  useEffect(() => {
    window.location.replace(targetUrl);
  }, [targetUrl]);

  return <div role="status">Redirecting to app...</div>;
}

function AppRootGate() {
  const { user, isAuthenticated, isLoading, loading } = useAuth();
  const navigate = useNavigate();
  const authLoading = loading !== undefined ? loading : isLoading;
  const authenticated = isAuthenticated !== undefined ? isAuthenticated : Boolean(user);

  if (authLoading) {
    return (
      <div style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '100vh',
        gap: 'var(--space-4)',
        backgroundColor: 'var(--color-bg-primary)',
      }}>
        <Loader2 className="spin" size={32} style={{ color: 'var(--color-brand)' }} />
        <span style={{ color: 'var(--color-text-muted)', fontSize: 'var(--text-sm)' }}>
          Validating session...
        </span>
      </div>
    );
  }

  if (authenticated) {
    return <Navigate to="/clients" replace />;
  }

  return (
    <Layout>
      <Clients />
      <AuthModal
        isOpen
        onClose={() => navigate('/clients', { replace: true })}
      />
    </Layout>
  );
}

export default function App() {
  const { pathname } = useLocation();
  const marketingHost = isMarketingHost();
  const appHost = isAppHost();

  useNoIndexMeta(appHost);

  return (
    <>
      {pathname === '/' && !appHost && (
        <link
          rel="preload"
          href={frauncesDisplayUrl}
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
      )}
      <ToastProvider>
        <AuthProvider>
          <Suspense fallback={<div role="status">Loading page</div>}>
            {marketingHost ? (
              <Routes>
                <Route path="/" element={<LandingPage />} />
                <Route path="/status/demo" element={<DemoStatusPage />} />
                <Route path="/status/:slug" element={<StatusPage />} />
                <Route path="*" element={<RedirectToApp />} />
              </Routes>
            ) : (
              <Routes>
                <Route path="/" element={appHost ? <AppRootGate /> : <LandingPage />} />
                {import.meta.env.DEV && <Route path="/dev/theme" element={<DevThemePreview />} />}
                <Route path="/status/demo" element={<DemoStatusPage />} />
                <Route path="/status/:slug" element={<StatusPage />} />

                {/* AUTH_PAGES_DISABLED: temporarily disabled standalone Login and Register routes
                <Route element={<PublicOnlyRoute />}>
                  <Route path="/login" element={<Login />} />
                  <Route path="/register" element={<Register />} />
                </Route>
                */}

                {/* AUTH_PAGES_DISABLED: allow logged-out visitors to open the app home page and see an empty state */}
                <Route element={<Layout />}>
                  <Route path="/dashboard" element={<Navigate to="/clients" replace />} />
                  <Route path="/clients" element={<Clients />} />
                </Route>

                <Route element={<ProtectedRoute />}>
                  <Route element={<Layout />}>
                    <Route path="/clients/:id" element={<Clients />} />
                    <Route path="/clients/:clientId/monitors/:monitorId" element={<MonitorDetail />} />
                    <Route path="/monitors" element={<Navigate to="/clients" replace />} />
                    <Route path="/monitors/:id" element={<LegacyMonitorRedirect />} />
                    <Route path="/incidents" element={<Incidents />} />
                    <Route path="/analytics" element={<Analytics />} />
                    <Route path="/reports" element={<MonthlyReports />} />
                    <Route path="/settings" element={<Settings />} />
                  </Route>
                </Route>

                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            )}
          </Suspense>
        </AuthProvider>
      </ToastProvider>
    </>
  );
}
