import { useSyncExternalStore } from 'react';

/** Whether a CSS media query matches, live. False where `matchMedia` doesn't exist (tests, SSR). */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window.matchMedia !== 'function') return () => undefined;
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    () => typeof window.matchMedia === 'function' && window.matchMedia(query).matches,
    () => false,
  );
}

/** DESIGN.md §3: from 768px the sheet becomes a 420px panel beside the map. */
export const WIDE_QUERY = '(min-width: 768px)';
