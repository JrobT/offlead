// Pure line and polygon measurements for loop scoring (SPEC §8 F3).
//
// Everything here works on GeoJSON-order positions ([lng, lat]) and is free
// of DOM and Node APIs, so the client can run it on the phone.
//
// - greenShare splits every segment exactly where it crosses a polygon
//   boundary, then tests the midpoint of each piece against the union of all
//   polygons. Holes, MultiPolygons and overlapping polygons all fall out of
//   that, with no double counting.
// - outAndBackRatio and overlapWithRecent resample the line every few metres
//   in a local metric projection and look for nearby samples in a grid.
import { booleanPointInPolygon } from '@turf/boolean-point-in-polygon';
import { distance } from '@turf/distance';
import { lineString } from '@turf/helpers';
import { length } from '@turf/length';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import type { Line, Position } from './geo';

const EARTH_RADIUS_M = 6_371_008.8;
const RAD = Math.PI / 180;
const METRES_PER_DEGREE = EARTH_RADIUS_M * RAD;

/** A green area: a bare Polygon / MultiPolygon or a Feature wrapping one. */
export type AreaGeometry = Polygon | MultiPolygon;
export type AreaInput = AreaGeometry | Feature<AreaGeometry, unknown>;

// ---------------------------------------------------------------------------
// Small helpers

/** Great-circle length of a line in metres. */
export function lineLengthMeters(line: Line): number {
  if (line.length < 2) return 0;
  return length(lineString(line), { units: 'meters' });
}

/** Great-circle distance between two positions in metres. */
export function distanceMeters(a: Position, b: Position): number {
  return distance(a, b, { units: 'meters' });
}

/** A local equirectangular projection to metres around `origin`. Over a few km
 * it is accurate to far better than the 15–20 m tolerances used here. */
interface Projection {
  lng0: number;
  lat0: number;
  kx: number;
  ky: number;
}

function projectionAt(origin: Position): Projection {
  return {
    lng0: origin[0],
    lat0: origin[1],
    kx: METRES_PER_DEGREE * Math.cos(origin[1] * RAD),
    ky: METRES_PER_DEGREE,
  };
}

/** Packs a 2D cell index into one safe integer (±1M cells each way). */
const CELL_OFFSET = 1 << 20;
const CELL_SPAN = 1 << 21;
function cellKey(ix: number, iy: number): number {
  return (ix + CELL_OFFSET) * CELL_SPAN + (iy + CELL_OFFSET);
}

function pushToCell(cells: Map<number, number[]>, key: number, value: number) {
  const list = cells.get(key);
  if (list) list.push(value);
  else cells.set(key, [value]);
}

function isFeature(area: AreaInput): area is Feature<AreaGeometry, unknown> {
  return area.type === 'Feature';
}

// ---------------------------------------------------------------------------
// Prepared polygons

const EDGE_CELL_M = 50;
const POLY_CELL_M = 250;

interface PreparedPolygon {
  geometry: Polygon;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * The edge tolerance only applies to polygons at least this big (0.5 ha): a
 * path along a park's edge counts, a pavement beside a roadside verge
 * doesn't. Smaller polygons still count where a line is inside them.
 */
export const GREEN_EDGE_MIN_AREA_M2 = 5000;

export interface PrepareOptions {
  /** Defaults to GREEN_EDGE_MIN_AREA_M2. */
  edgeToleranceMinAreaM2?: number;
}

/**
 * Polygons indexed for fast repeated queries. Build it once per area (for
 * example per set of loaded tiles) and pass it to `greenShare` for every
 * candidate. A plain polygon array works too but is re-indexed on each call.
 */
export class PreparedAreas {
  /** Number of polygon parts (MultiPolygons are split into parts). */
  readonly size: number;
  private readonly proj: Projection;
  private readonly polygons: PreparedPolygon[] = [];
  /** Edges as [ax, ay, bx, by] in projected metres. */
  private readonly edges: number[] = [];
  /** 1 where the edge belongs to a polygon big enough for the edge tolerance. */
  private readonly edgeTolerant: number[] = [];
  private readonly edgeCells = new Map<number, number[]>();
  private readonly polygonCells = new Map<number, number[]>();
  private readonly edgeStamp: Uint32Array;
  private readonly minToleranceArea: number;
  private stamp = 0;

