import { afterEach, describe, expect, it, vi } from 'vitest';
import api from './api';

describe('API unauthorized response handling', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubWindow(pathname) {
    const assignments = [];
    vi.stubGlobal('window', {
      location: {
        pathname,
        set href(value) {
          assignments.push(value);
        },
      },
      dispatchEvent() {},
    });
    return assignments;
  }

  // These run before the redirect test below, which uses up the one-time redirect.
  it.each(['/', '/status/acme-status', '/login', '/register'])(
    'does not redirect a visitor who is on the public page %s',
    async (pathname) => {
      const assignments = stubWindow(pathname);
      const unauthorized = api.interceptors.response.handlers[0].rejected;
      const error = { response: { status: 401 }, config: { url: '/api/v1/monitors' } };

      await expect(unauthorized(error)).rejects.toBe(error);

      expect(assignments).toEqual([]);
    },
  );

  it('does not hard-redirect when the startup session check returns 401', async () => {
    const assignments = stubWindow('/clients');
    const unauthorized = api.interceptors.response.handlers[0].rejected;
    const error = { response: { status: 401 }, config: { url: '/api/v1/auth/me' } };

    await expect(unauthorized(error)).rejects.toBe(error);

    expect(assignments).toEqual([]);
  });

  it('notifies auth state before redirecting and redirects at most once', async () => {
    const events = [];
    const assignments = [];
    const fakeWindow = {
      location: {
        pathname: '/clients',
        set href(value) {
          assignments.push(value);
          events.push('redirect');
        },
      },
      dispatchEvent(event) {
        events.push(event.type);
      },
    };
    vi.stubGlobal('window', fakeWindow);
    const unauthorized = api.interceptors.response.handlers[0].rejected;
    const error = { response: { status: 401 } };

    await expect(unauthorized(error)).rejects.toBe(error);
    await expect(unauthorized(error)).rejects.toBe(error);

    expect(events[0]).toBe('pulsewatch:unauthorized');
    expect(assignments).toEqual(['/clients']);
  });
});
