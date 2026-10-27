// GPS cleaning for recording and distance (SPEC §8 F5; lessons: the
// founder's first real walk had accuracy up to 157 m and jumps of 8–190 m,
// which about doubled its raw distance).
//
// Each fix goes through, in order:
//
// 1. Validity: finite numbers, a timestamp later than the last fix.
// 2. Accuracy gate: fixes reporting worse than `maxAccuracyM` (20 m) drop.
// 3. Speed gate: the implied speed from the last accepted fix, after allowing
//    `accuracySlack` × the larger of the two accuracies, must be at most
//    `maxSpeedKmh` (15). This catches spikes and the start of sudden jumps.
//    A jump gate also rejects fixes far outside the smoother's predicted
//    position (`gateSigmas` standard deviations).
// 4. Excursion undo: GPS often jumps 10–60 m off for a few seconds (multipath
//    near buildings and trees), then jumps back. Once enough time has passed
//    the speed gate lets the off fixes through, so on its own it would count
//    the excursion twice. The filter therefore saves its state just before
//    anything that looks like the start of one (a fast step it rejected, or
//    an accepted fix at least `excursionMinM` / 2 off the predicted line). If, within
//    `excursionMaxSec`, the stream jumps back towards where the walker was
//    heading from that saved state, every fix since is undone and the walker
//    continues from the saved state.
// 5. Re-anchoring: if `reanchorAfterFixes` fixes in a row fail the gates
//    but agree with each other (a bus ride, or a bad anchor), the filter
//    restarts on them as a new segment, without adding the jump's distance.
// 6. Smoothing: a constant-velocity Kalman filter weighted by each fix's
//    accuracy. Unlike a position-only filter it doesn't lag behind a steady
//    walker, so it doesn't cut corners.
// 7. Minimum movement: the smoothed position becomes a kept point only once
//    it is at least max(`minMoveM`, its own uncertainty) from the last kept
//    point, so standing still with jittery fixes adds nothing.
//
// Distance is the sum of kept-to-kept steps within a segment. Moving time is
// the time between kept points, where a gap longer than `pauseAfterSec` only
// counts as long as walking its distance at `slowWalkMps` would take (so a
// sniff stop or a fix gap doesn't count as walking).
//
// Driven only by fix timestamps (no timers), so it keeps working when Android
// freezes page timers with the screen off. Pure, DOM-free and Node-free.
import type { Position } from './geo';
import type { TrackPoint } from './walk';

const EARTH_RADIUS_M = 6_371_008.8;
const RAD = Math.PI / 180;
const METRES_PER_DEGREE = EARTH_RADIUS_M * RAD;

export interface TrackFilterOptions {
  /** Fixes reporting a worse horizontal accuracy are dropped. Default 20 m. */
  maxAccuracyM?: number;
  /** Fixes implying a faster speed are dropped. Default 15 km/h. */
  maxSpeedKmh?: number;
  /** Share of the larger accuracy allowed as slack in the speed gate. Default 0.5. */
  accuracySlack?: number;
  /**
   * A rejected step at least this long, or an accepted fix at least half this
   * far off the predicted line, may start an excursion. Default 10 m.
   */
  excursionMinM?: number;
  /** Jump gate width, in standard deviations of the prediction. Default 3.5. */
  gateSigmas?: number;
  /** The jump gate never rejects a fix closer than this to the prediction. Default 8 m. */
  gateMinM?: number;
  /** An excursion must jump back within this long to be undone. Default 60 s. */
  excursionMaxSec?: number;
  /** Consecutive speed-gate rejections that agree with each other before re-anchoring. Default 20. */
  reanchorAfterFixes?: number;
  /** Smoother process noise (acceleration spectral density, m²/s³). Default 0.3. */
  accelNoise?: number;
  /** Smallest step between kept points. Default 5 m. */
  minMoveM?: number;
  /** Gaps between kept points longer than this aren't fully moving. Default 15 s. */
  pauseAfterSec?: number;
  /** Speed used to credit moving time across a long gap. Default 0.5 m/s. */
  slowWalkMps?: number;
}

export const TRACK_FILTER_DEFAULTS: Required<TrackFilterOptions> = {
  maxAccuracyM: 20,
  maxSpeedKmh: 15,
  accuracySlack: 0.5,
  excursionMinM: 10,
  gateSigmas: 3.5,
  gateMinM: 8,
  excursionMaxSec: 60,
  reanchorAfterFixes: 20,
  accelNoise: 0.3,
  minMoveM: 5,
  pauseAfterSec: 15,
  slowWalkMps: 0.5,
};