  constructor(areas: readonly AreaInput[], options: PrepareOptions = {}) {
    this.minToleranceArea = options.edgeToleranceMinAreaM2 ?? GREEN_EDGE_MIN_AREA_M2;
    const parts: Polygon[] = [];
    for (const area of areas) {
      const geometry = isFeature(area) ? area.geometry : area;
      if (!geometry) continue;
      if (geometry.type === 'Polygon') parts.push(geometry);
      else if (geometry.type === 'MultiPolygon') {
        for (const coordinates of geometry.coordinates)
          parts.push({ type: 'Polygon', coordinates });
      }
    }

    // Origin: the centre of everything, so the projection stays accurate.
    let minLng = Infinity;
    let minLat = Infinity;
    let maxLng = -Infinity;
    let maxLat = -Infinity;
    for (const part of parts) {
      for (const [lng, lat] of part.coordinates[0] ?? []) {
        if (lng === undefined || lat === undefined) continue;
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
    }
    this.proj = projectionAt(
      Number.isFinite(minLng) ? [(minLng + maxLng) / 2, (minLat + maxLat) / 2] : [0, 0],
    );

    for (const part of parts) this.addPolygon(part);
    this.size = this.polygons.length;
    this.edgeStamp = new Uint32Array(this.edges.length / 4);
  }

  private addPolygon(geometry: Polygon) {
    const outer = geometry.coordinates[0];
    if (!outer || outer.length < 4) return;
    // Area in m²: the outer ring less its holes (shoelace on projected rings).
    let area = 0;
    geometry.coordinates.forEach((ring, r) => {
      let twice = 0;
      for (let i = 0; i + 1 < ring.length; i++) {
        const a = ring[i]!;
        const b = ring[i + 1]!;
        twice += this.x(a[0]!) * this.y(b[1]!) - this.x(b[0]!) * this.y(a[1]!);
      }
      area += (r === 0 ? 1 : -1) * Math.abs(twice / 2);
    });
    const tolerant = area >= this.minToleranceArea ? 1 : 0;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const ring of geometry.coordinates) {
      for (let i = 0; i + 1 < ring.length; i++) {
        const a = ring[i]!;
        const b = ring[i + 1]!;
        const ax = this.x(a[0]!);
        const ay = this.y(a[1]!);
        const bx = this.x(b[0]!);
        const by = this.y(b[1]!);
        if (ax === bx && ay === by) continue;
        const edge = this.edges.length / 4;
        this.edges.push(ax, ay, bx, by);
        this.edgeTolerant.push(tolerant);
        const ix0 = Math.floor(Math.min(ax, bx) / EDGE_CELL_M);
        const ix1 = Math.floor(Math.max(ax, bx) / EDGE_CELL_M);
        const iy0 = Math.floor(Math.min(ay, by) / EDGE_CELL_M);
        const iy1 = Math.floor(Math.max(ay, by) / EDGE_CELL_M);
        for (let ix = ix0; ix <= ix1; ix++) {
          for (let iy = iy0; iy <= iy1; iy++) pushToCell(this.edgeCells, cellKey(ix, iy), edge);
        }
        minX = Math.min(minX, ax, bx);
        maxX = Math.max(maxX, ax, bx);
        minY = Math.min(minY, ay, by);
        maxY = Math.max(maxY, ay, by);
      }
    }
    if (!Number.isFinite(minX)) return;
    const index = this.polygons.length;
    this.polygons.push({ geometry, minX, minY, maxX, maxY });
    const ix0 = Math.floor(minX / POLY_CELL_M);
    const ix1 = Math.floor(maxX / POLY_CELL_M);
    const iy0 = Math.floor(minY / POLY_CELL_M);
    const iy1 = Math.floor(maxY / POLY_CELL_M);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iy = iy0; iy <= iy1; iy++) pushToCell(this.polygonCells, cellKey(ix, iy), index);
    }
  }

  /** Projected x in metres. */
  x(lng: number): number {
    return (lng - this.proj.lng0) * this.proj.kx;
  }

  /** Projected y in metres. */
  y(lat: number): number {
    return (lat - this.proj.lat0) * this.proj.ky;
  }

  /**
   * Pushes the parameters t in (0, 1) where segment A→B (projected metres)
   * crosses any polygon edge. Parallel overlaps are skipped; the midpoint
   * test in `contains` settles them.
   */
  crossings(ax: number, ay: number, bx: number, by: number, out: number[]): void {
    if (this.size === 0) return;
    this.stamp = (this.stamp + 1) >>> 0 || 1;
    const stamp = this.stamp;
    const ix0 = Math.floor(Math.min(ax, bx) / EDGE_CELL_M);
    const ix1 = Math.floor(Math.max(ax, bx) / EDGE_CELL_M);
    const iy0 = Math.floor(Math.min(ay, by) / EDGE_CELL_M);
    const iy1 = Math.floor(Math.max(ay, by) / EDGE_CELL_M);
    const rx = bx - ax;
    const ry = by - ay;
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iy = iy0; iy <= iy1; iy++) {
        const list = this.edgeCells.get(cellKey(ix, iy));
        if (!list) continue;
        for (const edge of list) {
          if (this.edgeStamp[edge] === stamp) continue;
          this.edgeStamp[edge] = stamp;
          const o = edge * 4;
          const cx = this.edges[o]!;
          const cy = this.edges[o + 1]!;
          const sx = this.edges[o + 2]! - cx;
          const sy = this.edges[o + 3]! - cy;
          const denom = rx * sy - ry * sx;
          if (denom === 0) continue;
          const qx = cx - ax;
          const qy = cy - ay;
          const t = (qx * sy - qy * sx) / denom;
          const u = (qx * ry - qy * rx) / denom;
          if (t > 0 && t < 1 && u >= 0 && u <= 1) out.push(t);
        }
      }
    }
  }

  /**
   * Whether an edge of a polygon big enough for the edge tolerance comes
   * within `tolerance` metres of the projected point.
   */
  nearEdge(px: number, py: number, tolerance: number): boolean {
    return this.anyEdgeNear(px - tolerance, py - tolerance, px + tolerance, py + tolerance, (o) => {
      return pointSegmentDistance2(px, py, this.edges, o) <= tolerance * tolerance;
    });
  }

  /**
   * Whether an edge of a polygon big enough for the edge tolerance comes
   * within `tolerance` metres of the projected segment A→B.
   */
  segmentNearEdge(ax: number, ay: number, bx: number, by: number, tolerance: number): boolean {
    const t2 = tolerance * tolerance;
    return this.anyEdgeNear(
      Math.min(ax, bx) - tolerance,
      Math.min(ay, by) - tolerance,
      Math.max(ax, bx) + tolerance,
      Math.max(ay, by) + tolerance,
      (o) => {
        const e = this.edges;
        if (segmentsIntersect(ax, ay, bx, by, e[o]!, e[o + 1]!, e[o + 2]!, e[o + 3]!)) return true;
        const pts = [ax, ay, bx, by];
        return (
          pointSegmentDistance2(ax, ay, e, o) <= t2 ||
          pointSegmentDistance2(bx, by, e, o) <= t2 ||
          pointSegmentDistance2(e[o]!, e[o + 1]!, pts, 0) <= t2 ||
          pointSegmentDistance2(e[o + 2]!, e[o + 3]!, pts, 0) <= t2
        );
      },
    );
  }

  private anyEdgeNear(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    test: (offset: number) => boolean,
  ): boolean {
    if (this.size === 0) return false;
    for (let ix = Math.floor(minX / EDGE_CELL_M); ix <= Math.floor(maxX / EDGE_CELL_M); ix++) {
      for (let iy = Math.floor(minY / EDGE_CELL_M); iy <= Math.floor(maxY / EDGE_CELL_M); iy++) {
        const list = this.edgeCells.get(cellKey(ix, iy));
        if (!list) continue;
        for (const edge of list) if (this.edgeTolerant[edge] && test(edge * 4)) return true;
      }
    }
    return false;
  }

  /**
   * Whether a position is inside any polygon. A point exactly on an edge can
   * go either way in floating point; `greenShare`'s edge tolerance covers it.
   */
  contains(lng: number, lat: number): boolean {
    if (this.size === 0) return false;
    const px = this.x(lng);
    const py = this.y(lat);
    const list = this.polygonCells.get(
      cellKey(Math.floor(px / POLY_CELL_M), Math.floor(py / POLY_CELL_M)),
    );
    if (!list) return false;
    for (const index of list) {
      const p = this.polygons[index]!;
      if (px < p.minX || px > p.maxX || py < p.minY || py > p.maxY) continue;
      if (booleanPointInPolygon([lng, lat], p.geometry)) return true;
    }
    return false;
  }
}

