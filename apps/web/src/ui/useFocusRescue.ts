import { useEffect, useLayoutEffect, useRef } from 'react';

/**
 * Keeps keyboard and screen reader focus from falling to `<body>` when the control that has it is
 * swapped for another or removed (WCAG 2.4.3; A1): Shuffle turning into "Try again in N s", the
 * off-route card's "Find a way home" turning into the way home, a notice dismissed by its own
 * button. React removes the old element, so focus would go back to the top of the page.
 *
 * `scope` is where the focused control lives (read when focus moves, so it may mount later);
 * `fallback` names what gets focus instead, read at the moment of the swap: the new control in
 * the same place, or a heading. A heading without a tab stop gets `tabindex="-1"` (a landing point,
 * not a stop). Nothing happens when focus has already gone somewhere else.
 */
export function useFocusRescue(
  scope: () => Element | null | undefined,
  fallback: () => HTMLElement | null | undefined,
): void {
  const latest = useRef({ scope, fallback });
  useLayoutEffect(() => {
    latest.current = { scope, fallback };
  });
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return;
    let last: Element | null = null;
    const onFocusIn = (event: FocusEvent) => {
      const root = latest.current.scope();
      const target = event.target;
      last = root && target instanceof Element && root.contains(target) ? target : null;
    };
    const observer = new MutationObserver(() => {
      if (!last || last.isConnected) return;
      last = null;
      if (!focusLost()) return;
      land(latest.current.fallback());
    });
    document.addEventListener('focusin', onFocusIn);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      observer.disconnect();
    };
  }, []);
}

/** Whether focus has nowhere useful: on `<body>`, gone with its element, or inside a leaving copy. */
function focusLost(): boolean {
  const active = document.activeElement;
  return !active || active === document.body || !active.isConnected || !!active.closest('[inert]');
}

/** Focuses `next`; a heading (no tab stop of its own) gets `tabindex="-1"` and no ring. */
function land(next: HTMLElement | null | undefined): void {
  if (!next || !next.isConnected) return;
  if (next.tabIndex < 0 && !next.hasAttribute('tabindex')) {
    // A heading: somewhere to land and be read from, so no focus ring (as RouteFocus does).
    next.setAttribute('tabindex', '-1');
    next.style.outline = 'none';
  }
  next.focus({ preventScroll: true });
}

/**
 * For a dialog whose opener goes away while it is open (a place deleted from its own dialog: the
 * row and its edit button leave): once `gone()` says the dialog has closed, focuses `target` if
 * focus could not go back to the opener. Gives up after `timeoutMs`.
 */
export function focusAfterClose(
  gone: () => boolean,
  target: () => HTMLElement | null | undefined,
  timeoutMs = 2000,
): void {
  const start = performance.now();
  const step = () => {
    if (!gone()) {
      if (performance.now() - start < timeoutMs) requestAnimationFrame(step);
      return;
    }
    if (focusLost()) land(target());
  };
  requestAnimationFrame(step);
}
