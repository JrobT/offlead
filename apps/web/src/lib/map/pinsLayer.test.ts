import type { Map as MapLibreMap } from 'maplibre-gl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SHOWN_PIN_TYPES } from './pinImages';
import {
  PIN_LAYER_IDS,
  PINS_MIN_ZOOM,
  PINS_SOURCE_LAYER,
  PINS_FADE_MS,
  PinsController,
  type PinsState,
} from './pinsLayer';
import { LAYER_IDS } from './routeLayer';
import type { PinTokens } from './tokens';

afterEach(() => vi.restoreAllMocks());

const LIGHT: PinTokens = { bg: '#ffffff', ring: '#768a7d', glyph: '#122117' };
const DARK: PinTokens = { bg: '#0c1410', ring: '#5f7a69', glyph: '#eaf1ec' };

/** A MapLibre stand-in with images, which test-map.ts's does not have. */
function fakeMap(options: { styleLoaded?: boolean; rendered?: number } = {}) {
  const handlers = new Map<string, Set<(e?: unknown) => void>>();
  const images = new Map<string, { image: unknown; options: unknown }>();
  const sources = new Map<string, Record<string, unknown>>();
  const layers: { spec: Record<string, unknown>; before: string | undefined }[] = [
    { spec: { id: LAYER_IDS.routeCasing }, before: undefined },
  ];
  let styleLoaded = options.styleLoaded ?? true;
  let rendered = options.rendered ?? 0;
  const checkLoaded = () => {
    if (!styleLoaded) throw new Error('Style is not done loading');
  };
  const map = {
    on: (event: string, fn: (e?: unknown) => void) => {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event)!.add(fn);
    },
    off: (event: string, fn: (e?: unknown) => void) => handlers.get(event)?.delete(fn),
    hasImage: (id: string) => {
      checkLoaded();
      return images.has(id);
    },
    removeImage: (id: string) => images.delete(id),
    addImage: (id: string, image: unknown, opts: unknown) => {
      checkLoaded();
      images.set(id, { image, options: opts });
    },
    getSource: (id: string) => {
      checkLoaded();
      return sources.get(id);
    },
    addSource: (id: string, spec: Record<string, unknown>) => {
      checkLoaded();
      sources.set(id, spec);
    },
    getLayer: (id: string) => layers.find((l) => l.spec.id === id)?.spec,
    addLayer: (spec: Record<string, unknown>, before?: string) => {
      layers.push({ spec: { ...spec, paint: { ...(spec.paint as object) } }, before });
    },
    setPaintProperty: (id: string, name: string, value: unknown) => {
      const layer = layers.find((l) => l.spec.id === id);
      if (!layer) throw new Error(`No layer ${id}`);
      (layer.spec.paint as Record<string, unknown>)[name] = value;
    },
    queryRenderedFeatures: vi.fn(() => Array.from({ length: rendered }, () => ({}))),
  };
  return {
    map: map as unknown as MapLibreMap,
    images,
    sources,
    layers,
    finishStyle: () => {
      styleLoaded = true;
      handlers.get('style.load')?.forEach((fn) => fn());
    },
    reloadStyle: () => {
      images.clear();
      sources.clear();
      layers.splice(1);
      handlers.get('style.load')?.forEach((fn) => fn());
    },
    emit: (event: string, payload?: unknown) => handlers.get(event)?.forEach((fn) => fn(payload)),
    setRendered: (n: number) => {
      rendered = n;
    },
    listeners: () => [...handlers.values()].reduce((n, set) => n + set.size, 0),
  };
}

const URL = 'https://data.test/dog/pins-gb.pmtiles';

function controller(
  fake: ReturnType<typeof fakeMap>,
  tokens: () => PinTokens = () => LIGHT,
  states: [PinsState, number][] = [],
  reduced = false,
) {
  return new PinsController(fake.map, {
    url: URL,
    tokens,
    reducedMotion: () => reduced,
    onState: (s, n) => states.push([s, n]),
  });
}

const paintOf = (fake: ReturnType<typeof fakeMap>) =>
  fake.layers.find((l) => l.spec.id === PIN_LAYER_IDS.symbols)!.spec.paint as Record<
    string,
    unknown
  >;
const tilesIn = { sourceId: PIN_LAYER_IDS.source, isSourceLoaded: true };

// jsdom has no canvas: the images are the one thing it can't draw, so give it bitmaps.
vi.mock('./pinImages', async (importOriginal) => {
  const original = await importOriginal<typeof import('./pinImages')>();
  return { ...original, drawPin: (type: string) => ({ type, width: 56, height: 56 }) };
});

