import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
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

const defaultIncidents = [
  {
    id: 'i-open',
    monitorId: 'monitor-2',
    status: 'OPEN',
    failureHint: {
      summary: 'The server timed out.',
      likelyCause: 'The server is overloaded.',
      firstSteps: 'Check your hosting panel.',
    },
    startedAt: '2026-03-01T10:00:00.000Z',
  },
  {
    id: 'i-resolved',
    monitorId: 'monitor-1',
    status: 'RESOLVED',
    durationSeconds: 180,
    failureHint: {
      summary: 'HTTP 502 Bad Gateway.',
      likelyCause: 'Upstream restarted.',
      firstSteps: 'Inspect reverse proxy logs.',
    },
    startedAt: '2026-02-28T08:00:00.000Z',
    resolvedAt: '2026-02-28T08:03:00.000Z',
  },
];

function LocationProbe() {
  const { search } = useLocation();
  return <span data-testid="location-search">{search}</span>;
}

function mockApi({
  monitors = [monitorUp, monitorDown],
  incidents = defaultIncidents,
  statusPage = null,
} = {}) {
  api.get.mockImplementation((path) => {
    if (path === '/api/clients/client-1') return Promise.resolve({ data: { data: client } });
    if (path === '/api/v1/monitors') return Promise.resolve({ data: { data: monitors } });
    if (path === '/api/v1/incidents') return Promise.resolve({ data: { data: incidents } });
    if (path === '/api/clients/client-1/status-page') {
      return statusPage
        ? Promise.resolve({ data: { data: statusPage } })
        : Promise.reject({ response: { status: 404 } });
    }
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

  function renderDetail(initialEntry = '/clients/client-1') {
    return render(
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/clients/:id" element={<><Clients /><LocationProbe /></>} />
          <Route path="/clients" element={<p>Client list page</p>} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('shows header actions, tabs, summary stats, monitors, and incidents on Overview', async () => {
    renderDetail();

    await screen.findByRole('heading', { name: 'Acme' });
    expect(screen.getByRole('link', { name: 'Monthly report' })).toHaveAttribute(
      'href',
      '/reports?clientId=client-1',
    );
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add monitor' })).toBeInTheDocument();

    const tablist = screen.getByRole('tablist', { name: 'Client sections' });
    expect(within(tablist).getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Overview',
      'Status page',
      'Maintenance',
      'Settings',
    ]);
    expect(within(tablist).getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');

    const summary = screen.getByLabelText('Summary');
    expect(within(summary).getByText('Monitors')).toBeInTheDocument();
    expect(within(summary).getByText('Down')).toBeInTheDocument();
    expect(within(summary).getByText('Open incidents')).toBeInTheDocument();
    expect(within(summary).getByText('Days until the first SSL expiry')).toBeInTheDocument();

    const monitors = screen.getByRole('heading', { name: 'Monitors' });
    const incidents = screen.getByRole('heading', { name: 'Recent incidents' });
    expect(monitors.compareDocumentPosition(incidents) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Status page, Maintenance, and Delete client are on their own tabs
    expect(screen.queryByRole('heading', { name: 'Status page settings' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Delete client' })).not.toBeInTheDocument();
  });

  it('switches tabs, keeps ?tab= in the URL, and links unpublished status page text to Status page tab', async () => {
    mockApi({
      statusPage: { id: 'sp-1', slug: 'acme-status', title: 'Acme', published: false },
    });
    renderDetail();

    const unpublishedLink = await screen.findByRole('link', { name: 'Status page is not published yet.' });
    fireEvent.click(unpublishedLink);

    expect(await screen.findByRole('heading', { name: 'Status page settings' })).toBeInTheDocument();
    expect(screen.getByTestId('location-search')).toHaveTextContent('?tab=status-page');
    expect(screen.getByRole('tab', { name: 'Status page' })).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByRole('tab', { name: 'Maintenance' }));
    expect(screen.getByTestId('location-search')).toHaveTextContent('?tab=maintenance');
    expect(await screen.findByRole('heading', { name: 'Maintenance' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
    expect(screen.getByTestId('location-search')).toHaveTextContent('?tab=settings');
    expect(screen.getByRole('heading', { name: 'Delete client' })).toBeInTheDocument();
  });

  it('restores the selected tab from the URL query parameter', async () => {
    renderDetail('/clients/client-1?tab=settings');

    expect(await screen.findByRole('heading', { name: 'Delete client' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true');
  });

  it('links each monitor row to /clients/:clientId/monitors/:monitorId', async () => {
    renderDetail();

    const link = await screen.findByRole('link', { name: 'Website is up - acme.test' });
    expect(link).toHaveAttribute('href', '/clients/client-1/monitors/monitor-1');
  });

  it('filters monitors by search and status without an enabled filter', async () => {
    renderDetail();

    await screen.findByRole('link', { name: 'Website is up - acme.test' });
    expect(screen.queryByRole('option', { name: 'Active Only' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Filter by status'), { target: { value: 'DOWN' } });
    expect(screen.queryByRole('link', { name: 'Website is up - acme.test' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Checkout API' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Search monitors'), { target: { value: 'no-match' } });
    expect(screen.getByText('No monitors match your search or status filter.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByRole('link', { name: 'Website is up - acme.test' })).toBeInTheDocument();
  });

  it('shows First step automatically for open incidents and only after expanding resolved ones', async () => {
    renderDetail();

    expect(await screen.findByText('The server timed out.')).toBeInTheDocument();
    expect(screen.getByText('First step: Check your hosting panel.')).toBeInTheDocument();
    expect(screen.getByText('Ongoing')).toBeInTheDocument();

    expect(screen.getByText('HTTP 502 Bad Gateway.')).toBeInTheDocument();
    expect(screen.getByText('3m')).toBeInTheDocument();
    expect(screen.queryByText('First step: Inspect reverse proxy logs.')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Expand incident for Website is up - acme.test' }));
    expect(screen.getByText('First step: Inspect reverse proxy logs.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Collapse incident for Website is up - acme.test' }));
    expect(screen.queryByText('First step: Inspect reverse proxy logs.')).not.toBeInTheDocument();
  });

  it('toggles, refreshes, edits, and deletes monitors from the Overview tab', async () => {
    api.patch.mockResolvedValue({ data: { data: { ...monitorUp, enabled: false } } });
    api.delete.mockResolvedValue({ status: 204 });
    renderDetail();

    await screen.findByRole('link', { name: 'Website is up - acme.test' });

    fireEvent.click(screen.getByRole('switch', { name: 'Toggle Website is up - acme.test' }));
    await waitFor(() => {
      expect(api.patch).toHaveBeenCalledWith('/api/v1/monitors/monitor-1', { enabled: false });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => {
      expect(api.get).toHaveBeenCalledWith('/api/v1/monitors', { params: { limit: 100, clientId: 'client-1' } });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Edit Checkout API' }));
    expect(await screen.findByRole('dialog', { name: 'Edit Monitor' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    fireEvent.click(screen.getByRole('button', { name: 'Delete Checkout API' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete Monitor' }));
    await waitFor(() => {
      expect(api.delete).toHaveBeenCalledWith('/api/v1/monitors/monitor-2');
    });
    expect(screen.queryByRole('link', { name: 'Checkout API' })).not.toBeInTheDocument();
  });

  it('deletes the client from the Settings tab after confirmation', async () => {
    api.delete.mockResolvedValue({ status: 204 });
    renderDetail('/clients/client-1?tab=settings');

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
    renderDetail('/clients/client-1?tab=settings');

    fireEvent.click(await screen.findByRole('button', { name: 'Delete client' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete client' }));

    expect(await screen.findByText('Could not delete.')).toBeInTheDocument();
  });
});
