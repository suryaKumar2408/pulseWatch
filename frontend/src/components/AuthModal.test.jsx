import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import AuthModal from './AuthModal';
import Monitors from '../pages/Monitors';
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

vi.mock('../hooks/useToast', () => ({
  useToast: () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }),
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
    // Clicking inside modal content does not close
    fireEvent.click(screen.getByText('To add a client or create a monitor, you have to sign up or log in.'));
    expect(onClose).not.toHaveBeenCalled();

    // Clicking backdrop closes
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Close icon button closes
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(onClose).toHaveBeenCalledTimes(2);

    // Cancel button closes
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(3);

    // Escape key closes
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(4);
  });
});

describe('Monitors create button auth guard', () => {
  beforeEach(() => {
    api.get.mockResolvedValue({ data: { data: [] } });
    authState.user = null;
    authState.isAuthenticated = false;
    authState.isLoading = false;
    authState.loading = false;
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('disables Create Monitor and ignores clicks while authLoading is true', async () => {
    authState.isLoading = true;
    authState.loading = true;

    render(
      <MemoryRouter>
        <Monitors />
      </MemoryRouter>,
    );

    const createBtn = await screen.findByRole('button', { name: 'Create Monitor' });
    expect(createBtn).toBeDisabled();
    fireEvent.click(createBtn);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens AuthModal when unauthenticated user clicks Create Monitor or Create First Monitor', async () => {
    render(
      <MemoryRouter>
        <Monitors />
      </MemoryRouter>,
    );

    const createBtn = await screen.findByRole('button', { name: 'Create Monitor' });
    fireEvent.click(createBtn);

    expect(await screen.findByRole('dialog', { name: 'Sign in to continue' })).toBeInTheDocument();
    expect(screen.queryByText('Create New Monitor')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    const firstMonitorBtn = await screen.findByRole('button', { name: 'Create First Monitor' });
    fireEvent.click(firstMonitorBtn);

    expect(await screen.findByRole('dialog', { name: 'Sign in to continue' })).toBeInTheDocument();
    expect(screen.queryByText('Create New Monitor')).not.toBeInTheDocument();
  });

  it('opens MonitorModal directly when authenticated user clicks Create Monitor', async () => {
    authState.user = { id: 'user-1', email: 'owner@example.com' };
    authState.isAuthenticated = true;

    render(
      <MemoryRouter>
        <Monitors />
      </MemoryRouter>,
    );

    const createBtn = await screen.findByRole('button', { name: 'Create Monitor' });
    fireEvent.click(createBtn);

    expect(screen.queryByRole('dialog', { name: 'Sign in to continue' })).not.toBeInTheDocument();
    expect(await screen.findByText('Create New Monitor')).toBeInTheDocument();
  });
});
