import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../lib/api';
import Clients from './Clients';
import StatusPage from './StatusPage';

vi.mock('../lib/api', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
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

const uptime = Array.from({ length: 90 }, (_value, index) => ({
  date: new Date(Date.UTC(2026, 8, 15 + index)).toISOString().slice(0, 10),
  uptimePercentage: index === 89 ? 75 : 100,
}));

function publicPage(overrides = {}) {
  return {
    title: 'Acme service status',
    accentColor: '#12abcf',
    overallStatus: 'UP',
    monitors: [{
      displayName: 'Website',
      status: 'UP',
      dailyUptime: uptime,
    }],
    incidents: [],
    ...overrides,
  };
}

function renderPublicPage(request = Promise.resolve({ data: { data: publicPage() } })) {
  api.get.mockReturnValue(request);
  return render(
    <MemoryRouter initialEntries={['/status/acme-status']}>
      <Routes>
        <Route path="/status/:slug" element={<StatusPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const client = {
  id: 'client-1',
  name: 'Acme',
  currentStatus: 'UP',
  openIncidents: 0,
  lowestSslDays: null,
};

function renderClientDetail(statusPage = null) {
  api.get.mockImplementation((path) => {
    if (path === '/api/clients/client-1') {
      return Promise.resolve({ data: { data: client } });
    }
    if (path === '/api/v1/monitors' || path === '/api/v1/incidents') {
      return Promise.resolve({ data: { data: [] } });
    }
    if (path === '/api/clients/client-1/status-page') {
      return statusPage
        ? Promise.resolve({ data: { data: statusPage } })
        : Promise.reject({ response: { status: 404 } });
    }
    if (path.includes('/slug-availability')) {
      return Promise.resolve({ data: { data: { available: true } } });
    }
    return Promise.reject(new Error(`Unexpected API request: ${path}`));
  });

  return render(
    <MemoryRouter initialEntries={['/clients/client-1?tab=status-page']}>
      <Routes>
        <Route path="/clients/:id" element={<Clients />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('public status page', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows a loading state while the public page is being fetched', () => {
    renderPublicPage(new Promise(() => {}));

    expect(screen.getByRole('status')).toHaveTextContent(/loading/i);
  });

  it('shows a not found message for an unavailable slug', async () => {
    renderPublicPage(Promise.reject({
      response: { status: 404, data: { error: { message: 'Status page not found' } } },
    }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Status page not found');
  });

  it.each([
    ['UP', 'All systems operational'],
    ['DEGRADED', 'Partial system outage'],
    ['DOWN', 'Major system outage'],
  ])('shows a text status label for %s status', async (status, label) => {
    renderPublicPage(Promise.resolve({
      data: { data: publicPage({ overallStatus: status }) },
    }));

    expect(await screen.findByRole('heading', { name: 'Acme service status' })).toBeInTheDocument();
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.getByRole('banner')).toHaveClass(`is-${status.toLowerCase()}`);
  });

  it('renders monitor and incident names as text rather than markup', async () => {
    const injectedTitle = '<img src=x onerror=alert(1)>';
    renderPublicPage(Promise.resolve({
      data: {
        data: publicPage({
          title: injectedTitle,
          monitors: [{
            displayName: injectedTitle,
            status: 'UP',
            dailyUptime: uptime,
          }],
          incidents: [{
            title: injectedTitle,
            status: 'OPEN',
            startedAt: '2026-12-13T10:00:00.000Z',
            resolvedAt: null,
          }],
        }),
      },
    }));

    expect(await screen.findAllByRole('heading', { name: injectedTitle })).toHaveLength(3);
    expect(document.querySelector('img')).toBeNull();
  });

  it('shows the active maintenance notice and the monitor status label', async () => {
    renderPublicPage(Promise.resolve({
      data: {
        data: publicPage({
          overallStatus: 'MAINTENANCE',
          monitors: [{
            displayName: 'Database',
            status: 'MAINTENANCE',
            maintenance: {
              active: true,
              startAt: '2026-12-13T10:00:00.000Z',
              endAt: '2026-12-13T11:00:00.000Z',
              timezone: 'UTC',
              reason: 'Planned database upgrade',
            },
            dailyUptime: uptime,
          }],
        }),
      },
    }));

    expect(await screen.findByText('Scheduled maintenance')).toBeInTheDocument();
    expect(screen.getByText('Planned database upgrade')).toBeInTheDocument();
    expect(screen.getByText('Maintenance')).toBeInTheDocument();
  });

  it('renders an empty monitor message when no services are configured', async () => {
    renderPublicPage(Promise.resolve({
      data: { data: publicPage({ monitors: [] }) },
    }));

    expect(await screen.findByText('No services are being monitored yet.')).toBeInTheDocument();
  });

  it('shows recent incident details as readable text', async () => {
    renderPublicPage(Promise.resolve({
      data: {
        data: publicPage({
          incidents: [{
            title: 'Checkout incident',
            status: 'RESOLVED',
            startedAt: '2026-12-12T10:00:00.000Z',
            resolvedAt: '2026-12-12T10:15:00.000Z',
          }],
        }),
      },
    }));

    expect(await screen.findByRole('heading', { name: 'Checkout incident' })).toBeInTheDocument();
    expect(screen.getByText(/Resolved ·/)).toBeInTheDocument();
    expect(screen.getAllByText(/^Resolved/)).toHaveLength(2);
  });

  it('renders 90 accessible uptime bars with date and percentage tooltips', async () => {
    renderPublicPage();

    const bars = await screen.findAllByRole('img', { name: /uptime/i });
    expect(bars).toHaveLength(90);
    expect(bars[89]).toHaveAttribute('title', expect.stringContaining('75%'));
  });

  it('renders a monitor name containing HTML as plain text', async () => {
    const scriptText = '<script>alert("monitor")</script>';
    const { container } = renderPublicPage(Promise.resolve({
      data: {
        data: publicPage({
          monitors: [{ displayName: scriptText, status: 'UP', dailyUptime: uptime }],
        }),
      },
    }));

    expect(await screen.findByText(scriptText)).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();
  });
});

describe('client status page settings', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('provides editable settings, publish toggle, public-link copy, and a live preview', async () => {
    const statusPage = {
      id: 'status-1',
      slug: 'acme-status',
      title: 'Acme service status',
      accentColor: '#12abcf',
      supportEmail: 'support@acme.test',
      published: true,
    };
    renderClientDetail(statusPage);

    expect(await screen.findByLabelText('Status page title')).toHaveValue('Acme service status');
    expect(screen.getByLabelText('Status page slug')).toHaveValue('acme-status');
    expect(screen.getByLabelText('Accent color')).toHaveValue('#12abcf');
    expect(screen.getByLabelText('Support email')).toHaveValue('support@acme.test');
    expect(screen.getByRole('switch', { name: 'Publish status page' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('button', { name: 'Copy public link' })).toBeInTheDocument();
    expect(screen.getByText('Live preview')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Status page title'), {
      target: { value: 'Acme uptime' },
    });
    fireEvent.change(screen.getByLabelText('Accent color'), {
      target: { value: '#ff5500' },
    });
    expect(screen.getByText('Acme uptime')).toBeInTheDocument();
    expect(screen.getByText('All systems operational').closest('.status-live-preview-card')).toHaveStyle({
      '--status-accent': '#ff5500',
    });
  });

  it('explains invalid and reserved slugs and checks valid slug availability', async () => {
    renderClientDetail({
      id: 'status-1',
      slug: 'acme-status',
      title: 'Acme service status',
      accentColor: '#12abcf',
      supportEmail: null,
      published: false,
    });

    const slugInput = await screen.findByLabelText('Status page slug');
    fireEvent.change(slugInput, { target: { value: 'Bad_slug' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check availability' }));
    expect(await screen.findByText('Use 3–40 lowercase letters, numbers, or hyphens.')).toBeInTheDocument();

    fireEvent.change(slugInput, { target: { value: 'admin' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check availability' }));
    expect(await screen.findByText('This slug is reserved.')).toBeInTheDocument();

    fireEvent.change(slugInput, { target: { value: 'new-acme-status' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check availability' }));
    expect(await screen.findByText('This slug is available.')).toBeInTheDocument();
    await waitFor(() => {
      expect(api.get).toHaveBeenCalledWith(
        '/api/clients/client-1/status-page/slug-availability',
        { params: { slug: 'new-acme-status' } },
      );
    });
  });

  it('creates a status page with the current settings', async () => {
    api.post.mockResolvedValue({
      data: {
        data: {
          id: 'status-new',
          slug: 'acme-status',
          title: 'Acme status',
          accentColor: '#6366f1',
          supportEmail: null,
          published: false,
        },
      },
    });
    api.patch.mockResolvedValue({
      data: {
        data: {
          id: 'status-new',
          slug: 'acme-status',
          title: 'Updated Acme status',
          accentColor: '#6366f1',
          supportEmail: null,
          published: false,
        },
      },
    });
    renderClientDetail();

    fireEvent.click(await screen.findByRole('button', { name: 'Create status page' }));
    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith(
        '/api/clients/client-1/status-page',
        {
          slug: 'acme-status',
          title: 'Acme status',
          accentColor: '#00717A',
          supportEmail: null,
          published: false,
        },
      );
    });
    expect(await screen.findByRole('status')).toHaveTextContent('Status page settings saved.');
    expect(await screen.findByRole('button', { name: 'Save settings' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Status page title'), {
      target: { value: 'Updated Acme status' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => {
      expect(api.patch).toHaveBeenCalledWith(
        '/api/clients/client-1/status-page',
        expect.objectContaining({ title: 'Updated Acme status' }),
      );
    });
  });

  it('persists published status, title, slug, accent color, and support email across reload and updates header immediately', async () => {
    let persistedPage = {
      id: 'status-1',
      slug: 'acme-status',
      title: 'Acme status',
      accentColor: '#00717A',
      supportEmail: null,
      published: false,
      updatedAt: '2026-12-25T10:00:00.000Z',
    };

    api.get.mockImplementation((path) => {
      if (path === '/api/clients/client-1') return Promise.resolve({ data: { data: client } });
      if (path === '/api/v1/monitors' || path === '/api/v1/incidents') {
        return Promise.resolve({ data: { data: [] } });
      }
      if (path === '/api/clients/client-1/maintenance-windows') {
        return Promise.resolve({ data: { data: [] } });
      }
      if (path === '/api/clients/client-1/status-page') {
        return Promise.resolve({ data: { data: { ...persistedPage } } });
      }
      return Promise.reject(new Error(`Unexpected API request: ${path}`));
    });
    api.patch.mockImplementation((_path, payload) => {
      persistedPage = {
        ...persistedPage,
        ...payload,
        updatedAt: '2026-12-25T10:05:00.000Z',
      };
      return Promise.resolve({ data: { data: { ...persistedPage } } });
    });

    const firstRender = render(
      <MemoryRouter initialEntries={['/clients/client-1?tab=status-page']}>
        <Routes>
          <Route path="/clients/:id" element={<Clients />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('link', { name: 'Status page is not published yet.' })).toBeInTheDocument();
    const toggle = screen.getByRole('switch', { name: 'Publish status page' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    fireEvent.change(screen.getByLabelText('Status page title'), { target: { value: 'Acme Live Status' } });
    fireEvent.change(screen.getByLabelText('Status page slug'), { target: { value: 'acme-live' } });
    fireEvent.change(screen.getByLabelText('Support email'), { target: { value: 'ops@acme.test' } });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Status page settings saved.');
    expect(api.patch).toHaveBeenCalledWith('/api/clients/client-1/status-page', {
      slug: 'acme-live',
      title: 'Acme Live Status',
      accentColor: '#00717A',
      supportEmail: 'ops@acme.test',
      published: true,
    });
    expect(screen.getByRole('link', { name: 'View status page' })).toHaveAttribute('href', '/status/acme-live');

    // Simulate a full page reload (unmount and mount fresh)
    firstRender.unmount();
    render(
      <MemoryRouter initialEntries={['/clients/client-1?tab=status-page']}>
        <Routes>
          <Route path="/clients/:id" element={<Clients />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('link', { name: 'View status page' })).toHaveAttribute('href', '/status/acme-live');
    expect(screen.getByRole('switch', { name: 'Publish status page' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByLabelText('Status page title')).toHaveValue('Acme Live Status');
    expect(screen.getByLabelText('Status page slug')).toHaveValue('acme-live');
    expect(screen.getByLabelText('Support email')).toHaveValue('ops@acme.test');
  });
});
