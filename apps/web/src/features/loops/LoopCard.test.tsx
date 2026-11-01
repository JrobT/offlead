import { cleanup, render, screen, within } from '@testing-library/react';
import { decodePolyline, type Loop } from '@offlead/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LONDON_QUERY, makeLoops } from './fixtures';
import { greenPercent, LoopCard, loopMinutes, startsAwayM, thumbnailPoints } from './LoopCard';

afterEach(cleanup);

const [base] = makeLoops(LONDON_QUERY) as [Loop, ...Loop[]];
const loop = (patch: Partial<Loop> = {}): Loop => ({ ...base, ...patch });

function card(l: Loop, units: 'km' | 'mi' = 'km') {
  render(<LoopCard loop={l} units={units} position={1} count={3} />);
  return screen.getByTestId('loop-card');
}

describe('LoopCard: distance and time side by side (C1)', () => {
  afterEach(() => vi.restoreAllMocks());

  /** Layout stand-in: the second stat drops to a new line (offsetTop 50) unless the row is compact. */
  function wrapUnlessCompact() {
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      const row = this.parentElement;
      const second = row?.children[1] === this;
      return second && row?.dataset.compact !== 'true' ? 50 : 0;
    });
  }

  it('keeps the large size when both stats fit on one line', () => {
    card(loop());
    expect(screen.getByTestId('loop-stats').dataset.compact).toBe('false');
  });

  it('drops to the smaller size when the row would wrap, so they stay side by side', () => {
    wrapUnlessCompact();
    card(loop());
    expect(screen.getByTestId('loop-stats').dataset.compact).toBe('true');
  });

  it('stays compact (and stacked) when even the smaller size wraps: they truly cannot fit', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.parentElement?.children[1] === this ? 50 : 0;
    });
    card(loop());
    expect(screen.getByTestId('loop-stats').dataset.compact).toBe('true');
  });
});

describe('LoopCard', () => {
  it('shows the name, distance and time', () => {
    const el = card(
      loop({ autoName: 'Clapham Common loop', distanceM: 2912, estDurationSec: 2460 }),
    );
    expect(within(el).getByRole('heading', { level: 2 }).textContent).toContain(
      'Clapham Common loop',
    );
    expect(el.textContent).toContain('2.9 km');
    expect(el.textContent).toContain('41 min');
  });

  it('is announced as a slide, named by the loop, with its place in the set', () => {
    const el = card(loop({ autoName: 'Clapham Common loop' }));
    expect(el.getAttribute('aria-roledescription')).toBe('slide');
    expect(screen.getByRole('group', { name: /1 of 3: Clapham Common loop/ })).toBe(el);
  });

  it('follows the units setting', () => {
    const el = card(loop({ distanceM: 1609 }), 'mi');
    expect(el.textContent).toContain('1.0 mi');
  });

  it('shows the green share as a rounded percentage', () => {
    const el = card(loop({ greenShare: 0.836 }));
    expect(
      within(el).getByText('84% green').closest('[data-variant]')?.getAttribute('data-variant'),
    ).toBe('green');
  });

  it('labels the off-lead badge as an estimate', () => {
    const el = card(loop({ offLead: { score: 0.8, confidence: 0.5, source: 'estimate' } }));
    const badge = within(el).getByText('Off-lead likely').closest('[data-variant]');
    expect(badge?.getAttribute('data-variant')).toBe('estimate');
    expect(within(el).getByText('Estimate')).toBeTruthy();
  });

  it('says unlikely, still as an estimate', () => {
    const el = card(loop({ offLead: { score: 0.2, confidence: 0.5, source: 'estimate' } }));
    expect(
      within(el)
        .getByText('Off-lead unlikely')
        .closest('[data-variant]')
        ?.getAttribute('data-variant'),
    ).toBe('estimate');
    expect(within(el).getByText('Estimate')).toBeTruthy();
  });

  it('says unknown, without an Estimate label, when there is too little to go on', () => {
    const el = card(loop({ offLead: { score: 0.5, confidence: 0.05, source: 'estimate' } }));
    expect(within(el).getByText('Off-lead unknown')).toBeTruthy();
    expect(within(el).queryByText('Estimate')).toBeNull();
  });

  it('does not call walkers’ reports an estimate', () => {
    const el = card(loop({ offLead: { score: 0.9, confidence: 0.9, source: 'reports' } }));
    expect(within(el).queryByText('Estimate')).toBeNull();
    expect(within(el).getByText(/from walkers/)).toBeTruthy();
  });

  it('summarises pins, and says so while none are mapped', () => {
    const none = card(loop({ pins: [] }));
    expect(within(none).queryByText(/^\d+ dog spot/)).toBeNull();
    expect(within(none).getByTestId('loop-no-pins').textContent).toBe(
      'No dog spots mapped along this loop yet.',
    );
    cleanup();
    const pin = { id: 'a', type: 'water' as const, lat: 51.46, lng: -0.14 };
    const one = card(loop({ pins: [pin] }));
    expect(within(one).getByText('1 dog spot')).toBeTruthy();
    // With pins there is no "not mapped" line.
    expect(within(one).queryByTestId('loop-no-pins')).toBeNull();
    cleanup();
    expect(
      within(card(loop({ pins: [pin, { ...pin, id: 'b' }] }))).getByText('2 dog spots'),
    ).toBeTruthy();
  });

  it('lists each stat as a term then its detail (M9), the value still shown above its label', () => {
    card(loop());
    for (const group of screen.getByTestId('loop-stats').children) {
      expect(group.firstElementChild?.tagName).toBe('DT');
      expect(group.lastElementChild?.tagName).toBe('DD');
      expect(group.className).toContain('flex-col-reverse');
    }
  });

  it('draws the loop’s shape as a thumbnail, hidden from screen readers', () => {
    const el = card(loop());
    const svg = within(el).getByTestId('loop-thumbnail');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.querySelector('polyline')?.getAttribute('points')?.length).toBeGreaterThan(20);
  });

  it('has no button of its own: Start lives under the carousel', () => {
    expect(within(card(loop())).queryByRole('button')).toBeNull();
  });
});

