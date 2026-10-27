// A loop (or a way-home route) prepared for repeated per-fix queries while
// walking: projection to local metres, along-line distances, nearest-point
// lookups (whole line or an along-line window), points at a distance and
// sub-lines. Shared by `progress` and `offRoute` so a walk prepares its line
// once.
//
// Pure, DOM-free and Node-free. Nearest-point queries are a linear scan over
// the segments: a routed 10 km loop has ~500 vertices, so a query is a few
// microseconds, which is well inside the per-fix budget and simpler than a
// spatial index.
import type { LatLng, Line, Position } from './geo';

const EARTH_RADIUS_M = 6_371_008.8;
const RAD = Math.PI / 180;
const METRES_PER_DEGREE = EARTH_RADIUS_M * RAD;

/** The nearest point on a route to a query point. */
export interface RouteHit {
  /** Distance along the route from its first vertex (m). */
  alongM: number;
  /** Distance from the query point to the route (m). */
  distanceM: number;
  /** Index of the segment hit (from vertex `segment` to `segment + 1`). */
  segment: number;
  /** The nearest point, in local metres. */
  x: number;
  y: number;
}

/** Accepts `[lng, lat]` positions or `{ lat, lng }` objects. */
export type PointInput = Position | LatLng;

export function toPosition(point: PointInput): Position {
  return Array.isArray(point) ? point : [point.lng, point.lat];
}

/**
 * A line in a local equirectangular projection (metres) centred on its first
 * vertex. Over a walk's few kilometres the scale error is about 0.1%.
 */
export class PreparedRoute {
  /** Total length (m). */
  readonly lengthM: number;
  readonly line: Line;
  private readonly lng0: number;
  private readonly lat0: number;
  private readonly kx: number;
  private readonly ky: number;
  private readonly xs: Float64Array;
  private readonly ys: Float64Array;
  /** Along-line distance of each vertex (m). */
  private readonly ss: Float64Array;

