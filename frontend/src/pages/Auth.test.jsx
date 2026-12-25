import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import Login from './Login.jsx';
import Register from './Register.jsx';
import api from '../lib/api';

const authMock = vi.hoisted(() => ({
  login: vi.fn(),
  register: vi.fn(),
}));

vi.mock('../lib/api', () => ({
  default: { get: vi.fn() },
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => authMock,
}));

function renderPage(page, entry = '/') {
  return render(<MemoryRouter initialEntries={[entry]}>{page}</MemoryRouter>);
}

describe('authentication pages', () => {
  beforeEach(() => {
    api.get.mockResolvedValue({ data: { data: { providers: [] } } });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders the login page with one italic accent word and labelled fields', () => {
    const { container } = renderPage(<Login />);

    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent('Welcome back.');
    expect(heading.querySelectorAll('em')).toHaveLength(1);
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute('href', '/register');
    expect(container.querySelector('.dh')).not.toBeNull();
  });

  it('toggles password visibility with a keyboard-focusable button', () => {
    renderPage(<Login />);
    const password = screen.getByLabelText('Password');
    const toggle = screen.getByRole('button', { name: 'Show password' });

    expect(toggle).not.toHaveAttribute('tabindex', '-1');
    expect(password).toHaveAttribute('type', 'password');
    fireEvent.click(toggle);
    expect(password).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'Hide password' })).toBeInTheDocument();
  });

  it('shows a generic error in an alert region when login fails', async () => {
    authMock.login.mockRejectedValue(new Error('network'));
    renderPage(<Login />);

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.co' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("That email or password doesn't match.");
    await waitFor(() => expect(screen.getByRole('button', { name: 'Log in' })).not.toBeDisabled());
  });

  it('keeps the existing signup fields and validation', async () => {
    renderPage(<Register />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Create your account.');
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(screen.getByLabelText('Confirm password')).toBeInTheDocument();
    expect(screen.getAllByRole('textbox')).toHaveLength(1);

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.co' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longenough1' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'different11' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Passwords do not match.');
    expect(authMock.register).not.toHaveBeenCalled();
  });

  it('contains no emoji', () => {
    const { container } = renderPage(<Register />);
    expect(container.textContent).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it('shows a "Continue with" link for each configured provider', async () => {
    api.get.mockResolvedValue({ data: { data: { providers: ['google', 'github'] } } });
    renderPage(<Login />);

    expect(await screen.findByRole('link', { name: 'Continue with Google' }))
      .toHaveAttribute('href', '/api/v1/auth/oauth/google');
    expect(screen.getByRole('link', { name: 'Continue with GitHub' }))
      .toHaveAttribute('href', '/api/v1/auth/oauth/github');
    expect(api.get).toHaveBeenCalledWith('/api/v1/auth/oauth/providers');
  });

  it('shows no sign-in links when no provider is configured', async () => {
    renderPage(<Login />);

    await waitFor(() => expect(api.get).toHaveBeenCalled());
    expect(screen.queryByRole('link', { name: /Continue with/ })).not.toBeInTheDocument();
  });

  it('explains a failed provider sign-in from the address', async () => {
    renderPage(<Login />, '/login?oauth_error=access_denied');

    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in was cancelled.');
  });
});
