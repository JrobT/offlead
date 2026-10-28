// Off-lead estimate for a loop (SPEC §8 F3/F4, DESIGN.md §9 "Off-lead badge":
// "Based on park size and distance from roads").
//
// Map data rarely says where dogs may run (13 `dog=unleashed` features in all
// of London), so this is a labelled estimate, not a fact. The loop is sampled
// every few metres; each sample inside green space scores
//
//   size(area of the largest green area it is in) × away(distance to the nearest road)
//
// where both factors run 0–1:
// - size: 0 at 1 ha (a square or a verge), 1 at 20 ha or more (Clapham
//   Common is about 80 ha), on a log scale;
// - away: 0 within 20 m of a road with traffic, 1 from 80 m on, linearly.
//
// - dog park inside (T23): a green area with a dog park in it (a mapped dog
//   park inside the area, or the area is itself a dog park) is somewhere dogs
//   are meant to run, however small it is: its size factor is at least
//   DOG_PARK_SIZE_FACTOR, and a dog park's own ground counts in full (it is
//   fenced, so roads don't matter).
//
// The loop's score is the suitable length (Σ sample length × factor) over a
// full length, capped at 1. The full length is OFF_LEAD_FULL_M (about 500 m,
// or 7 minutes, of open park well away from traffic makes off-lead "likely"),
// but never less than OFF_LEAD_FULL_SHARE of the loop: otherwise every long
// walk with 500 m of park scored the same 1.0 as a long walk entirely in
// Hampstead Heath, and the score could not tell them apart. For loops up to
// about 1.7 km (20–25 minutes) nothing changes.
//
// Confidence is low by design (an estimate never beats walkers' reports) and
// drops further with missing tiles or no road data. Park scores from reports
// (≥ 3) replace the estimate in T16.
import type { Line, Position } from './geo';
import type { AreaInput } from './geometry';
import type { OffLeadScore } from './walk';

/** Below this green area (m²) a sample adds nothing: squares, verges, small gardens. */
export const OFF_LEAD_SMALL_M2 = 10_000;
/** From this green area (m²) on, size no longer limits the estimate. */
export const OFF_LEAD_LARGE_M2 = 200_000;
/** Within this distance of a road (m) a sample adds nothing. */
export const OFF_LEAD_NEAR_ROAD_M = 20;
/** From this distance from a road (m) on, roads no longer limit the estimate. */
export const OFF_LEAD_FAR_ROAD_M = 80;
/** Suitable length (m) that makes the score 1, for a short loop. */
export const OFF_LEAD_FULL_M = 500;
/**
 * Share of a longer loop that has to be suitable for the score to reach 1
 * (the full length is never less than this share of the loop). 0.3 is the
 * first fix for "saturates for big parks"; it wants tuning against the
 * founder's known parks.
 */
export const OFF_LEAD_FULL_SHARE = 0.3;
/** A green area with a dog park in it is at least this big, as far as off-lead goes (0–1). */
export const DOG_PARK_SIZE_FACTOR = 0.6;
/** The most confidence an estimate gets, with every tile and road loaded. */
export const OFF_LEAD_ESTIMATE_CONFIDENCE = 0.4;
/** Below this confidence the badge says "Unknown". */
export const OFF_LEAD_MIN_CONFIDENCE = 0.15;
/** Score from which the badge says "Off-lead likely". */
export const OFF_LEAD_LIKELY = 0.5;

const SAMPLE_STEP_M = 10;
const ROAD_CELL_M = 50;
const RAD = Math.PI / 180;
const METRES_PER_DEGREE = 6_371_008.8 * RAD;

export interface OffLeadContext {
  /** Green areas (Features with `properties.featureId` are summed across tiles). */
  green: readonly AreaInput[];
  /** Roads with traffic (see `TRAFFIC_ROAD_CLASSES`). */
  roads: readonly Line[];
  /**
   * Where dog parks are mapped (pins of type `dog_park`). A green area that
   * holds one counts as "dog park inside". Green features whose
   * `properties.kind` is `dog_park` are dog parks themselves.
   */
  dogParks?: readonly Position[];
  /** Share of the area's tiles that loaded, 0–1 (default 1). */
  coverage?: number;
}

export interface OffLeadMeasure {
  /** Loop length (m) weighted by each sample's suitability. */
  suitableMeters: number;
  /** Largest green area (m²) the loop passes through; 0 if none. */
  largestAreaM2: number;
  /** Loop length (m) inside green space. */
  greenMeters: number;
  /** Loop length (m) inside a dog park's own ground. */
  dogParkMeters: number;
  /** Loop length (m). */
  lengthMeters: number;
}

