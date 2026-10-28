// Loop shape: where a loop comes back onto itself, and what it walks on
// (SPEC §8 F3; founder feedback after Checkpoint A: loops "fold back on the
// same path and cross over themselves" and "choose roads over park paths").
//
// Router-agnostic and pure (no DOM or Node APIs), so the phone can run it.
//
// - loopShape / retracedShare / selfTouches resample the line every ~10 m in
//   a local metric projection. A piece is "retraced" when its midpoint is
//   within ~8 m of any part of the line walked at least 60 m earlier, in any
//   direction, so folds at junctions and crossings at shared vertices count
//   (outAndBackRatio only sees opposite-direction passes). Earlier pieces go
//   into a spatial grid only once they are 60 m behind, so each lookup is a
//   3 × 3 cell scan: linear in the loop's length.
// - The street from your door is walked out and back on most loops. That
//   shared stem at the start and finish is measured on its own; up to
//   STEM_ALLOWANCE_M of it doesn't count as retraced.
// - findSpurs / trimSpurs find dead-end excursions (in and back out the same
//   way, ≤ ~400 m return trip) so they can be cut before measuring and
//   showing a loop.
// - findDetours / trimExcursions also cut a short closed detour (a self-touch
//   enclosing a sub-loop under DETOUR_MAX_M, C8), so a loop keeps the park
//   without the pointless little loop.
// - wayKindShares reads the router's optional per-stretch way kinds.
import type { LoopCandidate, WayKind } from './api';
import type { Line, Position } from './geo';
import { greenShare, PreparedAreas, type AreaInput } from './geometry';

const EARTH_RADIUS_M = 6_371_008.8;
const RAD = Math.PI / 180;
const METRES_PER_DEGREE = EARTH_RADIUS_M * RAD;

// ---------------------------------------------------------------------------
// A line in local metres, with along-line distances

interface Projected {
  /** Equirectangular projection origin and scale. */
  lng0: number;
  lat0: number;
  kx: number;
  ky: number;
  x: Float64Array;
  y: Float64Array;
  /** Along-line distance of each vertex from the start (m). */
  s: Float64Array;
  length: number;
}

function project(line: Line): Projected {
  const origin = line[0] ?? [0, 0];
  const lng0 = origin[0];
  const lat0 = origin[1];
  const kx = METRES_PER_DEGREE * Math.cos(lat0 * RAD);
  const ky = METRES_PER_DEGREE;
  const n = line.length;
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const s = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p = line[i]!;
    x[i] = (p[0] - lng0) * kx;
    y[i] = (p[1] - lat0) * ky;
    if (i > 0) s[i] = s[i - 1]! + Math.hypot(x[i]! - x[i - 1]!, y[i]! - y[i - 1]!);
  }
  return { lng0, lat0, kx, ky, x, y, s, length: n ? s[n - 1]! : 0 };
}

