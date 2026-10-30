// The achievement chips under the summary's card (S1, DESIGN.md section 8).
// Static pills, not buttons. They arrive once the card's numbers have counted
// up: the row opens its space (Presence `grow`) and each chip pops in from 0.5
// on spring-pop, 40 ms apart. Reduced motion: the row fades in.
import { Footprints } from '@phosphor-icons/react/dist/csr/Footprints';
import { Leaf } from '@phosphor-icons/react/dist/csr/Leaf';
import { Star } from '@phosphor-icons/react/dist/csr/Star';
import { Tree } from '@phosphor-icons/react/dist/csr/Tree';
import { useLayoutEffect, useRef, type ComponentType } from 'react';
import { prefersReducedMotion, springTiming } from '../../ui/motion/pop';
import { Presence } from '../../ui/motion/Presence';
import { dur, STAGGER_CARDS, staggerMs } from '../../ui/motion/tokens';
import type { Highlight, HighlightKind } from './highlights';
import { summaryStrings as t } from './summaryStrings';

type Glyph = ComponentType<{ size?: number; weight?: 'fill'; 'aria-hidden'?: boolean }>;

const glyphs: Record<HighlightKind, Glyph> = {
  first: Star,
  newParks: Tree,
  longestMonth: Footprints,
  greenestWeek: Leaf,
};

export function highlightText(h: Highlight): string {
  if (h.kind === 'newParks') return t.highlights.newParks(h.count ?? 0);
  return t.highlights[h.kind];
}

/** Pops a chip in from 0.5 on spring-pop after its stagger (a Web Animation, no Motion). */
function popIn(el: HTMLElement, index: number) {
  if (prefersReducedMotion() || typeof el.animate !== 'function') return;
  const delay = staggerMs(index, STAGGER_CARDS);
  try {
    el.animate({ scale: ['0.5', '1'] }, { ...springTiming('pop', el), delay, fill: 'backwards' });
    el.animate(
      { opacity: [0, 1] },
      { duration: dur.base, easing: 'cubic-bezier(0.2, 0, 0, 1)', delay, fill: 'backwards' },
    );
  } catch {
    // A browser without linear() easing: the chip simply shows.
  }
}

function Chip({ highlight, index }: { highlight: Highlight; index: number }) {
  const ref = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    if (ref.current) popIn(ref.current, index);
  }, [index]);
  const Icon = glyphs[highlight.kind];
  return (
    <li
      ref={ref}
      data-testid="highlight"
      data-kind={highlight.kind}
      className="inline-flex min-h-space-5 items-center gap-space-1 rounded-pill bg-primary-soft px-space-3 py-space-1 font-body text-small font-semibold text-primary"
    >
      <Icon aria-hidden size={16} weight="fill" />
      <span>{highlightText(highlight)}</span>
    </li>
  );
}

export function Highlights({ items, show }: { items: readonly Highlight[]; show: boolean }) {
  return (
    <Presence show={show && items.length > 0} grow data-testid="highlights">
      {/* Its own space below (not the parent's gap), so nothing jumps as it opens. */}
      <ul
        aria-label={t.highlightsLabel}
        className="m-0 flex list-none flex-wrap justify-center gap-space-2 p-0 pb-space-2"
      >
        {items.map((h, i) => (
          <Chip key={h.kind} highlight={h} index={i} />
        ))}
      </ul>
    </Presence>
  );
}