export type OffLeadVerdict = 'likely' | 'unlikely' | 'unknown';

/** The badge for an off-lead score (F4: "Off-lead likely" / "Unlikely" / "Unknown"). */
export function offLeadVerdict(offLead: OffLeadScore): OffLeadVerdict {
  if (offLead.confidence < OFF_LEAD_MIN_CONFIDENCE) return 'unknown';
  return offLead.score >= OFF_LEAD_LIKELY ? 'likely' : 'unlikely';
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** The suitable length (m) that makes the score 1 for a loop this long. */
export function fullLength(loopMeters: number): number {
  return Math.max(OFF_LEAD_FULL_M, OFF_LEAD_FULL_SHARE * loopMeters);
}

/** 0–1 from green area: 0 at OFF_LEAD_SMALL_M2, 1 at OFF_LEAD_LARGE_M2, log scale. */
export function sizeFactor(areaM2: number): number {
  if (areaM2 <= OFF_LEAD_SMALL_M2) return 0;
  return clamp01(
    Math.log(areaM2 / OFF_LEAD_SMALL_M2) / Math.log(OFF_LEAD_LARGE_M2 / OFF_LEAD_SMALL_M2),
  );
}

/** 0–1 from distance to the nearest road: 0 within 20 m, 1 from 80 m. */
export function awayFactor(roadDistanceM: number): number {
  return clamp01(
    (roadDistanceM - OFF_LEAD_NEAR_ROAD_M) / (OFF_LEAD_FAR_ROAD_M - OFF_LEAD_NEAR_ROAD_M),
  );
}

interface Ring {
  xs: Float64Array;
  ys: Float64Array;
}

interface Part {
  outer: Ring;
  holes: Ring[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** Index into `groupArea`. */
  group: number;
}

/**
 * What ties a green feature's pieces together across tiles: the basemap's
 * numeric `featureId`, or the pipeline's `parkId` ("osm:w123").
 */
function groupKeyOf(area: AreaInput): number | string | undefined {
  if (area.type !== 'Feature') return undefined;
  const p = area.properties as { featureId?: unknown; parkId?: unknown } | null;
  if (typeof p?.featureId === 'number') return p.featureId;
  return typeof p?.parkId === 'string' ? p.parkId : undefined;
}

function isDogParkArea(area: AreaInput): boolean {
  return (
    area.type === 'Feature' && (area.properties as { kind?: unknown } | null)?.kind === 'dog_park'
  );
}

function ringArea(r: Ring): number {
  let s = 0;
  const n = r.xs.length;
  for (let i = 0, j = n - 1; i < n; j = i++) s += r.xs[j]! * r.ys[i]! - r.xs[i]! * r.ys[j]!;
  return Math.abs(s) / 2;
}

function inRing(r: Ring, x: number, y: number): boolean {
  let inside = false;
  const n = r.xs.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = r.xs[i]!;
    const yi = r.ys[i]!;
    const xj = r.xs[j]!;
    const yj = r.ys[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Indexes the green areas and roads once, then estimates any number of loops
 * over the same area.
 */
export class OffLeadEstimator {
  private readonly lng0: number;
  private readonly lat0: number;
  private readonly kx: number;
  private readonly parts: Part[] = [];
  private readonly groupArea: number[] = [];
  /** Per group: it is a dog park, or has one inside. */
  private readonly groupDogPark: boolean[] = [];
  /** Per group: it is itself a dog park. */
  private readonly groupIsDogPark: boolean[] = [];
  private readonly segs: number[] = [];
  private readonly grid = new Map<string, number[]>();
  private readonly coverage: number;
  private readonly hasRoads: boolean;

  constructor(context: OffLeadContext, origin?: Position) {
    const o = origin ?? firstPosition(context);
    this.lng0 = o[0];
    this.lat0 = o[1];
    this.kx = METRES_PER_DEGREE * Math.cos(o[1] * RAD);
    this.coverage = clamp01(context.coverage ?? 1);
    this.hasRoads = context.roads.length > 0;
    this.indexGreen(context.green);
    this.indexDogParks(context.dogParks ?? []);
    this.indexRoads(context.roads);
  }

  private x(p: readonly number[]) {
    return (p[0]! - this.lng0) * this.kx;
  }
  private y(p: readonly number[]) {
    return (p[1]! - this.lat0) * METRES_PER_DEGREE;
  }
  private ring(coords: readonly (readonly number[])[]): Ring {
    return {
      xs: Float64Array.from(coords, (p) => this.x(p)),
      ys: Float64Array.from(coords, (p) => this.y(p)),
    };
  }

  private indexGreen(green: readonly AreaInput[]) {
    const groups = new Map<number | string, number>();
    for (const area of green) {
      const geometry = area.type === 'Feature' ? area.geometry : area;
      if (!geometry) continue;
      const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
      const id = groupKeyOf(area);
      let group: number;
      if (id !== undefined && groups.has(id)) group = groups.get(id)!;
      else {
        group = this.groupArea.length;
        this.groupArea.push(0);
        this.groupDogPark.push(false);
        this.groupIsDogPark.push(false);
        if (id !== undefined) groups.set(id, group);
      }
      if (isDogParkArea(area)) {
        this.groupDogPark[group] = true;
        this.groupIsDogPark[group] = true;
      }
      for (const poly of polys) {
        if (!poly[0] || poly[0].length < 4) continue;
        const outer = this.ring(poly[0]);
        const holes = poly.slice(1).map((r) => this.ring(r));
        this.groupArea[group]! += ringArea(outer) - holes.reduce((s, h) => s + ringArea(h), 0);
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (let i = 0; i < outer.xs.length; i++) {
          minX = Math.min(minX, outer.xs[i]!);
          maxX = Math.max(maxX, outer.xs[i]!);
          minY = Math.min(minY, outer.ys[i]!);
          maxY = Math.max(maxY, outer.ys[i]!);
        }
        this.parts.push({ outer, holes, minX, minY, maxX, maxY, group });
      }
    }
  }

  /** Marks every green area that holds a dog park as "dog park inside". */
  private indexDogParks(dogParks: readonly Position[]) {
    for (const position of dogParks) {
      const x = this.x(position);
      const y = this.y(position);
      for (const part of this.parts) {
        if (x < part.minX || x > part.maxX || y < part.minY || y > part.maxY) continue;
        if (inRing(part.outer, x, y) && !part.holes.some((h) => inRing(h, x, y))) {
          this.groupDogPark[part.group] = true;
        }
      }
    }
  }

  private indexRoads(roads: readonly Line[]) {
    for (const road of roads) {
      for (let i = 0; i + 1 < road.length; i++) {
        const ax = this.x(road[i]!);
        const ay = this.y(road[i]!);
        const bx = this.x(road[i + 1]!);
        const by = this.y(road[i + 1]!);
        const seg = this.segs.length / 4;
        this.segs.push(ax, ay, bx, by);
        const ix0 = Math.floor(Math.min(ax, bx) / ROAD_CELL_M);
        const ix1 = Math.floor(Math.max(ax, bx) / ROAD_CELL_M);
        const iy0 = Math.floor(Math.min(ay, by) / ROAD_CELL_M);
        const iy1 = Math.floor(Math.max(ay, by) / ROAD_CELL_M);
        // Long segments far from any loop would bloat the grid; cap the span.
        if ((ix1 - ix0 + 1) * (iy1 - iy0 + 1) > 400) continue;
        for (let gx = ix0; gx <= ix1; gx++) {
          for (let gy = iy0; gy <= iy1; gy++) {
            const key = `${gx},${gy}`;
            const list = this.grid.get(key);
            if (list) list.push(seg);
            else this.grid.set(key, [seg]);
          }
        }
      }
    }
  }

  /**
   * The largest green area (m²) containing the point (projected), or 0, and
   * what the point has of a dog park: inside a dog park's own ground, or in an
   * area that has a dog park in it (the best of those the point is in).
   */
  private areaAt(x: number, y: number): { area: number; dogPark: 'none' | 'inside' | 'own' } {
    let best = 0;
    let dogPark: 'none' | 'inside' | 'own' = 'none';
    for (const part of this.parts) {
      if (x < part.minX || x > part.maxX || y < part.minY || y > part.maxY) continue;
      // Skip the ring test when this part can improve neither the area nor the dog-park state.
      const area = this.groupArea[part.group]!;
      const own = this.groupIsDogPark[part.group];
      const canImprove =
        area > best ||
        (own && dogPark !== 'own') ||
        (this.groupDogPark[part.group] && dogPark === 'none');
      if (!canImprove) continue;
      if (!(inRing(part.outer, x, y) && !part.holes.some((h) => inRing(h, x, y)))) continue;
      best = Math.max(best, area);
      if (own) dogPark = 'own';
      else if (this.groupDogPark[part.group] && dogPark === 'none') dogPark = 'inside';
    }
    return { area: best, dogPark };
  }

  /** Distance (m) to the nearest road, up to OFF_LEAD_FAR_ROAD_M (beyond that: Infinity). */
  private roadDistance(x: number, y: number): number {
    const reach = Math.ceil(OFF_LEAD_FAR_ROAD_M / ROAD_CELL_M);
    const cx = Math.floor(x / ROAD_CELL_M);
    const cy = Math.floor(y / ROAD_CELL_M);
    let best = Infinity;
    for (let gx = cx - reach; gx <= cx + reach; gx++) {
      for (let gy = cy - reach; gy <= cy + reach; gy++) {
        for (const seg of this.grid.get(`${gx},${gy}`) ?? []) {
          const o = seg * 4;
          const ax = this.segs[o]!;
          const ay = this.segs[o + 1]!;
          const dx = this.segs[o + 2]! - ax;
          const dy = this.segs[o + 3]! - ay;
          const len2 = dx * dx + dy * dy;
          const t = len2 > 0 ? clamp01(((x - ax) * dx + (y - ay) * dy) / len2) : 0;
          best = Math.min(best, Math.hypot(ax + dx * t - x, ay + dy * t - y));
        }
      }
    }
    return best > OFF_LEAD_FAR_ROAD_M ? Infinity : best;
  }

  /** The raw measures behind the score (for logs, the dev page and tests). */
  measure(line: Line): OffLeadMeasure {
    let suitableMeters = 0;
    let greenMeters = 0;
    let largestAreaM2 = 0;
    let dogParkMeters = 0;
    let lengthMeters = 0;
    for (let i = 0; i + 1 < line.length; i++) {
      const ax = this.x(line[i]!);
      const ay = this.y(line[i]!);
      const bx = this.x(line[i + 1]!);
      const by = this.y(line[i + 1]!);
      const len = Math.hypot(bx - ax, by - ay);
      if (len === 0) continue;
      lengthMeters += len;
      const n = Math.max(1, Math.ceil(len / SAMPLE_STEP_M));
      for (let k = 0; k < n; k++) {
        const f = (k + 0.5) / n;
        const x = ax + (bx - ax) * f;
        const y = ay + (by - ay) * f;
        const { area, dogPark } = this.areaAt(x, y);
        if (area <= 0) continue;
        const w = len / n;
        greenMeters += w;
        largestAreaM2 = Math.max(largestAreaM2, area);
        if (dogPark === 'own') {
          // A dog park is fenced and meant for it: size and roads don't matter.
          suitableMeters += w;
          dogParkMeters += w;
          continue;
        }
        const size = Math.max(sizeFactor(area), dogPark === 'inside' ? DOG_PARK_SIZE_FACTOR : 0);
        if (size > 0) suitableMeters += w * size * awayFactor(this.roadDistance(x, y));
      }
    }
    return { suitableMeters, largestAreaM2, greenMeters, dogParkMeters, lengthMeters };
  }

  estimate(line: Line): OffLeadScore {
    const { suitableMeters, lengthMeters } = this.measure(line);
    const confidence = OFF_LEAD_ESTIMATE_CONFIDENCE * this.coverage * (this.hasRoads ? 1 : 0.5);
    return {
      score: Math.round(clamp01(suitableMeters / fullLength(lengthMeters)) * 100) / 100,
      confidence: Math.round(confidence * 100) / 100,
      source: 'estimate',
    };
  }
}

function firstPosition(context: OffLeadContext): Position {
  for (const area of context.green) {
    const g = area.type === 'Feature' ? area.geometry : area;
    const p = g?.type === 'Polygon' ? g.coordinates[0]?.[0] : g?.coordinates[0]?.[0]?.[0];
    if (p) return [p[0]!, p[1]!];
  }
  const r = context.roads[0]?.[0];
  return r ? [r[0], r[1]] : [0, 0];
}

/** One-off estimate. For several loops over one area, build an `OffLeadEstimator` once. */
export function estimateOffLead(line: Line, context: OffLeadContext): OffLeadScore {
  return new OffLeadEstimator(context, line[0]).estimate(line);
}