/** Sample points across the radius in `greenAround` (a grid of about 0.8 x this squared). */
const GREEN_AROUND_STEPS = 16;

/**
 * The share of the ground within `radiusMeters` of `centre` that is inside a
 * green polygon (0-1): points on a square grid, 2 x GREEN_AROUND_STEPS across,
 * tested with `contains` (about 800 points, a millisecond or two). It is how
 * much green a walk from here could reach, not the green of any one loop.
 */
export function greenAround(
  areas: PreparedAreas | readonly AreaInput[],
  centre: { lat: number; lng: number },
  radiusMeters: number,
): number {
  const prepared = areas instanceof PreparedAreas ? areas : new PreparedAreas(areas);
  if (prepared.size === 0 || radiusMeters <= 0) return 0;
  const step = radiusMeters / GREEN_AROUND_STEPS;
  const dLat = step / METRES_PER_DEGREE;
  const dLng = dLat / Math.cos(centre.lat * RAD);
  let inside = 0;
  let total = 0;
  for (let i = -GREEN_AROUND_STEPS; i <= GREEN_AROUND_STEPS; i++) {
    for (let j = -GREEN_AROUND_STEPS; j <= GREEN_AROUND_STEPS; j++) {
      if (i * i + j * j > GREEN_AROUND_STEPS * GREEN_AROUND_STEPS) continue;
      total++;
      if (prepared.contains(centre.lng + j * dLng, centre.lat + i * dLat)) inside++;
    }
  }
  return inside / total;
}

