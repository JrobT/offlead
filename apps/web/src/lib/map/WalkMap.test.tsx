// <WalkMap> against a fake MapLibre (the real one needs WebGL; e2e/map.spec.ts covers it).
import { act, cleanup, render, screen } from '@testing-library/react';
import { MotionConfig } from 'motion/react';
import { createRef, StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Line } from '@offlead/core';
import { createFakeMap } from './test-map';
import type { WalkMapHandle } from './WalkMap';

// vi.mock is hoisted above the imports, so what it shares has to be hoisted too.
const shared = vi.hoisted(() => ({
  instances: [] as unknown[],
  pmtilesFails: false,
}));

vi.mock('maplibre-gl', async () => {
  const { createFakeMap: make } = await import('./test-map');
  class FakeMapLibre {
    fake = make();
    touchZoomRotate = { disableRotation: vi.fn() };
    keyboard = { disableRotation: vi.fn() };
    setStyle = vi.fn();
    remove = vi.fn();
    once = vi.fn();
    zoomIn = vi.fn();
    zoomOut = vi.fn();
    canvas = document.createElement('canvas');
    getCanvas = () => this.canvas;
    constructor(public options: Record<string, unknown>) {
      Object.assign(this, this.fake.spies);
      this.once = vi.fn();
      shared.instances.push(this);
    }
  }
  return { Map: FakeMapLibre, setWorkerUrl: vi.fn(), addProtocol: vi.fn() };
});
vi.mock('pmtiles', () => {
  if (shared.pmtilesFails) throw new Error('chunk failed');
  return { Protocol: class {} };
});

type Fake = {
  options: {
    locale: Record<string, string>;
    transformRequest: (url: string) => { url: string };
    canvasContextAttributes: { antialias: boolean; preserveDrawingBuffer: boolean };
  };
  fake: ReturnType<typeof createFakeMap>;
  keyboard: { disableRotation: ReturnType<typeof vi.fn> };
  touchZoomRotate: { disableRotation: ReturnType<typeof vi.fn> };
  setStyle: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  zoomIn: ReturnType<typeof vi.fn>;
  zoomOut: ReturnType<typeof vi.fn>;
  canvas: HTMLCanvasElement;
};
const instances = () => shared.instances as Fake[];
const lastMap = () => instances()[instances().length - 1] as Fake;

const loop: Line = [
  [-0.15, 51.46],
  [-0.15, 51.4667],
  [-0.1392, 51.4667],
  [-0.15, 51.46],
];

const sourceError = { sourceId: 'openmaptiles', error: { message: 'Failed to fetch' } };
const tileEvent = { sourceId: 'openmaptiles', tile: {} };

beforeEach(() => {
  shared.instances.length = 0;
  shared.pmtilesFails = false;
  const style = document.documentElement.style;
  style.setProperty('--ol-route', '#c2185b');
  style.setProperty('--ol-route-casing', '#ffffff');
  style.setProperty('--ol-primary', '#14532d');
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute('style');
});

async function mount(
  props: Record<string, unknown> = {},
  wrap: (n: React.ReactNode) => React.ReactNode = (n) => n,
) {
  const { default: WalkMap } = await import('./WalkMap');
  return render(<>{wrap(<WalkMap {...props} />)}</>);
}