/** After a gap this long the smoother forgets its velocity. */
const VELOCITY_RESET_SEC = 10;
/** Velocity variance after a reset, (2 m/s)². */
const VELOCITY_PRIOR = 4;

export interface TrackFilterCounts {
  /** Fixes that passed every gate (and fed the smoother), net of undone excursions. */
  accepted: number;
  droppedAccuracy: number;
  /** Rejected by the speed gate. */
  droppedSpeed: number;
  /** Rejected by the jump gate (too far from the predicted position). */
  droppedJump: number;
  /** Accepted at first, then undone when the stream jumped back. */
  droppedExcursion: number;
  /** Non-finite values, or a timestamp not later than the previous fix. */
  droppedInvalid: number;
  /** Times the filter re-anchored after a run of consistent rejected fixes. */
  reanchors: number;
}

/** What happened to one fix. */
export type FixOutcome =
  'kept' | 'smoothed' | 'dropped-accuracy' | 'dropped-speed' | 'dropped-jump' | 'dropped-invalid';

export interface FilteredTrack {
  /**
   * Kept points: smoothed positions at least `minMoveM` apart, with the fix
   * timestamp and the smoother's uncertainty (m) as `accuracy`.
   */
  points: TrackPoint[];
  /** Indices into `points` where a new segment starts (after a pause or re-anchor). */
  breaks: number[];
  /** Cleaned distance (m). */
  distanceM: number;
  /** Moving time (s). */
  movingSec: number;
  counts: TrackFilterCounts;
}

interface Fix {
  x: number;
  y: number;
  t: number;
  acc: number;
}

/** Constant-velocity state; the covariance is shared by both axes. */
interface Estimate {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Position variance, position–velocity covariance, velocity variance. */
  p00: number;
  p01: number;
  p11: number;
  t: number;
}

/** Filter state saved just before a possible excursion. */
interface Checkpoint {
  anchor: Fix;
  est: Estimate;
  lastKept: { x: number; y: number; t: number } | undefined;
  pendingBreak: boolean;
  dist: number;
  moving: number;
  keptLength: number;
  breakLength: number;
  /** `counts.accepted` when it was taken. */
  acceptedAt: number;
}

/**
 * Streaming GPS filter: push fixes as they arrive.
 *
 * Kept points are final except during a suspected excursion: when the stream
 * jumps back, the points kept since the jump out are removed, so `points` can
 * shrink and `distanceM` can drop by that excursion. Re-read them after each
 * push rather than appending.
 */
export class TrackFilter {
  private readonly o: Required<TrackFilterOptions>;
  private readonly maxSpeedMps: number;
  private readonly kept: TrackPoint[] = [];
  private readonly breakIdx: number[] = [];
  private readonly c: TrackFilterCounts = {
    accepted: 0,
    droppedAccuracy: 0,
    droppedSpeed: 0,
    droppedJump: 0,
    droppedExcursion: 0,
    droppedInvalid: 0,
    reanchors: 0,
  };
  private origin: { lng0: number; lat0: number; kx: number } | undefined;
  private lastT = -Infinity;
  /** Last fix that passed the gates (raw position). */
  private anchor: Fix | undefined;
  /** Consecutive speed-gate rejections since the last accepted fix. */
  private rejected: Fix[] = [];
  /** Saved from a fast jump until the stream returns or the excursion expires. */
  private excursion: Checkpoint | undefined;
  /** The state before the last accepted fix, when that fix was off the predicted line. */
  private surprise: Checkpoint | undefined;
  private est: Estimate | undefined;
  /** Last kept point, in metres. */
  private lastKept: { x: number; y: number; t: number } | undefined;
  /** The next kept point starts a new segment. */
  private pendingBreak = false;
  private dist = 0;
  private moving = 0;

  constructor(options: TrackFilterOptions = {}) {
    this.o = { ...TRACK_FILTER_DEFAULTS, ...options };
    this.maxSpeedMps = this.o.maxSpeedKmh / 3.6;
  }