/** Indexes polygons once for repeated `greenShare` calls. */
export function prepareAreas(
  areas: readonly AreaInput[],
  options: PrepareOptions = {},
): PreparedAreas {
  return new PreparedAreas(areas, options);
}

// ---------------------------------------------------------------------------
// Green share

/**
 * Length within this distance of a green polygon's edge counts as green, so a
 * footpath along a park's edge (often mapped just outside it) counts. Only
 * polygons of at least GREEN_EDGE_MIN_AREA_M2 get the tolerance.
 */
export const GREEN_EDGE_TOLERANCE_M = 4;
/** Step for classifying stretches near an edge (m). */
const EDGE_STEP_M = 1;

export interface GreenShareOptions {
  /** Defaults to GREEN_EDGE_TOLERANCE_M; 0 means strictly inside. */
  edgeToleranceMeters?: number;
}

/**
 * The fraction (0–1) of the line's length that lies inside the union of the
 * polygons, or within `edgeToleranceMeters` (default 4 m) of their edges.
 *
 * Each segment is split at every polygon boundary it crosses and each piece
 * is classified by its midpoint, so a line that cuts through a park between
 * two vertices is measured exactly. Pieces outside that pass close to an edge
 * are classified metre by metre against the tolerance.
 */
export function greenShare(
  line: Line,
  areas: PreparedAreas | readonly AreaInput[],
  options: GreenShareOptions = {},
): number {
  if (line.length < 2) return 0;
  const prepared = areas instanceof PreparedAreas ? areas : new PreparedAreas(areas);
  if (prepared.size === 0) return 0;
  const tolerance = options.edgeToleranceMeters ?? GREEN_EDGE_TOLERANCE_M;

  let total = 0;
  let inside = 0;
  const ts: number[] = [];
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const segment = distanceMeters(a, b);
    if (segment === 0) continue;
    total += segment;
    const ax = prepared.x(a[0]);
    const ay = prepared.y(a[1]);
    const bx = prepared.x(b[0]);
    const by = prepared.y(b[1]);

    ts.length = 0;
    ts.push(0, 1);
    prepared.crossings(ax, ay, bx, by, ts);
    if (ts.length > 2) ts.sort((p, q) => p - q);

    for (let k = 0; k + 1 < ts.length; k++) {
      const t0 = ts[k]!;
      const t1 = ts[k + 1]!;
      if (t1 - t0 < 1e-9) continue;
      const tm = (t0 + t1) / 2;
      if (prepared.contains(a[0] + (b[0] - a[0]) * tm, a[1] + (b[1] - a[1]) * tm)) {
        inside += (t1 - t0) * segment;
        continue;
      }
      if (tolerance <= 0) continue;
      const px0 = ax + (bx - ax) * t0;
      const py0 = ay + (by - ay) * t0;
      const px1 = ax + (bx - ax) * t1;
      const py1 = ay + (by - ay) * t1;
      if (!prepared.segmentNearEdge(px0, py0, px1, py1, tolerance)) continue;
      const steps = Math.max(1, Math.ceil(Math.hypot(px1 - px0, py1 - py0) / EDGE_STEP_M));
      for (let s = 0; s < steps; s++) {
        const f = (s + 0.5) / steps;
        if (prepared.nearEdge(px0 + (px1 - px0) * f, py0 + (py1 - py0) * f, tolerance)) {
          inside += ((t1 - t0) * segment) / steps;
        }
      }
    }
  }
  return total > 0 ? Math.min(1, inside / total) : 0;
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
  const d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
  const d3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

