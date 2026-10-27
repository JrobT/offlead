import area from '@turf/area';
import bboxOf from '@turf/bbox';
import intersect from '@turf/intersect';
import { featureCollection } from '@turf/helpers';
import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';

export type Bbox = [number, number, number, number];
type Poly = Polygon | MultiPolygon;

/** Planar area in square degrees: only used to rank and pre-filter. */
function planarArea(g: Poly): number {
  const rings = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  let total = 0;
  for (const poly of rings) {
    poly.forEach((ring: Position[], i: number) => {
      let s = 0;
      for (let k = 0; k < ring.length - 1; k++) {
        s += ring[k]![0]! * ring[k + 1]![1]! - ring[k + 1]![0]! * ring[k]![1]!;
      }
      total += (i === 0 ? 1 : -1) * Math.abs(s / 2);
    });
  }
  return total;
}

/**
 * Areas (m²) of `inner` ∩ `outer` and of `inner`, or null when they don't
 * meet. Cheap bbox maths rules most pairs out before the real polygon
 * intersection runs; `minFraction` lets callers skip pairs that can't cover
 * that much of `inner`.
 */
export function intersectionArea(
  inner: Poly,
  innerBbox: Bbox,
  innerPlanar: number,
  outer: Poly,
  outerBbox: Bbox,
  minFraction = 0,
): { inter: number; innerArea: number } | null {
  const w = Math.min(innerBbox[2], outerBbox[2]) - Math.max(innerBbox[0], outerBbox[0]);
  const h = Math.min(innerBbox[3], outerBbox[3]) - Math.max(innerBbox[1], outerBbox[1]);
  if (w <= 0 || h <= 0) return null;
  // The intersection can't exceed the bbox overlap.
  if ((w * h) / innerPlanar < minFraction) return null;
  try {
    const hit = intersect(
      featureCollection([
        { type: 'Feature', properties: {}, geometry: inner },
        { type: 'Feature', properties: {}, geometry: outer },
      ]),
    );
    if (!hit) return null;
    return { inter: area(hit), innerArea: areaM2(inner) };
  } catch {
    return null; // invalid geometry: treat as no overlap rather than abort a weekly build
  }
}

/** Fraction (0..1) of `inner` that lies inside `outer`. */
export function coveredFraction(
  inner: Poly,
  innerBbox: Bbox,
  innerPlanar: number,
  outer: Poly,
  outerBbox: Bbox,
  threshold = 0,
): number {
  const r = intersectionArea(inner, innerBbox, innerPlanar, outer, outerBbox, threshold);
  return r ? r.inter / r.innerArea : 0;
}

/** Area of a polygon in m². */
export const areaM2 = (g: Poly): number => area({ type: 'Feature', properties: {}, geometry: g });

export interface IndexedSite<T> {
  item: T;
  geometry: Poly;
  bbox: Bbox;
  planar: number;
}

/** Uniform-grid spatial index over bounding boxes. */
export class GridIndex<T> {
  private cells = new Map<string, IndexedSite<T>[]>();
  readonly sites: IndexedSite<T>[] = [];
  constructor(private cell = 0.05) {}

  add(item: T, geometry: Poly): void {
    const feature: Feature<Poly> = { type: 'Feature', properties: {}, geometry };
    const bbox = bboxOf(feature) as Bbox;
    const site: IndexedSite<T> = { item, geometry, bbox, planar: planarArea(geometry) };
    this.sites.push(site);
    for (const key of this.keys(bbox)) {
      const list = this.cells.get(key);
      if (list) list.push(site);
      else this.cells.set(key, [site]);
    }
  }

  query(bbox: Bbox): IndexedSite<T>[] {
    const keys = this.keys(bbox);
    if (keys[0] === 'big') {
      // A query this large would touch thousands of cells: scan every site instead,
      // so a big polygon still finds the small sites inside it.
      return this.sites.filter(
        (s) =>
          s.bbox[0] <= bbox[2] &&
          s.bbox[2] >= bbox[0] &&
          s.bbox[1] <= bbox[3] &&
          s.bbox[3] >= bbox[1],
      );
    }
    const seen = new Set<IndexedSite<T>>(this.cells.get('big') ?? []);
    for (const key of keys) {
      for (const s of this.cells.get(key) ?? []) seen.add(s);
    }
    return [...seen];
  }

  private keys(b: Bbox): string[] {
    const out: string[] = [];
    const x0 = Math.floor(b[0] / this.cell);
    const x1 = Math.floor(b[2] / this.cell);
    const y0 = Math.floor(b[1] / this.cell);
    const y1 = Math.floor(b[3] / this.cell);
    // A national-scale polygon would touch millions of cells; cap by falling back to a coarse key.
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 400) return ['big'];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push(`${x}:${y}`);
    return out;
  }
}
