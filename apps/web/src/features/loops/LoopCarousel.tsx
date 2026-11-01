import type { Loop, Units } from '@offlead/core';
import { useReducedMotion } from 'motion/react';
import { useEffect, useRef, type CSSProperties, type KeyboardEvent } from 'react';
import { cx, focusRing } from '../../ui/cx';
import { STAGGER_CARDS, staggerMs } from '../../ui/motion/tokens';
import { LoopCard } from './LoopCard';
import { loopStrings } from './loopStrings';
import './loopsMotion.css';

/** A card counts as "the one in view" once this much of it is visible. */
export const ACTIVE_RATIO = 0.6;
/** Browsers without `scrollend` get a scroll that is quiet for this long. */
export const SETTLE_FALLBACK_MS = 120;

/** The index with the largest visible share, if any is at least `minimum`. */
export function mostVisible(ratios: readonly number[], minimum = ACTIVE_RATIO): number | null {
  let best: number | null = null;
  ratios.forEach((ratio, i) => {
    if (ratio >= minimum && (best === null || ratio > (ratios[best] ?? 0))) best = i;
  });
  return best;
}

export interface LoopCarouselProps {
  loops: Loop[];
  units: Units;
  activeIndex: number;
  onActiveChange: (index: number) => void;
  /** Whether the user has Offlead unlocked (SPEC decision 75). */
  unlocked?: boolean;
}

/**
 * Up to three loop cards you swipe between (DESIGN.md §3: one visible at a
 * time on phones, the next peeking). It is plain CSS scroll-snap, so the swipe
 * has the browser's own momentum, and an IntersectionObserver reports which
 * card is in view once the scroll has come to rest. Dots, the arrow keys and
 * the Left/Right buttons do the same without a gesture.
 *
 * Mount it with a `key` per set of loops: a new set starts at the first card.
 */
export function LoopCarousel({
  loops,
  units,
  activeIndex,
  onActiveChange,
  unlocked = true,
}: LoopCarouselProps) {
  const reduced = useReducedMotion();
  const scroller = useRef<HTMLDivElement>(null);
  const slides = useRef<(HTMLDivElement | null)[]>([]);
  const ratios = useRef<number[]>([]);
  // The card a dot or key asked for, while its scroll is still under way.
  const target = useRef<number | null>(null);
  const live = useRef({ onActiveChange, activeIndex });
  useEffect(() => {
    live.current = { onActiveChange, activeIndex };
  });

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const found = slides.current.filter((s): s is HTMLDivElement => s !== null);
    ratios.current = found.map(() => 0);
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const i = found.indexOf(entry.target as HTMLDivElement);
          if (i >= 0) ratios.current[i] = entry.intersectionRatio;
        }
      },
      { root: el, threshold: [0, 0.25, 0.5, ACTIVE_RATIO, 0.75, 0.9, 1] },
    );
    found.forEach((s) => observer.observe(s));

    // A scroll is "in progress" until it comes to rest; only then is the card chosen, so a
    // programmatic scroll from card 1 to 3 doesn't select card 2 on the way past.
    const hasScrollEnd = 'onscrollend' in el;
    let timer: number | undefined;
    const settle = () => {
      window.clearTimeout(timer);
      el.dataset.scrolling = 'false';
      const index = mostVisible(ratios.current);
      if (target.current !== null) {
        // A scroll we asked for: only its own end counts. An earlier scroll that was cut short
        // can end late, and must not undo the newer choice.
        if (index === target.current) target.current = null;
        return;
      }
      if (index !== null && index !== live.current.activeIndex) live.current.onActiveChange(index);
    };
    // A finger or wheel takes the scroll back from whatever was asked for.
    const takeOver = () => {
      target.current = null;
    };
    const onScroll = () => {
      el.dataset.scrolling = 'true';
      if (!hasScrollEnd) {
        window.clearTimeout(timer);
        timer = window.setTimeout(settle, SETTLE_FALLBACK_MS);
      }
    };
    el.dataset.scrolling = 'false';
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('scrollend', settle);
    el.addEventListener('pointerdown', takeOver, { passive: true });
    el.addEventListener('wheel', takeOver, { passive: true });
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('scrollend', settle);
      el.removeEventListener('pointerdown', takeOver);
      el.removeEventListener('wheel', takeOver);
    };
  }, [loops.length]);

  function goTo(index: number) {
    const next = Math.min(loops.length - 1, Math.max(0, index));
    target.current = next;
    live.current.onActiveChange(next);
    slides.current[next]?.scrollIntoView({
      behavior: reduced ? 'auto' : 'smooth',
      inline: 'start',
      block: 'nearest',
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'ArrowRight') goTo(activeIndex + 1);
    else if (event.key === 'ArrowLeft') goTo(activeIndex - 1);
    else if (event.key === 'Home') goTo(0);
    else if (event.key === 'End') goTo(loops.length - 1);
    else return;
    event.preventDefault();
  }

  return (
    <div className="flex flex-col gap-space-2">
      {/* The scroll area is focusable so a keyboard can reach it (it has arrow-key handling too). */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <div
        ref={scroller}
        role="group"
        aria-roledescription="carousel"
        aria-label={loopStrings.carouselLabel}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        data-testid="loop-carousel"
        data-active-index={activeIndex}
        onKeyDown={onKeyDown}
        className={cx(
          'flex snap-x snap-mandatory gap-space-2 overflow-x-auto overscroll-x-contain scroll-pl-space-3 px-space-3',
          '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
          'rounded-lg',
          focusRing,
        )}
      >
        {loops.map((loop, i) => (
          <div
            key={loop.id}
            ref={(el) => {
              slides.current[i] = el;
            }}
            // Each card fades and rises in with its set, 40 ms after the one before (M5).
            className="ol-card-in w-[calc(100%-var(--ol-space-5))] shrink-0 snap-start"
            style={{ '--ol-card-delay': `${staggerMs(i, STAGGER_CARDS)}ms` } as CSSProperties}
          >
            <LoopCard
              loop={loop}
              units={units}
              position={i + 1}
              count={loops.length}
              unlocked={unlocked}
              selected={i === activeIndex}
            />
          </div>
        ))}
      </div>
      {loops.length > 1 && (
        <div
          role="group"
          aria-label={loopStrings.dotsLabel}
          className="-mt-space-2 flex items-center justify-center"
        >
          {loops.map((loop, i) => (
            <button
              key={loop.id}
              type="button"
              aria-label={loopStrings.showLoop(i + 1, loops.length)}
              aria-current={i === activeIndex ? 'true' : undefined}
              data-testid="loop-dot"
              onClick={() => goTo(i)}
              className={cx(
                'group flex size-touch cursor-pointer items-center justify-center rounded-pill bg-transparent',
                focusRing,
              )}
            >
              <span
                aria-hidden="true"
                className={cx(
                  // The current dot is a longer pill, so it differs by shape as well as colour (M7).
                  // It morphs from 8 to 24 px on spring-glide (M5); inside its 48 px button, so
                  // nothing beside it moves. Reduced motion: it changes at once.
                  'h-space-2 rounded-pill',
                  '[transition:width_var(--ol-spring-glide),background-color_var(--ol-dur-instant)_var(--ol-ease-out)] motion-reduce:[transition:none]',
                  i === activeIndex ? 'w-space-4 bg-primary' : 'w-space-2 bg-border-strong',
                )}
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
