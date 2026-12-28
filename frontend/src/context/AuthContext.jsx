import { useState, useEffect, useCallback } from 'react';
import api, { AUTH_UNAUTHORIZED_EVENT } from '../lib/api';
import { consumeOAuthSignInFlag, trackEvent } from '../utils/analytics.js';
import { AuthContext } from './authContext';

export { AuthContext };

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    function handleUnauthorized() {
      localStorage.removeItem('pw_token');
      localStorage.removeItem('pw_user');
      setUser(null);
      setIsLoading(false);
    }

    window.addEventListener(AUTH_UNAUTHORIZED_EVENT, handleUnauthorized);
    return () => window.removeEventListener(AUTH_UNAUTHORIZED_EVENT, handleUnauthorized);
  }, []);

  // Initial session restoration & validation on mount
  useEffect(() => {
    let active = true;

    async function verifySession() {
      try {
        const { data } = await api.get('/api/v1/auth/me');
        if (active) {
          setUser(data.data.user);
          if (consumeOAuthSignInFlag()) {
            trackEvent('user_signed_in');
          }
        }
      } catch {
        if (active) {
          consumeOAuthSignInFlag();
          setUser(null);
        }
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    }

    verifySession();
    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (email, password) => {
    try {
      const response = await api.post('/api/v1/auth/login', {
        email: email.trim().toLowerCase(),
        password,
      });

      const { user: loggedInUser } = response.data.data;
      setUser(loggedInUser);
      setIsLoading(false);

      return { success: true, user: loggedInUser };
    } catch (err) {
      const errorMessage =
        err.response?.data?.error?.message ||
        err.response?.data?.message ||
        (err.response?.status === 401
          ? 'Invalid email or password'
          : 'Failed to sign in. Please verify your credentials or network connection.');
      const customError = new Error(errorMessage);
      customError.response = err.response;
      throw customError;
    }
  }, []);

  const register = useCallback(async (email, password) => {
    try {
      const response = await api.post('/api/v1/auth/register', {
        email: email.trim().toLowerCase(),
        password,
      });

      const { user: registeredUser } = response.data.data;
      setUser(registeredUser);
      setIsLoading(false);

      return { success: true, user: registeredUser };
    } catch (err) {
      const errorMessage =
        err.response?.data?.error?.message ||
        err.response?.data?.message ||
        (err.response?.status === 409
          ? 'An account with this email address already exists'
          : 'Registration failed. Please check your details and try again.');
      const customError = new Error(errorMessage);
      customError.response = err.response;
      throw customError;
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post('/api/v1/auth/logout').catch(() => {});
    } finally {
      setUser(null);
      setIsLoading(false);
    }
  }, []);

  const value = {
    user,
    isAuthenticated: Boolean(user),
    isLoading,
    loading: isLoading,
    login,
    register,
    logout,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
