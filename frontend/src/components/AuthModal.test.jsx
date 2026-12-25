import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import AuthModal from './AuthModal';
import Clients from '../pages/Clients';
import api from '../lib/api';

const authState = vi.hoisted(() => ({
  user: null,
  isAuthenticated: false,
  isLoading: false,
  loading: false,
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => authState,
}));

vi.mock('../lib/api', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

describe('AuthModal', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders nothing when closed', () => {
    render(<AuthModal isOpen={false} onClose={vi.fn()} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('displays the required message and Google OAuth button when open', () => {
    const onClose = vi.fn();
    render(<AuthModal isOpen onClose={onClose} />);

    const dialog = screen.getByRole('dialog', { name: 'Sign in to continue' });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByText('To add a client or create a monitor, you have to sign up or log in.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Continue with Google' }))
      .toHaveAttribute('href', '/api/v1/auth/oauth/google');
  });

  it('closes via backdrop click, close button, cancel button, and Escape key', () => {
    const onClose = vi.fn();
    render(<AuthModal isOpen onClose={onClose} />);

    const dialog = screen.getByRole('dialog');
    fireEvent.click(screen.getByText('To add a client or create a monitor, you have to sign up or log in.'));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(3);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(4);
  });
});

describe('Clients create monitor auth guard', () => {
  beforeEach(() => {
    api.get.mockImplementation((path) => {
      if (path === '/api/clients/client-1') {
        return Promise.resolve({ data: { data: { id: 'client-1', name: 'Acme' } } });
      }
      if (path === '/api/v1/monitors') {
        return Promise.resolve({ data: { data: [] } });
      }
      if (path === '/api/v1/incidents') {
        return Promise.resolve({ data: { data: [] } });
      }
      if (path === '/api/clients/client-1/status-page') {
        return Promise.reject({ response: { status: 404 } });
      }
      if (path === '/api/clients/client-1/maintenance-windows') {
        return Promise.resolve({ data: { data: [] } });
      }
      return Promise.reject(new Error(`Unexpected API request: ${path}`));
    });
    authState.user = null;
    authState.isAuthenticated = false;
    authState.isLoading = false;
    authState.loading = false;
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('disables Add monitor and ignores clicks while authLoading is true', async () => {
    authState.isLoading = true;
    authState.loading = true;

    render(
      <MemoryRouter initialEntries={['/clients/client-1']}>
        <Routes>
          <Route path="/clients/:id" element={<Clients />} />
        </Routes>
      </MemoryRouter>,
    );

    const addBtns = await screen.findAllByRole('button', { name: 'Add monitor' });
    expect(addBtns[0]).toBeDisabled();
    fireEvent.click(addBtns[0]);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens AuthModal when unauthenticated user clicks Add monitor', async () => {
    render(
      <MemoryRouter initialEntries={['/clients/client-1']}>
        <Routes>
          <Route path="/clients/:id" element={<Clients />} />
        </Routes>
      </MemoryRouter>,
    );

    const addBtns = await screen.findAllByRole('button', { name: 'Add monitor' });
    fireEvent.click(addBtns[0]);

    expect(await screen.findByRole('dialog', { name: 'Sign in to continue' })).toBeInTheDocument();
    expect(screen.queryByText('Create New Monitor')).not.toBeInTheDocument();
  });

  it('opens unified MonitorModal directly when authenticated user clicks Add monitor', async () => {
    authState.user = { id: 'user-1', email: 'owner@example.com' };
    authState.isAuthenticated = true;

    render(
      <MemoryRouter initialEntries={['/clients/client-1']}>
        <Routes>
          <Route path="/clients/:id" element={<Clients />} />
        </Routes>
      </MemoryRouter>,
    );

    const addBtns = await screen.findAllByRole('button', { name: 'Add monitor' });
    fireEvent.click(addBtns[0]);

    expect(screen.queryByRole('dialog', { name: 'Sign in to continue' })).not.toBeInTheDocument();
    expect(await screen.findByText('Create New Monitor')).toBeInTheDocument();
  });
});