describe('PinsController', () => {
  it('adds the pmtiles source, one image per pin type and one symbol layer under the route', () => {
    const fake = fakeMap();
    controller(fake);
    expect(fake.sources.get(PIN_LAYER_IDS.source)).toEqual({
      type: 'vector',
      url: `pmtiles://${URL}`,
    });
    expect([...fake.images.keys()].sort()).toEqual(
      SHOWN_PIN_TYPES.map((t) => `offlead-pin-${t}`).sort(),
    );
    for (const { options } of fake.images.values()) expect(options).toEqual({ pixelRatio: 2 });
    const layer = fake.layers.find((l) => l.spec.id === PIN_LAYER_IDS.symbols)!;
    expect(layer.spec).toMatchObject({
      type: 'symbol',
      source: PIN_LAYER_IDS.source,
      'source-layer': PINS_SOURCE_LAYER,
      minzoom: PINS_MIN_ZOOM,
    });
    // Under the route (its casing exists), so a pin never hides the loop.
    expect(layer.before).toBe(LAYER_IDS.routeCasing);
  });

  it('shows only dog pins: plain bins are not in the filter', () => {
    const fake = fakeMap();
    controller(fake);
    const { spec } = fake.layers.find((l) => l.spec.id === PIN_LAYER_IDS.symbols)!;
    expect(JSON.stringify(spec.filter)).toContain('dog_park');
    expect(JSON.stringify(spec.filter)).not.toContain('"bin"');
    expect(JSON.stringify((spec.layout as Record<string, unknown>)['icon-image'])).toContain(
      'offlead-pin-',
    );
  });

  it('waits for the style when it is not loaded yet, then installs', () => {
    const fake = fakeMap({ styleLoaded: false });
    controller(fake);
    expect(fake.sources.size).toBe(0);
    fake.finishStyle();
    expect(fake.sources.has(PIN_LAYER_IDS.source)).toBe(true);
    expect(fake.layers.some((l) => l.spec.id === PIN_LAYER_IDS.symbols)).toBe(true);
  });

  it('draws the pins again, in the new colours, when the style is swapped (theme change)', () => {
    const fake = fakeMap();
    let tokens = LIGHT;
    const seen: PinTokens[] = [];
    controller(fake, () => {
      seen.push(tokens);
      return tokens;
    });
    tokens = DARK;
    fake.reloadStyle();
    expect(seen).toEqual([LIGHT, DARK]);
    expect(fake.sources.has(PIN_LAYER_IDS.source)).toBe(true);
    expect(fake.layers.filter((l) => l.spec.id === PIN_LAYER_IDS.symbols)).toHaveLength(1);
    expect(fake.images.size).toBe(SHOWN_PIN_TYPES.length);
  });

  it('fades the pins in once their first tiles are in (M5): 250 ms on icon-opacity, 150 reduced', () => {
    const fake = fakeMap();
    controller(fake);
    expect(paintOf(fake)).toEqual({
      'icon-opacity': 0,
      'icon-opacity-transition': { duration: PINS_FADE_MS, delay: 0 },
    });
    expect(PINS_FADE_MS).toBe(250);
    // The basemap's tiles, or ours still loading, change nothing.
    fake.emit('sourcedata', { sourceId: 'openmaptiles', isSourceLoaded: true });
    fake.emit('sourcedata', { sourceId: PIN_LAYER_IDS.source, isSourceLoaded: false });
    expect(paintOf(fake)['icon-opacity']).toBe(0);
    fake.emit('sourcedata', tilesIn);
    expect(paintOf(fake)['icon-opacity']).toBe(1);

    // After a style swap the new layer fades in again.
    fake.reloadStyle();
    expect(paintOf(fake)['icon-opacity']).toBe(0);
    fake.emit('sourcedata', tilesIn);
    expect(paintOf(fake)['icon-opacity']).toBe(1);

    const calm = fakeMap();
    controller(calm, () => LIGHT, [], true);
    expect(paintOf(calm)['icon-opacity-transition']).toEqual({ duration: 150, delay: 0 });
  });

  it('reports how many pins are drawn in view once the map is idle', () => {
    const fake = fakeMap({ rendered: 3 });
    const states: [PinsState, number][] = [];
    controller(fake, () => LIGHT, states);
    // An idle with the layer still hidden starts the fade; the idle after it reports.
    fake.emit('idle');
    expect(paintOf(fake)['icon-opacity']).toBe(1);
    expect(states).toEqual([['loading', 0]]);
    fake.emit('idle');
    fake.setRendered(0);
    fake.emit('idle');
    expect(states).toEqual([
      ['loading', 0],
      ['ready', 3],
      ['ready', 0],
    ]);
  });

  it('reports a failure of the pins source, and ignores the basemap’s errors', () => {
    const fake = fakeMap();
    const states: [PinsState, number][] = [];
    controller(fake, () => LIGHT, states);
    fake.emit('error', { sourceId: 'openmaptiles' });
    expect(states.at(-1)).toEqual(['loading', 0]);
    fake.emit('error', { sourceId: PIN_LAYER_IDS.source });
    expect(states.at(-1)).toEqual(['failed', 0]);
  });

  it('stops listening when disposed', () => {
    const fake = fakeMap();
    const c = controller(fake);
    expect(fake.listeners()).toBeGreaterThan(0);
    c.dispose();
    expect(fake.listeners()).toBe(0);
  });
});
