import { lazy, Suspense } from 'react';
import frauncesDisplayUrl from '@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2?url';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext.jsx';
import { ToastProvider } from './context/ToastContext';
import ProtectedRoute from './components/ProtectedRoute';
// AUTH_PAGES_DISABLED: temporarily disabled standalone Login and Register routes
// import PublicOnlyRoute from './components/PublicOnlyRoute';
import Layout from './components/Layout';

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

export default function App() {
  const { pathname } = useLocation();

  return (
    <>
      {pathname === '/' && (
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
            <Routes>
              <Route path="/" element={<LandingPage />} />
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
          </Suspense>
        </AuthProvider>
      </ToastProvider>
    </>
  );
}
