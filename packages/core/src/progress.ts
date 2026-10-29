// Progress along the loop while walking (SPEC §8 F5, plan T12): how far
// along the loop the walker is, the walked part for the map, and auto-end.
//
// Three phases:
//
// 1. Locating: until `joinConfirmFixes` (3) fixes in a row are within
//    `joinDistanceM` (40 m) of the loop at agreeing places, progress is 0.
//    A walker who joins within `joinSnapM` (100 m) of either end of the loop
//    starts from its start. A walker who joins mid-loop (setting off from
//    somewhere else on it) has the loop re-started at that point, so
//    progress counts from where they joined instead of jumping to 37%.
// 2. Choosing a direction: the walker is projected onto the loop and onto the
//    loop reversed. Whichever has advanced `directionMarginM` (40 m) further
//    than the other (and at least 50 m) is used, so a walker who sets off the
//    "wrong" way round gets a reversed loop rather than a jump to 99% and an
//    early auto-end. The choice can change until the walker is 150 m round
//    (a few wrong steps, then a turn round). Over a shared stem both advance
//    alike, and the loop's own direction is kept.
// 3. Tracking: the walker is projected within a window around the last
//    projection (30 m behind, 150 m ahead), with a small continuity penalty,
//    so a loop that passes near itself never makes progress jump to the
//    other pass. Progress is monotonic and holds while the walker is more
//    than `rejoinAfterOffM` from the window; a shortcut or rejoin further on
//    needs `rejoinConfirmFixes` fixes in a row to agree.
//
// Auto-end fires within `autoEndRadiusM` (30 m) of the start once progress,
// and the distance actually walked (`walkedM`, from the track filter), are
// both at least `autoEndMinShare` (50%) of the loop, and progress is past any
// mid-loop pass near the start (so a two-petal loop through the front door
// doesn't end at the midpoint).
//
// T12 passes `start: home` (where the walk began, which may be some way from
// the loop's first vertex) and `walkedM: filter.distanceM` on every update.
//
// Pure, DOM-free and Node-free; feed it filtered positions in time order.
import type { Line, Position } from './geo';
import { PreparedRoute, toPosition, type PointInput, type RouteHit } from './routeLine';

/**
 * Metres of distance a candidate projection costs per metre along the loop
 * away from the last one, so the nearer of two similar passes wins.
 */
const CONTINUITY_PENALTY = 0.1;
/** A direction must have advanced at least this far to be chosen (m). */
const DIRECTION_MIN_M = 50;
/** The direction is fixed once the walker is this far round in it (m). */
const DIRECTION_LOCK_M = 150;
/** Without a decision by then (a long shared stem), keep the loop's direction (m). */
const DIRECTION_GIVE_UP_M = 400;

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
  /** The walker joins the loop within this distance of it (m). Default 40. */
  joinDistanceM?: number;
  /** Fixes in a row that must agree before the walker has joined. Default 3. */
  joinConfirmFixes?: number;
  /** Joining within this distance of either end of the loop counts as its start (m). Default 100. */
  joinSnapM?: number;
  /** How much further one direction must advance to be chosen (m). Default 40. */
  directionMarginM?: number;
  /** Auto-end radius around the start (m). Default 30. */
  autoEndRadiusM?: number;
  /** Share of the loop that must be done (and walked) before auto-end. Default 0.5. */
  autoEndMinShare?: number;
  /** Where the walk began (T12 passes home), if not the loop's first vertex. */
  start?: PointInput;
}

export const PROGRESS_DEFAULTS = {
  searchBackM: 30,
  searchAheadM: 150,
  rejoinAfterOffM: 40,
  rejoinMaxDistanceM: 25,
  rejoinConfirmFixes: 3,
  joinDistanceM: 40,
  joinConfirmFixes: 3,
  joinSnapM: 100,
  directionMarginM: 40,
  autoEndRadiusM: 30,
  autoEndMinShare: 0.5,
} as const;

export type ProgressPhase = 'locating' | 'choosing' | 'tracking';

export interface ProgressState {
  phase: ProgressPhase;
  /** The walker is going round the loop the other way (the line is reversed). */
  reversed: boolean;
  /** Distance along the (possibly re-started or reversed) loop walked so far (m), monotonic. */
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

/** Windowed, monotonic projection onto one direction of the loop. */
class Tracker {
  along = 0;
  hint = 0;
  onLoop: Position | undefined;
  rejoin: { alongM: number; count: number } | undefined;
  readonly autoEndFromM: number;

  constructor(
    readonly route: PreparedRoute,
    private readonly o: Required<Omit<ProgressOptions, 'start'>>,
    startXY: [number, number] | undefined,
  ) {
    this.autoEndFromM = autoEndFrom(route, startXY, o.autoEndRadiusM, o.autoEndMinShare);
  }