// ---------------------------------------------------------------------------
// Resampling (shared by the out-and-back and overlap checks)

interface Samples {
  count: number;
  /** Total projected length in metres. */
  length: number;
  x: Float64Array;
  y: Float64Array;
  /** Along-line distance of each sample from the start (m). */
  s: Float64Array;
  /** Unit direction of travel. */
  ux: Float64Array;
  uy: Float64Array;
  /** Length of line each sample stands for (m). */
  w: Float64Array;
}

function sampleLine(line: Line, proj: Projection, step: number): Samples {
  const px = (p: Position) => (p[0] - proj.lng0) * proj.kx;
  const py = (p: Position) => (p[1] - proj.lat0) * proj.ky;

  let estimate = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    estimate += Math.ceil(Math.hypot(px(b) - px(a), py(b) - py(a)) / step);
  }
  const x = new Float64Array(estimate);
  const y = new Float64Array(estimate);
  const s = new Float64Array(estimate);
  const ux = new Float64Array(estimate);
  const uy = new Float64Array(estimate);
  const w = new Float64Array(estimate);

  let count = 0;
  let along = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const ax = px(a);
    const ay = py(a);
    const dx = px(b) - ax;
    const dy = py(b) - ay;
    const len = Math.hypot(dx, dy);
    if (len === 0) continue;
    const n = Math.ceil(len / step);
    const piece = len / n;
    for (let k = 0; k < n; k++) {
      const f = (k + 0.5) / n;
      x[count] = ax + dx * f;
      y[count] = ay + dy * f;
      s[count] = along + len * f;
      ux[count] = dx / len;
      uy[count] = dy / len;
      w[count] = piece;
      count++;
    }
    along += len;
  }
  return { count, length: along, x, y, s, ux, uy, w };
}

