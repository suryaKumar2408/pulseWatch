import { useCallback, useState } from 'react';
import { useAuth } from './useAuth';

/**
 * Reusable guard for actions that require an authenticated user.
 * - While `authLoading` is true, guarded callbacks are ignored (callers should disable buttons).
 * - When logged out, opens the shared AuthModal instead of running the action.
 * - When logged in, runs the action immediately.
 */
export function useRequireAuth() {
  const { user, isAuthenticated, isLoading, loading } = useAuth();
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const authLoading = loading !== undefined ? loading : Boolean(isLoading);
  const authenticated = Boolean(user) && (isAuthenticated === undefined || isAuthenticated);

  const requireAuth = useCallback((action) => {
    if (authLoading) return;
    if (!authenticated) {
      setAuthModalOpen(true);
      return;
    }
    action?.();
  }, [authLoading, authenticated]);

  const closeAuthModal = useCallback(() => {
    setAuthModalOpen(false);
  }, []);

  return {
    user,
    authLoading,
    isAuthenticated: authenticated,
    authModalOpen,
    openAuthModal: () => setAuthModalOpen(true),
    closeAuthModal,
    requireAuth,
  };
}
