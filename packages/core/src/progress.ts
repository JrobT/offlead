// Progress along the loop while walking (SPEC §8 F5, plan T12): how far
// along the loop the walker is, the walked part for the map, and auto-end.
//
// The walker is projected onto the loop within a window around the last
// projection (a little behind, more ahead), so a loop that passes near
// itself (the shared street from the door, a figure of eight, two paths
// either side of a hedge) never makes progress jump to the other pass.
// Progress is monotonic: walking backwards, or GPS wobble, never undoes it.
// Of two passes at a similar distance, the one nearer the last projection
// wins (a small continuity penalty), and progress holds while the walker is
// more than `rejoinAfterOffM` from the window.
//
// If the walker leaves the window (a shortcut, or rejoining after being off
// route), a jump ahead is accepted only when the walker is close to a later
// part of the loop for `rejoinConfirmFixes` fixes in a row.
//
// Auto-end fires within `autoEndRadiusM` (30 m) of the start once progress is
// at least `autoEndMinShare` (50%) and past any mid-loop pass near the start
// (so a two-petal loop through the front door doesn't end at the midpoint).
//
// Pure, DOM-free and Node-free; feed it filtered positions in time order.
import type { Line, Position } from './geo';
import { PreparedRoute, toPosition, type PointInput, type RouteHit } from './routeLine';

/**
 * Metres of distance a candidate projection costs per metre along the loop
 * away from the last one, so the nearer of two similar passes wins.
 */
const CONTINUITY_PENALTY = 0.1;

export interface ProgressOptions {
  /** How far behind the last projection to search (m). Default 30. */
  searchBackM?: number;
  /** How far ahead of the last projection to search (m). Default 150. */
  searchAheadM?: number;
  /** Beyond this distance from the windowed projection, look for a rejoin ahead (m). Default 40. */
  rejoinAfterOffM?: number;
  /** A rejoin ahead must be at most this far from the loop (m). Default 25. */
  rejoinMaxDistanceM?: number;
  /** Fixes in a row that must agree on a rejoin before progress jumps. Default 3. */
  rejoinConfirmFixes?: number;
  /** Auto-end radius around the start (m). Default 30. */
  autoEndRadiusM?: number;
  /** Share of the loop that must be done before auto-end. Default 0.5. */
  autoEndMinShare?: number;
  /** The walk's start, if not the loop's first vertex. */
  start?: PointInput;
}

export const PROGRESS_DEFAULTS = {
  searchBackM: 30,
  searchAheadM: 150,
  rejoinAfterOffM: 40,
  rejoinMaxDistanceM: 25,
  rejoinConfirmFixes: 3,
  autoEndRadiusM: 30,
  autoEndMinShare: 0.5,
} as const;

export interface ProgressState {
  /** Distance along the loop walked so far (m), monotonic. */
  alongM: number;
  /** Share of the loop done (0–1), monotonic. */
  share: number;
  /** Loop length (m). */
  loopLengthM: number;
  /** Loop length still to walk (m). */
  remainingM: number;
  /** Distance from the walker to the nearest point of the loop (m); Infinity before the first update. */
  distanceFromLoopM: number;
  /** The walker's projected point on the loop (held while off the loop). */
  onLoop: Position | undefined;
  /** The walker is within the auto-end radius of the start. */
  nearStart: boolean;
  /** Time to end the walk automatically (latched once true). */
  autoEnd: boolean;
}

/** Tracks a walker's progress around one loop. */
export class LoopProgress {
  readonly route: PreparedRoute;
  private readonly o: Required<Omit<ProgressOptions, 'start'>>;
  private readonly start: Position | undefined;
  private readonly startXY: [number, number] | undefined;
  /** Progress needed before auto-end can fire (m along). */
  private readonly autoEndFromM: number;
  private along = 0;
  private hint = 0;
  private dist = Infinity;
  private onLoop: Position | undefined;
  private nearStart = false;
  private autoEnd = false;
  private rejoin: { alongM: number; count: number } | undefined;

  constructor(loop: Line | PreparedRoute, options: ProgressOptions = {}) {
    this.route = loop instanceof PreparedRoute ? loop : new PreparedRoute(loop);
    const { start, ...rest } = options;
    this.o = { ...PROGRESS_DEFAULTS, ...rest };
    this.start = start ? toPosition(start) : this.route.start;
    this.startXY = this.start
      ? [this.route.x(this.start[0]), this.route.y(this.start[1])]
      : undefined;
    this.autoEndFromM = this.computeAutoEndFrom();
  }