// ---------------------------------------------------------------------------
// Out-and-back

export interface OutAndBackOptions {
  /** How close the return pass must be to the earlier pass (m). */
  radiusMeters?: number;
  /** Resampling step (m). */
  stepMeters?: number;
  /** Two samples closer than this along the line count as adjacent (m), so
   * tight bends and the start/finish join aren't mistaken for retracing. */
  minSeparationMeters?: number;
  /** Max cosine between the two directions of travel; −0.5 means the passes
   * head more than 120° apart. */
  maxDirectionCos?: number;
}

export const OUT_AND_BACK_DEFAULTS: Required<OutAndBackOptions> = {
  // A real retrace runs along the same way (≈ 0 m apart). 10 m leaves room
  // for GPS and geometry noise without catching opposite pavements or the two
  // sides of a narrow strip park (12 m or more apart).
  radiusMeters: 10,
  stepMeters: 5,
  minSeparationMeters: 60,
  maxDirectionCos: -0.5,
};

/** A loop counts as closed when its ends are this close (m). */
const CLOSED_LOOP_M = 30;

/**
 * The share (0–1) of the line's length that runs within ~10 m of an earlier,
 * non-adjacent part of the same line in the opposite direction. Only the
 * later pass counts, so a pure out-and-back scores ≈ 0.5 (the maximum in
 * practice) and a proper loop scores ≈ 0.
 */
export function outAndBackRatio(line: Line, options: OutAndBackOptions = {}): number {
  const opts = { ...OUT_AND_BACK_DEFAULTS, ...options };
  if (line.length < 3) return 0;
  const proj = projectionAt(line[0]!);
  const samples = sampleLine(line, proj, opts.stepMeters);
  if (samples.length === 0) return 0;
  const closed = distanceMeters(line[0]!, line[line.length - 1]!) <= CLOSED_LOOP_M;
  const r2 = opts.radiusMeters * opts.radiusMeters;
  const cell = opts.radiusMeters;
  const grid = new Map<number, number[]>();
  const { x, y, s, ux, uy, w } = samples;

  let retraced = 0;
  for (let i = 0; i < samples.count; i++) {
    const xi = x[i]!;
    const yi = y[i]!;
    const cx = Math.floor(xi / cell);
    const cy = Math.floor(yi / cell);
    let matched = false;
    for (let gx = cx - 1; gx <= cx + 1 && !matched; gx++) {
      for (let gy = cy - 1; gy <= cy + 1 && !matched; gy++) {
        const list = grid.get(cellKey(gx, gy));
        if (!list) continue;
        for (const j of list) {
          const gap = s[i]! - s[j]!;
          const separation = closed ? Math.min(gap, samples.length - gap) : gap;
          if (separation < opts.minSeparationMeters) continue;
          const dx = x[j]! - xi;
          const dy = y[j]! - yi;
          if (dx * dx + dy * dy > r2) continue;
          if (ux[i]! * ux[j]! + uy[i]! * uy[j]! > opts.maxDirectionCos) continue;
          matched = true;
          break;
        }
      }
    }
    if (matched) retraced += w[i]!;
    pushToCell(grid, cellKey(cx, cy), i);
  }
  return Math.min(1, retraced / samples.length);
}

// ---------------------------------------------------------------------------
// Overlap with other lines

export interface NearShareOptions {
  /** Distance within which the line counts as overlapping (m). */
  radiusMeters?: number;
  /** Resampling step (m). */
  stepMeters?: number;
}

export const RECENT_OVERLAP_DEFAULTS: Required<NearShareOptions> = {
  radiusMeters: 20,
  stepMeters: 5,
};

/**
 * The share (0–1) of `line`'s length that lies within `radiusMeters` of any of
 * the `others`, in either direction.
 */
