import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'user-1', email: 'owner@example.com' },
    isAuthenticated: true,
    isLoading: false,
    loading: false,
  }),
}));

const client = { id: 'client-1', name: 'Acme', currentStatus: 'DOWN', openIncidents: 1, lowestSslDays: 8 };
const monitorUp = {
  id: 'monitor-1',
  clientId: 'client-1',
  name: 'Website is up - acme.test',
  url: 'https://acme.test',
  method: 'GET',
  intervalSeconds: 60,
  timeoutSeconds: 10,
  expectedCodes: [200],
  rules: [{ type: 'status_code_in', value: [200] }],
  enabled: true,
  status: 'UP',
  certificateInfo: { daysRemaining: 8 },
};
const monitorDown = {
  id: 'monitor-2',
  clientId: 'client-1',
  name: 'Checkout API',
  url: 'https://api.acme.test/checkout',
  method: 'HEAD',
  intervalSeconds: 120,
  timeoutSeconds: 15,
  expectedCodes: [200, 204],
  rules: [{ type: 'latency_under', value: 500 }],
  enabled: true,
  status: 'DOWN',
  certificateInfo: { daysRemaining: 30 },
};

function mockApi(monitors = [monitorUp, monitorDown]) {
  api.get.mockImplementation((path) => {
    if (path === '/api/clients/client-1') return Promise.resolve({ data: { data: client } });
    if (path === '/api/v1/monitors') return Promise.resolve({ data: { data: monitors } });
    if (path === '/api/v1/incidents') {
      return Promise.resolve({
        data: {
          data: [{ id: 'i-1', monitorId: 'monitor-1', status: 'OPEN', failureHint: { summary: 'The server timed out.', likelyCause: 'The server is overloaded.', firstSteps: 'Check your hosting panel.' }, startedAt: '2026-03-01T10:00:00.000Z' }],
        },
      });
    }
    if (path === '/api/clients/client-1/status-page') return Promise.reject({ response: { status: 404 } });
    if (path === '/api/clients/client-1/maintenance-windows') return Promise.resolve({ data: { data: [] } });
    return Promise.reject(new Error(`Unexpected API request: ${path}`));
  });
}

describe('client detail layout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApi();
  });

  afterEach(() => cleanup());

  function renderDetail() {
    return render(
      <MemoryRouter initialEntries={['/clients/client-1']}>
        <Routes>
          <Route path="/clients/:id" element={<Clients />} />
          <Route path="/clients" element={<p>Client list page</p>} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('shows summary cards with monitors, down count, open incidents and SSL days', async () => {
    renderDetail();

    await screen.findByText('Website is up - acme.test');
    const summary = screen.getByLabelText('Summary');
    expect(within(summary).getByText('Monitors')).toBeInTheDocument();
    expect(within(summary).getByText('Down')).toBeInTheDocument();
    expect(within(summary).getByText('Open incidents')).toBeInTheDocument();
    expect(within(summary).getByText('Days until the first SSL expiry')).toBeInTheDocument();
    expect(within(summary).getAllByText('2')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Create one below' })).toHaveAttribute('href', '#status-settings-title');
  });

  it('links each monitor row to /clients/:clientId/monitors/:monitorId', async () => {
    renderDetail();

    const link = await screen.findByRole('link', { name: 'Website is up - acme.test' });
    expect(link).toHaveAttribute('href', '/clients/client-1/monitors/monitor-1');
  });

  it('filters monitors by search and status without an enabled filter', async () => {
    renderDetail();

    await screen.findByText('Website is up - acme.test');
    expect(screen.queryByRole('option', { name: 'Active Only' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Filter by status'), { target: { value: 'DOWN' } });
    expect(screen.queryByText('Website is up - acme.test')).not.toBeInTheDocument();
    expect(screen.getByText('Checkout API')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Search monitors'), { target: { value: 'no-match' } });
    expect(screen.getByText('No monitors match your search or status filter.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByText('Website is up - acme.test')).toBeInTheDocument();
  });

  it('toggles, refreshes, edits, and deletes monitors from the client page', async () => {
    api.patch.mockResolvedValue({ data: { data: { ...monitorUp, enabled: false } } });
    api.delete.mockResolvedValue({ status: 204 });
    renderDetail();

    await screen.findByText('Website is up - acme.test');

    // Toggle
    fireEvent.click(screen.getByRole('switch', { name: 'Toggle Website is up - acme.test' }));
    await waitFor(() => {
      expect(api.patch).toHaveBeenCalledWith('/api/v1/monitors/monitor-1', { enabled: false });
    });

    // Refresh
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => {
      expect(api.get).toHaveBeenCalledWith('/api/v1/monitors', { params: { limit: 100, clientId: 'client-1' } });
    });

    // Edit
    fireEvent.click(screen.getByRole('button', { name: 'Edit Checkout API' }));
    expect(await screen.findByRole('dialog', { name: 'Edit Monitor' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    // Delete
    fireEvent.click(screen.getByRole('button', { name: 'Delete Checkout API' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete Monitor' }));
    await waitFor(() => {
      expect(api.delete).toHaveBeenCalledWith('/api/v1/monitors/monitor-2');
    });
    expect(screen.queryByText('Checkout API')).not.toBeInTheDocument();
  });

  it('puts monitors and incidents before the status page settings', async () => {
    renderDetail();

    const monitors = await screen.findByRole('heading', { name: 'Monitors' });
    const incidents = screen.getByRole('heading', { name: 'Recent incidents' });
    const settings = screen.getByRole('heading', { name: 'Status page settings' });

    expect(monitors.compareDocumentPosition(incidents) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(incidents.compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows the incident summary and first step when the API returns a hint object', async () => {
    renderDetail();

    expect(await screen.findByText('The server timed out.')).toBeInTheDocument();
    expect(screen.getByText('First step: Check your hosting panel.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Recent incidents' })).toBeInTheDocument();
  });

  it('deletes the client together with its monitors after confirmation', async () => {
    api.delete.mockResolvedValue({ status: 204 });
    renderDetail();

    fireEvent.click(await screen.findByRole('button', { name: 'Delete client' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/2 monitors/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete client' }));

    await waitFor(() => {
      expect(api.delete).toHaveBeenCalledWith('/api/clients/client-1', { params: { deleteMonitors: true } });
    });
    expect(await screen.findByText('Client list page')).toBeInTheDocument();
  });

  it('keeps the client page and shows the error when deleting fails', async () => {
    api.delete.mockRejectedValue({ response: { data: { error: { message: 'Could not delete.' } } } });
    renderDetail();

    fireEvent.click(await screen.findByRole('button', { name: 'Delete client' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete client' }));

    expect(await screen.findByText('Could not delete.')).toBeInTheDocument();
  });
});