  /** The windowed projection, if within `rejoinAfterOffM`. */
  windowed(x: number, y: number): RouteHit | undefined {
    const hit = this.route.nearestToHint(
      x,
      y,
      this.hint,
      this.hint - this.o.searchBackM,
      this.hint + this.o.searchAheadM,
      CONTINUITY_PENALTY,
    );
    return hit && hit.distanceM <= this.o.rejoinAfterOffM ? hit : undefined;
  }

  /** Projects without jumping (choosing phase). */
  follow(x: number, y: number): void {
    const hit = this.windowed(x, y);
    if (hit) this.move(hit);
  }

  /** Projects, allowing a confirmed rejoin further on (tracking phase). */
  track(x: number, y: number): void {
    const hit = this.windowed(x, y);
    if (hit) {
      this.rejoin = undefined;
      this.move(hit);
      return;
    }
    // Out of the window: is the walker back on a later part of the loop?
    const ahead = this.route.nearest(x, y, this.along, this.route.lengthM);
    if (ahead && ahead.distanceM <= this.o.rejoinMaxDistanceM) {
      const same =
        this.rejoin && Math.abs(this.rejoin.alongM - ahead.alongM) <= this.o.searchAheadM;
      this.rejoin = { alongM: ahead.alongM, count: same ? this.rejoin!.count + 1 : 1 };
      if (this.rejoin.count >= this.o.rejoinConfirmFixes) {
        this.rejoin = undefined;
        this.move(ahead);
      }
    } else this.rejoin = undefined;
  }

  private move(hit: RouteHit): void {
    this.hint = hit.alongM;
    if (hit.alongM > this.along) this.along = hit.alongM;
    this.onLoop = this.route.toPosition(hit.x, hit.y);
  }
}

/** Tracks a walker's progress around one loop. */
export class LoopProgress {
  private readonly base: PreparedRoute;
  private readonly o: Required<Omit<ProgressOptions, 'start'>>;
  private readonly explicitStart: Position | undefined;
  private start: Position | undefined;
  private phase: ProgressPhase = 'locating';
  private reversed = false;
  private join: { alongM: number; count: number } | undefined;
  private forward: Tracker | undefined;
  private backward: Tracker | undefined;
  private dist = Infinity;
  private nearStart = false;
  private autoEnd = false;

  constructor(loop: Line | PreparedRoute, options: ProgressOptions = {}) {
    this.base = loop instanceof PreparedRoute ? loop : new PreparedRoute(loop);
    const { start, ...rest } = options;
    this.o = { ...PROGRESS_DEFAULTS, ...rest };
    this.explicitStart = start ? toPosition(start) : undefined;
    this.start = this.explicitStart ?? this.base.start;
  }

  /** The loop as it is being walked (re-started where joined, and possibly reversed). */
  get route(): PreparedRoute {
    return this.active?.route ?? this.base;
  }

  /**
   * Feeds the walker's current (filtered) position, and the distance walked
   * so far (`filter.distanceM`) for the auto-end check.
   */
  update(position: PointInput, walkedM?: number): ProgressState {
    const [lng, lat] = toPosition(position);
    const anywhere = this.base.nearestTo([lng, lat]);
    this.dist = anywhere ? anywhere.distanceM : Infinity;

    if (this.phase === 'locating') this.locate(anywhere);
    if (this.phase === 'choosing') this.choose(lng, lat);
    else if (this.phase === 'tracking') {
      const t = this.active!;
      t.track(t.route.x(lng), t.route.y(lat));
    }

    const route = this.route;
    if (this.start) {
      const sx = route.x(this.start[0]);
      const sy = route.y(this.start[1]);
      this.nearStart = Math.hypot(route.x(lng) - sx, route.y(lat) - sy) <= this.o.autoEndRadiusM;
    }
    const t = this.active;
    const L = route.lengthM;
    if (
      !this.autoEnd &&
      this.phase === 'tracking' &&
      t &&
      this.nearStart &&
      L > 0 &&
      t.along >= t.autoEndFromM &&
      (walkedM === undefined || walkedM >= this.o.autoEndMinShare * L)
    ) {
      this.autoEnd = true;
    }
    return this.state;
  }

  get state(): ProgressState {
    const t = this.active;
    const L = this.route.lengthM;
    const along = t?.along ?? 0;
    return {
      phase: this.phase,
      reversed: this.reversed,
      alongM: along,
      share: L > 0 ? Math.min(1, along / L) : 0,
      loopLengthM: L,
      remainingM: Math.max(0, L - along),
      distanceFromLoopM: this.dist,
      onLoop: t?.onLoop,
      nearStart: this.nearStart,
      autoEnd: this.autoEnd,
    };
  }

  /** The walked part of the loop, from the start to the current progress. */
  walkedLine(): Line {
    return this.route.slice(0, this.active?.along ?? 0);
  }

  /** The part of the loop still to walk. */
  remainingLine(): Line {
    return this.route.slice(this.active?.along ?? 0, this.route.lengthM);
  }

