import type { Place } from '@offlead/core';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LONG_PRESS_MS,
  LONG_PRESS_SLOP_PX,
  PLACE_LAYER_IDS,
  PlacesController,
  placesData,
} from './placesLayer';
import { LAYER_IDS } from './routeLayer';

beforeEach(() => {
  vi.useFakeTimers();
  // The pin bitmap needs a canvas, which jsdom lacks: a null bitmap just skips the image.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const tokens = () => ({ fill: '#14532d', ring: '#ffffff', glyph: '#ffffff' });
const place = (id: string, label: string): Place => ({
  id,
  label,
  lat: 51.46,
  lng: -0.14,
  createdAt: 1,
});

/** A MapLibre stand-in: events, one GeoJSON source and the layers, as far as the controller needs. */
function fakeMap(options: { styleLoaded?: boolean } = {}) {
  const handlers = new Map<string, Set<(e?: unknown) => void>>();
  const sources = new Map<string, { spec: Record<string, unknown>; data: unknown }>();
  const layers: { spec: Record<string, unknown>; before: string | undefined }[] = [
    { spec: { id: LAYER_IDS.routeCasing }, before: undefined },
  ];
  let styleLoaded = options.styleLoaded ?? true;
  let hit: string[] = [];
  const checkLoaded = () => {
    if (!styleLoaded) throw new Error('Style is not done loading');
  };
  const queryRenderedFeatures = vi.fn<(...args: unknown[]) => unknown[]>(() =>
    hit.map((id) => ({ properties: { id } })),
  );
  const map = {
    on: (event: string, fn: (e?: unknown) => void) => {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event)!.add(fn);
    },
    off: (event: string, fn: (e?: unknown) => void) => handlers.get(event)?.delete(fn),
    hasImage: () => {
      checkLoaded();
      return false;
    },
    removeImage: () => {},
    addImage: () => {
      checkLoaded();
    },
    getSource: (id: string) => {
      checkLoaded();
      const source = sources.get(id);
      return source && { setData: (data: unknown) => void (source.data = data) };
    },
    addSource: (id: string, spec: Record<string, unknown>) => {
      checkLoaded();
      sources.set(id, { spec, data: spec.data });
    },
    getLayer: (id: string) => layers.find((l) => l.spec.id === id)?.spec,
    addLayer: (spec: Record<string, unknown>, before?: string) =>
      void layers.push({ spec, before }),
    queryRenderedFeatures,
    unproject: ([x, y]: [number, number]) => ({ lng: -0.14 + x / 1e5, lat: 51.46 - y / 1e5 }),
  };
  return {
    map: map as unknown as MapLibreMap,
    sources,
    layers,
    queryRenderedFeatures,
    finishStyle: () => {
      styleLoaded = true;
      handlers.get('style.load')?.forEach((fn) => fn());
    },
    reloadStyle: () => {
      sources.clear();
      layers.splice(1);
      handlers.get('style.load')?.forEach((fn) => fn());
    },
    emit: (event: string, payload?: unknown) => handlers.get(event)?.forEach((fn) => fn(payload)),
    hitting: (...ids: string[]) => {
      hit = ids;
    },
    listeners: () => [...handlers.values()].reduce((n, set) => n + set.size, 0),
  };
}

const at = (x: number, y: number, extra: Record<string, unknown> = {}) => ({
  point: { x, y },
  lngLat: { lng: -0.14 + x / 1e5, lat: 51.46 - y / 1e5 },
  originalEvent: { preventDefault: vi.fn(), ...extra },
});

describe('placesData', () => {
  it('is a feature per place with its id and label, longitude first', () => {
    const data = placesData([place('a', 'Good bin')]);
    expect(data.features).toEqual([
      {
        type: 'Feature',
        id: 'a',
        properties: { id: 'a', label: 'Good bin' },
        geometry: { type: 'Point', coordinates: [-0.14, 51.46] },
      },
    ]);
    expect(placesData([]).features).toEqual([]);
  });
});

describe('PlacesController layer', () => {
  it('adds a GeoJSON source and a symbol layer under the route, with the places it was given', () => {
    const fake = fakeMap();
    const controller = new PlacesController(fake.map, {
      tokens,
      onPress: vi.fn(),
      onLongPress: vi.fn(),
    });
    controller.setPlaces([place('a', 'Good bin')]);
    const source = fake.sources.get(PLACE_LAYER_IDS.source)!;
    expect(source.spec.type).toBe('geojson');
    expect((source.data as { features: unknown[] }).features).toHaveLength(1);
    const layer = fake.layers.find((l) => l.spec.id === PLACE_LAYER_IDS.symbols)!;
    expect(layer.spec).toMatchObject({ type: 'symbol', source: PLACE_LAYER_IDS.source });
    expect(layer.before).toBe(LAYER_IDS.routeCasing);
    // The walker's own pin is never hidden for a crowded spot.
    expect(layer.spec.layout).toMatchObject({ 'icon-allow-overlap': true });
  });

  it('waits for the style, then draws the places it was given meanwhile', () => {
    const fake = fakeMap({ styleLoaded: false });
    const controller = new PlacesController(fake.map, {
      tokens,
      onPress: vi.fn(),
      onLongPress: vi.fn(),
    });
    controller.setPlaces([place('a', 'Good bin'), place('b', 'Gate sticks')]);
    expect(fake.sources.size).toBe(0);
    fake.finishStyle();
    expect(
      (fake.sources.get(PLACE_LAYER_IDS.source)!.data as { features: unknown[] }).features,
    ).toHaveLength(2);
  });

  it('puts the layer back, with the places, when the style is swapped', () => {
    const fake = fakeMap();
    const controller = new PlacesController(fake.map, {
      tokens,
      onPress: vi.fn(),
      onLongPress: vi.fn(),
    });
    controller.setPlaces([place('a', 'Good bin')]);
    fake.reloadStyle();
    expect(fake.layers.some((l) => l.spec.id === PLACE_LAYER_IDS.symbols)).toBe(true);
    expect(
      (fake.sources.get(PLACE_LAYER_IDS.source)!.data as { features: unknown[] }).features,
    ).toHaveLength(1);
  });

  it('reports how many pins are drawn when the map settles', () => {
    const fake = fakeMap();
    const onRendered = vi.fn();
    new PlacesController(fake.map, { tokens, onPress: vi.fn(), onLongPress: vi.fn(), onRendered });
    fake.hitting('a', 'b');
    fake.emit('idle');
    expect(onRendered).toHaveBeenCalledWith(2, undefined);
  });

  it('removes every listener when disposed', () => {
    const fake = fakeMap();
    const controller = new PlacesController(fake.map, {
      tokens,
      onPress: vi.fn(),
      onLongPress: vi.fn(),
    });
    expect(fake.listeners()).toBeGreaterThan(0);
    controller.dispose();
    expect(fake.listeners()).toBe(0);
  });
});

describe('tapping a place', () => {
  it('reports the id of a pin under the tap, looking a finger’s width around it', () => {
    const fake = fakeMap();
    const onPress = vi.fn();
    new PlacesController(fake.map, { tokens, onPress, onLongPress: vi.fn() });
    fake.hitting('a');
    fake.emit('click', at(100, 200));
    expect(onPress).toHaveBeenCalledWith('a');
    expect(fake.queryRenderedFeatures).toHaveBeenCalledWith(
      [
        [76, 176],
        [124, 224],
      ],
      { layers: [PLACE_LAYER_IDS.symbols] },
    );
  });

  it('ignores a tap on the bare map', () => {
    const fake = fakeMap();
    const onPress = vi.fn();
    new PlacesController(fake.map, { tokens, onPress, onLongPress: vi.fn() });
    fake.emit('click', at(100, 200));
    expect(onPress).not.toHaveBeenCalled();
  });
});

describe('press and hold', () => {
  function setup() {
    const fake = fakeMap();
    const onPress = vi.fn();
    const onLongPress = vi.fn();
    new PlacesController(fake.map, { tokens, onPress, onLongPress });
    return { fake, onPress, onLongPress };
  }

  it(`drops a place under the finger after ${LONG_PRESS_MS} ms of holding still`, () => {
    const { fake, onLongPress } = setup();
    fake.emit('touchstart', at(100, 200, { touches: [{}] }));
    vi.advanceTimersByTime(LONG_PRESS_MS - 1);
    expect(onLongPress).not.toHaveBeenCalled();
    // A wobble inside the slop is still holding still.
    fake.emit('touchmove', at(100 + LONG_PRESS_SLOP_PX - 1, 200, { touches: [{}] }));
    vi.advanceTimersByTime(1);
    expect(onLongPress).toHaveBeenCalledTimes(1);
    // The spot is where the finger is now (unproject), not where the map was.
    expect(onLongPress.mock.calls[0]![0]).toEqual({
      lat: 51.46 - 200 / 1e5,
      lng: -0.14 + 100 / 1e5,
    });
  });

  it('works with a mouse button held down', () => {
    const { fake, onLongPress } = setup();
    fake.emit('mousedown', at(10, 10, { button: 0 }));
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['lifting the finger', 'touchend'],
    ['releasing the mouse', 'mouseup'],
    ['a drag starting', 'dragstart'],
    ['a zoom starting', 'zoomstart'],
    ['the touch being cancelled', 'touchcancel'],
  ])('is not a hold if it ends early by %s', (_what, event) => {
    const { fake, onLongPress } = setup();
    fake.emit('touchstart', at(100, 200, { touches: [{}] }));
    vi.advanceTimersByTime(LONG_PRESS_MS - 100);
    fake.emit(event);
    vi.advanceTimersByTime(1000);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('is not a hold if the finger moves more than a few pixels, or a second one lands', () => {
    const { fake, onLongPress } = setup();
    fake.emit('touchstart', at(100, 200, { touches: [{}] }));
    fake.emit('touchmove', at(100 + LONG_PRESS_SLOP_PX + 1, 200, { touches: [{}] }));
    vi.advanceTimersByTime(1000);
    expect(onLongPress).not.toHaveBeenCalled();
    fake.emit('touchstart', at(100, 200, { touches: [{}, {}] }));
    vi.advanceTimersByTime(1000);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('ignores a right or middle button', () => {
    const { fake, onLongPress } = setup();
    fake.emit('mousedown', at(10, 10, { button: 2 }));
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('takes a context menu (a right click, or a phone’s long press) as the same gesture, once', () => {
    const { fake, onLongPress } = setup();
    const event = at(100, 200);
    fake.emit('contextmenu', event);
    expect(event.originalEvent.preventDefault).toHaveBeenCalled();
    expect(onLongPress).toHaveBeenCalledWith({ lat: event.lngLat.lat, lng: event.lngLat.lng });
    // The browser's own long-press menu on top of ours does not drop a second one.
    fake.emit('contextmenu', at(100, 200));
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  it('does not take the click that ends a hold as a tap on a place', () => {
    const { fake, onPress, onLongPress } = setup();
    fake.hitting('a');
    fake.emit('mousedown', at(100, 200, { button: 0 }));
    vi.advanceTimersByTime(LONG_PRESS_MS);
    fake.emit('click', at(100, 200));
    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
    // A real tap later is a tap.
    vi.advanceTimersByTime(1000);
    fake.emit('click', at(100, 200));
    expect(onPress).toHaveBeenCalledWith('a');
  });
});