describe('card helpers', () => {
  it('rounds minutes, at least 1', () => {
    expect(loopMinutes(loop({ estDurationSec: 2460 }))).toBe(41);
    expect(loopMinutes(loop({ estDurationSec: 10 }))).toBe(1);
  });

  it('clamps and rounds the green share', () => {
    expect(greenPercent(loop({ greenShare: 1.2 }))).toBe(100);
    expect(greenPercent(loop({ greenShare: 0.004 }))).toBe(0);
  });

  it('fits the thumbnail points inside the square', () => {
    const line = decodePolyline(base.geometry);
    const coords = thumbnailPoints(line, 72, 8)
      .split(' ')
      .flatMap((p) => p.split(',').map(Number));
    expect(coords.length).toBeGreaterThan(20);
    for (const c of coords) {
      expect(c).toBeGreaterThanOrEqual(8 - 1e-6);
      expect(c).toBeLessThanOrEqual(64 + 1e-6);
    }
    expect(thumbnailPoints([[0, 0]])).toBe('');
  });
});

describe('LoopCard: where the loop starts (decision 67)', () => {
  /** The walker `metres` due south of the loop's first point. */
  const walkerSouth = (metres: number) => {
    const [lng, lat] = decodePolyline(base.geometry)[0]!;
    return { lng, lat: lat - metres / 111_195 };
  };

  it('says nothing when the loop starts where the walker is, or within 150 m', () => {
    expect(startsAwayM(base)).toBeNull();
    card(loop({ start: walkerSouth(140) }));
    expect(screen.queryByTestId('loop-starts-away')).toBeNull();
  });

  it('says how far away the loop starts beyond 150 m, in the walker’s units', () => {
    const away = loop({ start: walkerSouth(220) });
    expect(startsAwayM(away)).toBeCloseTo(220, 0);
    card(away);
    expect(screen.getByTestId('loop-starts-away').textContent).toBe('Starts 220\u00a0m away');
    cleanup();
    card(away, 'mi');
    expect(screen.getByTestId('loop-starts-away').textContent).toBe('Starts 0.1\u00a0mi away');
  });
});

describe('LoopCard: the free card sells on the selected card only (X3)', () => {
  it('shows the lock chip and its reason on the selected card', () => {
    render(<LoopCard loop={loop()} units="km" position={1} count={3} unlocked={false} />);
    expect(screen.getByTestId('lock-chip')).toBeTruthy();
    expect(screen.getByTestId('loop-badges-locked')).toBeTruthy();
  });

  it('leaves the other cards plain', () => {
    render(
      <LoopCard
        loop={loop()}
        units="km"
        position={2}
        count={3}
        unlocked={false}
        selected={false}
      />,
    );
    expect(screen.queryByTestId('lock-chip')).toBeNull();
    expect(screen.queryByTestId('loop-badges-locked')).toBeNull();
  });
});
