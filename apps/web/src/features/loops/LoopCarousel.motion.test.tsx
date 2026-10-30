import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { LONDON_QUERY, makeLoops } from './fixtures';
import { LoopCarousel } from './LoopCarousel';

// M5 (DESIGN.md §5, "Loops screen"): what the CSS in loopsMotion.css needs from the markup.

beforeAll(() => {
  // jsdom has no IntersectionObserver; the carousel only needs one to exist here.
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(cleanup);

function carousel(count = 3, activeIndex = 0) {
  const loops = makeLoops(LONDON_QUERY, 0, count);
  render(
    <LoopCarousel loops={loops} units="km" activeIndex={activeIndex} onActiveChange={() => {}} />,
  );
  return loops;
}

describe('LoopCarousel motion (M5)', () => {
  it('staggers the cards 40 ms apart, the first three', () => {
    carousel(3);
    const slides = screen.getAllByTestId('loop-card').map((card) => card.parentElement!);
    expect(slides.every((s) => s.classList.contains('ol-card-in'))).toBe(true);
    expect(slides.map((s) => s.style.getPropertyValue('--ol-card-delay'))).toEqual([
      '0ms',
      '40ms',
      '80ms',
    ]);
  });

  it('numbers each card’s badges for their pop-in', () => {
    carousel(1);
    const badges = [...screen.getByTestId('loop-card').querySelectorAll('.ol-badge-in')];
    expect(badges.length).toBeGreaterThanOrEqual(2);
    expect(
      badges.map((b) => (b as HTMLElement).style.getPropertyValue('--ol-badge-i')).slice(0, 2),
    ).toEqual(['0', '1']);
  });

  it('morphs the current dot on spring-glide, and not under reduced motion', () => {
    carousel(3, 1);
    const pills = screen.getAllByTestId('loop-dot').map((d) => d.firstElementChild!);
    for (const pill of pills) {
      expect(pill.className).toContain(
        '[transition:width_var(--ol-spring-glide),background-color_var(--ol-dur-instant)_var(--ol-ease-out)]',
      );
      expect(pill.className).toContain('motion-reduce:[transition:none]');
    }
    expect(pills[1]!.className).toContain('w-space-4');
    expect(pills[0]!.className).toContain('w-space-2');
  });
});
