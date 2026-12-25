import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Clients from './Clients';
import api from '../lib/api';
import { cleanup } from '@testing-library/react';

vi.mock('../lib/api', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

const authState = vi.hoisted(() => ({
  user: { id: 'user-1', email: 'owner@example.com' },
  isAuthenticated: true,
  isLoading: false,
  loading: false,
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => authState,
}));

const client = {
  id: 'client-1',
  name: 'Acme',
  currentStatus: 'UP',
  openIncidents: 2,
  lowestSslDays: 8,
};

const monitor = {
  id: 'monitor-1',
  clientId: client.id,
  name: 'Website is up - acme.test',
  url: 'https://acme.test',
  status: 'UP',
  certificateInfo: { daysRemaining: 8 },
};

function renderClients(path = '/clients') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/clients" element={<Clients />} />
        <Route path="/clients/:id" element={<Clients />} />
      </Routes>
    </MemoryRouter>,
  );
}

function mockClientDetail() {
  api.get.mockImplementation((path) => {
    if (path === '/api/clients/client-1') {
      return Promise.resolve({ data: { data: client } });
    }
    if (path === '/api/v1/monitors') {
      return Promise.resolve({ data: { data: [monitor] } });
    }
    if (path === '/api/v1/incidents') {
      return Promise.resolve({
        data: {
          data: [{
            id: 'incident-1',
            monitorId: monitor.id,
            status: 'OPEN',
            cause: 'HTTP 503',
            failureHint: 'The service is temporarily unavailable.',
            startedAt: '2026-03-01T10:00:00.000Z',
          }],
        },
      });
    }
    if (path === '/api/clients/client-1/status-page') {
      return Promise.reject({ response: { status: 404 } });
    }
    if (path === '/api/clients/client-1/maintenance-windows') {
      return Promise.resolve({ data: { data: [] } });
    }
    return Promise.reject(new Error(`Unexpected API request: ${path}`));
  });
}

