import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface WindowItem {
  kind: string;
}

export interface WindowResult {
  start: number;
  end: number;
  /** Px above the first rendered item and below the last one. */
  before: number;
  after: number;
  listRef: (el: HTMLElement | null) => void;
  /** Attach to the first rendered item of a kind: its height stands for that kind. */
  measureRef: (kind: string) => (el: HTMLElement | null) => void;
}

const OVERSCAN_PX = 400;

function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if (o === 'auto' || o === 'scroll') return p;
  }
  return null;
}

/**
 * Windowing for a long list inside the page's scroll area, with no library: each
 * kind of row has one measured height (measured, not assumed, because the phone
 * scales text), so a row's place is a sum. Only rows near the viewport render.
 */
export function useWindow(
  items: readonly WindowItem[],
  estimates: Record<string, number>,
): WindowResult {
  const [heights, setHeights] = useState(estimates);
  const [range, setRange] = useState({ top: 0, bottom: 800 });
  const listEl = useRef<HTMLElement | null>(null);
  const parent = useRef<HTMLElement | null>(null);

  const update = useCallback(() => {
    const list = listEl.current;
    if (!list) return;
    const box = parent.current?.getBoundingClientRect();
    const viewTop = box ? box.top : 0;
    const viewHeight = (parent.current?.clientHeight || window.innerHeight) | 0;
    const offset = viewTop - list.getBoundingClientRect().top;
    const next = { top: offset - OVERSCAN_PX, bottom: offset + viewHeight + OVERSCAN_PX };
    setRange((r) => (r.top === next.top && r.bottom === next.bottom ? r : next));
  }, []);

  const listRef = useCallback(
    (el: HTMLElement | null) => {
      listEl.current = el;
      parent.current = el ? scrollParent(el) : null;
      if (el) update();
    },
    [update],
  );

  useEffect(() => {
    const scroller = parent.current;
    let frame = 0;
    const onMove = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    (scroller ?? window).addEventListener('scroll', onMove, { passive: true });
    window.addEventListener('resize', onMove);
    return () => {
      cancelAnimationFrame(frame);
      (scroller ?? window).removeEventListener('scroll', onMove);
      window.removeEventListener('resize', onMove);
    };
  }, [update]);

  useLayoutEffect(update, [update, items.length, heights]);

  const measureRef = useCallback(
    (kind: string) => (el: HTMLElement | null) => {
      if (!el) return;
      const h = el.offsetHeight;
      if (h > 0)
        setHeights((cur) => (Math.abs((cur[kind] ?? 0) - h) < 0.5 ? cur : { ...cur, [kind]: h }));
    },
    [],
  );

  let y = 0;
  let start = items.length;
  let end = items.length;
  let before = 0;
  let total = 0;
  for (let i = 0; i < items.length; i++) {
    const h = heights[items[i]!.kind] ?? 0;
    if (start === items.length && y + h >= range.top) {
      start = i;
      before = y;
    }
    if (end === items.length && y > range.bottom) end = i;
    y += h;
    total = y;
  }
  if (start === items.length) {
    start = Math.max(0, items.length - 1);
    before = Math.max(0, total - (heights[items[start]?.kind ?? ''] ?? 0));
  }
  let rendered = 0;
  for (let i = start; i < end; i++) rendered += heights[items[i]!.kind] ?? 0;
  return {
    start,
    end,
    before,
    after: Math.max(0, total - before - rendered),
    listRef,
    measureRef,
  };
}
