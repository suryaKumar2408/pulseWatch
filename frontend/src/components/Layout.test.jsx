import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Layout from './Layout.jsx';

const logout = vi.hoisted(() => vi.fn());

vi.mock('../hooks/useAuth.js', () => ({
  useAuth: () => ({ user: { email: 'owner@example.com' }, logout }),
}));

vi.mock('./ui/ToastContainer.jsx', () => ({
  default: () => null,
}));

function renderLayout(path = '/clients') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Layout>
        <div>Page content</div>
      </Layout>
    </MemoryRouter>,
  );
}

describe('app shell navigation', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows the navigation items, labels, and routes in order', () => {
    renderLayout('/clients');

    const navigation = screen.getByRole('navigation', { name: 'Main navigation' });
    const links = Array.from(navigation.querySelectorAll('a')).map((link) => ({
      label: link.textContent.trim(),
      href: link.getAttribute('href'),
    }));

    expect(links).toEqual([
      { label: 'Clients', href: '/clients' },
      { label: 'Monitors', href: '/monitors' },
      { label: 'Alerts', href: '/incidents' },
      { label: 'Settings', href: '/settings' },
    ]);
  });

  it('marks the active navigation item with aria-current="page"', () => {
    renderLayout('/clients');

    expect(screen.getByRole('link', { name: 'Clients' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Alerts' })).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('link', { name: 'Settings' })).not.toHaveAttribute('aria-current');
  });

  it('moves aria-current when the route changes', () => {
    renderLayout('/incidents');

    expect(screen.getByRole('link', { name: 'Alerts' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Clients' })).not.toHaveAttribute('aria-current');
  });

  it('renders the wordmark in the shell and keeps the sign out action', () => {
    const { container } = renderLayout('/clients');

    expect(container.querySelectorAll('.dh-wordmark')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(screen.getByText('owner@example.com')).toBeInTheDocument();
  });

  it('opens the drawer, traps focus inside it, and closes on Escape', () => {
    const { container } = renderLayout('/clients');
    const menuButton = screen.getByRole('button', { name: 'Toggle navigation menu' });
    const sidebar = container.querySelector('.dh-app-sidebar');
    const closeButton = screen.getByRole('button', { name: 'Close navigation' });
    const signOutButton = screen.getByRole('button', { name: 'Sign out' });

    expect(sidebar.classList.contains('open')).toBe(false);

    menuButton.focus();
    fireEvent.click(menuButton);

    expect(sidebar.classList.contains('open')).toBe(true);
    expect(menuButton).toHaveAttribute('aria-expanded', 'true');
    expect(document.activeElement).toBe(closeButton);

    signOutButton.focus();
    fireEvent.keyDown(document.activeElement, { key: 'Tab' });
    expect(document.activeElement).toBe(closeButton);

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(sidebar.classList.contains('open')).toBe(false);
    expect(menuButton).toHaveAttribute('aria-expanded', 'false');
    expect(document.activeElement).toBe(menuButton);
  });

  it('signs out from the user menu at the bottom of the navigation', async () => {
    logout.mockResolvedValue(undefined);
    renderLayout('/settings');

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(logout).toHaveBeenCalledTimes(1);
  });
});