describe('Clients', () => {
  afterEach(() => cleanup());

  beforeEach(() => {
    vi.clearAllMocks();
    authState.user = { id: 'user-1', email: 'owner@example.com' };
    authState.isAuthenticated = true;
    authState.isLoading = false;
    authState.loading = false;
  });

  it('renders each client with status, open incidents, and lowest SSL days', async () => {
    api.get.mockResolvedValue({ data: { data: [client] } });

    renderClients();

    expect(await screen.findByRole('link', { name: /Acme/ })).toHaveAttribute(
      'href',
      '/clients/client-1',
    );
    expect(screen.getByText('2 open incidents')).toBeInTheDocument();
    expect(screen.getByText('8 days')).toBeInTheDocument();
    expect(screen.getByLabelText('Status: UP')).toBeInTheDocument();
  });

  it('explains how to get started when there are no clients', async () => {
    api.get.mockResolvedValue({ data: { data: [] } });

    renderClients();

    expect(await screen.findByText('Add your first client to start monitoring.')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Add client' })).toHaveLength(2);
  });

  it('creates a client and continues straight into its first monitor setup', async () => {
    api.get.mockImplementation((path) => {
      if (path === '/api/clients') {
        return Promise.resolve({ data: { data: [] } });
      }
      if (path === '/api/clients/client-new') {
        return Promise.resolve({ data: { data: { ...client, id: 'client-new', name: 'New client' } } });
      }
      if (path === '/api/v1/monitors') {
        return Promise.resolve({ data: { data: [] } });
      }
      if (path === '/api/v1/incidents') {
        return Promise.resolve({ data: { data: [] } });
      }
      if (path === '/api/clients/client-new/status-page') {
        return Promise.reject({ response: { status: 404 } });
      }
      if (path === '/api/clients/client-new/maintenance-windows') {
        return Promise.resolve({ data: { data: [] } });
      }
      return Promise.reject(new Error(`Unexpected API request: ${path}`));
    });
    api.post.mockImplementation((path) => {
      if (path === '/api/clients') {
        return Promise.resolve({
          data: { data: { id: 'client-new', name: 'New client' } },
        });
      }
      if (path === '/api/v1/monitors/test') {
        return Promise.resolve({
          data: { data: { passed: true, message: 'Website responded with HTTP 200.' } },
        });
      }
      if (path === '/api/clients/client-new/monitors/quick-add') {
        return Promise.resolve({
          data: { data: { ...monitor, id: 'monitor-new', clientId: 'client-new' } },
        });
      }
      return Promise.reject(new Error(`Unexpected API request: ${path}`));
    });

    renderClients();
    fireEvent.click(screen.getAllByRole('button', { name: 'Add client' })[0]);
    fireEvent.change(screen.getByLabelText('Client name'), { target: { value: 'New client' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByRole('heading', { name: 'Add a monitor' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Website URL'), {
      target: { value: 'https://new-client.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Test now' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save monitor' }));

    expect(await screen.findByRole('heading', { name: 'New client' })).toBeInTheDocument();
    expect(await screen.findByText('Website is up - acme.test')).toBeInTheDocument();
  });

  it('validates the URL before testing and saves only after a successful test', async () => {
    mockClientDetail();
    api.post.mockImplementation((path) => {
      if (path === '/api/v1/monitors/test') {
        return Promise.resolve({
          data: { data: { passed: true, message: 'Website responded with HTTP 200.', statusCode: 200 } },
        });
      }
      if (path === '/api/clients/client-1/monitors/quick-add') {
        return Promise.resolve({ data: { data: { ...monitor, id: 'monitor-2' } } });
      }
      return Promise.reject(new Error(`Unexpected API request: ${path}`));
    });

    renderClients('/clients/client-1');
    fireEvent.click(await screen.findByRole('button', { name: 'Add monitor' }));

    fireEvent.click(screen.getByRole('button', { name: 'Test now' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a valid website URL.');
    expect(api.post).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Website URL'), {
      target: { value: 'https://acme.test/health' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Test now' }));

    expect(await screen.findByText('Website responded with HTTP 200.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save monitor' }));

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith(
        '/api/clients/client-1/monitors/quick-add',
        { preset: 'website_is_up', url: 'https://acme.test/health', options: {} },
      );
    });
  });

  it('shows a clear failed test result and does not allow saving', async () => {
    mockClientDetail();
    api.post.mockResolvedValue({
      data: { data: { passed: false, message: 'Website returned HTTP 503.', statusCode: 503 } },
    });

    renderClients('/clients/client-1');
    fireEvent.click(await screen.findByRole('button', { name: 'Add monitor' }));
    fireEvent.change(screen.getByLabelText('Website URL'), {
      target: { value: 'https://acme.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Test now' }));

    expect(await screen.findByText('Website returned HTTP 503.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save monitor' })).not.toBeInTheDocument();
  });

  it('shows monitor status, incident hint, SSL days, and client links', async () => {
    api.get.mockImplementation((path) => {
      if (path === '/api/clients/client-1') {
        return Promise.resolve({ data: { data: client } });
      }
      if (path === '/api/v1/monitors') {
        return Promise.resolve({ data: { data: [monitor] } });
      }
      if (path === '/api/v1/incidents') {
        return Promise.resolve({
          data: {
            data: [{
              id: 'incident-1',
              monitorId: monitor.id,
              status: 'OPEN',
              failureHint: 'The service is temporarily unavailable.',
              startedAt: '2026-03-01T10:00:00.000Z',
            }],
          },
        });
      }
      if (path === '/api/clients/client-1/status-page') {
        return Promise.resolve({ data: { data: { slug: 'acme-status', published: true } } });
      }
      if (path === '/api/clients/client-1/maintenance-windows') {
        return Promise.resolve({ data: { data: [] } });
      }
      return Promise.reject(new Error(`Unexpected API request: ${path}`));
    });

    renderClients('/clients/client-1');

    expect(await screen.findByText('Website is up - acme.test')).toBeInTheDocument();
    expect(screen.getByText('Up')).toBeInTheDocument();
    expect(screen.getByText('SSL · 8 days')).toBeInTheDocument();
    expect(screen.getByText('The service is temporarily unavailable.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Status page' })).toHaveAttribute('href', '/status/acme-status');
    expect(screen.getByRole('link', { name: 'Monthly report' })).toHaveAttribute(
      'href',
      '/reports?clientId=client-1',
    );
  });

  it('opens the sign-in modal instead of the monitor wizard when logged out', async () => {
    authState.user = null;
    authState.isAuthenticated = false;
    mockClientDetail();

    renderClients('/clients/client-1');
    fireEvent.click(await screen.findByRole('button', { name: 'Add monitor' }));

    expect(await screen.findByRole('dialog', { name: 'Sign in to continue' })).toBeInTheDocument();
    expect(screen.getByText('To add a client or create a monitor, you have to sign up or log in.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Continue with Google' }))
      .toHaveAttribute('href', '/api/v1/auth/oauth/google');
    expect(screen.queryByRole('heading', { name: 'Add a monitor' })).not.toBeInTheDocument();
  });

  it('opens the sign-in modal without calling /api/clients when logged out user clicks Add client', async () => {
    authState.user = null;
    authState.isAuthenticated = false;

    renderClients('/clients');
    expect(await screen.findByText('No clients yet')).toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalled();

    fireEvent.click(screen.getAllByRole('button', { name: 'Add client' })[0]);
    expect(await screen.findByRole('dialog', { name: 'Sign in to continue' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Add a client' })).not.toBeInTheDocument();
  });

  it('disables Add client and Add monitor buttons while auth session check is loading', async () => {
    authState.user = null;
    authState.isAuthenticated = false;
    authState.isLoading = true;
    authState.loading = true;
    mockClientDetail();

    renderClients('/clients/client-1');
    const addMonitorBtn = await screen.findByRole('button', { name: 'Add monitor' });
    expect(addMonitorBtn).toBeDisabled();
    fireEvent.click(addMonitorBtn);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows a recoverable error when the client list cannot load', async () => {
    api.get.mockRejectedValue({
      response: { data: { error: { message: 'Service unavailable.' } } },
    });

    renderClients();

    expect(await screen.findByRole('alert')).toHaveTextContent('Service unavailable.');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });
});