/** Index of the segment containing along-distance `at` (vertex i to i + 1). */
function segmentAt(p: Projected, at: number): number {
  let lo = 0;
  let hi = p.s.length - 2;
  if (hi < 0) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (p.s[mid]! <= at) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The projected point at along-distance `at` (clamped to the line). */
function pointAt(p: Projected, at: number): [number, number] {
  const n = p.s.length;
  if (n === 0) return [0, 0];
  if (at <= 0 || n === 1) return [p.x[0]!, p.y[0]!];
  if (at >= p.length) return [p.x[n - 1]!, p.y[n - 1]!];
  const i = segmentAt(p, at);
  const len = p.s[i + 1]! - p.s[i]!;
  const f = len > 0 ? (at - p.s[i]!) / len : 0;
  return [p.x[i]! + (p.x[i + 1]! - p.x[i]!) * f, p.y[i]! + (p.y[i + 1]! - p.y[i]!) * f];
}

/** Back to [lng, lat]. */
function unproject(p: Projected, x: number, y: number): Position {
  return [p.lng0 + x / p.kx, p.lat0 + y / p.ky];
}

/**
 * The nearest point to (px, py) on the part of the line between along-
 * distances `from` and `to`: its distance and along-distance.
 */
function nearestInRange(
  p: Projected,
  px: number,
  py: number,
  from: number,
  to: number,
): { distance: number; at: number } {
  let best = Infinity;
  let bestAt = from;
  const n = p.s.length;
  if (n < 2 || to < from) return { distance: best, at: bestAt };
  for (let i = segmentAt(p, Math.max(0, from)); i + 1 < n && p.s[i]! <= to; i++) {
    const s0 = p.s[i]!;
    const len = p.s[i + 1]! - s0;
    const ax = p.x[i]!;
    const ay = p.y[i]!;
    const dx = p.x[i + 1]! - ax;
    const dy = p.y[i + 1]! - ay;
    // Clip the segment's parameter range to [from, to].
    const t0 = len > 0 ? Math.max(0, (from - s0) / len) : 0;
    const t1 = len > 0 ? Math.min(1, (to - s0) / len) : 0;
    if (t1 < t0) continue;
    let t = len > 0 ? ((px - ax) * dx + (py - ay) * dy) / (len * len) : 0;
    t = Math.max(t0, Math.min(t1, t));
    const d = Math.hypot(ax + dx * t - px, ay + dy * t - py);
    if (d < best) {
      best = d;
      bestAt = s0 + len * t;
    }
  }
  return { distance: best, at: bestAt };
}

// Grid cells packed into one safe integer (±1M cells each way).
const CELL_OFFSET = 1 << 20;
const CELL_SPAN = 1 << 21;
function cellKey(ix: number, iy: number): number {
  return (ix + CELL_OFFSET) * CELL_SPAN + (iy + CELL_OFFSET);
}

/** Pieces of ≤ `step` metres: boundaries (n + 1 points) with along-distances. */
interface Pieces {
  count: number;
  /** Boundary points; piece k runs from point k to point k + 1. */
  x: Float64Array;
  y: Float64Array;
  s: Float64Array;
}

function cutPieces(p: Projected, step: number): Pieces {
  let count = 0;
  for (let i = 0; i + 1 < p.s.length; i++) {
    const len = p.s[i + 1]! - p.s[i]!;
    if (len > 0) count += Math.ceil(len / step);
  }
  const x = new Float64Array(count + 1);
  const y = new Float64Array(count + 1);
  const s = new Float64Array(count + 1);
  let k = 0;
  if (p.s.length) {
    x[0] = p.x[0]!;
    y[0] = p.y[0]!;
  }
  for (let i = 0; i + 1 < p.s.length; i++) {
    const len = p.s[i + 1]! - p.s[i]!;
    if (len <= 0) continue;
    const n = Math.ceil(len / step);
    for (let j = 1; j <= n; j++) {
      const f = j / n;
      k++;
      x[k] = p.x[i]! + (p.x[i + 1]! - p.x[i]!) * f;
      y[k] = p.y[i]! + (p.y[i + 1]! - p.y[i]!) * f;
      s[k] = p.s[i]! + len * f;
    }
  }
  return { count, x, y, s };
}

/** Squared distance from (px, py) to piece k. */
function pieceDistance2(pc: Pieces, k: number, px: number, py: number): number {
  const ax = pc.x[k]!;
  const ay = pc.y[k]!;
  const dx = pc.x[k + 1]! - ax;
  const dy = pc.y[k + 1]! - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const ex = ax + dx * t - px;
  const ey = ay + dy * t - py;
  return ex * ex + ey * ey;
}

/** A grid of pieces with cells at least as big as the search radius. */
class PieceGrid {
  private readonly cells = new Map<number, number[]>();
  constructor(
    private readonly pieces: Pieces,
    private readonly cell: number,
  ) {}

  add(k: number) {
    const { x, y } = this.pieces;
    const ix0 = Math.floor(Math.min(x[k]!, x[k + 1]!) / this.cell);
    const ix1 = Math.floor(Math.max(x[k]!, x[k + 1]!) / this.cell);
    const iy0 = Math.floor(Math.min(y[k]!, y[k + 1]!) / this.cell);
    const iy1 = Math.floor(Math.max(y[k]!, y[k + 1]!) / this.cell);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iy = iy0; iy <= iy1; iy++) {
        const key = cellKey(ix, iy);
        const list = this.cells.get(key);
        if (list) list.push(k);
        else this.cells.set(key, [k]);
      }
    }
  }

  /** Whether any added piece passing `accept` lies within `radius` of the point. */
  any(px: number, py: number, radius: number, accept?: (k: number) => boolean): boolean {
    const r2 = radius * radius;
    const cx = Math.floor(px / this.cell);
    const cy = Math.floor(py / this.cell);
    for (let gx = cx - 1; gx <= cx + 1; gx++) {
      for (let gy = cy - 1; gy <= cy + 1; gy++) {
        const list = this.cells.get(cellKey(gx, gy));
        if (!list) continue;
        for (const k of list) {
          if (accept && !accept(k)) continue;
          if (pieceDistance2(this.pieces, k, px, py) <= r2) return true;
        }
      }
    }
    return false;
  }

  /** The nearest added piece within `radius` of the point, or -1, and its distance. */
  nearest(px: number, py: number, radius: number): { k: number; distance: number } {
    let best2 = radius * radius;
    let best = -1;
    const cx = Math.floor(px / this.cell);
    const cy = Math.floor(py / this.cell);
    for (let gx = cx - 1; gx <= cx + 1; gx++) {
      for (let gy = cy - 1; gy <= cy + 1; gy++) {
        const list = this.cells.get(cellKey(gx, gy));
        if (!list) continue;
        for (const k of list) {
          const d2 = pieceDistance2(this.pieces, k, px, py);
          if (d2 <= best2) {
            best2 = d2;
            best = k;
          }
        }
      }
    }
    return { k: best, distance: best < 0 ? Infinity : Math.sqrt(best2) };
  }
}

// ---------------------------------------------------------------------------
// Retrace, stem and self-touches

export interface LoopShapeOptions {
  /** How close a later pass must come to an earlier one (m). */
  radiusMeters?: number;
  /** Resampling step (m). */
  stepMeters?: number;
  /** Only parts walked at least this far earlier along the line count (m),
   * so bends and the tip of a hairpin aren't mistaken for a return. */
  minGapMeters?: number;
  /** Up to this much of the shared stem doesn't count as retraced (m). */
  stemAllowanceMeters?: number;
  /** Touches in the first or last stretch this long (or the stem, if longer)
   * are the start and finish, not the loop crossing itself (m). */
  homeZoneMeters?: number;
  /** Returns closer than this along the line are one place (m). */
  touchMergeMeters?: number;
  /**
   * Hysteresis for self-touches (m): a touch starts within `radiusMeters` and
   * only ends beyond `radiusMeters` + this, so a pass running ~8 m from an
   * earlier one with a little jitter is one touch, not dozens.
   */
  touchReleaseMeters?: number;
}

/** Up to this much of the street from your door, out and back, is free. */
export const STEM_ALLOWANCE_M = 120;

export const LOOP_SHAPE_DEFAULTS: Required<LoopShapeOptions> = {
  // A retrace runs along the same way (≈ 0 m apart). 8 m allows for geometry
  // noise and both sides of a narrow path, not opposite pavements of a street
  // (≥ 12 m) or a parallel path across a verge.
  radiusMeters: 8,
  stepMeters: 10,
  minGapMeters: 60,
  stemAllowanceMeters: STEM_ALLOWANCE_M,
  homeZoneMeters: STEM_ALLOWANCE_M,
  touchMergeMeters: 20,
  touchReleaseMeters: 4,
};

