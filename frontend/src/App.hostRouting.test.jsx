import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import api from './lib/api.js';
import {
  APP_ORIGIN,
  buildAppUrl,
  isAppHost,
  isMarketingHost,
} from './lib/host.js';
import App from './App.jsx';

vi.mock('./lib/api.js', () => ({
  AUTH_UNAUTHORIZED_EVENT: `${['pulse', 'watch'].join('')}:unauthorized`,
  default: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

vi.mock('./components/dh/hooks.js', () => ({
  usePrefersReducedMotion: () => true,
  useIsCoarsePointer: () => false,
  useInView: () => true,
}));

const originalLocation = window.location;

function setHostname(hostname) {
  const replace = vi.fn();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      ...originalLocation,
      hostname,
      origin: `https://${hostname}`,
      replace,
    },
  });
  return { replace };
}

function mockAuthUser(user) {
  api.get.mockImplementation((path) => {
    if (path === '/api/v1/auth/me') {
      return Promise.resolve({ data: { data: { user } } });
    }
    if (path === '/api/clients') {
      return Promise.resolve({ data: { data: [] } });
    }
    if (path.startsWith('/api/public/status/')) {
      return Promise.resolve({
        data: {
          data: {
            title: 'Patel Dental Status',
            overallStatus: 'UP',
            monitors: [],
            incidents: [],
          },
        },
      });
    }
    return Promise.resolve({ data: { data: [] } });
  });
}

describe('host utilities', () => {
  it('classifies marketing, app, and local hostnames case-insensitively', () => {
    expect(isMarketingHost('downhint.tech')).toBe(true);
    expect(isMarketingHost('WWW.DOWNHINT.TECH.')).toBe(true);
    expect(isMarketingHost('app.downhint.tech')).toBe(false);
    expect(isMarketingHost('localhost')).toBe(false);

    expect(isAppHost('app.downhint.tech')).toBe(true);
    expect(isAppHost('APP.DOWNHINT.TECH.')).toBe(true);
    expect(isAppHost('downhint.tech')).toBe(false);
    expect(isAppHost('localhost')).toBe(false);

    expect(buildAppUrl('/clients/123?tab=status-page#top')).toBe(
      `${APP_ORIGIN}/clients/123?tab=status-page#top`,
    );
    expect(buildAppUrl('settings')).toBe(`${APP_ORIGIN}/settings`);
  });
});

