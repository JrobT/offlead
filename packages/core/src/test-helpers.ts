// Helpers for building hand-made geometries in metres (tests only).
import type { MultiPolygon, Polygon } from 'geojson';
import type { Line, Position } from './geo';

/** Origin for hand-made test geometry: Clapham, London. */
export const ORIGIN: Position = [-0.147, 51.46];
const METRES_PER_DEGREE = (6_371_008.8 * Math.PI) / 180;
const KX = METRES_PER_DEGREE * Math.cos((ORIGIN[1] * Math.PI) / 180);

/** A position `x` m east and `y` m north of ORIGIN. */
export function m(x: number, y: number): Position {
  return [ORIGIN[0] + x / KX, ORIGIN[1] + y / METRES_PER_DEGREE];
}

/** A line through points given in metres. */
export function lineM(...points: [number, number][]): Line {
  return points.map(([x, y]) => m(x, y));
}

/** An axis-aligned rectangle ring (counter-clockwise, closed), in metres. */
export function rectRing(x0: number, y0: number, x1: number, y1: number): Position[] {
  return [m(x0, y0), m(x1, y0), m(x1, y1), m(x0, y1), m(x0, y0)];
}

/** A rectangle polygon with optional rectangular holes, in metres. */
export function rect(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  holes: [number, number, number, number][] = [],
): Polygon {
  return {
    type: 'Polygon',
    coordinates: [rectRing(x0, y0, x1, y1), ...holes.map((h) => rectRing(...h).reverse())],
  };
}

export function multi(...polygons: Polygon[]): MultiPolygon {
  return { type: 'MultiPolygon', coordinates: polygons.map((p) => p.coordinates) };
}

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
