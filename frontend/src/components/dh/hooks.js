import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

function useMediaQuery(query) {
  const subscribe = useCallback((onChange) => {
    if (typeof window === 'undefined' || !window.matchMedia) return () => {};
    const mediaQuery = window.matchMedia(query);
    if (mediaQuery.addEventListener) {
      mediaQuery.addEventListener('change', onChange);
      return () => mediaQuery.removeEventListener('change', onChange);
    }
    mediaQuery.addListener(onChange);
    return () => mediaQuery.removeListener(onChange);
  }, [query]);

  const getSnapshot = useCallback(() => (
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia(query).matches
      : false
  ), [query]);

  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}

export function usePrefersReducedMotion() {
  return useMediaQuery('(prefers-reduced-motion: reduce)');
}

export function useIsCoarsePointer() {
  return useMediaQuery('(pointer: coarse)');
}

export function useInView(ref, options = {}) {
  const { root = null, rootMargin = '0px', threshold = 0.1, once = true } = options;
  const [inView, setInView] = useState(() => typeof IntersectionObserver === 'undefined');

  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    if (typeof IntersectionObserver === 'undefined') return undefined;

    const observer = new IntersectionObserver(([entry]) => {
      setInView(entry.isIntersecting);
      if (once && entry.isIntersecting) observer.unobserve(element);
    }, { root, rootMargin, threshold });
    observer.observe(element);

    return () => observer.disconnect();
  }, [once, ref, root, rootMargin, threshold]);

  return inView;
}
