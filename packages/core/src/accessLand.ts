// Open access land in England (T41): Natural England's CRoW Act 2000 Access Layer, as the
// pipeline's `access-gb.pmtiles` holds it (one layer `access`, polygons, z11, no properties;
// pipeline/lib/access-build.ts). Licence: Open Government Licence v3.0; the credit is in the
// legal page and the map's credits.
//
// The phone tests the loop's line against these polygons itself: the loop never goes to a server
// for it (decision 67). On open access land a dog must be on a lead of 2 m or less from 1 March to
// 31 July, and near livestock all year (gov.uk, "Use your right to roam"). The app says "may" and
// "check signs", never "required by law on your route": a public right of way across the land is
// exempt, and the app cannot tell (docs/audits/open-access-land.md).
//
// No polygon on a loop's way means no layer data, or no access land. It is never "no lead rule":
// the layer leaves out land opened by other routes, and it covers England only.
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import type { Line, Position } from './geo';
import { cleanGeometry, decodeTileLayers, tileKey, type TileId } from './tiles';

export interface AccessLandProperties {
  /** The tile it came from, "z/x/y". */
  tile: string;
}
export type AccessLandFeature = Feature<Polygon | MultiPolygon, AccessLandProperties>;

/** The polygons of one access tile (layer `access`). */
export function accessLandFromTile(
  data: ArrayBuffer | Uint8Array,
  tile: TileId,
): AccessLandFeature[] {
  const { access } = decodeTileLayers(data, tile, ['access']);
  const out: AccessLandFeature[] = [];
  for (const feature of access ?? []) {
    const geometry = cleanGeometry(feature.geometry);
    if (geometry) {
      out.push({ type: 'Feature', geometry, properties: { tile: tileKey(tile) } });
    }
  }
  return out;
}

/**
 * A loop is told it crosses open access land when this much of it (m) is inside: a boundary
 * graze, or a corner of a common, is not enough to say so (docs/audits/open-access-land.md).
 */
export const ACCESS_LAND_MIN_M = 100;
/** The line is checked at points about this far apart (m). */
export const ACCESS_SAMPLE_M = 10;

const RAD = Math.PI / 180;
const METRES_PER_DEGREE = 6_371_008.8 * RAD;

function inRing(x: number, y: number, ring: readonly number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as number[];
    const [xj, yj] = ring[j] as number[];
    if (yi! > y !== yj! > y && x < ((xj! - xi!) * (y - yi!)) / (yj! - yi!) + xi!) inside = !inside;
  }
  return inside;
}

interface PreparedPolygon {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** The outer ring first, then holes, as [x, y] in metres. */
  rings: number[][][];
}

/**
 * How many metres of `line` are inside open access land. A stretch inside two overlapping
 * polygons counts once (the layer's polygons overlap where Open Country meets common land).
 */
export function accessLandMetres(line: Line, land: readonly AccessLandFeature[]): number {
  if (line.length < 2 || land.length === 0) return 0;
  const first = line[0] as Position;
  const kx = METRES_PER_DEGREE * Math.cos(first[1] * RAD);
  const project = (c: readonly number[]): number[] => [
    (c[0]! - first[0]) * kx,
    (c[1]! - first[1]) * METRES_PER_DEGREE,
  ];
  const pts = line.map(project);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pts) {
    minX = Math.min(minX, x!);
    maxX = Math.max(maxX, x!);
    minY = Math.min(minY, y!);
    maxY = Math.max(maxY, y!);
  }
  // Only polygons whose box meets the line's box are worth projecting.
  const near: PreparedPolygon[] = [];
  for (const feature of land) {
    const g = feature.geometry;
    const polygons = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    for (const poly of polygons) {
      const outer = poly[0];
      if (!outer) continue;
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (const c of outer) {
        const x = (c[0]! - first[0]) * kx;
        const y = (c[1]! - first[1]) * METRES_PER_DEGREE;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
      if (x1 < minX || x0 > maxX || y1 < minY || y0 > maxY) continue;
      near.push({ minX: x0, minY: y0, maxX: x1, maxY: y1, rings: poly.map((r) => r.map(project)) });
    }
  }
  if (near.length === 0) return 0;

  const covers = (x: number, y: number): boolean => {
    for (const p of near) {
      if (x < p.minX || x > p.maxX || y < p.minY || y > p.maxY) continue;
      const [outer, ...holes] = p.rings;
      if (outer && inRing(x, y, outer) && !holes.some((h) => inRing(x, y, h))) return true;
    }
    return false;
  };
  let metres = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const len = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
    if (len === 0) continue;
    const pieces = Math.max(1, Math.ceil(len / ACCESS_SAMPLE_M));
    const weight = len / pieces;
    for (let k = 0; k < pieces; k++) {
      const t = (k + 0.5) / pieces;
      if (covers(a[0]! + (b[0]! - a[0]!) * t, a[1]! + (b[1]! - a[1]!) * t)) metres += weight;
    }
  }
  return metres;
}

/** Whether a loop crosses open access land by enough to say so (see ACCESS_LAND_MIN_M). */
export const crossesAccessLand = (metres: number): boolean => metres >= ACCESS_LAND_MIN_M;

/**
 * Which lead rule is on today (the phone's own date, so the server learns nothing): `lead` from
 * 1 March to 31 July, when a lead of 2 m or less is needed on open access land, and `livestock`
 * for the rest of the year, when it is needed near livestock only.
 */
export function accessLandSeason(date: Date): 'lead' | 'livestock' {
  const month = date.getMonth(); // 0 = January; March is 2 and July is 6
  return month >= 2 && month <= 6 ? 'lead' : 'livestock';
}
