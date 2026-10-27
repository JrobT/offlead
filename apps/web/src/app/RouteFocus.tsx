import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router';

/**
 * A single-page app doesn't reload on navigation, so a screen reader has no
 * cue that the screen changed. After each route change this moves focus to the
 * new screen's h1 (which screen readers then announce). The first load is left
 * alone: the browser or the Android WebView already starts at the top.
 * The heading is only a landing point, not a control, so it gets no focus ring.
 */
export function RouteFocus() {
  const { pathname } = useLocation();
  // Compares paths rather than counting renders: React StrictMode runs
  // effects twice on mount, which would otherwise look like a navigation.
  const previous = useRef(pathname);
  useEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;
    const heading = document.querySelector('h1');
    if (!heading) return;
    heading.setAttribute('tabindex', '-1');
    heading.style.outline = 'none';
    heading.focus({ preventScroll: true });
  }, [pathname]);
  return null;
}
