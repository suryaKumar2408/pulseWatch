import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MonthlyReports from './MonthlyReports';
import api from '../lib/api';

const toast = { success: vi.fn(), info: vi.fn() };

vi.mock('../lib/api', () => ({
  default: {
    get: vi.fn(),
    patch: vi.fn(),
    post: vi.fn(),
  },
}));

vi.mock('../hooks/useToast', () => ({
  useToast: () => ({ toast }),
}));

const client = {
  id: 'client-1',
  name: 'Acme',
  monthlyReportsEnabled: true,
};

function report(canManageReports) {
  return {
    client,
    canManageReports,
    workspaceName: 'Acme Workspace',
    period: {
      year: 2024,
      month: 2,
      from: '2024-01-31T18:30:00.000Z',
      to: '2024-02-29T18:30:00.000Z',
      timezone: 'Asia/Kolkata',
    },
    report: {
      uptimePercentage: null,
      downtimeMinutes: 0,
      incidents: [],
      averageLatencyMs: null,
      p95LatencyMs: null,
      sslStatus: [],
    },
  };
}

describe('MonthlyReports', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockImplementation((path) => {
      if (path === '/api/clients') {
        return Promise.resolve({ data: { data: [client] } });
      }
      return Promise.resolve({ data: { data: report(true) } });
    });
  });

  it('renders the workspace report to logged-in members without owner actions', async () => {
    api.get.mockImplementation((path) => (
      path === '/api/clients'
        ? Promise.resolve({ data: { data: [client] } })
        : Promise.resolve({ data: { data: report(false) } })
    ));

    render(
      <MemoryRouter>
        <MonthlyReports />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Workspace: Acme Workspace')).toBeInTheDocument();
    expect(screen.getAllByText('No data')).toHaveLength(3);
    expect(screen.queryByRole('switch', { name: 'Enable monthly client reports' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /send now/i })).not.toBeInTheDocument();
  });

  it('shows owner report controls and sends the selected client report', async () => {
    api.post.mockResolvedValue({ data: { data: { sent: true } } });

    render(
      <MemoryRouter>
        <MonthlyReports />
      </MemoryRouter>,
    );

    const sendButton = await screen.findByRole('button', { name: /send now/i });
    fireEvent.click(sendButton);

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/api/reports/clients/client-1/send', {
        year: 2024,
        month: 2,
      });
    });
    expect(toast.success).toHaveBeenCalledWith('Monthly report sent');
  });
});
