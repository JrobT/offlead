import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { decodePolyline, type Line, type Loop } from '@offlead/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOOPS_PATH, type LoopsState, type UseLoopsResult } from './contract';
import { LONDON_QUERY, makeLoops } from './fixtures';
import { mostVisible } from './LoopCarousel';
import { LoopOptions, LoopOptionsView, readLoopQuery } from './LoopOptions';
import { loopStrings } from './loopStrings';
import { contains } from './useMapSignals';
import { WALKING_PATH } from '../walking/paths';

// MapLibre needs WebGL; the map has its own tests (src/lib/map) and e2e. Here it is a stand-in
// that records the route it was given.
const mapSpy = vi.hoisted(() => ({ routes: [] as (Line | null)[] }));
vi.mock('../../lib/map', async () => {
  const lines = await import('../../lib/map/lines');
  return {
    lineBounds: lines.lineBounds,
    WalkMap: ({ route }: { route?: Line | null }) => {
      mapSpy.routes.push(route ?? null);
      return <div data-testid="walk-map" data-has-route={route ? 'true' : 'false'} />;
    },
  };
});

class FakeResizeObserver {
  observe() {}
  disconnect() {}
  unobserve() {}
}
class FakeIntersectionObserver {
  observe() {}
  disconnect() {}
  unobserve() {}
}

beforeEach(() => {
  mapSpy.routes.length = 0;
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const loops = makeLoops(LONDON_QUERY);

function result(state: LoopsState, over: Partial<UseLoopsResult> = {}): UseLoopsResult {
  return { state, shuffle: vi.fn(), shuffling: false, retry: vi.fn(), ...over };
}

function Walking() {
  const s = useLocation().state as { loopId: string };
  return <p data-testid="walking">{s.loopId}</p>;
}

function view(r: UseLoopsResult) {
  return render(
    <MemoryRouter initialEntries={['/', LOOPS_PATH]} initialIndex={1}>
      <Routes>
        <Route path="/" element={<p>Walk</p>} />
        <Route path={LOOPS_PATH} element={<LoopOptionsView query={LONDON_QUERY} result={r} />} />
        <Route path={WALKING_PATH} element={<Walking />} />
      </Routes>
    </MemoryRouter>,
  );
}

const h1 = () => screen.getByRole('heading', { level: 1 }).textContent;
const names = (...n: string[]) => n.map((x) => screen.getByRole('button', { name: x }));

describe('route options: every state', () => {
  it('loading: the Teemo placeholder sniffing, the §9 copy, no buttons', () => {
    view(result({ status: 'loading' }));
    expect(h1()).toBe("Teemo's sniffing out loops near you…");
    expect(screen.getByTestId('loop-teemo').getAttribute('data-pose')).toBe('sniff');
    expect(screen.getByTestId('teemo-slot')).toBeTruthy();
    expect(screen.queryByTestId('loop-card')).toBeNull();
    expect(screen.queryByRole('button', { name: loopStrings.start })).toBeNull();
  });

  it('ready: three cards, the shuffle and Start buttons, the first loop on the map', () => {
    view(result({ status: 'ready', loops }));
    expect(h1()).toBe('Three loops ready. Swipe to compare.');
    expect(screen.getAllByTestId('loop-card')).toHaveLength(3);
    names('Shuffle', 'Start walk');
    expect(screen.getByTestId('loop-options').getAttribute('data-selected-loop')).toBe(
      loops[0]!.id,
    );
    expect(mapSpy.routes.at(-1)).toEqual(decodePolyline(loops[0]!.geometry));
  });

  it('partial: says how many were found and offers more', () => {
    view(result({ status: 'partial', loops: loops.slice(0, 2), reason: 'too_few_in_window' }));
    expect(h1()).toBe('Only two good loops from here. Try 30 or 50 minutes for more.');
    expect(screen.getAllByTestId('loop-card')).toHaveLength(2);
    cleanup();
    view(result({ status: 'partial', loops: loops.slice(0, 1), reason: 'below_quality_bar' }));
    expect(h1()).toBe('Only one loop here is worth walking. Try 30 or 50 minutes for more.');
    expect(screen.getAllByTestId('loop-card')).toHaveLength(1);
    expect(screen.queryByRole('group', { name: loopStrings.dotsLabel })).toBeNull();
  });

  it('none: a state of its own, with Try again (shuffle) and Change time', () => {
    const r = result({ status: 'none', reason: 'below_quality_bar' });
    view(r);
    expect(h1()).toBe(
      'No great loops from here yet. Try a different time, or start from the nearest park.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(r.shuffle).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Change time' })).toBeTruthy();
    expect(screen.getByTestId('walk-map').getAttribute('data-has-route')).toBe('false');
  });

  it.each([
    [
      'offline',
      { status: 'offline' } as LoopsState,
      "No signal. Teemo can't sniff out loops offline. Try again when you're connected.",
    ],
    ['busy', { status: 'busy' } as LoopsState, 'Busy morning. Try again in a minute.'],
    [
      'error',
      { status: 'error' } as LoopsState,
      "Teemo couldn't fetch loops just now. Try again in a moment.",
    ],
  ])('%s: the copy, with Try again that calls retry', (_, state, copy) => {
    const r = result(state);
    view(r);
    expect(h1()).toBe(copy);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(r.retry).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('loop-card')).toBeNull();
  });

  it('shuffling keeps the loops up and the button busy', () => {
    view(result({ status: 'ready', loops }, { shuffling: true }));
    expect(screen.getAllByTestId('loop-card')).toHaveLength(3);
    expect(screen.getByTestId('loop-options').getAttribute('data-shuffling')).toBe('true');
    expect(screen.getByRole('progressbar', { name: 'Loading' })).toBeTruthy();
  });
});

