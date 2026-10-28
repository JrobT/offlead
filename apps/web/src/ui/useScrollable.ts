import { useLayoutEffect, useState } from 'react';

/**
 * Whether an element's content is taller than the element, so it scrolls; it keeps measuring
 * (text size, a new card or a resize can change it either way). Use it like this:
 *
 *     const [ref, scrolls] = useScrollable<HTMLDivElement>();
 *     <div ref={ref} tabIndex={scrolls ? 0 : undefined} ...>
 *
 * A region that scrolls but holds nothing focusable cannot be scrolled from a keyboard
 * (WCAG 2.1.1, axe `scrollable-region-focusable`), so it gets `tabIndex={0}` and a name while
 * this is true, and nothing when it is not (a tab stop that scrolls nothing is only noise).
 * The ref is a callback ref, so an element that mounts later (after an early return) is
 * measured too.
 */
const SLACK_PX = 4;

export function useScrollable<T extends HTMLElement>(): [(el: T | null) => void, boolean] {
  const [el, setEl] = useState<T | null>(null);
  const [scrolls, setScrolls] = useState(false);
  useLayoutEffect(() => {
    if (!el) return;
    // A few px of slack: line boxes and empty live regions overflow by 1 to 2 px without anything to scroll to.
    const read = () => setScrolls(el.scrollHeight > el.clientHeight + SLACK_PX);
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const sizes = new ResizeObserver(read);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(el);
      for (const child of Array.from(el.children)) sizes.observe(child);
    };
    watch();
    // Children come and go; each new set is measured too.
    const changes = new MutationObserver(() => {
      watch();
      read();
    });
    changes.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      sizes.disconnect();
      changes.disconnect();
    };
  }, [el]);
  return [setEl, el ? scrolls : false];
}
