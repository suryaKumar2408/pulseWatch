import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LegacyMonitorRedirect from './LegacyMonitorRedirect';
import api from '../lib/api';

vi.mock('../lib/api', () => ({
  default: {
    get: vi.fn(),
  },
}));

function ClientMonitorDestination() {
  const { clientId, monitorId } = useParams();
  return <p>Monitor {monitorId} for client {clientId}</p>;
}

describe('LegacyMonitorRedirect', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(cleanup);

  function renderRedirect(path = '/monitors/mon-1') {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/monitors/:id" element={<LegacyMonitorRedirect />} />
          <Route path="/clients/:clientId/monitors/:monitorId" element={<ClientMonitorDestination />} />
          <Route path="/clients" element={<p>Clients home</p>} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('redirects /monitors/:id to /clients/:clientId/monitors/:id', async () => {
    api.get.mockResolvedValue({ data: { data: { id: 'mon-1', clientId: 'client-42' } } });
    renderRedirect('/monitors/mon-1');

    expect(await screen.findByText('Monitor mon-1 for client client-42')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/api/v1/monitors/mon-1');
  });

  it('falls back to /clients when the monitor cannot be found', async () => {
    api.get.mockRejectedValue({ response: { status: 404 } });
    renderRedirect('/monitors/missing');

    expect(await screen.findByText('Clients home')).toBeInTheDocument();
  });
});
