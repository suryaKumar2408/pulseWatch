import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Navigate, Route, Routes } from 'react-router-dom';
import api from '../lib/api';
import { AuthProvider } from './AuthContext.jsx';
import PublicOnlyRoute from '../components/PublicOnlyRoute';
import ProtectedRoute from '../components/ProtectedRoute';

const AUTH_UNAUTHORIZED_EVENT = 'pulsewatch:unauthorized';

vi.mock('../lib/api', () => ({
  AUTH_UNAUTHORIZED_EVENT: 'pulsewatch:unauthorized',
  default: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

const signedInUser = { id: 'user-1', email: 'user@example.com' };

function ClientsPage() {
  useEffect(() => {
    api.get('/api/clients').catch(() => {});
  }, []);
  return <p>Clients page</p>;
}

function AuthRoutes({ initialPath = '/clients' }) {
  return (
    <MemoryRouter initialEntries={[initialPath]}>
      <AuthProvider>
        <Routes>
          <Route element={<PublicOnlyRoute />}>
            <Route path="/login" element={<p>Login page</p>} />
          </Route>
          <Route element={<ProtectedRoute />}>
            <Route path="/dashboard" element={<Navigate to="/clients" replace />} />
            <Route path="/clients" element={<ClientsPage />} />
          </Route>
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  );
}

describe('authentication routing after unauthorized responses', () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('signs out after a clients 401 and stays on the login page', async () => {
    api.get.mockImplementation((path) => {
      if (path === '/api/v1/auth/me') {
        return Promise.resolve({ data: { data: { user: signedInUser } } });
      }
      if (path === '/api/clients') {
        window.dispatchEvent(new Event(AUTH_UNAUTHORIZED_EVENT));
        return Promise.reject({ response: { status: 401 } });
      }
      return Promise.resolve({ data: { data: [] } });
    });

    render(<AuthRoutes />);

    await waitFor(() => expect(screen.getByText('Login page')).toBeInTheDocument());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText('Clients page')).not.toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/api/clients');
  });

  it('does not redirect from login when auth session validation fails', async () => {
    api.get.mockRejectedValue({ response: { status: 401 } });

    render(<AuthRoutes initialPath="/login" />);

    await waitFor(() => expect(screen.getByText('Login page')).toBeInTheDocument());
    expect(screen.queryByText('Clients page')).not.toBeInTheDocument();
  });

  it('redirects an authenticated login visit to clients once', async () => {
    const clientPageVisited = vi.fn();
    api.get.mockImplementation((path) => {
      if (path === '/api/v1/auth/me') {
        return Promise.resolve({ data: { data: { user: signedInUser } } });
      }
      if (path === '/api/clients') {
        return Promise.resolve({ data: { data: [] } });
      }
      return Promise.resolve({ data: { data: [] } });
    });

    function CountedClientsPage() {
      useEffect(() => {
        clientPageVisited();
        api.get('/api/clients').catch(() => {});
      }, []);
      return <p>Clients page</p>;
    }

    render(
      <MemoryRouter initialEntries={['/login']}>
        <AuthProvider>
          <Routes>
            <Route element={<PublicOnlyRoute />}>
              <Route path="/login" element={<p>Login page</p>} />
            </Route>
            <Route element={<ProtectedRoute />}>
              <Route path="/dashboard" element={<Navigate to="/clients" replace />} />
              <Route path="/clients" element={<CountedClientsPage />} />
            </Route>
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText('Clients page')).toBeInTheDocument());
    expect(clientPageVisited).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith('/api/clients');
  });
});