export interface SelfTouch {
  /** Where the later pass comes back ([lng, lat], the middle of the stretch). */
  at: Position;
  /** Along-line position of the later pass (m from the start). */
  fromMeters: number;
  toMeters: number;
  /**
   * Where the earlier pass was, as along-line positions (m): the first and the
   * last piece of the stretch the later pass matched. For a crossing they are
   * about equal; they run the same way as `fromMeters`..`toMeters` when the
   * later pass follows the earlier one, and the other way for a fold.
   */
  earlierFromMeters: number;
  earlierToMeters: number;
}

export interface LoopShape {
  /** Length of the line in metres (local projection). */
  lengthMeters: number;
  /**
   * Share (0–1) of the length within ~8 m of a part walked ≥ 60 m earlier, in
   * any direction, not counting up to STEM_ALLOWANCE_M of the shared stem.
   * Only the later pass counts, so a pure out-and-back is ≈ 0.5 less the
   * allowance.
   */
  retracedShare: number;
  /** Length of the shared stem: how far the finish retraces the start (m). */
  stemMeters: number;
  /** Separate places the loop comes back onto itself, outside the home zone. */
  selfTouches: number;
  touches: SelfTouch[];
}

/**
 * Retraced share, stem and self-touches in one pass (see LoopShape). Linear in
 * the line's length: earlier pieces are indexed in a grid once they're far
 * enough behind to count.
 */
export function loopShape(line: Line, options: LoopShapeOptions = {}): LoopShape {
  const opts = { ...LOOP_SHAPE_DEFAULTS, ...options };
  const empty: LoopShape = {
    lengthMeters: 0,
    retracedShare: 0,
    stemMeters: 0,
    selfTouches: 0,
    touches: [],
  };
  if (line.length < 2) return empty;
  const p = project(line);
  const L = p.length;
  if (L === 0) return empty;
  const pc = cutPieces(p, opts.stepMeters);
  const r = opts.radiusMeters;
  const release = r + opts.touchReleaseMeters;
  const cell = Math.max(release, opts.stepMeters);
  const mid = (k: number): [number, number] => [
    (pc.x[k]! + pc.x[k + 1]!) / 2,
    (pc.y[k]! + pc.y[k + 1]!) / 2,
  ];
  const midS = (k: number) => (pc.s[k]! + pc.s[k + 1]!) / 2;

  // 1. For each piece, the nearest piece ≥ minGap earlier (within the release
  // radius): how far it is and where it was walked. Within r is retraced.
  const distance = new Float64Array(pc.count).fill(Infinity);
  const partnerAt = new Float64Array(pc.count);
  const grid = new PieceGrid(pc, cell);
  let added = 0;
  for (let k = 0; k < pc.count; k++) {
    const sk = midS(k);
    while (added < k && pc.s[added + 1]! <= sk - opts.minGapMeters) grid.add(added++);
    const [mx, my] = mid(k);
    const near = grid.nearest(mx, my, release);
    if (near.k >= 0) {
      distance[k] = near.distance;
      partnerAt[k] = midS(near.k);
    }
  }
  const matched = (k: number) => distance[k]! <= r;

  // 2. The stem: walking back from the finish, how far each piece lies on the
  // corresponding stretch of the start (within the first half of the line).
  const startGrid = new PieceGrid(pc, cell);
  for (let k = 0; k < pc.count && pc.s[k]! < L / 2; k++) startGrid.add(k);
  const slack = 2 * r + opts.stepMeters;
  let stemMeters = 0;
  for (let k = pc.count - 1; k >= 0; k--) {
    const sk = (pc.s[k]! + pc.s[k + 1]!) / 2;
    if (sk < L / 2) break;
    const remaining = L - sk;
    const [mx, my] = mid(k);
    if (!startGrid.any(mx, my, r, (j) => pc.s[j]! <= remaining + slack)) break;
    stemMeters = L - pc.s[k]!;
  }

  // 3. Retraced length, less the stem allowance at the finish.
  const freeFrom = L - Math.min(stemMeters, opts.stemAllowanceMeters);
  let retraced = 0;
  for (let k = 0; k < pc.count; k++) {
    if (!matched(k)) continue;
    const s0 = pc.s[k]!;
    const s1 = pc.s[k + 1]!;
    retraced += Math.max(0, Math.min(s1, freeFrom) - s0);
  }

  // 4. Touches. A run starts at a piece within r and carries on through
  // pieces within r + release (hysteresis); gaps under touchMerge join.
  interface Run {
    from: number;
    to: number;
    /** Where on the earlier pass the run's first and last pieces matched. */
    partnerFrom: number;
    partnerTo: number;
  }
  const runs: Run[] = [];
  let run: Run | null = null;
  for (let k = 0; k < pc.count; k++) {
    const open = run !== null && pc.s[k]! - run.to <= opts.touchMergeMeters;
    if (!(open ? distance[k]! <= release : matched(k))) continue;
    if (open) {
      run!.to = pc.s[k + 1]!;
      run!.partnerTo = partnerAt[k]!;
    } else {
      run = {
        from: pc.s[k]!,
        to: pc.s[k + 1]!,
        partnerFrom: partnerAt[k]!,
        partnerTo: partnerAt[k]!,
      };
      runs.push(run);
    }
  }
  // Runs that pick up where the last one left off along the earlier pass are
  // one place: the later pass ran alongside and briefly drifted out of range.
  // Two crossings of the same street aren't: the walk between them is much
  // longer than the stretch of street between them, or goes away from it.
  const nearby = 2 * release;
  const alongside = (a: Run, b: Run) => {
    const laterGap = b.from - a.to;
    const earlierGap = Math.abs(b.partnerFrom - a.partnerTo);
    if (earlierGap > laterGap + nearby || laterGap > 1.25 * earlierGap + nearby) return false;
    const lo = Math.min(a.partnerTo, b.partnerFrom) - nearby;
    const hi = Math.max(a.partnerTo, b.partnerFrom) + nearby;
    for (let at = a.to; at < b.from; at += opts.stepMeters) {
      const [qx, qy] = pointAt(p, at);
      if (nearestInRange(p, qx, qy, lo, hi).distance > nearby) return false;
    }
    return true;
  };
  const merged: Run[] = [];
  for (const next of runs) {
    const last = merged[merged.length - 1];
    if (last && alongside(last, next)) {
      last.to = next.to;
      last.partnerTo = next.partnerTo;
      continue;
    }
    merged.push({ ...next });
  }
  // Outside the home zone at either end.
  const zone = Math.max(opts.homeZoneMeters, stemMeters);
  const touches: SelfTouch[] = [];
  for (const { from, to, partnerFrom, partnerTo } of merged) {
    if (to <= zone || from >= L - zone) continue;
    const [mx, my] = pointAt(p, (from + to) / 2);
    touches.push({
      at: unproject(p, mx, my),
      fromMeters: from,
      toMeters: to,
      earlierFromMeters: partnerFrom,
      earlierToMeters: partnerTo,
    });
  }

  return {
    lengthMeters: L,
    retracedShare: Math.min(1, retraced / L),
    stemMeters,
    selfTouches: touches.length,
    touches,
  };
}

