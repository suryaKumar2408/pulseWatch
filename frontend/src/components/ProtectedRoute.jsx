import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import SandTimer from './SandTimer.jsx';

export default function ProtectedRoute() {
  const { isAuthenticated, isLoading, loading } = useAuth();
  const location = useLocation();
  const authLoading = loading !== undefined ? loading : isLoading;

  if (authLoading) {
    return <SandTimer fullScreen />;
  }

  if (!isAuthenticated) {
    // AUTH_PAGES_DISABLED: redirect to app home page instead of disabled /login route
    return <Navigate to="/clients" state={{ from: location }} replace />;
  }

  return <Outlet />;
}