describe('route options: choosing and starting', () => {
  it('a dot chooses a card: the map gets that loop and Start carries its id', () => {
    view(result({ status: 'ready', loops }));
    fireEvent.click(screen.getByRole('button', { name: loopStrings.showLoop(2, 3) }));
    expect(screen.getByTestId('loop-options').getAttribute('data-selected-index')).toBe('1');
    expect(mapSpy.routes.at(-1)).toEqual(decodePolyline(loops[1]!.geometry));
    expect(
      screen.getByRole('button', { name: loopStrings.showLoop(2, 3) }).getAttribute('aria-current'),
    ).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Start walk' }));
    expect(screen.getByTestId('walking').textContent).toBe(loops[1]!.id);
  });

  it('arrow keys move between cards', () => {
    view(result({ status: 'ready', loops }));
    const carousel = screen.getByRole('group', { name: loopStrings.carouselLabel });
    expect(carousel.getAttribute('aria-roledescription')).toBe('carousel');
    fireEvent.keyDown(carousel, { key: 'ArrowRight' });
    expect(carousel.getAttribute('data-active-index')).toBe('1');
    fireEvent.keyDown(carousel, { key: 'End' });
    expect(carousel.getAttribute('data-active-index')).toBe('2');
    fireEvent.keyDown(carousel, { key: 'ArrowRight' });
    expect(carousel.getAttribute('data-active-index')).toBe('2');
    fireEvent.keyDown(carousel, { key: 'Home' });
    expect(carousel.getAttribute('data-active-index')).toBe('0');
  });

  it('a new set of loops goes back to the first card', () => {
    const r1 = result({ status: 'ready', loops });
    const { rerender } = render(
      <MemoryRouter>
        <LoopOptionsView query={LONDON_QUERY} result={r1} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: loopStrings.showLoop(3, 3) }));
    expect(screen.getByTestId('loop-options').getAttribute('data-selected-index')).toBe('2');
    const next: Loop[] = makeLoops(LONDON_QUERY, 1);
    rerender(
      <MemoryRouter>
        <LoopOptionsView query={LONDON_QUERY} result={result({ status: 'ready', loops: next })} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('loop-options').getAttribute('data-selected-index')).toBe('0');
    expect(screen.getByTestId('loop-options').getAttribute('data-selected-loop')).toBe(next[0]!.id);
  });

  it('Back and Change time return to Walk', () => {
    view(result({ status: 'error' }));
    fireEvent.click(screen.getByRole('button', { name: 'Change time' }));
    expect(screen.getByText('Walk')).toBeTruthy();
  });
});

