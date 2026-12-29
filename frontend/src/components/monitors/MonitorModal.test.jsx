import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MonitorModal from './MonitorModal';
import api from '../../lib/api';

vi.mock('../../lib/api', () => ({
  default: {
    post: vi.fn(),
    patch: vi.fn(),
  },
}));

describe('MonitorModal SSL preset', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('enables the SSL certificate expiring option without Coming soon and shows helper text', () => {
    render(
      <MonitorModal
        isOpen
        clientId="client-1"
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    const sslOption = screen.getByRole('option', { name: 'SSL certificate expiring' });
    expect(sslOption).toBeEnabled();
    expect(screen.queryByRole('option', { name: /SSL.*Coming soon/i })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Check Preset'), { target: { value: 'ssl_expiring' } });
    expect(
      screen.getByText('We check the certificate every 12 hours and alert you 30, 14, 7 and 1 days before expiry.'),
    ).toBeInTheDocument();

    const methodSelect = screen.getByLabelText('Method');
    expect(methodSelect).toHaveValue('GET');
    expect(methodSelect).toBeDisabled();
  });

  it('validates that SSL preset requires an https:// URL on Test now and submit', async () => {
    render(
      <MonitorModal
        isOpen
        clientId="client-1"
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Monitor Name/), { target: { value: 'TLS Check' } });
    fireEvent.change(screen.getByLabelText('Check Preset'), { target: { value: 'ssl_expiring' } });
    fireEvent.change(screen.getByLabelText(/Target Endpoint URL/), {
      target: { value: 'http://example.com' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Test now' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The SSL certificate preset requires an https:// URL.',
    );
    expect(api.post).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Create Monitor' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The SSL certificate preset requires an https:// URL.',
    );
    expect(api.post).not.toHaveBeenCalled();
  });

  it('supports Test now and creating an SSL monitor using GET and empty rules', async () => {
    const onSuccess = vi.fn();
    const onClose = vi.fn();
    api.post.mockImplementation((path) => {
      if (path === '/api/v1/monitors/test') {
        return Promise.resolve({
          data: {
            data: {
              passed: true,
              message: 'SSL certificate is valid for 89 more days.',
              sslDaysRemaining: 89,
              sslStatus: 'VALID',
            },
          },
        });
      }
      if (path === '/api/v1/monitors') {
        return Promise.resolve({
          data: {
            data: {
              id: 'mon-ssl-1',
              clientId: 'client-1',
              name: 'Prod SSL',
              url: 'https://github.com',
              method: 'GET',
              rules: [],
            },
          },
        });
      }
      return Promise.reject(new Error(`Unexpected POST ${path}`));
    });

    render(
      <MonitorModal
        isOpen
        clientId="client-1"
        onClose={onClose}
        onSuccess={onSuccess}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Monitor Name/), { target: { value: 'Prod SSL' } });
    fireEvent.change(screen.getByLabelText('Method'), { target: { value: 'HEAD' } });
    fireEvent.change(screen.getByLabelText('Check Preset'), { target: { value: 'ssl_expiring' } });
    fireEvent.change(screen.getByLabelText(/Target Endpoint URL/), {
      target: { value: 'https://github.com' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Test now' }));
    expect(await screen.findByText(/SSL certificate is valid for 89 more days\./)).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/api/v1/monitors/test', {
      preset: 'ssl_expiring',
      url: 'https://github.com',
      method: 'GET',
      timeoutSeconds: 10,
      expectedCodes: [200],
      options: {},
    });

    fireEvent.click(screen.getByRole('button', { name: 'Create Monitor' }));
    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/api/v1/monitors', {
        name: 'Prod SSL',
        url: 'https://github.com',
        clientId: 'client-1',
        method: 'GET',
        intervalSeconds: 60,
        timeoutSeconds: 10,
        expectedCodes: [200],
        rules: [],
        enabled: true,
      });
    });
    expect(onSuccess).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps Website is up preset and preserves method when editing normal HTTPS monitors with empty rules', async () => {
    api.patch.mockResolvedValue({
      data: {
        data: {
          id: 'mon-post-1',
          clientId: 'client-1',
          name: 'Updated POST Webhook',
          url: 'https://example.com/hook',
          method: 'POST',
          rules: [],
          enabled: true,
        },
      },
    });

    render(
      <MonitorModal
        isOpen
        clientId="client-1"
        initialMonitor={{
          id: 'mon-post-1',
          clientId: 'client-1',
          name: 'POST Webhook',
          url: 'https://example.com/hook',
          method: 'POST',
          intervalSeconds: 60,
          timeoutSeconds: 10,
          expectedCodes: [200],
          rules: [],
          enabled: true,
        }}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Check Preset')).toHaveValue('website_is_up');
    expect(screen.getByLabelText('Method')).not.toBeDisabled();
    expect(screen.getByLabelText('Method')).toHaveValue('POST');

    fireEvent.change(screen.getByLabelText(/Monitor Name/), { target: { value: 'Updated POST Webhook' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => {
      expect(api.patch).toHaveBeenCalledWith('/api/v1/monitors/mon-post-1', {
        name: 'Updated POST Webhook',
        url: 'https://example.com/hook',
        method: 'POST',
        intervalSeconds: 60,
        timeoutSeconds: 10,
        enabled: true,
      });
    });
  });

  it('keeps Website is up preset and HEAD method when editing a normal HTTPS HEAD monitor with empty rules', async () => {
    api.patch.mockResolvedValue({
      data: {
        data: {
          id: 'mon-head-1',
          clientId: 'client-1',
          name: 'Renamed HEAD',
          url: 'https://example.com',
          method: 'HEAD',
          rules: [],
          enabled: true,
        },
      },
    });

    render(
      <MonitorModal
        isOpen
        clientId="client-1"
        initialMonitor={{
          id: 'mon-head-1',
          clientId: 'client-1',
          name: 'Existing HEAD',
          url: 'https://example.com',
          method: 'HEAD',
          intervalSeconds: 60,
          timeoutSeconds: 10,
          expectedCodes: [200],
          rules: [],
          enabled: true,
        }}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Check Preset')).toHaveValue('website_is_up');
    expect(screen.getByLabelText('Method')).toHaveValue('HEAD');
    expect(screen.getByLabelText('Method')).not.toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Monitor Name/), { target: { value: 'Renamed HEAD' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => {
      expect(api.patch).toHaveBeenCalledWith('/api/v1/monitors/mon-head-1', {
        name: 'Renamed HEAD',
        url: 'https://example.com',
        method: 'HEAD',
        intervalSeconds: 60,
        timeoutSeconds: 10,
        enabled: true,
      });
    });
  });
});