  private get active(): Tracker | undefined {
    return this.reversed ? this.backward : this.forward;
  }

  private locate(hit: RouteHit | undefined): void {
    if (!hit || hit.distanceM > this.o.joinDistanceM) {
      this.join = undefined;
      return;
    }
    const L = this.base.lengthM;
    const same = this.join && cyclicGap(this.join.alongM, hit.alongM, L) <= this.o.searchAheadM;
    this.join = { alongM: hit.alongM, count: same ? this.join!.count + 1 : 1 };
    if (this.join.count < this.o.joinConfirmFixes) return;

    const s0 = this.join.alongM;
    let line = this.base.line;
    if (L > 0 && s0 > this.o.joinSnapM && s0 < L - this.o.joinSnapM) {
      // Joined mid-loop: re-start the loop where the walker joined it.
      line = [...this.base.slice(s0, L), ...this.base.slice(0, s0).slice(1)];
      if (!this.explicitStart) this.start = line[0];
    }
    const fwd = new PreparedRoute(line);
    const rev = new PreparedRoute([...line].reverse());
    const startXY = (r: PreparedRoute): [number, number] | undefined =>
      this.start ? [r.x(this.start[0]), r.y(this.start[1])] : undefined;
    this.forward = new Tracker(fwd, this.o, startXY(fwd));
    this.backward = new Tracker(rev, this.o, startXY(rev));
    this.phase = L > 0 ? 'choosing' : 'tracking';
  }

  private choose(lng: number, lat: number): void {
    const f = this.forward!;
    const b = this.backward!;
    f.follow(f.route.x(lng), f.route.y(lat));
    b.follow(b.route.x(lng), b.route.y(lat));
    // Follow whichever direction leads by the margin; lock it in once it is
    // well under way, so a few wrong steps and a turn round still work out.
    const margin = this.o.directionMarginM;
    if (b.along >= DIRECTION_MIN_M && b.along >= f.along + margin) this.reversed = true;
    else if (f.along >= DIRECTION_MIN_M && f.along >= b.along + margin) this.reversed = false;
    const lead = this.reversed ? b.along - f.along : f.along - b.along;
    const active = this.reversed ? b.along : f.along;
    if (
      (active >= DIRECTION_LOCK_M && lead >= margin) ||
      Math.max(f.along, b.along) >= DIRECTION_GIVE_UP_M
    ) {
      this.phase = 'tracking';
    }
  }
}

/** Distance between two positions along a closed loop of length `L`. */
function cyclicGap(a: number, b: number, L: number): number {
  const d = Math.abs(a - b);
  return L > 0 ? Math.min(d, L - d) : d;
}

/**
 * Auto-end needs at least `minShare` of the loop, and to be past the last
 * mid-loop stretch that passes within `radius` of the start.
 */
function autoEndFrom(
  route: PreparedRoute,
  start: [number, number] | undefined,
  radius: number,
  minShare: number,
): number {
  const L = route.lengthM;
  const minM = L * minShare;
  if (!start || L === 0) return minM;
  // Sample the loop every few metres; find the stretches near the start.
  const step = Math.max(1, Math.min(5, radius / 4));
  const intervals: [number, number][] = [];
  let open: number | undefined;
  for (let a = 0; a <= L + step / 2; a += step) {
    const at = Math.min(a, L);
    const p = route.pointAt(at)!;
    const near = Math.hypot(route.x(p[0]) - start[0], route.y(p[1]) - start[1]) <= radius;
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

/** The walked part of a loop up to `alongM` metres (for drawing). */
export function walkedPart(loop: Line | PreparedRoute, alongM: number): Line {
  const route = loop instanceof PreparedRoute ? loop : new PreparedRoute(loop);
  return route.slice(0, alongM);
}

/** Within this much of the loop's end, the loop counts as done (m); see `loopDone`. */
export const LOOP_DONE_WITHIN_M = 100;
/** ...but never more than this share of a short loop. */
const LOOP_DONE_MAX_SHARE = 0.2;

/**
 * The walker has been round the loop: progress is tracked and within `withinM` (100 m, the
 * slack `joinSnapM` gives a join near either end, and at most 20% of the loop) of its end.
 * Progress holds while the walker is off the loop, so once this is true it stays true, also as
 * they leave the loop at its end to walk back to where the walk began (decision 67: a loop can
 * start a few hundred metres from the walker). Null (a free walk) is never done.
 */
export function loopDone(
  state: Pick<ProgressState, 'phase' | 'remainingM' | 'loopLengthM'> | null | undefined,
  withinM = LOOP_DONE_WITHIN_M,
): boolean {
  if (!state || state.phase !== 'tracking' || !(state.loopLengthM > 0)) return false;
  return state.remainingM <= Math.min(withinM, LOOP_DONE_MAX_SHARE * state.loopLengthM);
}
