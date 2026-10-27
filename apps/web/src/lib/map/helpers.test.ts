import type { Line } from '@offlead/core';
import { describe, expect, it } from 'vitest';
import {
  fitLine,
  flyToLoop,
  registerRouteController,
  routeControllerFor,
  setRoute,
} from './helpers';
import {
  END_MARKER_MIN_GAP_M,
  lineBounds,
  pointAtFraction,
  routeEnds,
  toLine,
  type Bounds,
} from './lines';
import { RouteController, LAYER_IDS } from './routeLayer';
import { createFakeMap } from './test-map';

const line: Line = [
  [-0.16, 51.46],
  [-0.14, 51.47],
  [-0.15, 51.455],
];
const bounds: Bounds = [
  [-0.16, 51.455],
  [-0.14, 51.47],
];

describe('flyToLoop', () => {
  it('flies over 600 ms', () => {
    const { map, spies } = createFakeMap();
    flyToLoop(map, bounds, { reducedMotion: false });
    expect(spies.flyTo).toHaveBeenCalledTimes(1);
    expect(spies.flyTo.mock.calls[0]?.[0]).toMatchObject({
      center: [0, 0],
      zoom: 14,
      duration: 600,
    });
    expect(spies.jumpTo).not.toHaveBeenCalled();
  });

  it('jumps with reduced motion', () => {
    const { map, spies } = createFakeMap();
    flyToLoop(map, bounds, { reducedMotion: true });
    expect(spies.jumpTo).toHaveBeenCalledTimes(1);
    expect(spies.flyTo).not.toHaveBeenCalled();
  });

  it('follows the system setting when not told', () => {
    const { map, spies } = createFakeMap();
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({
      matches: q.includes('reduce'),
      media: q,
    })) as typeof window.matchMedia;
    try {
      flyToLoop(map, bounds);
      expect(spies.jumpTo).toHaveBeenCalledTimes(1);
      expect(spies.flyTo).not.toHaveBeenCalled();
    } finally {
      window.matchMedia = original;
    }
  });

  it('keeps the padding clear and caps the zoom', () => {
    const { map, spies } = createFakeMap();
    flyToLoop(map, bounds, {
      reducedMotion: false,
      padding: { bottom: 320, top: 24, left: 24, right: 24 },
      maxZoom: 16,
    });
    expect(spies.cameraForBounds).toHaveBeenCalledWith(bounds, {
      padding: { bottom: 320, top: 24, left: 24, right: 24 },
      maxZoom: 16,
    });
  });

  it('does nothing when the bounds cannot be framed', () => {
    const { map, spies } = createFakeMap();
    spies.cameraForBounds.mockReturnValueOnce(undefined as never);
    flyToLoop(map, bounds, { reducedMotion: false });
    expect(spies.flyTo).not.toHaveBeenCalled();
    expect(spies.jumpTo).not.toHaveBeenCalled();
  });
});

describe('fitLine', () => {
  it('frames the line at once', () => {
    const { map, spies } = createFakeMap();
    fitLine(map, line);
    expect(spies.fitBounds).toHaveBeenCalledWith(bounds, { padding: 48, maxZoom: 17, duration: 0 });
  });

  it('ignores an empty line', () => {
    const { map, spies } = createFakeMap();
    fitLine(map, []);
    expect(spies.fitBounds).not.toHaveBeenCalled();
  });
});

describe('setRoute', () => {
  it('shows a route on the map, from a line or GeoJSON', () => {
    const fake = createFakeMap();
    const controller = new RouteController(fake.map, {
      tokens: () => ({ route: 'r', routeCasing: 'c', primary: 'p' }),
      reducedMotion: () => true,
    });
    controller.install();
    registerRouteController(fake.map, controller);
    expect(routeControllerFor(fake.map)).toBe(controller);

    const result = setRoute(fake.map, {
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: line },
    });
    expect(result).toEqual(line);
    const data = fake.sources.get(LAYER_IDS.routeSource)?.data as {
      geometry: { coordinates: Line };
    };
    expect(data.geometry.coordinates).toEqual(line);

    expect(setRoute(fake.map, null)).toBeNull();
  });

  it('explains itself on a map without a route layer', () => {
    const { map } = createFakeMap();
    expect(() => setRoute(map, line)).toThrow(/WalkMap/);
  });
});

describe('line helpers', () => {
  it('flatten every GeoJSON shape to one line', () => {
    expect(toLine(line)).toBe(line);
    expect(toLine({ type: 'LineString', coordinates: line })).toEqual(line);
    expect(toLine({ type: 'MultiLineString', coordinates: [line, line] })).toHaveLength(6);
    const feature = {
      type: 'Feature' as const,
      properties: {},
      geometry: { type: 'LineString' as const, coordinates: line },
    };
    expect(toLine(feature)).toEqual(line);
    expect(toLine({ type: 'FeatureCollection', features: [feature, feature] })).toHaveLength(6);
  });

  it('find the bounds', () => {
    expect(lineBounds(line)).toEqual(bounds);
    expect(lineBounds([])).toBeNull();
  });

  it('give a loop one marker and an open line two', () => {
    expect(routeEnds([...line, line[0]!])?.end).toBeNull();
    expect(routeEnds(line)?.end).toEqual(line[2]);
    expect(routeEnds([])).toBeNull();
    // Ends closer than the gap count as the same place.
    const near: Line = [
      [0, 0],
      [0.5, 0.5],
      [0, (END_MARKER_MIN_GAP_M / 2) * 9e-6],
    ];
    expect(routeEnds(near)?.end).toBeNull();
  });
});

describe('pointAtFraction', () => {
  const straight: Line = [
    [0, 51],
    [0.01, 51],
    [0.03, 51],
  ];

  it('walks the line by distance, not by vertex', () => {
    expect(pointAtFraction(straight, 0)).toEqual([0, 51]);
    expect((pointAtFraction(straight, 1) as [number, number])[0]).toBeCloseTo(0.03, 6);
    const third = pointAtFraction(straight, 1 / 3) as [number, number];
    expect(third[0]).toBeCloseTo(0.01, 4); // a third of the length is the first vertex
    const half = pointAtFraction(straight, 0.5) as [number, number];
    expect(half[0]).toBeCloseTo(0.015, 4);
  });

  it('clamps the fraction, and copes with an empty line', () => {
    expect(pointAtFraction(straight, -1)).toEqual([0, 51]);
    expect((pointAtFraction(straight, 9) as [number, number])[0]).toBeCloseTo(0.03, 6);
    expect(pointAtFraction([], 0.5)).toBeNull();
  });
});
