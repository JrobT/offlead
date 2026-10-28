import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router';

/** How long to wait for a screen's heading to render before giving up. */
const HEADING_WAIT_MS = 5000;

/**
 * A single-page app doesn't reload on navigation, so a screen reader has no
 * cue that the screen changed. After each route change this moves focus to the
 * new screen's h1 (which screen readers then announce). The first load is left
 * alone: the browser or the Android WebView already starts at the top.
 * A screen whose h1 appears later (lazy chunk, data load) is waited for.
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
    const focusHeading = (heading: HTMLElement) => {
      heading.setAttribute('tabindex', '-1');
      heading.style.outline = 'none';
      heading.focus({ preventScroll: true });
    };
    // Walking, Summary and Walk detail render their h1 only after a lazy chunk or
    // a database read, and some swap one h1 for another (a loading line, then the
    // screen). So keep watching for a few seconds: focus the first h1, and again
    // the next one if the focused h1 is replaced. Never take focus back from a
    // user who has already moved on to another control.
    let focused: HTMLElement | null = null;
    // The control that started the navigation (a tab, a link) still holds focus
    // while a lazy screen loads; moving on from it is not the user moving on.
    const trigger = document.activeElement;
    const settle = (force = false) => {
      const heading = document.querySelector<HTMLElement>('h1');
      if (!heading || heading === focused) return;
      const active = document.activeElement;
      const onBody =
        !active ||
        active === document.body ||
        !document.contains(active) ||
        (!focused && active === trigger);
      if (!force && (focused ? focused.isConnected || !onBody : !onBody)) return;
      focused = heading;
      focusHeading(heading);
    };
    settle(true);
    if (typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(() => settle());
    const timer = window.setTimeout(() => observer.disconnect(), HEADING_WAIT_MS);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [pathname]);
  return null;
}