  constructor(line: Line) {
    // Drop consecutive duplicate vertices so every segment has a length.
    const clean: Line = [];
    for (const p of line) {
      if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
      const last = clean[clean.length - 1];
      if (!last || last[0] !== p[0] || last[1] !== p[1]) clean.push(p);
    }
    this.line = clean;
    const origin = clean[0] ?? [0, 0];
    this.lng0 = origin[0];
    this.lat0 = origin[1];
    this.kx = METRES_PER_DEGREE * Math.cos(this.lat0 * RAD);
    this.ky = METRES_PER_DEGREE;
    const n = clean.length;
    this.xs = new Float64Array(n);
    this.ys = new Float64Array(n);
    this.ss = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const p = clean[i]!;
      this.xs[i] = (p[0] - this.lng0) * this.kx;
      this.ys[i] = (p[1] - this.lat0) * this.ky;
      if (i > 0) {
        this.ss[i] =
          this.ss[i - 1]! +
          Math.hypot(this.xs[i]! - this.xs[i - 1]!, this.ys[i]! - this.ys[i - 1]!);
      }
    }
    this.lengthM = n > 0 ? this.ss[n - 1]! : 0;
  }

  /** Number of vertices after cleaning. */
  get vertexCount(): number {
    return this.line.length;
  }

  /** First vertex, or undefined for an empty line. */
  get start(): Position | undefined {
    return this.line[0];
  }

  x(lng: number): number {
    return (lng - this.lng0) * this.kx;
  }

  y(lat: number): number {
    return (lat - this.lat0) * this.ky;
  }

  toPosition(x: number, y: number): Position {
    return [this.lng0 + x / this.kx, this.lat0 + y / this.ky];
  }

  /**
   * The nearest point on the route to (x, y), optionally only on the part
   * between `fromM` and `toM` along the route. Returns undefined when the
   * route has fewer than 2 vertices or the window is empty. Ties keep the
   * earliest segment.
   */
  nearest(x: number, y: number, fromM = -Infinity, toM = Infinity): RouteHit | undefined {
    const n = this.xs.length;
    if (n < 2 || toM < fromM) return undefined;
    const first = fromM <= 0 ? 0 : this.segmentAt(fromM);
    let best: RouteHit | undefined;
    let bestD2 = Infinity;
    for (let i = first; i + 1 < n; i++) {
      const s0 = this.ss[i]!;
      if (s0 > toM) break;
      const s1 = this.ss[i + 1]!;
      const ax = this.xs[i]!;
      const ay = this.ys[i]!;
      const dx = this.xs[i + 1]! - ax;
      const dy = this.ys[i + 1]! - ay;
      const segLen = s1 - s0;
      let t = segLen > 0 ? ((x - ax) * dx + (y - ay) * dy) / (segLen * segLen) : 0;
      // Clamp to the segment, then to the window.
      t = Math.max(0, Math.min(1, t));
      if (segLen > 0) {
        const tMin = (fromM - s0) / segLen;
        const tMax = (toM - s0) / segLen;
        if (t < tMin) t = Math.min(1, tMin);
        if (t > tMax) t = Math.max(0, tMax);
      }
      const px = ax + dx * t;
      const py = ay + dy * t;
      const d2 = (px - x) * (px - x) + (py - y) * (py - y);
      if (d2 < bestD2) {
        bestD2 = d2;
        best = { alongM: s0 + segLen * t, distanceM: 0, segment: i, x: px, y: py };
      }
    }
    if (best) best.distanceM = Math.sqrt(bestD2);
    return best;
  }

  /**
   * Like `nearest` within [fromM, toM], but each candidate also costs
   * `penaltyPerM` metres per metre along the line away from `hintM`, so of
   * two nearly equal passes the one nearer the hint wins. Candidates are the
   * perpendicular foot and the point nearest the hint on each segment.
   * `distanceM` in the result is the true distance.
   */
  nearestToHint(
    x: number,
    y: number,
    hintM: number,
    fromM: number,
    toM: number,
    penaltyPerM: number,
  ): RouteHit | undefined {
    const n = this.xs.length;
    if (n < 2 || toM < fromM) return undefined;
    const first = fromM <= 0 ? 0 : this.segmentAt(fromM);
    let best: RouteHit | undefined;
    let bestCost = Infinity;
    for (let i = first; i + 1 < n; i++) {
      const s0 = this.ss[i]!;
      if (s0 > toM) break;
      const segLen = this.ss[i + 1]! - s0;
      if (segLen <= 0) continue;
      const ax = this.xs[i]!;
      const ay = this.ys[i]!;
      const dx = this.xs[i + 1]! - ax;
      const dy = this.ys[i + 1]! - ay;
      const tMin = Math.max(0, (fromM - s0) / segLen);
      const tMax = Math.min(1, (toM - s0) / segLen);
      if (tMax < tMin) continue;
      const foot = ((x - ax) * dx + (y - ay) * dy) / (segLen * segLen);
      const atHint = (hintM - s0) / segLen;
      for (const raw of [foot, atHint]) {
        const t = Math.max(tMin, Math.min(tMax, raw));
        const px = ax + dx * t;
        const py = ay + dy * t;
        const d = Math.hypot(px - x, py - y);
        const s = s0 + segLen * t;
        const cost = d + penaltyPerM * Math.abs(s - hintM);
        if (cost < bestCost) {
          bestCost = cost;
          best = { alongM: s, distanceM: d, segment: i, x: px, y: py };
        }
      }
    }
    return best;
  }

  /** Like `nearest`, for a lng/lat position. */
  nearestTo(point: PointInput, fromM?: number, toM?: number): RouteHit | undefined {
    const p = toPosition(point);
    return this.nearest(this.x(p[0]), this.y(p[1]), fromM, toM);
  }

  /** The point `alongM` metres along the route (clamped to its ends). */
  pointAt(alongM: number): Position | undefined {
    const n = this.xs.length;
    if (n === 0) return undefined;
    if (n === 1 || alongM <= 0) return this.line[0];
    if (alongM >= this.lengthM) return this.line[n - 1];
    const i = this.segmentAt(alongM);
    const s0 = this.ss[i]!;
    const segLen = this.ss[i + 1]! - s0;
    const t = segLen > 0 ? (alongM - s0) / segLen : 0;
    return this.toPosition(
      this.xs[i]! + (this.xs[i + 1]! - this.xs[i]!) * t,
      this.ys[i]! + (this.ys[i + 1]! - this.ys[i]!) * t,
    );
  }

  /**
   * The part of the route between `fromM` and `toM` (clamped), with
   * interpolated end points. Empty when the part has no length.
   */
  slice(fromM: number, toM: number): Line {
    const n = this.xs.length;
    const a = Math.max(0, fromM);
    const b = Math.min(this.lengthM, toM);
    if (n < 2 || b <= a) return [];
    const out: Line = [this.pointAt(a)!];
    let i = this.segmentAt(a) + 1;
    while (i < n - 1 && this.ss[i]! < b) {
      if (this.ss[i]! > a) out.push(this.line[i]!);
      i++;
    }
    out.push(this.pointAt(b)!);
    return out;
  }

  /** Index of the segment containing `alongM` (binary search). */
  private segmentAt(alongM: number): number {
    const n = this.ss.length;
    let lo = 0;
    let hi = n - 2;
    if (hi < 0) return 0;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.ss[mid]! <= alongM) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }
}

/** Prepares a line for per-fix queries. */
export function prepareRoute(line: Line): PreparedRoute {
  return new PreparedRoute(line);
}

/** Initial bearing from `a` to `b`, degrees clockwise from north (0–360). */
export function bearingDegrees(a: Position, b: Position): number {
  const phi1 = a[1] * RAD;
  const phi2 = b[1] * RAD;
  const dLambda = (b[0] - a[0]) * RAD;
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  const deg = Math.atan2(y, x) / RAD;
  return (deg + 360) % 360;
}
