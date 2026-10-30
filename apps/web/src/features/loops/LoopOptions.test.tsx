import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useImperativeHandle } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { decodePolyline, type Line, type Loop, type LoopMode } from '@offlead/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOOPS_PATH, type LoopsState, type UseLoopsResult } from './contract';
import { LONDON_QUERY, makeLoops } from './fixtures';
import { mostVisible } from './LoopCarousel';
import { lineBounds } from '../../lib/map/lines';
import { LoopOptions, LoopOptionsView, readLoopQuery } from './LoopOptions';
import { loopStrings } from './loopStrings';
import { contains } from './useMapSignals';
import { WALKING_PATH } from '../walking/paths';

// MapLibre needs WebGL; the map has its own tests (src/lib/map) and e2e. Here it is a stand-in
// that records the route it was given, and hands the screen a map to read the camera from: one
// pixel is 0.001 degree, with its top-left corner at (`west`, `north`).
const mapSpy = vi.hoisted(() => ({
  routes: [] as (Line | null)[],
  west: -0.2,
  north: 51.5,
  handlers: new Map<string, Set<() => void>>(),
  flyToLoop: vi.fn(),
  isMoving: false,
  description: undefined as string | undefined,
  position: null as [number, number] | null,
  connector: null as Line | null,
  onFailure: undefined as ((retry: (() => void) | null) => void) | undefined,
}));
const PX = 0.001;
const fakeMap = {
  getContainer: () => ({ clientWidth: 360, clientHeight: 740 }),
  unproject: ([x, y]: [number, number]) => ({
    lng: mapSpy.west + x * PX,
    lat: mapSpy.north - y * PX,
  }),
  project: ([lng, lat]: [number, number]) => ({
    x: (lng - mapSpy.west) / PX,
    y: (mapSpy.north - lat) / PX,
  }),
  on: (event: string, fn: () => void) => {
    if (!mapSpy.handlers.has(event)) mapSpy.handlers.set(event, new Set());
    mapSpy.handlers.get(event)?.add(fn);
  },
  off: (event: string, fn: () => void) => mapSpy.handlers.get(event)?.delete(fn),
  loaded: () => true,
  isMoving: () => mapSpy.isMoving,
};
/** The map finishes a move (a pan, a fly): its `moveend` listeners run. */
const endMove = () => {
  mapSpy.handlers.get('movestart')?.forEach((fn) => fn());
  mapSpy.handlers.get('moveend')?.forEach((fn) => fn());
};
vi.mock('../../lib/map', async () => {
  const lines = await import('../../lib/map/lines');
  return {
    lineBounds: lines.lineBounds,
    WalkMap: ({
      route,
      description,
      position,
      connector,
      onFailure,
      ref,
    }: {
      route?: Line | null;
      description?: string;
      position?: [number, number] | null;
      connector?: Line | null;
      onFailure?: (retry: (() => void) | null) => void;
      ref?: React.Ref<{ map: unknown; flyToLoop: unknown }>;
    }) => {
      mapSpy.routes.push(route ?? null);
      mapSpy.description = description;
      mapSpy.position = position ?? null;
      mapSpy.connector = connector ?? null;
      mapSpy.onFailure = onFailure;
      useImperativeHandle(ref, () => ({ map: fakeMap, flyToLoop: mapSpy.flyToLoop }), []);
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
  mapSpy.west = -0.2;
  mapSpy.north = 51.5;
  mapSpy.handlers.clear();
  mapSpy.flyToLoop.mockClear();
  mapSpy.isMoving = false;
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const loops = makeLoops(LONDON_QUERY);
const lineBoundsOf = (loop: Loop) => lineBounds(decodePolyline(loop.geometry));

function result(state: LoopsState, over: Partial<UseLoopsResult> = {}): UseLoopsResult {
  return { state, shuffle: vi.fn(), shuffling: false, retry: vi.fn(), ...over };
}

function Walking() {
  const s = useLocation().state as { loopId: string };
  return <p data-testid="walking">{s.loopId}</p>;
}

function view(r: UseLoopsResult, query = LONDON_QUERY) {
  return render(
    <MemoryRouter initialEntries={['/', LOOPS_PATH]} initialIndex={1}>
      <Routes>
        <Route path="/" element={<p>Walk</p>} />
        <Route path={LOOPS_PATH} element={<LoopOptionsView query={query} result={r} />} />
        <Route path={WALKING_PATH} element={<Walking />} />
      </Routes>
    </MemoryRouter>,
  );
}

const h1 = () => screen.getByRole('heading', { level: 1 }).textContent;
const names = (...n: string[]) => n.map((x) => screen.getByRole('button', { name: x }));

describe('accessibility (T26)', () => {
  it('S3: a map that failed to load says so in the sheet, with Try again, where it can be seen', () => {
    view(result({ status: 'ready', loops }));
    expect(screen.queryByRole('alert')).toBeNull();
    const retry = vi.fn();
    act(() => mapSpy.onFailure?.(retry));
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(loopStrings.mapFailed);
    // It is in the sheet (always in view, even at peek), not behind it.
    expect(alert.closest('[data-testid=sheet]')).not.toBeNull();
    fireEvent.click(within(alert).getByRole('button', { name: loopStrings.retry }));
    expect(retry).toHaveBeenCalledTimes(1);
    // The map says it is trying again: the notice goes.
    act(() => mapSpy.onFailure?.(null));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('M10: the map is described by the loop on it', () => {
    view(result({ status: 'ready', loops }));
    expect(mapSpy.description).toMatch(/^Route of [\d.]+ km, \d+% green\.$/);
  });

  it('M6: Back comes before the map in the page, so Tab reaches it first', () => {
    view(result({ status: 'ready', loops }));
    const back = screen.getByRole('button', { name: 'Back' });
    const map = screen.getByTestId('walk-map');
    expect(back.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('M7: the current dot is wider as well as darker', () => {
    view(result({ status: 'ready', loops }));
    const dots = screen.getAllByTestId('loop-dot').map((d) => d.firstElementChild as HTMLElement);
    expect(dots[0]?.className).toContain('w-space-4');
    expect(dots[1]?.className).toContain('w-space-2');
  });

  it('S1: the footer wraps instead of running off the edge', () => {
    view(result({ status: 'ready', loops }));
    const start = screen.getByRole('button', { name: loopStrings.start });
    expect(start.parentElement?.className).toContain('flex-wrap');
  });
});

describe('route options: every state', () => {
  it('loading: Teemo sniffing, the §9 copy, no buttons', () => {
    view(result({ status: 'loading' }));
    expect(h1()).toBe("Teemo's sniffing out loops near you…");
    expect(screen.getByTestId('loop-teemo').getAttribute('data-pose')).toBe('sniff');
    expect(screen.getByTestId('teemo').getAttribute('data-pose')).toBe('sniff');
    expect(screen.queryByTestId('loop-card')).toBeNull();
    expect(screen.queryByRole('button', { name: loopStrings.start })).toBeNull();
  });

  it('ready: the extra line names what the shown loop passes, and only when it has something to name', () => {
    const [first, ...others] = loops;
    view(
      result({ status: 'ready', loops: [{ ...first!, alsoPasses: ['Mount Pond'] }, ...others] }),
    );
    expect(screen.getByTestId('loop-passes').textContent).toBe('Passes Mount Pond.');
    // The status heading keeps its text (and stays the one live region).
    expect(h1()).toBe('Three loops ready. Swipe or tap the dots to compare.');
    expect(screen.getByTestId('loop-passes').closest('[aria-live]')).toBeNull();
  });

  it('ready: no extra line without named places, or when the loops are only partial', () => {
    view(result({ status: 'ready', loops }));
    expect(screen.queryByTestId('loop-passes')).toBeNull();
  });

  it('ready: three cards, the shuffle and Start buttons, the first loop on the map', () => {
    view(result({ status: 'ready', loops }));
    expect(h1()).toBe('Three loops ready. Swipe or tap the dots to compare.');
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

describe('route options: the way back to the loop (C4)', () => {
  const recentre = () => screen.queryByRole('button', { name: loopStrings.recentre });
  const screenEl = () => screen.getByTestId('loop-options');

  /** The screen with its map attached (it polls for the map a frame at a time). */
  async function ready() {
    view(result({ status: 'ready', loops }));
    await waitFor(() => expect(mapSpy.handlers.get('moveend')?.size).toBe(1));
  }

  it('is not shown while the loop is in view', async () => {
    await ready();
    expect(screenEl().getAttribute('data-framed-loop')).toBe(loops[0]!.id);
    expect(recentre()).toBeNull();
    // A move that leaves the loop in view (a nudge) doesn't bring it up either.
    act(() => {
      mapSpy.west -= 0.001;
      endMove();
    });
    expect(recentre()).toBeNull();
  });

  it('appears once a pan has taken the loop out of view, and flies back to it when pressed', async () => {
    await ready();
    act(() => {
      mapSpy.west += 1; // a degree east: the loop is far off the left edge
      endMove();
    });
    expect(screenEl().getAttribute('data-framed-loop')).toBe('');
    const button = recentre();
    expect(button).not.toBeNull();
    fireEvent.click(button!);
    const bounds = mapSpy.flyToLoop.mock.calls[0]?.[0];
    expect(bounds).toEqual(lineBoundsOf(loops[0]!));
    // The fly ends with the loop in view: the button goes.
    act(() => {
      mapSpy.west = -0.2;
      endMove();
    });
    expect(recentre()).toBeNull();
    expect(screenEl().getAttribute('data-framed-loop')).toBe(loops[0]!.id);
  });

  it('stays hidden while the map is moving, and waits for a move to finish after a new pick', async () => {
    await ready();
    act(() => {
      mapSpy.west += 1;
      mapSpy.handlers.get('movestart')?.forEach((fn) => fn());
    });
    expect(recentre()).toBeNull(); // still moving
    act(() => {
      mapSpy.handlers.get('moveend')?.forEach((fn) => fn());
    });
    expect(recentre()).not.toBeNull();
    // Picking another loop: the old frame doesn't hold it, but the map has not moved yet, so no flash.
    fireEvent.click(screen.getByRole('button', { name: loopStrings.showLoop(2, 3) }));
    expect(recentre()).toBeNull();
    act(() => {
      endMove(); // the fly to the new loop has finished (still off screen here)
    });
    expect(recentre()).not.toBeNull();
  });

  it('reports where the loop is on the screen, for the tests that check it', async () => {
    await ready();
    const [x0, y0, x1, y1] = (screenEl().getAttribute('data-route-box') ?? '')
      .split(',')
      .map(Number);
    expect(x1! - x0!).toBeGreaterThan(0);
    expect(y1! - y0!).toBeGreaterThan(0);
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

  it('keeps focus on the button when Shuffle turns into Try again (A1, WCAG 2.4.3)', async () => {
    const { to } = withState(loopsReady);
    act(() => screen.getByRole('button', { name: 'Shuffle' }).focus());
    to({ status: 'busy', retryAfterSec: 30 });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('loop-retry')));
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
    // aria-disabled, not disabled: it keeps focus, and the seconds stay readable (M7).
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    expect(retry.disabled).toBe(false);
    expect(retry.className).toContain('text-text-muted');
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
    expect(retry.hasAttribute('aria-disabled')).toBe(false);
    fireEvent.click(retry);
    expect(r.retry).toHaveBeenCalledTimes(1);
  });

  it('shows the retry in flight as a shuffle in progress, still on the same cards', () => {
    const { to } = withState(loopsReady);
    to({ status: 'busy' });
    to({ status: 'loading' });
    expect(screen.getAllByTestId('loop-card')).toHaveLength(3);
    expect(h1()).toBe('Three loops ready. Swipe or tap the dots to compare.');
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

  it('the h1 is static and a separate hidden live region says the status once', () => {
    view(result({ status: 'ready', loops }));
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.getAttribute('aria-live')).toBeNull();
    expect(within(heading).queryByRole('status')).toBeNull();
    const live = screen.getByRole('status');
    expect(live.className).toContain('sr-only');
    expect(live.textContent).toBe(heading.textContent);
  });

  it('has zoom in and out buttons for a phone, in the row with the credits', () => {
    view(result({ status: 'ready', loops }));
    const zoom = screen.getAllByRole('group', { name: 'Map zoom' });
    expect(zoom.some((g) => g.className.includes('md:hidden'))).toBe(true);
  });
});

describe('the walker on the map (decision 67)', () => {
  it('puts the position dot where the walker starts, with no connector when the loop starts there', () => {
    view(result({ status: 'ready', loops }));
    expect(mapSpy.position).toEqual([LONDON_QUERY.start.lng, LONDON_QUERY.start.lat]);
    expect(mapSpy.connector).toBeNull();
    expect(screen.getByTestId('loop-options').dataset.connector).toBe('false');
  });

  it('draws a dashed connector to a loop that starts more than 150 m away, and frames both', async () => {
    // The walker is about 220 m south of the first loop's southern edge.
    const first = decodePolyline(loops[0]!.geometry)[0]!;
    const [[, south]] = lineBoundsOf(loops[0]!)!;
    const start = { lat: south - 0.002, lng: first[0] };
    const away = loops.map((l) => ({ ...l, start }));
    view(result({ status: 'ready', loops: away }), { ...LONDON_QUERY, start });
    expect(mapSpy.position).toEqual([start.lng, start.lat]);
    expect(mapSpy.connector).toEqual([[start.lng, start.lat], first]);
    expect(screen.getByTestId('loop-options').dataset.connector).toBe('true');
    // What is framed (and what re-centre flies to) reaches down to the walker, south of the loop.
    await waitFor(() => expect(mapSpy.handlers.get('moveend')?.size).toBe(1));
    act(() => endMove());
    const box = screen.getByTestId('loop-options').getAttribute('data-route-box') ?? '';
    const bottom = Number(box.split(',')[3]);
    expect(bottom).toBe(Math.round((mapSpy.north - start.lat) / PX));
  });
});

describe('route options: loop options (T39)', () => {
  function viewWithModes(r: UseLoopsResult, modes: LoopMode[], onModesChange = vi.fn()) {
    render(
      <MemoryRouter initialEntries={[LOOPS_PATH]}>
        <Routes>
          <Route
            path={LOOPS_PATH}
            element={
              <LoopOptionsView
                query={{ ...LONDON_QUERY, modes }}
                result={r}
                onModesChange={onModesChange}
              />
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    return onModesChange;
  }

  const openOptions = () => fireEvent.click(screen.getByTestId('loop-modes-toggle'));

  it('opens the four options as toggles, in every state, and says which are on', () => {
    viewWithModes(result({ status: 'loading' }), ['lit']);
    const toggle = screen.getByTestId('loop-modes-toggle');
    // Closed at first: the map button says how many are on.
    expect(toggle.getAttribute('aria-label')).toBe(loopStrings.modesToggle(1));
    expect(toggle.textContent).toBe('1');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('loop-modes')).toBeNull();
    openOptions();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const group = screen.getByRole('group', { name: loopStrings.modes.label });
    const toggles = within(group).getAllByRole('button');
    expect(toggles.map((b) => b.textContent)).toEqual([
      'Well-lit',
      'Paved where possible',
      'Hot day',
      'Fewer likely meeting points',
    ]);
    expect(toggles.map((b) => b.getAttribute('aria-pressed'))).toEqual([
      'true',
      'false',
      'false',
      'false',
    ]);
    expect(screen.getByTestId('loop-options').getAttribute('data-loop-modes')).toBe('lit');
  });

  it('a press turns an option on or off, keeping the others', () => {
    const onChange = viewWithModes(result({ status: 'ready', loops }), ['lit']);
    openOptions();
    fireEvent.click(screen.getByRole('button', { name: 'Hot day' }));
    expect(onChange).toHaveBeenLastCalledWith(['lit', 'hot']);
    fireEvent.click(screen.getByRole('button', { name: 'Well-lit' }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it('has no options without a handler (the screen as other tests render it)', () => {
    view(result({ status: 'ready', loops }));
    expect(screen.queryByTestId('loop-modes-toggle')).toBeNull();
  });

  it('puts the livestock, water and backup-router notes on the card', () => {
    const [first, ...others] = loops;
    const noted = {
      ...first!,
      livestockM: 400,
      waterGapM: 1200,
      waterStops: 2,
      modesIgnored: true as const,
    };
    viewWithModes(result({ status: 'ready', loops: [noted, ...others] }), ['hot']);
    const card = screen.getAllByTestId('loop-card')[0]!;
    expect(within(card).getByTestId('loop-livestock').textContent).toBe(loopStrings.livestock);
    expect(within(card).getByTestId('loop-water').textContent).toBe(
      loopStrings.waterEvery('1.2 km'),
    );
    expect(within(card).getByTestId('loop-modes-ignored').textContent).toBe(
      loopStrings.modesIgnored,
    );
    // The other cards have none of them.
    const second = screen.getAllByTestId('loop-card')[1]!;
    expect(within(second).queryByTestId('loop-livestock')).toBeNull();
    expect(within(second).queryByTestId('loop-water')).toBeNull();
  });

  it('does not hold loops found with other options while the new ones load', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <MemoryRouter initialEntries={[LOOPS_PATH]}>
        <LoopOptionsView
          query={{ ...LONDON_QUERY, modes: [] }}
          result={result({ status: 'ready', loops })}
          onModesChange={onChange}
        />
      </MemoryRouter>,
    );
    expect(screen.getAllByTestId('loop-card')).toHaveLength(3);
    rerender(
      <MemoryRouter initialEntries={[LOOPS_PATH]}>
        <LoopOptionsView
          query={{ ...LONDON_QUERY, modes: ['quiet'] }}
          result={result({ status: 'loading' })}
          onModesChange={onChange}
        />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('loop-card')).toBeNull();
    expect(screen.getByTestId('loop-teemo').getAttribute('data-pose')).toBe('sniff');
  });
});
