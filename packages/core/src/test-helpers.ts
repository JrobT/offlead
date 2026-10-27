// Helpers for building hand-made geometries in metres (tests only).
import { booleanPointInPolygon } from '@turf/boolean-point-in-polygon';
import type { MultiPolygon, Polygon } from 'geojson';
import type { Line, Position } from './geo';
import { distanceMeters, type AreaInput } from './geometry';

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

/**
 * Brute-force reference for greenShare, independent of its splitting and
 * indexing: samples the line every `step` metres and tests each sample with
 * turf's point-in-polygon, plus (with `tolerance`) the distance to every ring.
 */
export function sampledGreenShare(
  line: Line,
  areas: readonly AreaInput[],
  {
    step = 0.5,
    tolerance = 0,
    minArea = 5000,
  }: { step?: number; tolerance?: number; minArea?: number } = {},
): number {
  const origin = line[0]!;
  const ky = METRES_PER_DEGREE;
  const kx = METRES_PER_DEGREE * Math.cos((origin[1] * Math.PI) / 180);
  const px = (p: number[]) => (p[0]! - origin[0]) * kx;
  const py = (p: number[]) => (p[1]! - origin[1]) * ky;
  const parts = areas.flatMap((area) => {
    const g = area.type === 'Feature' ? area.geometry : area;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    return polys.map((coordinates) => {
      const xs = coordinates[0]!.map(px);
      const ys = coordinates[0]!.map(py);
      const rings = coordinates.map((ring) => ring.map((p) => [px(p), py(p)] as const));
      const ringArea = (ring: (readonly [number, number])[]) =>
        Math.abs(
          ring.reduce((s, a, i) => {
            const b = ring[(i + 1) % ring.length]!;
            return s + a[0] * b[1] - b[0] * a[1];
          }, 0) / 2,
        );
      const area = rings.reduce((s, ring, i) => s + (i === 0 ? 1 : -1) * ringArea(ring), 0);
      return {
        geometry: { type: 'Polygon', coordinates } as Polygon,
        rings: area >= minArea ? rings : [],
        minX: Math.min(...xs) - tolerance,
        maxX: Math.max(...xs) + tolerance,
        minY: Math.min(...ys) - tolerance,
        maxY: Math.max(...ys) + tolerance,
      };
    });
  });
  const nearRing = (x: number, y: number, rings: (readonly [number, number])[][]) =>
    rings.some((ring) =>
      ring.some((a, i) => {
        const b = ring[i + 1];
        if (!b) return false;
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const len2 = dx * dx + dy * dy;
        const t = len2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len2)) : 0;
        return Math.hypot(a[0] + dx * t - x, a[1] + dy * t - y) <= tolerance;
      }),
    );

  let total = 0;
  let inside = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const len = distanceMeters(a, b);
    const n = Math.max(1, Math.ceil(len / step));
    for (let k = 0; k < n; k++) {
      const f = (k + 0.5) / n;
      const p: Position = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
      const x = px(p);
      const y = py(p);
      total += len / n;
      const hit = parts.some(
        (part) =>
          x >= part.minX &&
          x <= part.maxX &&
          y >= part.minY &&
          y <= part.maxY &&
          (booleanPointInPolygon(p, part.geometry) ||
            (tolerance > 0 && nearRing(x, y, part.rings))),
      );
      if (hit) inside += len / n;
    }
  }
  return total ? inside / total : 0;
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