/**
 * The share (0–1) of the line's length within ~8 m of any part walked at
 * least 60 m earlier, in any direction (folds, crossings at junctions and
 * shared vertices, out-and-back), not counting up to 120 m of the shared stem
 * from the door. `loopShape` also reports the stem length.
 */
export function retracedShare(line: Line, options: LoopShapeOptions = {}): number {
  return loopShape(line, options).retracedShare;
}

/**
 * The number of separate places the loop comes back onto itself (crossings
 * or folds, shared vertices included), outside the start and finish zone.
 */
export function selfTouches(line: Line, options: LoopShapeOptions = {}): number {
  return loopShape(line, options).selfTouches;
}

// ---------------------------------------------------------------------------
// Spurs

export interface SpurOptions {
  /** Longest dead-end excursion to treat as a spur, in and back out (m). */
  maxReturnTripMeters?: number;
  /** Shortest one: anything shallower is geometry noise (m, one way). */
  minDepthMeters?: number;
  /** How close the way back must stay to the way in (m). */
  radiusMeters?: number;
  /** Expansion step (m). */
  stepMeters?: number;
}

/**
 * Longest dead end cut as a spur, in and back out (m). The founder strongly
 * objects to stubs, so this is generous: 300 m up a cul-de-sac and back is
 * still cut. Longer dead ends stay on the loop and are charged as retrace.
 */
export const SPUR_MAX_RETURN_M = 600;

export const SPUR_DEFAULTS: Required<SpurOptions> = {
  maxReturnTripMeters: SPUR_MAX_RETURN_M,
  // A 15 m stub is ~4 px on the map at street zoom. Shallower reversals are
  // geometry noise or a sharp V where two paths meet, which shouldn't be cut.
  minDepthMeters: 15,
  // 14 m, not 8: "down the street and back on the opposite pavement" is a
  // tail about 13 m wide (kerb to kerb), and is the most common stub in real
  // routes. Two genuinely different paths are 20 m or more apart, so they
  // are still left alone.
  radiusMeters: 14,
  stepMeters: 2,
};

export interface Spur {
  /** The turning point ([lng, lat]). */
  tip: Position;
  /** Where the spur is cut: the way in and the way out (≈ the junction). */
  entry: Position;
  exit: Position;
  /** Along-line positions of the cut on the line it was found on (m). */
  fromMeters: number;
  toMeters: number;
  /** Length removed by cutting it out, net of the short join (m). */
  lengthMeters: number;
}

/** A heading change sharper than this (cosine) can be the tip of a spur.
 * −0.7 ≈ a 135° turn. */
const TIP_COS = -0.7;
/** Headings at a vertex are taken over this much line either side (m). */
const TIP_LOOK_M = 10;
/**
 * Turning circles and loops at the end of a cul-de-sac have no sharp vertex:
 * the heading reverses over the length of the circle. So the line is also
 * scanned every TURN_STEP_M with headings taken over TURN_LOOK_M either side.
 */
const TURN_LOOK_M = 30;
const TURN_STEP_M = 5;
/**
 * Around such a turn the two legs are a circle's width apart, so they only
 * have to start matching this far from the tip (m): half the circumference
 * of a turning circle up to ~11 m in radius.
 */
const TURN_GRACE_M = 35;

/** Cosine of the heading change at along-distance t, over `look` m either side. */
function headingCos(p: Projected, t: number, look: number): number {
  const [bx, by] = pointAt(p, t - look);
  const [tx, ty] = pointAt(p, t);
  const [ax, ay] = pointAt(p, t + look);
  const inX = tx - bx;
  const inY = ty - by;
  const outX = ax - tx;
  const outY = ay - ty;
  const norm = Math.hypot(inX, inY) * Math.hypot(outX, outY);
  return norm === 0 ? 1 : (inX * outX + inY * outY) / norm;
}