describe('route options: a refused or failed shuffle', () => {
  const loopsReady: LoopsState = { status: 'ready', loops };

  function withState(initial: LoopsState) {
    const r = result(initial);
    const utils = render(
      <MemoryRouter>
        <LoopOptionsView query={LONDON_QUERY} result={r} />
      </MemoryRouter>,
    );
    const to = (state: LoopsState, over: Partial<UseLoopsResult> = {}) =>
      utils.rerender(
        <MemoryRouter>
          <LoopOptionsView query={LONDON_QUERY} result={{ ...r, state, ...over }} />
        </MemoryRouter>,
      );
    return { r, to };
  }

  afterEach(() => vi.useRealTimers());

  it('keeps the loops, with the message in the header, when a shuffle comes back busy', () => {
    const { to } = withState(loopsReady);
    to({ status: 'busy' });
    expect(h1()).toBe('Busy morning. Try again in a minute.');
    expect(screen.getAllByTestId('loop-card')).toHaveLength(3);
    expect(screen.getByTestId('loop-options').getAttribute('data-holding')).toBe('true');
    expect(screen.getByRole('button', { name: 'Start walk' })).toBeTruthy();
    expect(screen.getByTestId('walk-map').getAttribute('data-has-route')).toBe('true');
  });

  it.each([
    ['offline', { status: 'offline' } as LoopsState],
    ['error', { status: 'error' } as LoopsState],
  ])('does the same when it comes back %s', (_, failed) => {
    const { to } = withState(loopsReady);
    to(failed);
    expect(screen.getAllByTestId('loop-card')).toHaveLength(3);
    expect(screen.getByTestId('loop-retry')).toBeTruthy();
  });

  it('counts down the Worker’s Retry-After before Try again can be pressed', () => {
    vi.useFakeTimers();
    const { r, to } = withState(loopsReady);
    to({ status: 'busy', retryAfterSec: 3 });
    const retry = screen.getByTestId('loop-retry') as HTMLButtonElement;
    expect(retry.textContent).toBe('Try again in 3 s');
    expect(retry.disabled).toBe(true);
    fireEvent.click(retry);
    expect(r.retry).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(retry.textContent).toBe('Try again in 1 s');
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(retry.textContent).toBe('Try again');
    expect(retry.disabled).toBe(false);
    fireEvent.click(retry);
    expect(r.retry).toHaveBeenCalledTimes(1);
  });

  it('shows the retry in flight as a shuffle in progress, still on the same cards', () => {
    const { to } = withState(loopsReady);
    to({ status: 'busy' });
    to({ status: 'loading' });
    expect(screen.getAllByTestId('loop-card')).toHaveLength(3);
    expect(h1()).toBe('Three loops ready. Swipe to compare.');
    expect(screen.getByTestId('loop-options').getAttribute('data-shuffling')).toBe('true');
    expect(screen.queryByTestId('loop-teemo')).toBeNull();
  });

  it('a failure with no loops yet is the plain failure state', () => {
    withState({ status: 'busy', retryAfterSec: 30 });
    expect(screen.queryByTestId('loop-card')).toBeNull();
    expect(screen.getByTestId('loop-teemo')).toBeTruthy();
    expect((screen.getByTestId('loop-retry') as HTMLButtonElement).textContent).toBe(
      'Try again in 30 s',
    );
  });
});

describe('route options: the query', () => {
  it('a screen with no query goes back to Walk', async () => {
    await act(async () => {
      render(
        <MemoryRouter initialEntries={[LOOPS_PATH]}>
          <Routes>
            <Route path="/" element={<p>Walk</p>} />
            <Route path={LOOPS_PATH} element={<LoopOptions />} />
          </Routes>
        </MemoryRouter>,
      );
    });
    expect(screen.getByText('Walk')).toBeTruthy();
  });

  it('reads a good query and refuses bad ones', () => {
    expect(readLoopQuery(LONDON_QUERY)).toBe(LONDON_QUERY);
    expect(readLoopQuery(null)).toBeNull();
    expect(readLoopQuery({})).toBeNull();
    expect(readLoopQuery({ ...LONDON_QUERY, goal: { kind: 'time', minutes: 0 } })).toBeNull();
    expect(readLoopQuery({ ...LONDON_QUERY, goal: { kind: 'laps' } })).toBeNull();
    expect(readLoopQuery({ ...LONDON_QUERY, start: { lat: 'x', lng: 1 } })).toBeNull();
    expect(readLoopQuery({ ...LONDON_QUERY, startSource: 'ip' })).toBeNull();
    expect(
      readLoopQuery({
        ...LONDON_QUERY,
        goal: { kind: 'steps', steps: 5000 },
        startSource: 'postcode',
      }),
    ).not.toBeNull();
  });
});

describe('carousel and map helpers', () => {
  it('mostVisible picks the card most in view, once it is mostly in view', () => {
    expect(mostVisible([1, 0.3, 0])).toBe(0);
    expect(mostVisible([0.4, 0.7, 0.2])).toBe(1);
    expect(mostVisible([0.5, 0.5, 0])).toBeNull();
    expect(mostVisible([])).toBeNull();
  });

  it('contains: a loop is framed when its box lies inside the camera', () => {
    const view: [[number, number], [number, number]] = [
      [0, 0],
      [10, 10],
    ];
    expect(
      contains(view, [
        [1, 1],
        [9, 9],
      ]),
    ).toBe(true);
    expect(
      contains(view, [
        [-1, 1],
        [9, 9],
      ]),
    ).toBe(false);
    expect(
      contains(null, [
        [1, 1],
        [2, 2],
      ]),
    ).toBe(false);
  });

  it('the status line is a live region inside the h1, so changes are announced', () => {
    view(result({ status: 'ready', loops }));
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.getAttribute('aria-live')).toBe('polite');
    expect(within(heading).queryByRole('status')).toBeNull();
  });
});
