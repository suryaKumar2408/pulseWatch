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

function mockInitialData(channels = [emailChannel], notifications = []) {
  api.get.mockImplementation((path) => {
    if (path === '/api/v1/notifications/channels') {
      return Promise.resolve({ data: { data: channels } });
    }
    if (path === '/api/v1/notifications?limit=100') {
      return Promise.resolve({ data: { data: notifications } });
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

  it('creates an email alert channel', async () => {
    api.post.mockResolvedValue({
      data: { data: { ...emailChannel, id: 'channel-new' } },
    });
    mockInitialData([]);

    render(<NotificationChannels />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add channel' }));
    fireEvent.change(screen.getByLabelText('Channel name'), { target: { value: 'Operations' } });
    fireEvent.change(screen.getByLabelText('Email recipient'), {
      target: { value: 'ops@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create channel' }));

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/api/v1/notifications/channels', {
        channel: 'EMAIL',
        name: 'Operations',
        recipient: 'ops@example.com',
      });
    });
    expect(await screen.findByText('Operations')).toBeInTheDocument();
    expect(await screen.findByRole('status')).toHaveTextContent('Channel created.');
  });

  it('stores a Slack webhook URL as a vault secret before creating the channel', async () => {
    api.post.mockImplementation((path, payload) => {
      if (path === '/api/secrets') {
        return Promise.resolve({ data: { data: { id: 'secret-slack-target' } } });
      }
      if (path === '/api/v1/notifications/channels') {
        return Promise.resolve({
          data: {
            data: {
              id: 'channel-slack',
              name: payload.name,
              channel: payload.channel,
              recipient: '[REDACTED]',
              targetSecretId: payload.targetSecretId,
            },
          },
        });
      }
      return Promise.reject(new Error(`Unexpected API request: ${path}`));
    });
    mockInitialData([]);

    render(<NotificationChannels />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add channel' }));
    fireEvent.change(screen.getByLabelText('Channel type'), { target: { value: 'SLACK' } });
    fireEvent.change(screen.getByLabelText('Channel name'), { target: { value: 'Slack alerts' } });
    fireEvent.change(screen.getByLabelText('Slack webhook URL'), {
      target: { value: 'https://hooks.slack.com/services/T000/B000/secret' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create channel' }));

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/api/secrets', {
        name: 'Slack alerts webhook URL',
        kind: 'SLACK_WEBHOOK_URL',
        value: 'https://hooks.slack.com/services/T000/B000/secret',
      });
      expect(api.post).toHaveBeenCalledWith('/api/v1/notifications/channels', {
        channel: 'SLACK',
        name: 'Slack alerts',
        targetSecretId: 'secret-slack-target',
      });
    });
    expect(await screen.findByText('Slack alerts')).toBeInTheDocument();
    expect(screen.queryByText('https://hooks.slack.com/services/T000/B000/secret')).not.toBeInTheDocument();
  });

  it('stores both webhook destination and signing secret before creating a signed webhook', async () => {
    let secretIndex = 0;
    api.post.mockImplementation((path, payload) => {
      if (path === '/api/secrets') {
        secretIndex += 1;
        return Promise.resolve({ data: { data: { id: `secret-${secretIndex}` } } });
      }
      if (path === '/api/v1/notifications/channels') {
        return Promise.resolve({
          data: {
            data: {
              id: 'channel-webhook',
              name: payload.name,
              channel: payload.channel,
              recipient: '[REDACTED]',
              targetSecretId: payload.targetSecretId,
              signingSecretId: payload.signingSecretId,
            },
          },
        });
      }
      return Promise.reject(new Error(`Unexpected API request: ${path}`));
    });
    mockInitialData([]);

    render(<NotificationChannels />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add channel' }));
    fireEvent.change(screen.getByLabelText('Channel type'), { target: { value: 'WEBHOOK' } });
    fireEvent.change(screen.getByLabelText('Channel name'), { target: { value: 'Incident hook' } });
    fireEvent.change(screen.getByLabelText('Webhook URL'), {
      target: { value: 'https://alerts.example.test/events' },
    });
    fireEvent.change(screen.getByLabelText('Signing secret'), {
      target: { value: 'signing-secret-value' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create channel' }));

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/api/secrets', {
        name: 'Incident hook webhook URL',
        kind: 'NOTIFICATION_WEBHOOK_URL',
        value: 'https://alerts.example.test/events',
      });
      expect(api.post).toHaveBeenCalledWith('/api/secrets', {
        name: 'Incident hook signing secret',
        kind: 'SIGNING_SECRET',
        value: 'signing-secret-value',
      });
      expect(api.post).toHaveBeenCalledWith('/api/v1/notifications/channels', {
        channel: 'WEBHOOK',
        name: 'Incident hook',
        targetSecretId: 'secret-1',
        signingSecretId: 'secret-2',
      });
    });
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
});
