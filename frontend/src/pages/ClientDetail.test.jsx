import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Clients from './Clients';
import api from '../lib/api';

vi.mock('../lib/api', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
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

const client = { id: 'client-1', name: 'Acme', currentStatus: 'UP', openIncidents: 1, lowestSslDays: 8 };
const monitor = {
  id: 'monitor-1',
  clientId: 'client-1',
  name: 'Website is up - acme.test',
  url: 'https://acme.test',
  status: 'UP',
  certificateInfo: { daysRemaining: 8 },
};

function mockApi() {
  api.get.mockImplementation((path) => {
    if (path === '/api/clients/client-1') return Promise.resolve({ data: { data: client } });
    if (path === '/api/v1/monitors') return Promise.resolve({ data: { data: [monitor] } });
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

  it('shows a summary of monitors, open incidents and SSL days', async () => {
    renderDetail();

    await screen.findByText('Website is up - acme.test');
    expect(screen.getByText('Open incidents')).toBeInTheDocument();
    expect(screen.getByText('Days until the first SSL expiry')).toBeInTheDocument();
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
    expect(within(dialog).getByText(/1 monitor/)).toBeInTheDocument();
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
