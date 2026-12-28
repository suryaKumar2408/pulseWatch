import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import SandTimer from './SandTimer.jsx';

export default function PublicOnlyRoute() {
  const { isAuthenticated, isLoading, loading } = useAuth();
  const authLoading = loading !== undefined ? loading : isLoading;

  if (authLoading) {
    return <SandTimer fullScreen />;
  }

  if (isAuthenticated) {
    return <Navigate to="/dashboard" replace />;
  }

  return <Outlet />;
}