/**
 * Dead-end excursions: the line goes in and comes back out the same way
 * (within ~14 m, which takes in the opposite pavement of a street), for a
 * return trip of at most SPUR_MAX_RETURN_M (600 m),
 * including those that end in a turning circle. A spur that runs back to the
 * very start or end of the line is cut there; an out-and-back that is the
 * whole walk isn't a spur. Returned in order along the line, without
 * overlaps. Of nested spurs only the innermost is found; `trimSpurs` finds
 * the outer one once that is cut.
 */
export function findSpurs(line: Line, options: SpurOptions = {}): Spur[] {
  const opts = { ...SPUR_DEFAULTS, ...options };
  if (line.length < 3) return [];
  const p = project(line);
  const L = p.length;
  if (L === 0) return [];
  const r = opts.radiusMeters;
  const step = opts.stepMeters;
  const maxLeg = opts.maxReturnTripMeters + 2 * r;

  // Tips: sharp vertices, then turns spread along the line (turning
  // circles), away from any sharp vertex.
  const tips: { t: number; tip: Position; grace: number }[] = [];
  let lastTip = -Infinity;
  for (let i = 1; i + 1 < line.length; i++) {
    const t = p.s[i]!;
    if (t - lastTip < 1 || t <= 0 || t >= L) continue;
    if (headingCos(p, t, TIP_LOOK_M) > TIP_COS) continue;
    lastTip = t;
    tips.push({ t, tip: line[i]!, grace: 0 });
  }
  const sharp = tips.map((tip) => tip.t);
  let previous = { t: -Infinity, cos: 1 };
  let current = { t: 0, cos: headingCos(p, 0, TURN_LOOK_M) };
  for (let t = TURN_STEP_M; t <= L + TURN_STEP_M; t += TURN_STEP_M) {
    const next = { t, cos: t <= L ? headingCos(p, t, TURN_LOOK_M) : 1 };
    // A local minimum of the heading cosine: the middle of the turn.
    if (
      current.cos <= TIP_COS &&
      current.cos <= previous.cos &&
      current.cos < next.cos &&
      current.t > 0 &&
      current.t < L &&
      sharp.every((s) => Math.abs(s - current.t) > TURN_LOOK_M)
    ) {
      const [x, y] = pointAt(p, current.t);
      tips.push({ t: current.t, tip: unproject(p, x, y), grace: TURN_GRACE_M });
    }
    previous = current;
    current = next;
  }

  const found: Spur[] = [];
  for (const { t, tip, grace } of tips) {
    // Expand each leg away from the tip while it stays within r of the other.
    const legIn = expandLeg(p, t, -1, maxLeg, step, r, grace);
    const legOut = expandLeg(p, t, 1, maxLeg, step, r, grace);
    if (legIn.end === 'running' || legOut.end === 'running') continue; // not a dead end
    if (legIn.end === 'line' && legOut.end === 'line') continue; // the whole walk
    const depthIn = legIn.depth;
    const depthOut = legOut.depth;
    // Round a turn, the legs must match again beyond it.
    if (grace > 0 && (depthIn <= grace || depthOut <= grace)) continue;
    const reachedStart = legIn.end === 'line';
    const reachedEnd = legOut.end === 'line';

    // Cut at the junction. Matching runs ~r past the point where the legs
    // part, so back off by r, then pair the cut on one leg with the nearest
    // point on the other so the join is as short as possible.
    let from: number;
    let to: number;
    if (reachedStart) {
      from = 0;
      const [qx, qy] = pointAt(p, 0);
      to = nearestInRange(p, qx, qy, t, t + depthOut).at;
    } else if (reachedEnd) {
      to = L;
      const [qx, qy] = pointAt(p, L);
      from = nearestInRange(p, qx, qy, t - depthIn, t).at;
    } else {
      to = t + Math.max(0, depthOut - r);
      const [qx, qy] = pointAt(p, to);
      from = nearestInRange(p, qx, qy, t - depthIn, t).at;
    }
    if (to - from > opts.maxReturnTripMeters + 2 * r) continue;
    // Shallow reversals are geometry noise or a sharp V at a junction.
    if (t - from < opts.minDepthMeters || to - t < opts.minDepthMeters) continue;
    const [fx, fy] = pointAt(p, from);
    const [ex, ey] = pointAt(p, to);
    const join = Math.hypot(ex - fx, ey - fy);
    // The legs must meet where the spur is cut. They don't when one leg has a
    // branch of its own; the next round cuts that branch first.
    if (join > 2 * r) continue;
    const lengthMeters = to - from - join;
    found.push({
      tip,
      entry: unproject(p, fx, fy),
      exit: unproject(p, ex, ey),
      fromMeters: from,
      toMeters: to,
      lengthMeters,
    });
  }

  // Keep the longest of any overlapping spurs.
  found.sort((a, b) => b.lengthMeters - a.lengthMeters);
  const kept: Spur[] = [];
  for (const spur of found) {
    if (kept.every((k) => spur.toMeters <= k.fromMeters || spur.fromMeters >= k.toMeters)) {
      kept.push(spur);
    }
  }
  return kept.sort((a, b) => a.fromMeters - b.fromMeters);
}

/**
 * Walks one leg of a possible spur away from the tip at `t` (direction −1:
 * back towards the start; +1: on towards the end) while each point stays
 * within `r` of the other leg (anything up to `maxLeg` the other side of the
 * tip, so a branch on one leg doesn't throw the legs out of step). Within
 * `grace` of the tip the legs may be apart (round a turning circle). Ends
 * when the legs part ('diverged', with the last matching depth), at the
 * line's own start or end ('line'), or not within `maxLeg` ('running').
 */