  /** Feeds one fix. Fixes must arrive in time order; earlier ones are dropped. */
  push(fix: TrackPoint): FixOutcome {
    const { lat, lng, t, accuracy } = fix;
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      !Number.isFinite(t) ||
      !Number.isFinite(accuracy) ||
      accuracy < 0 ||
      Math.abs(lat) > 90 ||
      Math.abs(lng) > 180 ||
      t <= this.lastT
    ) {
      this.c.droppedInvalid++;
      return 'dropped-invalid';
    }
    this.lastT = t;
    if (accuracy > this.o.maxAccuracyM) {
      this.c.droppedAccuracy++;
      return 'dropped-accuracy';
    }

    if (!this.origin) {
      this.origin = { lng0: lng, lat0: lat, kx: METRES_PER_DEGREE * Math.cos(lat * RAD) };
    }
    const f: Fix = {
      x: (lng - this.origin.lng0) * this.origin.kx,
      y: (lat - this.origin.lat0) * METRES_PER_DEGREE,
      t,
      acc: accuracy,
    };

    const ex = this.excursion;
    if (ex && f.t - ex.anchor.t > this.o.excursionMaxSec * 1000) this.excursion = undefined;

    let outcome = this.gate(f);
    if (
      outcome === 'dropped-speed' &&
      !this.excursion &&
      this.anchor &&
      Math.hypot(f.x - this.anchor.x, f.y - this.anchor.y) >= this.o.excursionMinM
    ) {
      // A fast jump: remember the state before it, or before the last fix if
      // that one was already off the walker's line (the jump's first step).
      this.excursion = this.surprise ?? this.checkpoint();
    }
    if (
      this.jumpFromAnchor(f) &&
      this.excursion &&
      this.c.accepted > this.excursion.acceptedAt &&
      this.returnsFrom(this.excursion, f)
    ) {
      // A jump back towards where the walker was heading before the
      // excursion: the fixes accepted since were the excursion. Undo them.
      this.rollback(this.excursion);
      outcome = this.gate(f);
    }

    if (outcome) {
      if (outcome === 'dropped-speed') this.c.droppedSpeed++;
      else this.c.droppedJump++;
      this.rejected.push(f);
      if (this.rejected.length > this.o.reanchorAfterFixes) this.rejected.shift();
      if (this.rejected.length >= this.o.reanchorAfterFixes && this.consistent(this.rejected)) {
        // The anchor, not the stream, is the odd one out (or the walker rode
        // something fast). Restart from here without adding distance.
        this.c.reanchors++;
        this.excursion = undefined;
        this.surprise = undefined;
        this.anchor = undefined;
        this.est = undefined;
        this.lastKept = undefined;
        this.pendingBreak = this.kept.length > 0;
        return this.accept(f);
      }
      return outcome;
    }

