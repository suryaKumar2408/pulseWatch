import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import App from '../../App.jsx';
import api from '../../lib/api.js';

vi.mock('../../lib/api.js', () => ({
  AUTH_UNAUTHORIZED_EVENT: `${['pulse', 'watch'].join('')}:unauthorized`,
  default: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

describe('landing-only design scope', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('does not apply the dh wrapper to a public status page', async () => {
    api.get.mockImplementation((requestPath) => {
      if (requestPath === '/api/v1/auth/me') {
        return Promise.resolve({ data: { data: { user: null } } });
      }
      return Promise.resolve({
        data: {
          data: {
            title: 'Service status',
            overallStatus: 'UP',
            monitors: [],
            incidents: [],
          },
        },
      });
    });

    const { container } = render(
      <MemoryRouter initialEntries={['/status/example']}>
        <App />
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: 'Service status' })).toBeInTheDocument();
    expect(container.querySelector('.dh')).toBeNull();
  });

  it('registers the theme preview route in development', async () => {
    api.get.mockResolvedValue({ data: { data: { user: null } } });

    render(
      <MemoryRouter initialEntries={['/dev/theme']}>
        <App />
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: 'Downhint palette preview' })).toBeInTheDocument();
    expect(screen.getAllByRole('region', { name: /palette$/i })).toHaveLength(3);
  });
});
