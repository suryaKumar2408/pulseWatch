import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MonthlyReports from './MonthlyReports';
import api from '../lib/api';

vi.mock('../lib/api', () => ({
  default: {
    get: vi.fn(),
    patch: vi.fn(),
    post: vi.fn(),
  },
}));

const client = {
  id: 'client-1',
  name: 'Acme',
  monthlyReportsEnabled: false,
};

function currentIstMonth() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return {
    year: Number(values.year),
    month: Number(values.month),
    value: `${values.year}-${values.month}`,
  };
}

function makeReport(canManageReports, overrides = {}) {
  const current = currentIstMonth();
  return {
    client,
    canManageReports,
    workspaceName: 'Acme Workspace',
    period: {
      year: current.year,
      month: current.month,
      from: `${current.year}-${String(current.month).padStart(2, '0')}-01T00:00:00.000Z`,
      to: `${current.year}-${String(current.month).padStart(2, '0')}-28T00:00:00.000Z`,
      timezone: 'Asia/Kolkata',
      isMonthToDate: true,
      ...overrides.period,
    },
    report: {
      uptimePercentage: null,
      downtimeMinutes: 0,
      incidents: [],
      averageLatencyMs: null,
      p95LatencyMs: null,
      sslStatus: [],
      ...overrides.report,
    },
  };
}

describe('MonthlyReports', () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
    api.post.mockResolvedValue({ data: { data: {} } });
    api.get.mockImplementation((path) => {
      if (path === '/api/clients') {
        return Promise.resolve({ data: { data: [client] } });
      }
      return Promise.resolve({ data: { data: makeReport(true) } });
    });
  });

  it('defaults to the current month labelled month to date and shows No data for all stats when there are no checks', async () => {
    const current = currentIstMonth();
    api.get.mockImplementation((path) => (
      path === '/api/clients'
        ? Promise.resolve({ data: { data: [client] } })
        : Promise.resolve({ data: { data: makeReport(false) } })
    ));

    render(
      <MemoryRouter>
        <MonthlyReports />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Workspace: Acme Workspace')).toBeInTheDocument();
    await waitFor(() => {
      expect(api.get).toHaveBeenCalledWith(
        `/api/reports/clients/client-1?year=${current.year}&month=${String(current.month).padStart(2, '0')}`,
      );
      expect(api.post).toHaveBeenCalledWith('/api/v1/onboarding/report-previewed');
    });
    expect(screen.getByLabelText('Report month')).toHaveValue(current.value);
    expect(screen.getByText('Month to date')).toBeInTheDocument();
    expect(screen.getAllByText('No data')).toHaveLength(4);
    expect(screen.queryByRole('switch', { name: /enable monthly client reports/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /send now/i })).not.toBeInTheDocument();
  });

  it('shows disabled Email reports and Send now controls labelled Coming soon for owners', async () => {
    render(
      <MemoryRouter>
        <MonthlyReports />
      </MemoryRouter>,
    );

    const reportToggle = await screen.findByRole('switch', { name: 'Enable monthly client reports (Coming soon)' });
    const sendButton = screen.getByRole('button', { name: 'Send now (Coming soon)' });

    expect(reportToggle).toBeDisabled();
    expect(reportToggle).toHaveAttribute('aria-checked', 'false');
    expect(sendButton).toBeDisabled();
    expect(screen.getByText('Coming soon')).toBeInTheDocument();
  });

  it('loads the report for another client and hides Month to date for past months', async () => {
    const secondClient = { id: 'client-2', name: 'Beta', monthlyReportsEnabled: false };
    api.get.mockImplementation((path) => {
      if (path === '/api/clients') {
        return Promise.resolve({ data: { data: [client, secondClient] } });
      }
      if (path.includes('year=2024&month=02')) {
        return Promise.resolve({
          data: {
            data: {
              ...makeReport(true, {
                period: {
                  year: 2024,
                  month: 2,
                  from: '2024-01-31T18:30:00.000Z',
                  to: '2024-02-29T18:30:00.000Z',
                  timezone: 'Asia/Kolkata',
                  isMonthToDate: false,
                },
                report: {
                  uptimePercentage: 99.9,
                  downtimeMinutes: 4,
                  averageLatencyMs: 606.68,
                  p95LatencyMs: 912.2,
                  incidents: [{
                    id: 'inc-1',
                    monitorName: 'Checkout API',
                    cause: 'HTTP 503',
                    startedAt: '2024-02-10T10:00:00.000Z',
                    resolvedAt: '2024-02-10T10:04:00.000Z',
                    downtimeMinutes: 4,
                  }],
                },
              }),
              client: secondClient,
            },
          },
        });
      }
      return Promise.resolve({ data: { data: makeReport(true) } });
    });

    render(
      <MemoryRouter>
        <MonthlyReports />
      </MemoryRouter>,
    );

    await screen.findByText('Workspace: Acme Workspace');
    fireEvent.change(screen.getByLabelText('Client'), { target: { value: 'client-2' } });
    fireEvent.change(screen.getByLabelText('Report month'), { target: { value: '2024-02' } });

    expect(await screen.findByText('Beta — February 2024')).toBeInTheDocument();
    expect(screen.getByText('99.9%')).toBeInTheDocument();
    expect(screen.getByText('4 min')).toBeInTheDocument();
    expect(screen.getByText('607 ms')).toBeInTheDocument();
    expect(screen.getByText('912 ms')).toBeInTheDocument();
    expect(screen.getByText('Checkout API:')).toBeInTheDocument();
    expect(screen.getByText(/HTTP 503/)).toBeInTheDocument();
    expect(screen.getByText(/HTTP 503/).closest('ul')).toHaveClass('monthly-reports-list');
    expect(screen.queryByText('Month to date')).not.toBeInTheDocument();
  });
});