    const cur = this.excursion;
    if (cur && this.c.accepted === cur.acceptedAt && this.rejected.length > 0) {
      // First fix through after a rejected jump, with nothing followed yet:
      // if it isn't where the jump went, it's the walker's own track and
      // there's nothing to undo.
      const nearJump = this.rejected.some(
        (r) => Math.hypot(r.x - f.x, r.y - f.y) < this.o.excursionMinM,
      );
      if (!nearJump) this.excursion = undefined;
    }
    // A fix well off the predicted line may be an excursion creeping in
    // without a fast step (its fixes report poor accuracy, so the speed gate
    // allows more slack): save the state before it too.
    const off = this.est !== undefined && this.offLine(this.est, f);
    this.surprise = off ? this.checkpoint() : undefined;
    if (off && !this.excursion) this.excursion = this.surprise;
    return this.accept(f);
  }

  /**
   * Starts a new segment: no distance or moving time is counted between the
   * last kept point and the next one (call on pause and on resume).
   */
  breakSegment(): void {
    this.est = undefined;
    this.lastKept = undefined;
    this.anchor = undefined;
    this.rejected = [];
    this.excursion = undefined;
    this.surprise = undefined;
    this.pendingBreak = this.kept.length > 0;
  }

  /**
   * Keeps the current smoothed position if it has moved since the last kept
   * point but less than the minimum step (call at the end of a walk).
   */
  flush(): void {
    if (!this.est || !this.lastKept) return;
    const d = Math.hypot(this.est.x - this.lastKept.x, this.est.y - this.lastKept.y);
    if (d >= 1 && this.est.t > this.lastKept.t) this.keep(this.est.t);
  }

  get distanceM(): number {
    return this.dist;
  }

  get movingSec(): number {
    return this.moving;
  }

  get counts(): Readonly<TrackFilterCounts> {
    return this.c;
  }

  get points(): readonly TrackPoint[] {
    return this.kept;
  }

  /** The current smoothed position (not necessarily kept yet). */
  get current(): TrackPoint | undefined {
    if (!this.est) return undefined;
    const [lng, lat] = this.toPosition(this.est.x, this.est.y);
    return { lat, lng, t: this.est.t, accuracy: Math.sqrt(this.est.p00) };
  }

  /** The current smoothed position as `[lng, lat]`. */
  get currentPosition(): Position | undefined {
    return this.est ? this.toPosition(this.est.x, this.est.y) : undefined;
  }

  /** A copy of the result so far. */
  snapshot(): FilteredTrack {
    return {
      points: this.kept.slice(),
      breaks: this.breakIdx.slice(),
      distanceM: this.dist,
      movingSec: this.moving,
      counts: { ...this.c },
    };
  }

  /** Runs the speed and jump gates; undefined means the fix passes. */
  private gate(f: Fix): FixOutcome | undefined {
    if (this.anchor && !this.reachable(this.anchor, f)) return 'dropped-speed';
    if (this.est && !this.withinGate(this.est, f)) return 'dropped-jump';
    return undefined;
  }

  private withinGate(e: Estimate, f: Fix): boolean {
    const p = this.predict(e, f.t);
    const d = Math.hypot(f.x - p.x, f.y - p.y);
    const sigma = Math.sqrt(p.p00 + f.acc * f.acc);
    return d <= Math.max(this.o.gateMinM, this.o.gateSigmas * sigma);
  }

  /** The current state, to return to if an excursion starts here. */
  private checkpoint(): Checkpoint {
    return {
      anchor: this.anchor!,
      est: { ...this.est! },
      lastKept: this.lastKept ? { ...this.lastKept } : undefined,
      pendingBreak: this.pendingBreak,
      dist: this.dist,
      moving: this.moving,
      keptLength: this.kept.length,
      breakLength: this.breakIdx.length,
      acceptedAt: this.c.accepted,
    };
  }

  /**
   * True when `f` is plausible from the checkpoint's anchor and lands clearly
   * closer to the checkpoint's predicted line than the current anchor does.
   */
  private returnsFrom(cp: Checkpoint, f: Fix): boolean {
    if (!this.anchor || !this.reachable(cp.anchor, f)) return false;
    const p = this.predict(cp.est, f.t, false);
    const fromF = Math.hypot(f.x - p.x, f.y - p.y);
    const fromAnchor = Math.hypot(this.anchor.x - p.x, this.anchor.y - p.y);
    return fromF + this.o.excursionMinM / 2 < fromAnchor;
  }

  private rollback(cp: Checkpoint): void {
    this.c.droppedExcursion += this.c.accepted - cp.acceptedAt;
    this.c.accepted = cp.acceptedAt;
    this.anchor = cp.anchor;
    this.est = cp.est;
    this.lastKept = cp.lastKept;
    this.pendingBreak = cp.pendingBreak;
    this.dist = cp.dist;
    this.moving = cp.moving;
    this.kept.length = cp.keptLength;
    this.breakIdx.length = cp.breakLength;
    this.rejected = [];
    this.excursion = undefined;
    this.surprise = undefined;
  }

  /** The fix is at least half an excursion away from where the walker was heading. */
  private offLine(e: Estimate, f: Fix): boolean {
    const p = this.predict(e, f.t, false);
    return Math.hypot(f.x - p.x, f.y - p.y) >= this.o.excursionMinM / 2;
  }

  /**
   * The step from the anchor to `f` is a jump: at least `excursionMinM` / 2
   * and faster than `maxSpeedKmh`, ignoring accuracy. (A long step after a
   * fix gap is not a jump back.)
   */
  private jumpFromAnchor(f: Fix): boolean {
    if (!this.anchor) return false;
    const d = Math.hypot(f.x - this.anchor.x, f.y - this.anchor.y);
    const dt = (f.t - this.anchor.t) / 1000;
    return d >= this.o.excursionMinM / 2 && d > this.maxSpeedMps * dt;
  }

  private reachable(from: Fix, to: Fix): boolean {
    const dt = (to.t - from.t) / 1000;
    const d = Math.hypot(to.x - from.x, to.y - from.y);
    const slack = this.o.accuracySlack * Math.max(from.acc, to.acc);
    return d - slack <= this.maxSpeedMps * dt;
  }

  private consistent(run: readonly Fix[]): boolean {
    for (let i = 1; i < run.length; i++) {
      if (!this.reachable(run[i - 1]!, run[i]!)) return false;
    }
    return true;
  }

  /**
   * Predicts the estimate forward to time `t` (on a copy). After a long gap
   * the velocity is forgotten, unless `forgetVelocity` is false.
   */
  private predict(e: Estimate, t: number, forgetVelocity = true): Estimate {
    const dt = (t - e.t) / 1000;
    const p = { ...e };
    if (forgetVelocity && dt > VELOCITY_RESET_SEC) {
      p.vx = 0;
      p.vy = 0;
      p.p01 = 0;
      p.p11 = Math.max(p.p11, VELOCITY_PRIOR);
    }
    const q = this.o.accelNoise;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.p00 += dt * (2 * p.p01 + dt * p.p11) + (q * dt ** 3) / 3;
    p.p01 += dt * p.p11 + (q * dt ** 2) / 2;
    p.p11 += q * dt;
    p.t = t;
    return p;
  }

  private accept(f: Fix): FixOutcome {
    this.rejected = [];
    this.anchor = f;
    this.c.accepted++;
    const r2 = Math.max(f.acc, 1) ** 2;
    if (!this.est) {
      this.est = { x: f.x, y: f.y, vx: 0, vy: 0, p00: r2, p01: 0, p11: VELOCITY_PRIOR, t: f.t };
    } else {
      const p = this.predict(this.est, f.t);
      const s = p.p00 + r2;
      const k0 = p.p00 / s;
      const k1 = p.p01 / s;
      const ix = f.x - p.x;
      const iy = f.y - p.y;
      p.x += k0 * ix;
      p.y += k0 * iy;
      p.vx += k1 * ix;
      p.vy += k1 * iy;
      const speed = Math.hypot(p.vx, p.vy);
      if (speed > this.maxSpeedMps) {
        p.vx *= this.maxSpeedMps / speed;
        p.vy *= this.maxSpeedMps / speed;
      }
      p.p11 -= k1 * p.p01;
      p.p00 *= 1 - k0;
      p.p01 *= 1 - k0;
      this.est = p;
    }

    if (!this.lastKept) {
      this.keep(f.t);
      return 'kept';
    }
    const e = this.est;
    const step = Math.hypot(e.x - this.lastKept.x, e.y - this.lastKept.y);
    if (step >= Math.max(this.o.minMoveM, Math.sqrt(e.p00))) {
      this.keep(f.t);
      return 'kept';
    }
    return 'smoothed';
  }

  private keep(t: number): void {
    const e = this.est!;
    if (this.lastKept && !this.pendingBreak) {
      const step = Math.hypot(e.x - this.lastKept.x, e.y - this.lastKept.y);
      const dt = (t - this.lastKept.t) / 1000;
      this.dist += step;
      this.moving +=
        dt <= this.o.pauseAfterSec ? dt : Math.min(dt, step / Math.max(this.o.slowWalkMps, 1e-6));
    }
    if (this.pendingBreak) {
      this.breakIdx.push(this.kept.length);
      this.pendingBreak = false;
    }
    const [lng, lat] = this.toPosition(e.x, e.y);
    this.kept.push({ lat, lng, t, accuracy: Math.sqrt(e.p00) });
    this.lastKept = { x: e.x, y: e.y, t };
  }

  private toPosition(x: number, y: number): Position {
    const o = this.origin!;
    return [o.lng0 + x / o.kx, o.lat0 + y / METRES_PER_DEGREE];
  }
}

/** Filters a whole recorded track at once (summary, re-processing). */
export function filterTrack(
  track: readonly TrackPoint[],
  options: TrackFilterOptions = {},
): FilteredTrack {
  const filter = new TrackFilter(options);
  for (const fix of track) filter.push(fix);
  filter.flush();
  return filter.snapshot();
}

/** Splits kept points into segments at `breaks`, as `[lng, lat]` lines. */
export function trackSegments(track: Pick<FilteredTrack, 'points' | 'breaks'>): Position[][] {
  const out: Position[][] = [];
  let from = 0;
  for (const b of [...track.breaks, track.points.length]) {
    if (b > from) out.push(track.points.slice(from, b).map((p) => [p.lng, p.lat]));
    from = b;
  }
  return out;
}