describe('<WalkMap> and the map it creates', () => {
  it('names the canvas through MapLibre’s locale, and puts no second landmark around it', async () => {
    const { container } = await mount({ 'aria-label': 'Loop map' });
    expect(lastMap().options.locale).toEqual({ 'Map.Title': 'Loop map' });
    expect(container.querySelector('[role="region"]')).toBeNull();
  });

  it('describes what is drawn: the canvas points at a description for screen readers (M10)', async () => {
    const view = await mount({ 'aria-label': 'Loop map', description: 'The loop is 2.9 km.' });
    const described = lastMap().canvas.getAttribute('aria-describedby');
    expect(described).toBeTruthy();
    const text = view.container.querySelector(`[id="${described}"]`);
    expect(text?.textContent).toBe('The loop is 2.9 km.');
    expect(text?.className).toContain('sr-only');
  });

  it('drops the description with the prop', async () => {
    const view = await mount({ description: 'A loop.' });
    expect(lastMap().canvas.getAttribute('aria-describedby')).toBeTruthy();
    const { default: WalkMap } = await import('./WalkMap');
    view.rerender(<WalkMap />);
    expect(lastMap().canvas.hasAttribute('aria-describedby')).toBe(false);
    expect(view.container.querySelector('[data-testid=walk-map-description]')).toBeNull();
  });

  it('has zoom buttons only when asked, and they zoom the map', async () => {
    await mount();
    expect(screen.queryByRole('button', { name: 'Zoom in' })).toBeNull();
    cleanup();
    await mount({ zoomControls: true });
    screen.getByRole('button', { name: 'Zoom in' }).click();
    screen.getByRole('button', { name: 'Zoom out' }).click();
    expect(lastMap().zoomIn).toHaveBeenCalledTimes(1);
    expect(lastMap().zoomOut).toHaveBeenCalledTimes(1);
  });

  it('puts the credit links before the canvas in the page, so Tab leaves the map for what follows it (M6)', async () => {
    const { container } = await mount();
    const credits = container.querySelector('[data-testid=map-credits]');
    const canvasBox = container.querySelector('[data-testid=walk-map] > div:not([data-testid])');
    expect(credits).toBeTruthy();
    expect(canvasBox).toBeTruthy();
    expect(credits?.compareDocumentPosition(canvasBox as Node)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it('draws a focus ring round the visible part of the map when a sheet covers its bottom (M10)', async () => {
    const { container } = await mount({ coveredBottom: 300 });
    expect(container.querySelector('[data-testid=map-focus-ring]')).toBeNull();
    // MapLibre gives its canvas this class; the fake one has to be told.
    lastMap().canvas.classList.add('maplibregl-canvas');
    lastMap().canvas.tabIndex = 0;
    container
      .querySelector('[data-testid=walk-map] > div:not([data-testid])')
      ?.append(lastMap().canvas);
    // jsdom does not know a canvas takes :focus-visible; a browser does for the keyboard.
    vi.spyOn(lastMap().canvas, 'matches').mockReturnValue(true);
    act(() => lastMap().canvas.focus());
    const ring = container.querySelector<HTMLElement>('[data-testid=map-focus-ring]');
    expect(ring?.style.bottom).toBe('300px');
    act(() => lastMap().canvas.blur());
    expect(container.querySelector('[data-testid=map-focus-ring]')).toBeNull();
  });

  it('has no pins layer, and reads no pins archive, unless it is given one', async () => {
    const { container } = await mount();
    expect(container.querySelector('[data-testid=walk-map]')?.getAttribute('data-pins')).toBe(
      'idle',
    );
    // The pins host isn't allowed either: nothing is read from it.
    expect(
      lastMap().options.transformRequest('pmtiles://https://data.example.org/pins-gb.pmtiles').url,
    ).toBe('data:,');
  });

  it('turns off keyboard and touch rotation', async () => {
    await mount();
    expect(lastMap().keyboard.disableRotation).toHaveBeenCalledTimes(1);
    expect(lastMap().touchZoomRotate.disableRotation).toHaveBeenCalledTimes(1);
  });

  it('only lets OpenFreeMap, the fallback host and same-origin requests out', async () => {
    await mount({ fallback: { pmtilesUrl: 'https://maps.example.org/london.pmtiles' } });
    const { transformRequest } = lastMap().options;
    expect(transformRequest('https://tiles.openfreemap.org/planet').url).toBe(
      'https://tiles.openfreemap.org/planet',
    );
    expect(transformRequest('pmtiles://https://maps.example.org/london.pmtiles/1/2/3').url).toMatch(
      /^pmtiles:/,
    );
    expect(transformRequest(`${window.location.origin}/sprite.png`).url).toContain('/sprite.png');
    expect(transformRequest('https://evil.example.com/tile.pbf').url).toBe('data:,');
  });

  it('adds a configured extra host', async () => {
    await mount({ allowedHosts: ['cdn.example.io'] });
    expect(lastMap().options.transformRequest('https://cdn.example.io/g.pbf').url).toContain(
      'cdn.example.io',
    );
  });

  it('keeps the drawing buffer off unless asked', async () => {
    await mount();
    expect(lastMap().options.canvasContextAttributes.preserveDrawingBuffer).toBe(false);
  });
});

describe('StrictMode (effects run twice)', () => {
  it('frames and draws the first route once, with no fly on the second pass', async () => {
    await mount({ route: loop }, (n) => <StrictMode>{n}</StrictMode>);
    // The first map was torn down; the live one is the last.
    expect(instances().length).toBeGreaterThanOrEqual(2);
    expect(instances()[0]?.remove).toHaveBeenCalled();
    const live = lastMap();
    expect(live.remove).not.toHaveBeenCalled();
    expect(live.fake.spies.fitBounds).toHaveBeenCalledTimes(1);
    expect(live.fake.spies.flyTo).not.toHaveBeenCalled();
    expect(live.fake.spies.jumpTo).not.toHaveBeenCalled();
  });

  it('still follows later route changes with a fly', async () => {
    const { default: WalkMap } = await import('./WalkMap');
    const { rerender } = render(
      <StrictMode>
        <WalkMap route={loop} reducedMotion={false} />
      </StrictMode>,
    );
    const next: Line = loop.map(([x, y]) => [x + 0.1, y + 0.1]);
    rerender(
      <StrictMode>
        <WalkMap route={next} reducedMotion={false} />
      </StrictMode>,
    );
    expect(lastMap().fake.spies.flyTo).toHaveBeenCalledTimes(1);
  });
});

describe('framing keeps clear of what covers the map', () => {
  const pad = (bottom: number) => ({ top: 56, right: 32, bottom, left: 32 });
  const fitCalls = () => lastMap().fake.spies.fitBounds.mock.calls;

  it('frames the route with the padding it is given', async () => {
    await mount({ route: loop, padding: pad(300), reducedMotion: true });
    expect(fitCalls()).toHaveLength(1);
    expect(fitCalls()[0]?.[1]).toMatchObject({ padding: pad(300), duration: 0 });
  });

  it('frames the same route again, at once, when the padding changes (a sheet that snapped)', async () => {
    const { default: WalkMap } = await import('./WalkMap');
    const { rerender } = render(<WalkMap route={loop} padding={pad(300)} reducedMotion={false} />);
    rerender(<WalkMap route={loop} padding={pad(180)} reducedMotion={false} />);
    expect(fitCalls()).toHaveLength(2);
    expect(fitCalls()[1]?.[1]).toMatchObject({ padding: pad(180), duration: 0 });
    // The same padding again (a new object, equal sides) does nothing.
    rerender(<WalkMap route={loop} padding={pad(180)} reducedMotion={false} />);
    expect(fitCalls()).toHaveLength(2);
    expect(lastMap().fake.spies.flyTo).not.toHaveBeenCalled();
  });

  it('does not frame twice when the route and the padding change together', async () => {
    const { default: WalkMap } = await import('./WalkMap');
    const { rerender } = render(<WalkMap route={loop} padding={pad(300)} reducedMotion={false} />);
    const next: Line = loop.map(([x, y]) => [x + 0.1, y + 0.1]);
    rerender(<WalkMap route={next} padding={pad(180)} reducedMotion={false} />);
    expect(lastMap().fake.spies.flyTo).toHaveBeenCalledTimes(1);
    expect(lastMap().fake.spies.cameraForBounds).toHaveBeenCalledWith(expect.anything(), {
      padding: pad(180),
      maxZoom: 17,
    });
    expect(fitCalls()).toHaveLength(1); // only the first framing
  });

  it('does not frame with no route, or when fit is off', async () => {
    const { default: WalkMap } = await import('./WalkMap');
    const { rerender } = render(<WalkMap padding={pad(300)} />);
    rerender(<WalkMap padding={pad(180)} />);
    expect(fitCalls()).toHaveLength(0);
    cleanup();
    const again = render(<WalkMap route={loop} fit={false} padding={pad(300)} />);
    again.rerender(<WalkMap route={loop} fit={false} padding={pad(180)} />);
    expect(fitCalls()).toHaveLength(0);
  });

  it('adds the height of its own credit line to the bottom, and frames again when it wraps', async () => {
    let notify: () => void = () => undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          notify = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      await mount({ route: loop, padding: pad(100), reducedMotion: true });
      expect(fitCalls()[0]?.[1]).toMatchObject({ padding: pad(100) }); // hidden or empty: 0 px
      const credits = screen.getByTestId('map-credits');
      Object.defineProperty(credits, 'offsetHeight', { value: 44, configurable: true });
      act(() => notify());
      expect(fitCalls()).toHaveLength(2);
      expect(fitCalls()[1]?.[1]).toMatchObject({ padding: pad(144) });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('the handle frames with the screen’s padding unless it is given another', async () => {
    const { default: WalkMap } = await import('./WalkMap');
    const handle = createRef<WalkMapHandle>();
    render(<WalkMap ref={handle} route={loop} padding={pad(300)} reducedMotion={false} />);
    const bounds: [[number, number], [number, number]] = [
      [-0.15, 51.46],
      [-0.139, 51.467],
    ];
    handle.current?.flyToLoop(bounds);
    const { cameraForBounds } = lastMap().fake.spies;
    expect(cameraForBounds).toHaveBeenLastCalledWith(bounds, {
      padding: pad(300),
      maxZoom: 17,
    });
    handle.current?.flyToLoop(bounds, { padding: 10 });
    expect(cameraForBounds).toHaveBeenLastCalledWith(bounds, {
      padding: { top: 10, right: 10, bottom: 10, left: 10 },
      maxZoom: 17,
    });
  });
});

describe('reduced motion', () => {
  const drawState = () => screen.getByTestId('walk-map').getAttribute('data-route-state');

  async function drawWith(
    motionConfig: 'always' | 'never' | 'user',
    props: Record<string, unknown> = {},
  ) {
    await mount({ route: loop, ...props }, (n) => (
      <MotionConfig reducedMotion={motionConfig}>{n}</MotionConfig>
    ));
    act(() => lastMap().fake.emit('style.load'));
    return drawState();
  }

  it('honours the app’s MotionConfig: "always" draws at once', async () => {
    expect(await drawWith('always')).toBe('drawn');
  });

  it('"never" draws over time', async () => {
    expect(await drawWith('never')).toBe('drawing');
  });

  it('the prop overrides the MotionConfig', async () => {
    expect(await drawWith('never', { reducedMotion: true })).toBe('drawn');
    cleanup();
    expect(await drawWith('always', { reducedMotion: false })).toBe('drawing');
  });
});

describe('basemap status', () => {
  const status = () => screen.getByTestId('walk-map').getAttribute('data-basemap');

  it('is "failed" when the source fails and nothing is configured, and "primary" once a tile arrives', async () => {
    await mount();
    expect(status()).toBe('loading');
    act(() => lastMap().fake.emit('error', sourceError));
    expect(status()).toBe('failed');
    act(() => lastMap().fake.emit('sourcedata', tileEvent));
    expect(status()).toBe('primary');
  });

  it('can fail again after recovering', async () => {
    await mount();
    act(() => lastMap().fake.emit('error', sourceError));
    act(() => lastMap().fake.emit('sourcedata', tileEvent));
    act(() => lastMap().fake.emit('error', sourceError));
    expect(status()).toBe('failed');
  });

  it('switches to the fallback style once, then stays there', async () => {
    await mount({ fallback: { styleUrl: 'https://maps.example.org/{theme}.json' } });
    act(() => lastMap().fake.emit('error', sourceError));
    await act(async () => undefined);
    expect(status()).toBe('fallback');
    expect(lastMap().setStyle).toHaveBeenCalledTimes(1);
    expect(lastMap().setStyle.mock.calls[0]?.[0]).toBe('https://maps.example.org/light.json');
    act(() => lastMap().fake.emit('sourcedata', tileEvent));
    expect(status()).toBe('fallback');
  });

  it('says "failed" when the PMTiles reader cannot be loaded, and does not swap the style', async () => {
    shared.pmtilesFails = true;
    vi.resetModules();
    await mount({ fallback: { pmtilesUrl: 'https://maps.example.org/london.pmtiles' } });
    act(() => lastMap().fake.emit('error', sourceError));
    await act(async () => undefined);
    expect(status()).toBe('failed');
    expect(lastMap().setStyle).not.toHaveBeenCalled();
  });

  it('ignores errors about other sources', async () => {
    await mount();
    act(() => lastMap().fake.emit('error', { sourceId: 'offlead-route', error: { status: 500 } }));
    act(() => lastMap().fake.emit('error', { error: { message: 'glyph' } }));
    expect(status()).toBe('loading');
  });
});

describe('the position dot and walked prop', () => {
  it('passes position and walked to the route layers', async () => {
    await mount({ route: loop, walked: 0.3, position: [-0.14, 51.465] });
    const live = lastMap();
    act(() => live.fake.emit('style.load'));
    expect(live.fake.sources.get('offlead-position')?.data).toMatchObject({
      geometry: { coordinates: [-0.14, 51.465] },
    });
    expect(live.fake.layer('offlead-route-line').paint['line-width']).toBe(3);
    expect(live.fake.layer('offlead-route-line').paint['line-opacity']).toBe(0.65);
  });
});

// Last: giving the map pins loads the mocked pmtiles reader, which the
// "reader cannot be loaded" test above needs not to have been loaded yet.
describe('the dog pins', () => {
  it('lets the pins archive’s host out when given one (a cached path, never the bucket)', async () => {
    await mount({ pinsUrl: 'https://data.example.org/dog/pins-gb.pmtiles' });
    const { transformRequest } = lastMap().options;
    expect(transformRequest('pmtiles://https://data.example.org/dog/pins-gb.pmtiles').url).toBe(
      'pmtiles://https://data.example.org/dog/pins-gb.pmtiles',
    );
    expect(transformRequest('https://other.example.org/x.pmtiles').url).toBe('data:,');
  });
});
