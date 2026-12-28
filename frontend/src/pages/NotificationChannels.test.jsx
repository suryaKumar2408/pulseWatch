import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../lib/api';
import NotificationChannels from './NotificationChannels';

vi.mock('../lib/api', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

const emailChannel = {
  id: 'channel-1',
  name: 'Operations',
  channel: 'EMAIL',
  recipient: 'ops@example.com',
};

function mockInitialData(channels = [emailChannel], notifications = [], telegramStatus = {
  configured: true,
  connected: false,
  botUsername: 'DownhintBot',
  channel: null,
}) {
  api.get.mockImplementation((path) => {
    if (path === '/api/v1/notifications/channels') {
      return Promise.resolve({ data: { data: channels } });
    }
    if (path === '/api/v1/notifications?limit=100') {
      return Promise.resolve({ data: { data: notifications } });
    }
    if (path === '/api/v1/notifications/telegram/status') {
      return Promise.resolve({ data: { data: telegramStatus } });
    }
    return Promise.reject(new Error(`Unexpected API request: ${path}`));
  });
}

describe('NotificationChannels', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInitialData();
  });

  afterEach(cleanup);

  it('marks Email, Slack, and Webhook as Coming soon and disables creating them', async () => {
    mockInitialData([]);
    render(<NotificationChannels />);

    fireEvent.click(await screen.findByRole('button', { name: 'Add channel' }));
    const select = screen.getByLabelText('Channel type');
    expect(select).toHaveValue('TELEGRAM');
    expect(screen.getByRole('option', { name: 'Email (Coming soon)' })).toBeDisabled();
    expect(screen.getByRole('option', { name: 'Slack (Coming soon)' })).toBeDisabled();
    expect(screen.getByRole('option', { name: 'Webhook (Coming soon)' })).toBeDisabled();
    expect(screen.getByRole('option', { name: 'Telegram' })).not.toBeDisabled();
  });

  it('connects, sends a test alert, and disconnects Telegram', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    try {
      mockInitialData([]);
      api.post.mockResolvedValueOnce({
        data: {
          data: {
            code: 'abc123',
            url: 'https://t.me/DownhintBot?start=abc123',
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
          },
        },
      });
      render(<NotificationChannels />);

      fireEvent.click(await screen.findByRole('button', { name: 'Connect Telegram' }));
      await waitFor(() => {
        expect(api.post).toHaveBeenCalledWith('/api/v1/notifications/telegram/connect');
        expect(openSpy).toHaveBeenCalledWith(
          'https://t.me/DownhintBot?start=abc123',
          '_blank',
          'noopener,noreferrer',
        );
      });
      cleanup();

      mockInitialData([], [], {
        configured: true,
        connected: true,
        botUsername: 'DownhintBot',
        channel: { id: 'tg-1', name: 'Telegram', channel: 'TELEGRAM', recipient: '123456' },
      });
      api.post.mockResolvedValueOnce({ data: { data: { delivered: true } } });
      api.delete.mockResolvedValueOnce({ status: 204 });

      render(<NotificationChannels />);
      fireEvent.click(await screen.findByRole('button', { name: 'Send test alert' }));
      expect(await screen.findByRole('status')).toHaveTextContent('Test alert sent to Telegram.');
      expect(api.post).toHaveBeenCalledWith('/api/v1/notifications/telegram/test');

      fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
      await waitFor(() => {
        expect(api.delete).toHaveBeenCalledWith('/api/v1/notifications/telegram');
      });
      expect(await screen.findByRole('button', { name: 'Connect Telegram' })).toBeInTheDocument();
    } finally {
      openSpy.mockRestore();
    }
  });

  it('updates and deletes an existing channel', async () => {
    api.patch.mockResolvedValue({
      data: { data: { ...emailChannel, name: 'Primary operations', recipient: 'primary@example.com' } },
    });
    api.delete.mockResolvedValue({ status: 204 });
    render(<NotificationChannels />);

    fireEvent.click(await screen.findByRole('button', { name: 'Edit Operations' }));
    fireEvent.change(screen.getByLabelText('Channel name'), {
      target: { value: 'Primary operations' },
    });
    fireEvent.change(screen.getByLabelText('Email recipient'), {
      target: { value: 'primary@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save channel' }));

    await waitFor(() => {
      expect(api.patch).toHaveBeenCalledWith('/api/v1/notifications/channels/channel-1', {
        name: 'Primary operations',
        recipient: 'primary@example.com',
      });
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Primary operations' }));
    await waitFor(() => {
      expect(api.delete).toHaveBeenCalledWith('/api/v1/notifications/channels/channel-1');
    });
    expect(screen.queryByText('Primary operations')).not.toBeInTheDocument();
  });

  it('updates a Slack destination without mutating its vault secret before validation', async () => {
    const channel = {
      id: 'channel-slack',
      name: 'Slack alerts',
      channel: 'SLACK',
      recipient: '[REDACTED]',
      targetSecretId: 'secret-slack',
      targetConfigured: true,
    };
    mockInitialData([channel]);
    api.patch.mockResolvedValue({ data: { data: channel } });
    render(<NotificationChannels />);

    fireEvent.click(await screen.findByRole('button', { name: 'Edit Slack alerts' }));
    fireEvent.change(screen.getByLabelText('Slack webhook URL'), {
      target: { value: 'https://hooks.slack.com/services/T000/B000/new' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save channel' }));

    await waitFor(() => {
      expect(api.patch).toHaveBeenCalledWith(
        '/api/v1/notifications/channels/channel-slack',
        {
          name: 'Slack alerts',
          webhookUrl: 'https://hooks.slack.com/services/T000/B000/new',
        },
      );
    });
    expect(api.patch).not.toHaveBeenCalledWith('/api/secrets/secret-slack', expect.anything());
  });

  it('shows real test-delivery success and failure feedback', async () => {
    render(<NotificationChannels />);
    api.post.mockResolvedValueOnce({ data: { data: { delivered: true } } });
    fireEvent.click(await screen.findByRole('button', { name: 'Send test to Operations' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Test message delivered to Operations.');

    api.post.mockRejectedValueOnce({
      response: { data: { error: { message: 'Notification test delivery failed' } } },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send test to Operations' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Notification test delivery failed');
  });

  it('shows failed deliveries without rendering webhook secrets', async () => {
    const secretMarker = 'private-webhook-token-123';
    mockInitialData([], [{
      id: 'delivery-1',
      channel: 'WEBHOOK',
      recipient: '[REDACTED]',
      status: 'FAILED',
      error: `Authorization: Bearer ${secretMarker} at https://hooks.slack.com/services/private HTTP 403 Forbidden`,
      createdAt: '2026-12-13T10:00:00.000Z',
      requestDetails: secretMarker,
    }]);

    render(<NotificationChannels />);

    expect(await screen.findByText('Failed')).toBeInTheDocument();
    expect(screen.getByText(/HTTP 403 Forbidden/)).toBeInTheDocument();
    expect(screen.queryByText(secretMarker)).not.toBeInTheDocument();
    expect(screen.queryByText('[REDACTED]')).not.toBeInTheDocument();
  });

  it('does not send telegram_connected when already linked on load', async () => {
    const track = vi.fn();
    window.umami = { track };
    mockInitialData([], [], {
      configured: true,
      connected: true,
      botUsername: 'DownhintBot',
      channel: { id: 'tg-1', name: 'Telegram', channel: 'TELEGRAM', recipient: '123456' },
    });

    render(<NotificationChannels />);
    await screen.findByRole('button', { name: 'Disconnect' });
    expect(track).not.toHaveBeenCalled();
    delete window.umami;
  });

  it('sends telegram_connected once when polling transitions from not linked to linked', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const track = vi.fn();
    window.umami = { track };
    try {
      let connected = false;
      api.get.mockImplementation((path) => {
        if (path === '/api/v1/notifications/channels') {
          return Promise.resolve({ data: { data: [] } });
        }
        if (path === '/api/v1/notifications?limit=100') {
          return Promise.resolve({ data: { data: [] } });
        }
        if (path === '/api/v1/notifications/telegram/status') {
          return Promise.resolve({
            data: {
              data: {
                configured: true,
                connected,
                botUsername: 'DownhintBot',
                channel: connected ? { id: 'tg-1', name: 'Telegram', channel: 'TELEGRAM', recipient: '123456' } : null,
              },
            },
          });
        }
        return Promise.reject(new Error(`Unexpected API request: ${path}`));
      });
      api.post.mockResolvedValueOnce({
        data: {
          data: {
            code: 'abc123',
            url: 'https://t.me/DownhintBot?start=abc123',
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
          },
        },
      });

      render(<NotificationChannels />);
      fireEvent.click(await screen.findByRole('button', { name: 'Connect Telegram' }));
      await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/v1/notifications/telegram/connect'));
      expect(track).not.toHaveBeenCalled();

      connected = true;
      await waitFor(() => expect(track).toHaveBeenCalledWith('telegram_connected'), { timeout: 5000 });
      expect(track).toHaveBeenCalledTimes(1);
    } finally {
      openSpy.mockRestore();
      delete window.umami;
    }
  });
});
