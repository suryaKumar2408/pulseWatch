import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Settings from './Settings.jsx';
import api from '../lib/api';

const toastMock = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn(), error: vi.fn() }));

vi.mock('../lib/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({ user: { email: 'abcd@gmail.com' }, logout: vi.fn() }),
}));

vi.mock('../hooks/useToast', () => ({
  useToast: () => ({ toast: toastMock }),
}));

function renderSettings() {
  return render(
    <MemoryRouter>
      <Settings />
    </MemoryRouter>,
  );
}

describe('settings page', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    api.get.mockImplementation((path) => {
      if (path === '/api/v1/notifications/channels') return Promise.resolve({ data: { data: [] } });
      if (path.startsWith('/api/v1/notifications')) return Promise.resolve({ data: { data: [] } });
      return Promise.reject(new Error(`Unexpected API request: ${path}`));
    });
  });

  afterEach(() => cleanup());

  it('shows the sections in order: alert channels, defaults, delivery log, account', async () => {
    renderSettings();

    const headings = (await screen.findAllByRole('heading', { level: 2 })).map((heading) => heading.textContent);
    expect(headings).toEqual([
      'Alert channels',
      'Monitoring defaults',
      'Delivery log',
      'Account & profile',
    ]);
  });

  it('uses the new subtitle and plain labels', async () => {
    renderSettings();

    await screen.findByText('Alert channels');
    expect(screen.getByText('Manage your account, alert channels, and monitoring defaults.')).toBeInTheDocument();
    expect(screen.getByLabelText('Check frequency')).toBeInTheDocument();
    expect(screen.getByLabelText('Request timeout')).toBeInTheDocument();
    expect(screen.getByText('Auto-refresh dashboard')).toBeInTheDocument();
    expect(screen.getByText('Email')).toBeInTheDocument();
    expect(screen.getByText('Role')).toBeInTheDocument();
  });

  it('removes the technical and duplicate content', async () => {
    renderSettings();

    await screen.findByText('Alert channels');
    const text = document.body.textContent;
    for (const removed of [
      'CORE CONFIG',
      'Authentication Token',
      'JWT Bearer',
      'Security',
      'Engine Version',
      'SSRF',
      'Concurrent Capacity',
      'API Gateway Target',
      'MONITOR_DOWN Trigger',
      'Webhook JSON Payload Specification',
    ]) {
      expect(text).not.toContain(removed);
    }
    expect(screen.getByText('Downhint v1.0.0')).toBeInTheDocument();
  });

  it('keeps Save defaults disabled until a value changes', async () => {
    renderSettings();

    const save = await screen.findByRole('button', { name: 'Save defaults' });
    expect(save).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Check frequency'), { target: { value: '300' } });
    expect(save).toBeEnabled();

    fireEvent.click(save);
    expect(localStorage.getItem('pw_pref_interval')).toBe('300');
    expect(toastMock.success).toHaveBeenCalledWith('Monitoring defaults saved.');
    expect(save).toBeDisabled();
  });

  it('puts Sign out at the bottom of the account section', async () => {
    renderSettings();

    const account = (await screen.findByRole('heading', { name: 'Account & profile' })).closest('section');
    const buttons = within(account).getAllByRole('button');
    expect(buttons[buttons.length - 1]).toHaveTextContent('Sign out');
  });

  it('shows the sample webhook payload only inside the webhook form', async () => {
    renderSettings();

    expect(screen.queryByText('View sample webhook payload')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Add channel' }));
    expect(screen.queryByText('View sample webhook payload')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Channel type'), { target: { value: 'WEBHOOK' } });
    const summary = screen.getByText('View sample webhook payload');
    expect(summary.closest('details')).not.toHaveAttribute('open');
  });
});