  /** Feeds the walker's current (filtered) position. */
  update(position: PointInput): ProgressState {
    const [lng, lat] = toPosition(position);
    const x = this.route.x(lng);
    const y = this.route.y(lat);
    const L = this.route.lengthM;
    const hit = this.route.nearestToHint(
      x,
      y,
      this.hint,
      this.hint - this.o.searchBackM,
      this.hint + this.o.searchAheadM,
      CONTINUITY_PENALTY,
    );
    const anywhere = this.route.nearest(x, y);
    this.dist = anywhere ? anywhere.distanceM : Infinity;
    let best: RouteHit | undefined;
    if (hit && hit.distanceM <= this.o.rejoinAfterOffM) {
      best = hit;
      this.rejoin = undefined;
    } else {
      // Out of the window: is the walker back on a later part of the loop?
      const ahead = this.route.nearest(x, y, this.along, L);
      if (ahead && ahead.distanceM <= this.o.rejoinMaxDistanceM) {
        const same =
          this.rejoin && Math.abs(this.rejoin.alongM - ahead.alongM) <= this.o.searchAheadM;
        this.rejoin = { alongM: ahead.alongM, count: same ? this.rejoin!.count + 1 : 1 };
        if (this.rejoin.count >= this.o.rejoinConfirmFixes) {
          best = ahead;
          this.rejoin = undefined;
        }
      } else this.rejoin = undefined;
    }

    // Off the loop (and not yet confirmed back on it): progress holds.
    if (best) {
      this.hint = best.alongM;
      if (best.alongM > this.along) this.along = best.alongM;
      this.onLoop = this.route.toPosition(best.x, best.y);
    }

    if (this.startXY) {
      this.nearStart =
        Math.hypot(x - this.startXY[0], y - this.startXY[1]) <= this.o.autoEndRadiusM;
    }
    if (!this.autoEnd && this.nearStart && L > 0 && this.along >= this.autoEndFromM) {
      this.autoEnd = true;
    }
    return this.state;
  }

  get state(): ProgressState {
    const L = this.route.lengthM;
    return {
      alongM: this.along,
      share: L > 0 ? Math.min(1, this.along / L) : 0,
      loopLengthM: L,
      remainingM: Math.max(0, L - this.along),
      distanceFromLoopM: this.dist,
      onLoop: this.onLoop,
      nearStart: this.nearStart,
      autoEnd: this.autoEnd,
    };
  }

  /** The walked part of the loop, from the start to the current progress. */
  walkedLine(): Line {
    return this.route.slice(0, this.along);
  }

  /** The part of the loop still to walk. */
  remainingLine(): Line {
    return this.route.slice(this.along, this.route.lengthM);
  }

  /**
   * Auto-end needs at least `autoEndMinShare` of the loop, and to be past the
   * last mid-loop stretch that passes within the auto-end radius of the start.
   */
  private computeAutoEndFrom(): number {
    const L = this.route.lengthM;
    const minM = L * this.o.autoEndMinShare;
    const s = this.startXY;
    if (!s || L === 0) return minM;
    // Sample the loop every few metres; find the stretches near the start.
    const step = Math.max(1, Math.min(5, this.o.autoEndRadiusM / 4));
    const r = this.o.autoEndRadiusM;
    const intervals: [number, number][] = [];
    let open: number | undefined;
    for (let a = 0; a <= L + step / 2; a += step) {
      const at = Math.min(a, L);
      const p = this.route.pointAt(at)!;
      const near = Math.hypot(this.route.x(p[0]) - s[0], this.route.y(p[1]) - s[1]) <= r;
      if (near && open === undefined) open = at;
      if (!near && open !== undefined) {
        intervals.push([open, at]);
        open = undefined;
      }
    }
    if (open !== undefined) intervals.push([open, L]);
    // Ignore the stretches at the very start and end of the loop.
    const middle = intervals.filter(([a, b]) => a > 0 && b < L);
    const lastExit = middle.reduce((m, [, b]) => Math.max(m, b), 0);
    return Math.max(minM, lastExit);
  }
}

/** The walked part of a loop up to `alongM` metres (for drawing). */
export function walkedPart(loop: Line | PreparedRoute, alongM: number): Line {
  const route = loop instanceof PreparedRoute ? loop : new PreparedRoute(loop);
  return route.slice(0, alongM);
}
