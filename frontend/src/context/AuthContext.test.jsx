import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../lib/api';
import { AuthProvider } from './AuthContext.jsx';
import { useAuth } from '../hooks/useAuth';

vi.mock('../lib/api', () => ({
  AUTH_UNAUTHORIZED_EVENT: 'pulsewatch:unauthorized',
  default: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

function AuthProbe() {
  const { user, isAuthenticated, login } = useAuth();
  return (
    <div>
      <span>{user?.email || 'signed out'}</span>
      <span>{String(isAuthenticated)}</span>
      <button onClick={() => login('user@example.com', 'password1234')}>Sign in</button>
    </div>
  );
}

describe('cookie-backed authentication state', () => {
  afterEach(cleanup);

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it('restores the session through the HttpOnly cookie without reading a stored token', async () => {
    api.get.mockResolvedValue({ data: { data: { user: { id: 'user-1', email: 'user@example.com' } } } });

    render(<AuthProvider><AuthProbe /></AuthProvider>);

    await waitFor(() => expect(screen.getByText('user@example.com')).toBeInTheDocument());
    expect(api.get).toHaveBeenCalledWith('/api/v1/auth/me');
    expect(localStorage.getItem('pw_token')).toBeNull();
  });

  it('does not persist an authentication token after login', async () => {
    api.get.mockRejectedValue(new Error('no active session'));
    api.post.mockResolvedValue({
      data: { data: { user: { id: 'user-1', email: 'user@example.com' } } },
    });
    const setItem = vi.spyOn(Storage.prototype, 'setItem');

    render(<AuthProvider><AuthProbe /></AuthProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(screen.getByText('true')).toBeInTheDocument());
    expect(setItem).not.toHaveBeenCalledWith('pw_token', expect.anything());
  });
});
