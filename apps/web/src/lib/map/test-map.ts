// A small stand-in for a MapLibre map, for unit tests of the route layer and
// the helpers (the real thing needs WebGL; the e2e tests cover that).
import type { Map as MapLibreMap } from 'maplibre-gl';
import { vi } from 'vitest';

type Handler = (event?: unknown) => void;

export interface FakeLayer {
  id: string;
  type: string;
  source?: string;
  layout?: Record<string, unknown>;
  paint: Record<string, unknown>;
}

export function createFakeMap() {
  const sources = new Map<
    string,
    { spec: Record<string, unknown>; data: unknown; setData: ReturnType<typeof vi.fn> }
  >();
  const layers: FakeLayer[] = [];
  const handlers = new Map<string, Set<Handler>>();

  const map = {
    on: vi.fn((event: string, fn: Handler) => {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event)!.add(fn);
    }),
    off: vi.fn((event: string, fn: Handler) => handlers.get(event)?.delete(fn)),
    getSource: vi.fn((id: string) => sources.get(id)),
    addSource: vi.fn((id: string, spec: Record<string, unknown>) => {
      const setData = vi.fn();
      const entry = { spec, data: spec.data, setData };
      setData.mockImplementation((data: unknown) => {
        entry.data = data;
      });
      sources.set(id, entry);
    }),
    getLayer: vi.fn((id: string) => layers.find((l) => l.id === id)),
    addLayer: vi.fn((layer: Omit<FakeLayer, 'paint'> & { paint?: Record<string, unknown> }) => {
      layers.push({ ...layer, paint: { ...(layer.paint ?? {}) } });
    }),
    setPaintProperty: vi.fn((id: string, name: string, value: unknown) => {
      const layer = layers.find((l) => l.id === id);
      if (!layer) throw new Error(`No layer ${id}`);
      layer.paint[name] = value;
    }),
    cameraForBounds: vi.fn(() => ({ center: [0, 0], zoom: 14 })),
    jumpTo: vi.fn(),
    flyTo: vi.fn(),
    fitBounds: vi.fn(),
  };

  return {
    map: map as unknown as MapLibreMap,
    spies: map,
    layers,
    sources,
    layer: (id: string) => {
      const found = layers.find((l) => l.id === id);
      if (!found) throw new Error(`No layer ${id}`);
      return found;
    },
    /** Pretends the style was (re)loaded: MapLibre has dropped our layers. */
    reloadStyle() {
      layers.length = 0;
      sources.clear();
      handlers.get('style.load')?.forEach((fn) => fn());
    },
    emit(event: string, payload?: unknown) {
      handlers.get(event)?.forEach((fn) => fn(payload));
    },
  };
}

/** A manual animation-frame clock: `tick(ms)` advances time and runs the queued frame. */
export function createClock() {
  let time = 0;
  let next = 1;
  const queue = new Map<number, (t: number) => void>();
  return {
    now: () => time,
    raf: (cb: (t: number) => void) => {
      const id = next++;
      queue.set(id, cb);
      return id;
    },
    cancelRaf: (id: number) => {
      queue.delete(id);
    },
    tick(ms: number) {
      time += ms;
      const frames = [...queue.entries()];
      queue.clear();
      frames.forEach(([, cb]) => cb(time));
    },
    get pending() {
      return queue.size;
    },
  };
}