function expandLeg(
  p: Projected,
  t: number,
  direction: -1 | 1,
  maxLeg: number,
  step: number,
  r: number,
  grace: number,
): { depth: number; end: 'diverged' | 'line' | 'running' } {
  const L = p.length;
  const [from, to] = direction < 0 ? [t, Math.min(L, t + maxLeg)] : [Math.max(0, t - maxLeg), t];
  let depth = 0;
  for (let x = step; x <= maxLeg + step; x += step) {
    const edge = direction < 0 ? t - x <= 0 : t + x >= L;
    const at = edge ? (direction < 0 ? 0 : L) : t + direction * x;
    const [qx, qy] = pointAt(p, at);
    if (nearestInRange(p, qx, qy, from, to).distance > r) {
      if (x <= grace && !edge) continue;
      return { depth, end: 'diverged' };
    }
    if (edge) return { depth: Math.abs(at - t), end: 'line' };
    depth = x;
    if (depth > maxLeg) break;
  }
  return { depth, end: 'running' };
}

export interface TrimmedLine {
  line: Line;
  /** Length removed, net of the joins (m, local projection). */
  trimmedMeters: number;
  spurs: Spur[];
  /**
   * For each vertex of the trimmed line, where it came from in the input as a
   * fractional vertex index (3.25 = a quarter of the way from vertex 3 to 4).
   * Used to carry per-vertex data such as way kinds across.
   */
  sourceIndex: number[];
}

/** How many times to look again for spurs uncovered by cutting one. */
const SPUR_ROUNDS = 4;

/**
 * Chains two cuts' source maps: `source` maps the current line's vertices to
 * the original's, `cut` maps the next line's vertices to the current line's.
 */
function composeSource(source: readonly number[], cut: readonly number[]): number[] {
  return cut.map((u) => {
    const k = Math.floor(u);
    const f = u - k;
    const a = source[k]!;
    const b = source[Math.min(k + 1, source.length - 1)]!;
    // Interpolate within one source segment; a join between two cuts keeps
    // the index where it leaves.
    return f > 0 && b - a <= 1 ? a + (b - a) * f : a;
  });
}

/**
 * The line with its dead-end spurs cut out (see findSpurs), so a loop is
 * never shown with a stub, plus the length removed. Repeats a few times so a
 * spur branching off a spur goes too.
 */
export function trimSpurs(line: Line, options: SpurOptions = {}): TrimmedLine {
  let current: Line = line;
  let source = line.map((_, i) => i);
  let trimmedMeters = 0;
  const spurs: Spur[] = [];
  for (let round = 0; round < SPUR_ROUNDS; round++) {
    const found = findSpurs(current, options);
    if (found.length === 0) break;
    const before = project(current);
    const cut = cutLine(current, before, found);
    const after = project(cut.line);
    trimmedMeters += before.length - after.length;
    spurs.push(...found);
    source = composeSource(source, cut.sourceIndex);
    current = cut.line;
  }
  return { line: current, trimmedMeters, spurs, sourceIndex: source };
}

// ---------------------------------------------------------------------------
// Small closed detours (C8)

/**
 * Longest closed detour cut from a loop (m): a self-touch that encloses a
 * sub-loop up to this long. The founder's "blue" loop went through the park
 * and then round a pointless little loop; longer sub-loops are real
 * figure-of-eight lobes and stay (the self-touch penalty charges for them).
 */
export const DETOUR_MAX_M = 200;

export interface DetourOptions {
  /** Longest sub-loop to cut (m); 0 turns detour cutting off. */
  maxDetourMeters?: number;
  /**
   * Longest cut when the way into the sub-loop is walked back out the same way
   * (a stem and a small loop at its end, a "lollipop"): the stem in and out,
   * plus the loop (m). Default SPUR_MAX_RETURN_M, as for any dead end.
   */
  maxLollipopMeters?: number;
  /** How the self-touches are found. */
  shape?: LoopShapeOptions;
}

/** A closed sub-loop: the loop passes the same place at `fromMeters` and again at `toMeters`. */
export interface Detour {
  /** The point of the cut-out stretch furthest from where it is cut ([lng, lat]). */
  tip: Position;
  /** Where the detour is cut: the first and the last pass (≈ the same place). */
  entry: Position;
  exit: Position;
  /** Along-line positions of the cut on the line it was found on (m). */
  fromMeters: number;
  toMeters: number;
  /** Length removed by cutting it out, net of the short join (m). */
  lengthMeters: number;
  /** How the loop meets itself: crossing the way it came, or walking its stem back. */
  kind: 'crossing' | 'lollipop';
}

/**
 * A dead end whose loop is shorter than this (m) is a plain spur or a turning
 * circle, which `findSpurs` cuts, not a lollipop. The measure floors at the
 * shape metrics' 60 m minimum gap (a plain dead end reads ~65 m), so a real
 * loop has to be clearly longer.
 */
const MIN_LOLLIPOP_LOOP_M = 80;
/** How far either side of a touch's earlier pass the cut is looked for (m). */
const DETOUR_SEARCH_M = 20;
/** Step of the search for the cut (m). */
const DETOUR_STEP_M = 2;

/**
 * Short closed detours: places where the loop comes back onto itself and the
 * stretch between the two passes is a little loop of its own. Two kinds:
 *
 * - **crossing** (or a rejoin that carries on the same way): the second pass
 *   comes back across, or onto, the first and leaves the same way as the
 *   first did, after at most `maxDetourMeters` (200 m) of line, plus the
 *   `DETOUR_SEARCH_M` (20 m) either side that the cut points are searched
 *   over: a loop part is accepted up to `maxDetourMeters + 2 * DETOUR_SEARCH_M`
 *   (240 m). Cut at the closest pair of points across the two passes, so a
 *   crossing is cut at the crossing;
 * - **lollipop**: the second pass walks the first back (a fold, the stem of a
 *   dead end) and the loop at the end of the stem is at most
 *   `maxDetourMeters` round (the same 240 m with the search margin): a
 *   little loop on a short stem. Both the stem and
 *   the loop are cut, back to where the stem leaves the route, up to
 *   `maxLollipopMeters`. (A dead end with no loop is a spur: `findSpurs`.)
 *
 * Returned in order along the line, without overlaps; of overlapping
 * detours the longer one is kept.
 */
