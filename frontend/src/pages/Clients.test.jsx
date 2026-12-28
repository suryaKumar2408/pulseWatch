import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Clients from './Clients';
import api from '../lib/api';

vi.mock('../lib/api', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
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
  totalMonitors: 1,
  downMonitors: 0,
  openIncidents: 2,
  lowestSslDays: 8,
};

const monitor = {
  id: 'monitor-1',
  clientId: client.id,
  name: 'Website is up - acme.test',
  url: 'https://acme.test',
  method: 'GET',
  intervalSeconds: 60,
  timeoutSeconds: 10,
  expectedCodes: [200],
  rules: [{ type: 'body_contains', value: 'ok' }],
  enabled: true,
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

  it('renders each client with status, monitor counts, open incidents, and lowest SSL days', async () => {
    api.get.mockResolvedValue({ data: { data: [client] } });

    renderClients();

    expect(await screen.findByRole('link', { name: /Acme/ })).toHaveAttribute(
      'href',
      '/clients/client-1',
    );
    expect(screen.getByText('1 monitor')).toBeInTheDocument();
    expect(screen.getByText('0 down')).toBeInTheDocument();
    expect(screen.getByText('2 open incidents')).toBeInTheDocument();
    expect(screen.getByText('8 days')).toBeInTheDocument();
    expect(screen.getByLabelText('Status: UP')).toBeInTheDocument();
  });

  it('explains how to get started when there are no clients', async () => {
    api.get.mockResolvedValue({ data: { data: [] } });

    renderClients();

    expect(await screen.findByRole('heading', { name: 'Add your first client' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add your first client' })).toBeInTheDocument();
    expect(screen.getByText('Add your first client to start monitoring.')).toBeInTheDocument();
  });

  it('creates a client and opens the unified monitor form right away', async () => {
    api.get.mockImplementation((path) => {
      if (path === '/api/clients') return Promise.resolve({ data: { data: [] } });
      if (path === '/api/clients/client-new') {
        return Promise.resolve({ data: { data: { ...client, id: 'client-new', name: 'New client' } } });
      }
      if (path === '/api/v1/monitors') return Promise.resolve({ data: { data: [] } });
      if (path === '/api/v1/incidents') return Promise.resolve({ data: { data: [] } });
      if (path === '/api/clients/client-new/status-page') return Promise.reject({ response: { status: 404 } });
      if (path === '/api/clients/client-new/maintenance-windows') return Promise.resolve({ data: { data: [] } });
      return Promise.reject(new Error(`Unexpected API request: ${path}`));
    });
    api.post.mockImplementation((path, payload) => {
      if (path === '/api/clients') {
        return Promise.resolve({ data: { data: { id: 'client-new', name: 'New client' } } });
      }
      if (path === '/api/v1/monitors') {
        return Promise.resolve({
          data: { data: { ...monitor, ...payload, id: 'monitor-new', clientId: 'client-new' } },
        });
      }
      return Promise.reject(new Error(`Unexpected API request: ${path}`));
    });

    renderClients();
    fireEvent.click(await screen.findByRole('button', { name: 'Add client' }));
    fireEvent.change(screen.getByLabelText('Client name'), { target: { value: 'New client' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText('Create New Monitor')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Monitor Name/), { target: { value: 'Main site' } });
    fireEvent.change(screen.getByLabelText(/Target Endpoint URL/), {
      target: { value: 'https://new-client.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create Monitor' }));

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/api/v1/monitors', {
        name: 'Main site',
        url: 'https://new-client.test',
        clientId: 'client-new',
        method: 'GET',
        intervalSeconds: 60,
        timeoutSeconds: 10,
        expectedCodes: [200],
        rules: [{ type: 'status_code_in', value: [200] }],
        enabled: true,
      });
    });
    expect(await screen.findByRole('heading', { name: 'New client' })).toBeInTheDocument();
    expect(await screen.findByText('Main site')).toBeInTheDocument();
  });

  it('allows optional Test now and shows a warning without blocking save when a test fails', async () => {
    mockClientDetail();
    api.post.mockImplementation((path) => {
      if (path === '/api/v1/monitors/test') {
        return Promise.resolve({
          data: { data: { passed: false, message: 'Website returned HTTP 503.', statusCode: 503 } },
        });
      }
      if (path === '/api/v1/monitors') {
        return Promise.resolve({ data: { data: { ...monitor, id: 'monitor-2', name: 'Down endpoint' } } });
      }
      return Promise.reject(new Error(`Unexpected API request: ${path}`));
    });

    renderClients('/clients/client-1');
    fireEvent.click(await screen.findByRole('button', { name: 'Add monitor' }));
    fireEvent.change(screen.getByLabelText(/Monitor Name/), { target: { value: 'Down endpoint' } });
    fireEvent.change(screen.getByLabelText(/Target Endpoint URL/), {
      target: { value: 'https://acme.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Test now' }));

    expect(await screen.findByText(/Test failed \(warning\)\./)).toBeInTheDocument();
    expect(screen.getByText(/Website returned HTTP 503\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create Monitor' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Create Monitor' }));
    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/api/v1/monitors', expect.objectContaining({
        name: 'Down endpoint',
        clientId: 'client-1',
      }));
    });
  });

  it('does not send rules or expectedCodes when editing only unrelated fields', async () => {
    mockClientDetail();
    api.patch.mockResolvedValue({
      data: { data: { ...monitor, name: 'Renamed monitor' } },
    });

    renderClients('/clients/client-1');
    fireEvent.click(await screen.findByRole('button', { name: `Edit ${monitor.name}` }));
    fireEvent.change(screen.getByLabelText(/Monitor Name/), { target: { value: 'Renamed monitor' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => {
      expect(api.patch).toHaveBeenCalledWith('/api/v1/monitors/monitor-1', {
        name: 'Renamed monitor',
        url: 'https://acme.test',
        method: 'GET',
        intervalSeconds: 60,
        timeoutSeconds: 10,
        enabled: true,
      });
    });
  });

  it('shows monitor status, incident hint, SSL days, and client links', async () => {
    api.get.mockImplementation((path) => {
      if (path === '/api/clients/client-1') return Promise.resolve({ data: { data: client } });
      if (path === '/api/v1/monitors') return Promise.resolve({ data: { data: [monitor] } });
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

    expect(await screen.findByRole('link', { name: 'Website is up - acme.test' }))
      .toHaveAttribute('href', '/clients/client-1/monitors/monitor-1');
    expect(screen.getByText('Up')).toBeInTheDocument();
    expect(screen.getByText('SSL · 8 days')).toBeInTheDocument();
    expect(screen.getByText('The service is temporarily unavailable.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View status page' })).toHaveAttribute('href', '/status/acme-status');
    expect(screen.getByRole('link', { name: 'Monthly report' })).toHaveAttribute(
      'href',
      '/reports?clientId=client-1',
    );
  });

  it('opens the sign-in modal instead of the monitor modal when logged out', async () => {
    authState.user = null;
    authState.isAuthenticated = false;
    mockClientDetail();

    renderClients('/clients/client-1');
    fireEvent.click(await screen.findByRole('button', { name: 'Add monitor' }));

    expect(await screen.findByRole('dialog', { name: 'Sign in to continue' })).toBeInTheDocument();
    expect(screen.getByText('To add a client or create a monitor, you have to sign up or log in.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Continue with Google' }))
      .toHaveAttribute('href', '/api/v1/auth/oauth/google');
    expect(screen.queryByText('Create New Monitor')).not.toBeInTheDocument();
  });

  it('opens the sign-in modal without calling /api/clients when logged out user clicks Add client', async () => {
    authState.user = null;
    authState.isAuthenticated = false;

    renderClients('/clients');
    expect(await screen.findByRole('heading', { name: 'Add your first client' })).toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Add client' }));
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