export function nearShare(
  line: Line,
  others: readonly Line[],
  options: NearShareOptions = {},
): number {
  const opts = { ...RECENT_OVERLAP_DEFAULTS, ...options };
  if (line.length < 2 || others.length === 0) return 0;
  const proj = projectionAt(line[0]!);
  const samples = sampleLine(line, proj, opts.stepMeters);
  if (samples.length === 0) return 0;

  // Index the other lines' segments, skipping those far from this line.
  const radius = opts.radiusMeters;
  const r2 = radius * radius;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < samples.count; i++) {
    minX = Math.min(minX, samples.x[i]!);
    maxX = Math.max(maxX, samples.x[i]!);
    minY = Math.min(minY, samples.y[i]!);
    maxY = Math.max(maxY, samples.y[i]!);
  }
  minX -= radius;
  minY -= radius;
  maxX += radius;
  maxY += radius;

  const segs: number[] = [];
  const grid = new Map<number, number[]>();
  for (const other of others) {
    for (let i = 0; i + 1 < other.length; i++) {
      const a = other[i]!;
      const b = other[i + 1]!;
      const ax = (a[0] - proj.lng0) * proj.kx;
      const ay = (a[1] - proj.lat0) * proj.ky;
      const bx = (b[0] - proj.lng0) * proj.kx;
      const by = (b[1] - proj.lat0) * proj.ky;
      if (Math.max(ax, bx) < minX || Math.min(ax, bx) > maxX) continue;
      if (Math.max(ay, by) < minY || Math.min(ay, by) > maxY) continue;
      const seg = segs.length / 4;
      segs.push(ax, ay, bx, by);
      const ix0 = Math.floor(Math.max(minX, Math.min(ax, bx)) / radius);
      const ix1 = Math.floor(Math.min(maxX, Math.max(ax, bx)) / radius);
      const iy0 = Math.floor(Math.max(minY, Math.min(ay, by)) / radius);
      const iy1 = Math.floor(Math.min(maxY, Math.max(ay, by)) / radius);
      for (let ix = ix0; ix <= ix1; ix++) {
        for (let iy = iy0; iy <= iy1; iy++) pushToCell(grid, cellKey(ix, iy), seg);
      }
    }
  }
  if (segs.length === 0) return 0;

  let near = 0;
  for (let i = 0; i < samples.count; i++) {
    const px = samples.x[i]!;
    const py = samples.y[i]!;
    const cx = Math.floor(px / radius);
    const cy = Math.floor(py / radius);
    let matched = false;
    for (let gx = cx - 1; gx <= cx + 1 && !matched; gx++) {
      for (let gy = cy - 1; gy <= cy + 1 && !matched; gy++) {
        const list = grid.get(cellKey(gx, gy));
        if (!list) continue;
        for (const seg of list) {
          if (pointSegmentDistance2(px, py, segs, seg * 4) <= r2) {
            matched = true;
            break;
          }
        }
      }
    }
    if (matched) near += samples.w[i]!;
  }
  return Math.min(1, near / samples.length);
}

function pointSegmentDistance2(px: number, py: number, segs: number[], o: number): number {
  const ax = segs[o]!;
  const ay = segs[o + 1]!;
  const dx = segs[o + 2]! - ax;
  const dy = segs[o + 3]! - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const ex = ax + dx * t - px;
  const ey = ay + dy * t - py;
  return ex * ex + ey * ey;
}

/**
 * The share (0–1) of the line's length within ~20 m of the given recent walks
 * (the caller passes walks from the last 7 days). Feeds the variety penalty.
 */
export function overlapWithRecent(
  line: Line,
  recentTracks: readonly Line[],
  options: NearShareOptions = {},
): number {
  return nearShare(line, recentTracks, options);
}

/**
 * How much two loops share, as the larger of the two one-way shares, so a
 * loop that is mostly contained in another counts as shared.
 */
export function sharedShare(a: Line, b: Line, options: NearShareOptions = {}): number {
  return Math.max(nearShare(a, [b], options), nearShare(b, [a], options));
}