describe('hostname-split routing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.head.querySelectorAll('meta[name="robots"]').forEach((node) => node.remove());
  });

  afterEach(() => {
    cleanup();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
    document.head.querySelectorAll('meta[name="robots"]').forEach((node) => node.remove());
  });

  it.each(['downhint.tech', 'www.downhint.tech'])(
    'shows only the landing page at "/" on %s even if a user session exists, without noindex',
    async (hostname) => {
      const { replace } = setHostname(hostname);
      mockAuthUser({ id: 'user-1', email: 'owner@example.com' });

      render(
        <MemoryRouter initialEntries={['/']}>
          <App />
        </MemoryRouter>,
      );

      expect(
        await screen.findByRole('heading', { level: 1, name: 'Know before your client calls.' }),
      ).toBeInTheDocument();
      expect(replace).not.toHaveBeenCalled();
      expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
    },
  );

  it.each([
    ['downhint.tech', '/clients'],
    ['downhint.tech', '/clients/abc?tab=status-page#top'],
    ['www.downhint.tech', '/incidents'],
    ['www.downhint.tech', '/dashboard'],
    ['downhint.tech', '/settings'],
  ])(
    'redirects non-landing route on %s (%s) to app.downhint.tech preserving path, query, and hash',
    async (hostname, entry) => {
      const { replace } = setHostname(hostname);
      mockAuthUser(null);

      render(
        <MemoryRouter initialEntries={[entry]}>
          <App />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(replace).toHaveBeenCalledWith(`https://app.downhint.tech${entry}`);
      });
    },
  );

  it.each(['downhint.tech', 'www.downhint.tech', 'app.downhint.tech', 'localhost'])(
    'keeps public status pages working on %s',
    async (hostname) => {
      const { replace } = setHostname(hostname);
      mockAuthUser(null);

      render(
        <MemoryRouter initialEntries={['/status/patel-dental']}>
          <App />
        </MemoryRouter>,
      );

      expect(
        await screen.findByRole('heading', { name: 'Patel Dental Status' }),
      ).toBeInTheDocument();
      expect(replace).not.toHaveBeenCalled();
    },
  );

  it.each(['downhint.tech', 'www.downhint.tech', 'app.downhint.tech', 'localhost'])(
    'keeps /privacy and /terms public on %s without redirecting',
    async (hostname) => {
      const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
      const { replace } = setHostname(hostname);
      mockAuthUser(null);

      try {
        const privacyRender = render(
          <MemoryRouter initialEntries={['/privacy']}>
            <App />
          </MemoryRouter>,
        );

        expect(
          await screen.findByRole('heading', { level: 1, name: 'Privacy Policy' }),
        ).toBeInTheDocument();
        expect(screen.getByText('Last updated: 28 December 2026')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'suryashukla2408@gmail.com' })).toHaveAttribute(
          'href',
          'mailto:suryashukla2408@gmail.com',
        );
        expect(replace).not.toHaveBeenCalled();
        privacyRender.unmount();

        render(
          <MemoryRouter initialEntries={['/terms']}>
            <App />
          </MemoryRouter>,
        );

        expect(
          await screen.findByRole('heading', { level: 1, name: 'Terms of Service' }),
        ).toBeInTheDocument();
        expect(replace).not.toHaveBeenCalled();
      } finally {
        scrollToSpy.mockRestore();
      }
    },
  );

  it('navigates from landing page footer links to Privacy and Terms without redirecting and fixes footer domain', async () => {
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const { replace } = setHostname('downhint.tech');
    mockAuthUser(null);

    try {
      render(
        <MemoryRouter initialEntries={['/']}>
          <App />
        </MemoryRouter>,
      );

      expect(
        await screen.findByRole('heading', { level: 1, name: 'Know before your client calls.' }),
      ).toBeInTheDocument();
      expect(screen.getByText('Downhint at downhint.tech')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('link', { name: 'Privacy' }));
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Privacy Policy' }),
      ).toBeInTheDocument();
      expect(replace).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('link', { name: 'Back to Downhint' }));
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Know before your client calls.' }),
      ).toBeInTheDocument();

      fireEvent.click(screen.getByRole('link', { name: 'Terms' }));
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Terms of Service' }),
      ).toBeInTheDocument();
      expect(replace).not.toHaveBeenCalled();
    } finally {
      scrollToSpy.mockRestore();
    }
  });

  it('adds a noindex robots meta tag on app.downhint.tech and removes it on unmount', () => {
    setHostname('app.downhint.tech');
    mockAuthUser(null);

    const { unmount } = render(
      <MemoryRouter initialEntries={['/clients']}>
        <App />
      </MemoryRouter>,
    );

    const robotsMeta = document.head.querySelector('meta[name="robots"]');
    expect(robotsMeta).not.toBeNull();
    expect(robotsMeta).toHaveAttribute('content', 'noindex');

    unmount();
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
  });

  it('redirects signed-in users at "/" on app.downhint.tech to /clients without showing landing page', async () => {
    setHostname('app.downhint.tech');
    mockAuthUser({ id: 'user-1', email: 'owner@example.com' });

    render(
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: 'Clients' })).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { level: 1, name: 'Know before your client calls.' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows the Google sign-in modal at "/" on app.downhint.tech for signed-out users', async () => {
    setHostname('app.downhint.tech');
    mockAuthUser(null);

    render(
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>,
    );

    const dialog = await screen.findByRole('dialog', { name: 'Sign in to continue' });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Continue with Google' })).toHaveAttribute(
      'href',
      '/api/v1/auth/oauth/google',
    );
    expect(
      screen.queryByRole('heading', { level: 1, name: 'Know before your client calls.' }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(screen.getByRole('heading', { name: 'Clients' })).toBeInTheDocument();
  });

  it('keeps landing page at "/" and app routes working on localhost without noindex', async () => {
    const { replace } = setHostname('localhost');
    mockAuthUser(null);

    const landingRender = render(
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Know before your client calls.' }),
    ).toBeInTheDocument();
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
    expect(replace).not.toHaveBeenCalled();

    landingRender.unmount();

    render(
      <MemoryRouter initialEntries={['/clients']}>
        <App />
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: 'Clients' })).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });
});
