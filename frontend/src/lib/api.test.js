import { afterEach, describe, expect, it, vi } from 'vitest';
import api from './api';

describe('API unauthorized response handling', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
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
    expect(assignments).toEqual(['/login']);
  });
});