export function findDetours(line: Line, options: DetourOptions = {}): Detour[] {
  const max = options.maxDetourMeters ?? DETOUR_MAX_M;
  const maxLollipop = options.maxLollipopMeters ?? SPUR_MAX_RETURN_M;
  if (max <= 0 || line.length < 3) return [];
  const { touches } = loopShape(line, options.shape);
  if (touches.length === 0) return [];
  const p = project(line);
  const L = p.length;
  // The two passes must really meet: a touch is within the retrace radius.
  const joinMax = (options.shape?.radiusMeters ?? LOOP_SHAPE_DEFAULTS.radiusMeters) * 2;
  const found: Detour[] = [];
  for (const touch of touches) {
    const lollipop = touch.earlierToMeters < touch.earlierFromMeters - DETOUR_STEP_M;
    // The loop part: the line from the first pass of the place the two passes
    // meet to the second (for a lollipop, from the far end of the stem).
    const loopLength = touch.fromMeters - touch.earlierFromMeters;
    if (loopLength > max + 2 * DETOUR_SEARCH_M) continue;
    if (lollipop && loopLength < MIN_LOLLIPOP_LOOP_M) continue;
    // Cut from where the earlier pass meets the route to where the later one leaves it.
    const aCentre = lollipop ? touch.earlierToMeters : touch.earlierFromMeters;
    const bFrom = lollipop ? touch.toMeters : touch.fromMeters;
    const bTo = touch.toMeters;
    let best = { d: Infinity, a: aCentre, b: bFrom };
    for (
      let a = Math.max(0, aCentre - DETOUR_SEARCH_M);
      a <= aCentre + DETOUR_SEARCH_M;
      a += DETOUR_STEP_M
    ) {
      const [ax, ay] = pointAt(p, a);
      const limit = Math.min(L, bTo + DETOUR_SEARCH_M);
      for (let b = Math.max(a, bFrom - DETOUR_SEARCH_M); b <= limit; b += DETOUR_STEP_M) {
        const [bx, by] = pointAt(p, b);
        const d = Math.hypot(bx - ax, by - ay);
        // Ties: along a stem walked in and out every pair of points matches, so
        // a lollipop takes the longest cut (no stub of stem left); a crossing, or
        // a stretch shared the same way, the shortest.
        const longer = (b - a - (best.b - best.a)) * (lollipop ? -1 : 1) < 0;
        if (d < best.d - 0.5 || (d < best.d + 0.5 && longer)) {
          best = { d, a, b };
        }
      }
    }
    const { a: from, b: to } = best;
    if (best.d > joinMax || to <= from) continue;
    if (to - from > (lollipop ? maxLollipop : max)) continue;
    const [fx, fy] = pointAt(p, from);
    const [ex, ey] = pointAt(p, to);
    // The cut-out stretch's point furthest from the cut.
    let tipAt = from;
    let tipD = -1;
    for (let t = from; t <= to; t += DETOUR_STEP_M) {
      const [tx, ty] = pointAt(p, t);
      const d = Math.hypot(tx - fx, ty - fy);
      if (d > tipD) {
        tipD = d;
        tipAt = t;
      }
    }
    const [tx, ty] = pointAt(p, tipAt);
    found.push({
      tip: unproject(p, tx, ty),
      entry: unproject(p, fx, fy),
      exit: unproject(p, ex, ey),
      fromMeters: from,
      toMeters: to,
      lengthMeters: to - from - best.d,
      kind: lollipop ? 'lollipop' : 'crossing',
    });
  }
  // Keep the longest of any overlapping detours.
  found.sort((a, b) => b.lengthMeters - a.lengthMeters);
  const kept: Detour[] = [];
  for (const detour of found) {
    if (kept.every((k) => detour.toMeters <= k.fromMeters || detour.fromMeters >= k.toMeters)) {
      kept.push(detour);
    }
  }
  return kept.sort((a, b) => a.fromMeters - b.fromMeters);
}

export interface TrimmedExcursions extends TrimmedLine {
  detours: Detour[];
  /** Of `trimmedMeters`, what the spurs and what the detours took. */
  spurMeters: number;
  detourMeters: number;
}

/** How many times to look again for what cutting one uncovered. */
const EXCURSION_ROUNDS = 6;

/**
 * The line with its dead-end spurs and its short closed detours cut out, so
 * a loop is never shown with a stub or a pointless little loop. Spurs go
 * first (a spur's turn can look like a touch); each round cuts either the
 * spurs or, when there are none, the detours, and repeats, because cutting
 * one can uncover the other.
 */
export function trimExcursions(
  line: Line,
  options: SpurOptions & DetourOptions = {},
): TrimmedExcursions {
  let current: Line = line;
  let source = line.map((_, i) => i);
  let spurMeters = 0;
  let detourMeters = 0;
  const spurs: Spur[] = [];
  const detours: Detour[] = [];
  for (let round = 0; round < EXCURSION_ROUNDS; round++) {
    const foundSpurs = findSpurs(current, options);
    const foundDetours = foundSpurs.length > 0 ? [] : findDetours(current, options);
    const cuts: readonly Cut[] = foundSpurs.length > 0 ? foundSpurs : foundDetours;
    if (cuts.length === 0) break;
    const before = project(current);
    const cut = cutLine(current, before, cuts);
    const removed = before.length - project(cut.line).length;
    if (foundSpurs.length > 0) {
      spurMeters += removed;
      spurs.push(...foundSpurs);
    } else {
      detourMeters += removed;
      detours.push(...foundDetours);
    }
    source = composeSource(source, cut.sourceIndex);
    current = cut.line;
  }
  return {
    line: current,
    trimmedMeters: spurMeters + detourMeters,
    spurs,
    detours,
    spurMeters,
    detourMeters,
    sourceIndex: source,
  };
}

