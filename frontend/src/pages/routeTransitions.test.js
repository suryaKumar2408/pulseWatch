import { afterEach, describe, expect, it, vi } from 'vitest';
import { navigateWithLandingTransition } from './routeTransitions.js';

describe('landing route transition fallback', () => {
  afterEach(() => {
    vi.useRealTimers();
    delete document.documentElement.dataset.dhRouteTransition;
  });

  it('uses a 200ms fade and navigates when View Transitions are unavailable', () => {
    vi.useFakeTimers();
    const event = {
      button: 0,
      clientX: 48,
      clientY: 72,
      preventDefault: vi.fn(),
    };
    const navigate = vi.fn();

    navigateWithLandingTransition({
      event,
      to: '/login',
      navigate,
      documentRef: document,
      windowRef: window,
    });

    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith('/login');
    expect(document.documentElement.dataset.dhRouteTransition).toBe('fade');

    vi.advanceTimersByTime(199);
    expect(document.documentElement.dataset.dhRouteTransition).toBe('fade');
    vi.advanceTimersByTime(1);
    expect(document.documentElement.dataset.dhRouteTransition).toBeUndefined();
  });
});
