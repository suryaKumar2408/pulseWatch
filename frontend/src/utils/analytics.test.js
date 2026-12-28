import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OAUTH_SIGNIN_FLAG,
  consumeOAuthSignInFlag,
  markOAuthSignInStart,
  trackEvent,
} from './analytics.js';

describe('analytics utility', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    delete window.umami;
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete window.umami;
    window.sessionStorage.clear();
  });

  it('sends event immediately when umami.track is available', () => {
    const track = vi.fn();
    window.umami = { track };

    trackEvent('cta_click', { location: 'hero' });
    trackEvent('client_created');

    expect(track).toHaveBeenNthCalledWith(1, 'cta_click', { location: 'hero' });
    expect(track).toHaveBeenNthCalledWith(2, 'client_created');
  });

  it('retries when umami loads late and sends once available', () => {
    const track = vi.fn();

    trackEvent('monitor_created', { type: 'website_is_up' });
    vi.advanceTimersByTime(1000);
    expect(track).not.toHaveBeenCalled();

    window.umami = { track };
    vi.advanceTimersByTime(500);

    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith('monitor_created', { type: 'website_is_up' });
  });

  it('stops retrying after 10 attempts when umami is missing', () => {
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');

    expect(() => trackEvent('client_created')).not.toThrow();
    vi.advanceTimersByTime(10_000);

    expect(setTimeoutSpy).toHaveBeenCalledTimes(10);
  });

  it('swallows synchronous errors and rejected promises from umami.track', async () => {
    window.umami = {
      track: vi.fn(() => {
        throw new Error('blocked');
      }),
    };
    expect(() => trackEvent('client_created')).not.toThrow();

    window.umami = {
      track: vi.fn(() => Promise.reject(new Error('network error'))),
    };
    expect(() => trackEvent('client_created')).not.toThrow();
    await Promise.resolve();
  });

  it('marks, consumes, and clears the OAuth sign-in flag safely', () => {
    expect(consumeOAuthSignInFlag()).toBe(false);

    markOAuthSignInStart();
    expect(window.sessionStorage.getItem(OAUTH_SIGNIN_FLAG)).toBe('1');
    expect(consumeOAuthSignInFlag()).toBe(true);
    expect(window.sessionStorage.getItem(OAUTH_SIGNIN_FLAG)).toBeNull();
    expect(consumeOAuthSignInFlag()).toBe(false);

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    expect(() => markOAuthSignInStart()).not.toThrow();
    expect(consumeOAuthSignInFlag()).toBe(false);
  });
});
