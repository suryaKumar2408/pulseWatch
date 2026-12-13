import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../lib/api';
import ClientMaintenance from './ClientMaintenance';

vi.mock('../lib/api', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    delete: vi.fn(),
  },
}));

const windows = [
  {
    id: 'window-upcoming',
    startAt: '2099-04-02T10:00:00.000Z',
    endAt: '2099-04-02T11:00:00.000Z',
    timezone: 'UTC',
    reason: 'Database upgrade',
  },
  {
    id: 'window-past',
    startAt: '2000-04-02T10:00:00.000Z',
    endAt: '2000-04-02T11:00:00.000Z',
    timezone: 'UTC',
    reason: 'Legacy migration',
  },
];

function renderMaintenance() {
  api.get.mockResolvedValue({ data: { data: windows } });
  return render(<ClientMaintenance clientId="client-1" />);
}

describe('ClientMaintenance', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('lists upcoming and past maintenance windows', async () => {
    renderMaintenance();

    expect(await screen.findByText('Database upgrade')).toBeInTheDocument();
    expect(screen.getByText('Legacy migration')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Upcoming maintenance' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Past maintenance' })).toBeInTheDocument();
  });

  it('validates that the end time is after the start time', async () => {
    renderMaintenance();

    fireEvent.change(await screen.findByLabelText('Start time'), {
      target: { value: '2099-04-02T10:00' },
    });
    fireEvent.change(screen.getByLabelText('End time'), {
      target: { value: '2099-04-02T09:00' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Schedule maintenance' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('End time must be after start time.');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('schedules a valid maintenance window and confirms the result', async () => {
    api.post.mockResolvedValue({
      data: {
        data: {
          id: 'window-new',
          startAt: '2099-04-03T10:00:00.000Z',
          endAt: '2099-04-03T11:00:00.000Z',
          timezone: 'UTC',
          reason: 'Planned maintenance',
        },
      },
    });
    renderMaintenance();

    fireEvent.change(await screen.findByLabelText('Start time'), {
      target: { value: '2099-04-03T10:00' },
    });
    fireEvent.change(screen.getByLabelText('End time'), {
      target: { value: '2099-04-03T11:00' },
    });
    fireEvent.change(screen.getByLabelText('Reason'), {
      target: { value: 'Planned maintenance' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Schedule maintenance' }));

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith(
        '/api/clients/client-1/maintenance-windows',
        expect.objectContaining({
          startAt: '2099-04-03T10:00',
          endAt: '2099-04-03T11:00',
          reason: 'Planned maintenance',
        }),
      );
    });
    expect(await screen.findByRole('status')).toHaveTextContent('Maintenance window scheduled.');
  });
});
