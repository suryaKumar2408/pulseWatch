import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePrefersReducedMotion } from './hooks.js';

describe('usePrefersReducedMotion', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reacts when the reduced-motion media query changes', () => {
    let changeHandler;
    const mediaQuery = {
      matches: false,
      addEventListener: vi.fn((_event, handler) => {
        changeHandler = handler;
      }),
      removeEventListener: vi.fn(),
    };
    vi.spyOn(window, 'matchMedia').mockReturnValue(mediaQuery);

    const { result, unmount } = renderHook(() => usePrefersReducedMotion());
    expect(result.current).toBe(false);

    act(() => {
      mediaQuery.matches = true;
      changeHandler({ matches: true });
    });
    expect(result.current).toBe(true);

    unmount();
    expect(mediaQuery.removeEventListener).toHaveBeenCalledWith('change', changeHandler);
  });
});
