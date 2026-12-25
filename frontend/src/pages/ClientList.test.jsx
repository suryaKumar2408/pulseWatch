import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Clients from './Clients';
import api from '../lib/api';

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

const clients = [
  { id: 'c-up', name: 'Zed Studio', currentStatus: 'UP', totalMonitors: 3, downMonitors: 0, openIncidents: 0, lowestSslDays: 40 },
  { id: 'c-down', name: 'Patel Dental', currentStatus: 'DOWN', totalMonitors: 4, downMonitors: 2, openIncidents: 1, lowestSslDays: 5 },
  { id: 'c-up-2', name: 'Acme', currentStatus: 'UP', totalMonitors: 1, downMonitors: 0, openIncidents: 0, lowestSslDays: null },
];

function renderList() {
  return render(
    <MemoryRouter initialEntries={['/clients']}>
      <Routes>
        <Route path="/clients" element={<Clients />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('client list', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.user = { id: 'user-1', email: 'owner@example.com' };
    authState.isAuthenticated = true;
    authState.isLoading = false;
    authState.loading = false;
  });

  afterEach(() => cleanup());

  it('lists clients that are down first, then the rest alphabetically', async () => {
    api.get.mockResolvedValue({ data: { data: clients } });
    renderList();

    await screen.findByRole('link', { name: /Patel Dental/ });
    const names = screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent);
    expect(names).toEqual(['Patel Dental', 'Acme', 'Zed Studio']);
  });

  it('summarises how many clients need attention', async () => {
    api.get.mockResolvedValue({ data: { data: clients } });
    renderList();

    expect(await screen.findByText('1 client needs attention.')).toBeInTheDocument();
    expect(screen.getByText('Days until the first SSL expiry')).toBeInTheDocument();
  });

  it('says all clients are responding when none is down', async () => {
    api.get.mockResolvedValue({ data: { data: [clients[0], clients[2]] } });
    renderList();

    expect(await screen.findByText('2 clients monitored. All responding.')).toBeInTheDocument();
  });

  it('shows status, total monitors, and down monitors on every card', async () => {
    api.get.mockResolvedValue({ data: { data: clients } });
    renderList();

    const downCard = await screen.findByRole('link', { name: /Patel Dental/ });
    expect(within(downCard).getByText('Down')).toBeInTheDocument();
    expect(within(downCard).getByText('4 monitors')).toBeInTheDocument();
    expect(within(downCard).getByText('2 down')).toBeInTheDocument();
    expect(within(downCard).getByText('1 open incident')).toBeInTheDocument();

    const upCard = screen.getByRole('link', { name: /Acme/ });
    expect(within(upCard).getByText('1 monitor')).toBeInTheDocument();
    expect(within(upCard).getByText('0 down')).toBeInTheDocument();
  });

  it('shows "Add your first client" when there are no clients or when logged out', async () => {
    authState.user = null;
    authState.isAuthenticated = false;
    renderList();

    expect(await screen.findByRole('heading', { name: 'Add your first client' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add your first client' })).toBeInTheDocument();
    expect(screen.getByText('Add your first client to start monitoring.')).toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalled();
  });
});