/** Where a spur or a detour is cut out of a line. */
type Cut = Pick<Spur, 'entry' | 'exit' | 'fromMeters' | 'toMeters'>;

/** Cuts [fromMeters, toMeters] of each spur or detour out of the line. */
function cutLine(
  line: Line,
  p: Projected,
  spurs: readonly Cut[],
): { line: Line; sourceIndex: number[] } {
  const out: Position[] = [];
  const src: number[] = [];
  const push = (pos: Position, index: number) => {
    const last = out[out.length - 1];
    if (last && last[0] === pos[0] && last[1] === pos[1]) {
      // Same point twice (e.g. a spur's entry and exit at the junction): the
      // next segment leaves from the later one, so keep its source.
      src[src.length - 1] = index;
      return;
    }
    out.push(pos);
    src.push(index);
  };
  const fractional = (at: number) => {
    const i = segmentAt(p, at);
    const len = p.s[i + 1]! - p.s[i]!;
    return i + (len > 0 ? Math.min(1, Math.max(0, (at - p.s[i]!) / len)) : 0);
  };
  let i = 0;
  for (const spur of spurs) {
    while (i < line.length && p.s[i]! < spur.fromMeters) push(line[i]!, i++);
    push(spur.entry, fractional(spur.fromMeters));
    push(spur.exit, fractional(spur.toMeters));
    while (i < line.length && p.s[i]! <= spur.toMeters) i++;
  }
  while (i < line.length) push(line[i]!, i++);
  return { line: out, sourceIndex: src };
}

/**
 * Re-indexes way kinds ([from, to, kind] over vertex indices) for a trimmed
 * line, from its `sourceIndex`. Each trimmed segment takes the kind of the
 * input segment it starts on.
 */
export function remapWayKinds(
  wayKinds: readonly (readonly [number, number, WayKind])[],
  sourceIndex: readonly number[],
): [number, number, WayKind][] {
  if (sourceIndex.length < 2) return [];
  const kindOfSegment = (segment: number): WayKind | undefined => {
    for (const [from, to, kind] of wayKinds) if (segment >= from && segment < to) return kind;
    return undefined;
  };
  const out: [number, number, WayKind][] = [];
  for (let j = 0; j + 1 < sourceIndex.length; j++) {
    const kind = kindOfSegment(Math.floor(sourceIndex[j]!));
    if (!kind) continue;
    const last = out[out.length - 1];
    if (last && last[2] === kind && last[1] === j) last[1] = j + 1;
    else out.push([j, j + 1, kind]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Way kinds

export interface WayKindShares {
  /** Share (0–1) of length on roads (streets, including their pavements). */
  road: number;
  /** Share on footpaths, tracks and other paths, anywhere. */
  path: number;
  /** Share on paths that are in green (parks, woods, grass, heath). */
  parkPath: number;
  /** Share on other ways, or not covered by `wayKinds`. */
  other: number;
}

export interface WayKindShareOptions {
  /**
   * Edge tolerance for park paths (m). Default 0: strictly inside green.
   * greenShare's usual 4 m would also credit the pavement beside a park,
   * which OpenStreetMap often maps as a separate footway just outside it: on
   * a Clapham fixture loop that was 20 of its 28 points of "green".
   */
  edgeToleranceMeters?: number;
}

/**
 * Road, path and park-path shares of a candidate's length, from its optional
 * `wayKinds` ([from, to, kind] over `coordinates`). A path stretch counts as
 * park path for the part of it that `greenShare` puts strictly inside green
 * (for a short stretch: "whose midpoint is in green"). Undefined when the
 * router sent no way kinds.
 */
export function wayKindShares(
  candidate: Pick<LoopCandidate, 'coordinates' | 'wayKinds'>,
  greenAreas: PreparedAreas | readonly AreaInput[],
  options: WayKindShareOptions = {},
): WayKindShares | undefined {
  const edgeToleranceMeters = options.edgeToleranceMeters ?? 0;
  const { wayKinds } = candidate;
  if (!wayKinds || wayKinds.length === 0) return undefined;
  const line = candidate.coordinates as Line;
  if (line.length < 2) return undefined;
  const p = project(line);
  if (p.length === 0) return undefined;
  const green = greenAreas instanceof PreparedAreas ? greenAreas : new PreparedAreas(greenAreas);
  const last = line.length - 1;
  let road = 0;
  let path = 0;
  let parkPath = 0;
  // Sort and clamp, so overlapping or out-of-range stretches can't count twice.
  const stretches = [...wayKinds]
    .map(([from, to, kind]) => [Math.max(0, from), Math.min(last, to), kind] as const)
    .filter(([from, to]) => to > from)
    .sort((a, b) => a[0] - b[0]);
  let covered = 0;
  for (const [rawFrom, to, kind] of stretches) {
    const from = Math.max(rawFrom, covered);
    if (to <= from) continue;
    covered = to;
    const length = p.s[to]! - p.s[from]!;
    if (kind === 'road') road += length;
    else if (kind === 'path') {
      path += length;
      if (length > 0) {
        const inGreen = greenShare(line.slice(from, to + 1), green, { edgeToleranceMeters });
        parkPath += length * inGreen;
      }
    }
  }
  const total = p.length;
  return {
    road: road / total,
    path: path / total,
    parkPath: Math.min(path, parkPath) / total,
    other: Math.max(0, 1 - (road + path) / total),
  };
}
