// GPS cleaning for recording and distance (SPEC §8 F5; lessons: the
// founder's first real walk had accuracy up to 157 m and jumps of 8–190 m,
// which about doubled its raw distance).
//
// Each fix goes through, in order:
//
// 1. Validity: finite numbers, a timestamp later than the last fix.
// 2. Accuracy gate: fixes reporting worse than `maxAccuracyM` (20 m) drop,
//    except when bridging (8).
// 3. Start-up: the first point isn't committed until `startConfirmFixes` (3)
//    fixes in a row agree with each other, so one poor first fix can't
//    anchor the walk (also after a pause).
// 4. Speed gate: the implied speed from the last accepted fix, after allowing
//    `accuracySlack` × the larger of the two accuracies, must be at most
//    `maxSpeedKmh` (15). A jump gate also rejects fixes far outside the
//    smoother's predicted position (`gateSigmas` standard deviations).
// 5. Excursion undo: GPS often jumps 10–60 m off for a few seconds (multipath
//    near buildings and trees), then jumps back. Once enough time has passed
//    the speed gate lets the off fixes through, so on its own it would count
//    the excursion twice. The filter saves its state at anything that looks
//    like the start of one (a fast step it rejected and then followed, or an
//    accepted fix at least `excursionMinM` / 2 off the predicted line). It
//    undoes the fixes since only when the stream jumps back onto the saved
//    state's line of travel and `returnConfirmFixes` (3) fixes in a row agree
//    there, well away from where the jump came from. A genuine detour comes
//    back gradually and is never undone; a single stray fix is never a return.
// 6. Re-anchoring: if `reanchorAfterFixes` fixes in a row fail the gates but
//    agree with each other (a bus ride, or a bad anchor), the filter restarts
//    on them as a new segment, without adding the jump's distance.
// 7. Smoothing and kept points: a constant-velocity Kalman filter weighted by
//    each fix's accuracy (no lag at a steady pace, so no cut corners). The
//    smoothed position becomes a kept point once it is at least
//    max(`minMoveM`, its own uncertainty) from the last kept point, and not
//    while standing still: under `stillSpeedMps` (0.3 m/s) over 20 s and
//    under max(`stillMinMoveM`, accuracy) of movement over `stillWindowSec`
//    (60 s), as at a café table with drifting fixes.
// 8. Bridging: when no fix of 20 m or better has been accepted for
//    `bridgeAfterSec` (20 s), fixes up to `bridgeMaxAccuracyM` (35 m) are
//    used if they pass the speed gate, so a long stretch under trees isn't a
//    straight chord. They never start or trigger an excursion undo, keep a
//    point only on a step of max(`minMoveM`, accuracy / 2), and bridging ends
//    at the next good fix. Off-route detection keeps the strict 20 m gate.
//
// Distance is the sum of kept-to-kept steps within a segment. Moving time is
// the time between kept points, where a gap longer than `pauseAfterSec` only
// counts as long as walking its distance at `slowWalkMps` would take.
//
// Kept points are final except during a suspected excursion: an undo removes
// the points kept since its start. `stableLength` says how many can never
// change. Recorders must persist the raw fixes, never the kept points; the
// summary re-filters the raw track.
//
// Driven only by fix timestamps (no timers), so it keeps working when Android
// freezes page timers with the screen off. Pure, DOM-free and Node-free.
import type { Position } from './geo';
import type { TrackPoint } from './walk';

const EARTH_RADIUS_M = 6_371_008.8;
const RAD = Math.PI / 180;
const METRES_PER_DEGREE = EARTH_RADIUS_M * RAD;

export interface TrackFilterOptions {
  /** Fixes reporting a worse horizontal accuracy are dropped (except when bridging). Default 20 m. */
  maxAccuracyM?: number;
  /** Fixes implying a faster speed are dropped. Default 15 km/h. */
  maxSpeedKmh?: number;
  /** Share of the larger accuracy allowed as slack in the speed gate. Default 0.5. */
  accuracySlack?: number;
  /** Jump gate width, in standard deviations of the prediction. Default 3.5. */
  gateSigmas?: number;
  /** The jump gate never rejects a fix closer than this to the prediction. Default 8 m. */
  gateMinM?: number;
  /** Fixes in a row that must agree before the first point is committed. Default 3. */
  startConfirmFixes?: number;
  /** Smallest excursion that can be undone (m). Default 10. */
  excursionMinM?: number;
  /** An excursion must jump back within this long to be undone. Default 60 s. */
  excursionMaxSec?: number;
  /** Fixes in a row that must agree on a jump back before undoing. Default 3. */
  returnConfirmFixes?: number;
  /** Consecutive rejected fixes that agree with each other before re-anchoring. Default 20. */
  reanchorAfterFixes?: number;
  /** Smoother process noise (acceleration spectral density, m²/s³). Default 0.3. */
  accelNoise?: number;
  /** Smallest step between kept points. Default 5 m. */
  minMoveM?: number;
  /** Standing still: slower than this over 20 s (m/s). Default 0.3. */
  stillSpeedMps?: number;
  /** Standing still: moved less than max(this, accuracy) over `stillWindowSec` (m). Default 10. */
  stillMinMoveM?: number;
  /** Default 60 s. */
  stillWindowSec?: number;
  /** Poorer fixes bridge a stretch without good fixes this long (s). Default 20. */
  bridgeAfterSec?: number;
  /** The poorest accuracy used for bridging (m). Default 35. */
  bridgeMaxAccuracyM?: number;
  /** Gaps between kept points longer than this aren't fully moving. Default 15 s. */
  pauseAfterSec?: number;
  /** Speed used to credit moving time across a long gap. Default 0.5 m/s. */
  slowWalkMps?: number;
}

export const TRACK_FILTER_DEFAULTS: Required<TrackFilterOptions> = {
  maxAccuracyM: 20,
  maxSpeedKmh: 15,
  accuracySlack: 0.5,
  gateSigmas: 3.5,
  gateMinM: 8,
  startConfirmFixes: 3,
  excursionMinM: 10,
  excursionMaxSec: 60,
  returnConfirmFixes: 3,
  reanchorAfterFixes: 20,
  accelNoise: 0.3,
  minMoveM: 5,
  stillSpeedMps: 0.3,
  stillMinMoveM: 10,
  stillWindowSec: 60,
  bridgeAfterSec: 20,
  bridgeMaxAccuracyM: 35,
  pauseAfterSec: 15,
  slowWalkMps: 0.5,
};

/** After a gap this long the smoother forgets its velocity. */
const VELOCITY_RESET_SEC = 10;
/** Velocity variance after a reset, (2 m/s)². */
const VELOCITY_PRIOR = 4;
/** A turning point at least this far from the last kept point is kept (m). */
const APEX_MIN_M = 2;
/** The shortest history the standing-still test uses. */
const STILL_MIN_WINDOW_SEC = 30;
/** Saved states kept at once. */
const MAX_CHECKPOINTS = 3;
/** Window for the standing-still speed. */
const STILL_SPEED_SEC = 20;

export interface TrackFilterCounts {
  /** Fixes that passed every gate (and fed the smoother), net of undone excursions. Includes `bridged`. */
  accepted: number;
  /** Fixes of 20–35 m accuracy used to bridge a stretch without good fixes. */
  bridged: number;
  droppedAccuracy: number;
  /** Rejected by the speed gate. */
  droppedSpeed: number;
  /** Rejected by the jump gate (too far from the predicted position). */
  droppedJump: number;
  /** Accepted at first, then undone when the stream jumped back. */
  droppedExcursion: number;
  /** Start-up fixes that didn't agree with the ones after them. */
  droppedStartup: number;
  /** Non-finite values, or a timestamp not later than the previous fix. */
  droppedInvalid: number;
  /** Times the filter re-anchored after a run of consistent rejected fixes. */
  reanchors: number;
}

/** What happened to one fix. `held` fixes are decided by later fixes. */
export type FixOutcome =
  | 'kept'
  | 'smoothed'
  | 'held'
  | 'dropped-accuracy'
  | 'dropped-speed'
  | 'dropped-jump'
  | 'dropped-invalid';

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

/** Filter state saved at the possible start of an excursion. */
interface Checkpoint {
  anchor: Fix;
  anchorBridged: boolean;
  est: Estimate;
  lastKept: { x: number; y: number; t: number } | undefined;
  pendingBreak: boolean;
  dist: number;
  moving: number;
  keptLength: number;
  breakLength: number;
  history: { t: number; x: number; y: number }[];
  stillAt: { x: number; y: number } | undefined;
  /** `counts.accepted` when it was taken. */
  acceptedAt: number;
  /** The furthest an accepted fix has been from its line since (m). */
  peakOffM: number;
}

/** A jump back that later fixes must confirm. */
interface ReturnCandidate {
  cp: Checkpoint;
  /** The anchor the stream jumped back from. */
  from: Fix;
  fixes: Fix[];
}

/**
 * Streaming GPS filter: push fixes as they arrive.
 *
 * Points before `stableLength` are final; later ones can be removed by an
 * excursion undo, so re-read `points` after each push rather than appending.
 * A few fixes are `held` (start-up and a jump back being confirmed) and are
 * decided by the fixes after them.
 */
export class TrackFilter {
  private readonly o: Required<TrackFilterOptions>;
  private readonly maxSpeedMps: number;
  private readonly kept: TrackPoint[] = [];
  private readonly breakIdx: number[] = [];
  private readonly c: TrackFilterCounts = {
    accepted: 0,
    bridged: 0,
    droppedAccuracy: 0,
    droppedSpeed: 0,
    droppedJump: 0,
    droppedExcursion: 0,
    droppedStartup: 0,
    droppedInvalid: 0,
    reanchors: 0,
  };
  private origin: { lng0: number; lat0: number; kx: number } | undefined;
  private lastT = -Infinity;
  /** Last fix that passed the gates (raw position). */
  private anchor: Fix | undefined;
  private anchorBridged = false;
  /** When the last fix of `maxAccuracyM` or better was accepted. */
  private lastGoodT: number | undefined;
  /** Fixes waiting to agree before the first point of a segment. */
  private startup: Fix[] = [];
  /** Consecutive gate rejections since the last accepted fix. */
  private rejected: Fix[] = [];
  /** Saved at possible starts of excursions, oldest first, until they expire or are cleared. */
  private checkpoints: Checkpoint[] = [];
  /** The state before the last accepted fix, when that fix was off the predicted line. */
  private surprise: Checkpoint | undefined;
  private pending: ReturnCandidate | undefined;
  private est: Estimate | undefined;
  /** Smoothed positions over the last `stillWindowSec` and a bit, oldest first. */
  private history: { t: number; x: number; y: number }[] = [];
  /** Last kept point, in metres. */
  private lastKept: { x: number; y: number; t: number } | undefined;
  /** Where the current stop is centred, while standing still. */
  private stillAt: { x: number; y: number } | undefined;
  /** The smoothed position furthest from the last kept point since it was kept. */
  private apex: { x: number; y: number; t: number; p00: number; d: number } | undefined;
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
    if (!this.origin) {
      this.origin = { lng0: lng, lat0: lat, kx: METRES_PER_DEGREE * Math.cos(lat * RAD) };
    }
    const f: Fix = {
      x: (lng - this.origin.lng0) * this.origin.kx,
      y: (lat - this.origin.lat0) * METRES_PER_DEGREE,
      t,
      acc: accuracy,
    };

    if (accuracy > this.o.maxAccuracyM) return this.pushPoor(f);
    if (!this.est) return this.pushStartup(f);
    if (this.pending) return this.pushPending(f);
    return this.process(f, true);
  }

  /**
   * Starts a new segment: no distance or moving time is counted between the
   * last kept point and the next one (call on pause and on resume).
   */
  breakSegment(): void {
    this.resolvePending(false);
    this.est = undefined;
    this.lastKept = undefined;
    this.apex = undefined;
    this.anchor = undefined;
    this.anchorBridged = false;
    this.startup = [];
    this.rejected = [];
    this.checkpoints = [];
    this.surprise = undefined;
    this.history = [];
    this.stillAt = undefined;
    this.pendingBreak = this.kept.length > 0;
  }

  /**
   * Settles held fixes, and keeps the current smoothed position if it has
   * moved since the last kept point but less than the minimum step (call at
   * the end of a walk).
   */
  flush(): void {
    this.resolvePending(false);
    if (!this.est && this.startup.length > 0) {
      const fixes = this.startup;
      this.startup = [];
      for (const f of fixes) this.accept(f, false);
    }
    if (!this.est || !this.lastKept) return;
    const d = Math.hypot(this.est.x - this.lastKept.x, this.est.y - this.lastKept.y);
    if (d >= 1 && this.est.t > this.lastKept.t) {
      this.keep(this.est.x, this.est.y, this.est.t, this.est.p00);
    }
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

  /** Kept points before this index are final; later ones may still be undone. */
  get stableLength(): number {
    return this.checkpoints[0]?.keptLength ?? this.kept.length;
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

  // -------------------------------------------------------------------------
  // Paths for one fix

  /** A fix worse than `maxAccuracyM`: dropped, unless it can bridge a long gap. */
  private pushPoor(f: Fix): FixOutcome {
    const bridging =
      f.acc <= this.o.bridgeMaxAccuracyM &&
      this.est !== undefined &&
      !this.pending &&
      this.lastGoodT !== undefined &&
      f.t - this.lastGoodT > this.o.bridgeAfterSec * 1000 &&
      (!this.anchor || this.reachable(this.anchor, f));
    if (!bridging) {
      this.c.droppedAccuracy++;
      return 'dropped-accuracy';
    }
    // Bridged fixes never start or trigger an undo.
    this.checkpoints = [];
    this.surprise = undefined;
    this.c.bridged++;
    return this.accept(f, true);
  }

  /** Before the first point of a segment: wait for fixes that agree. */
  private pushStartup(f: Fix): FixOutcome {
    const buf = this.startup;
    const prev = buf[buf.length - 1];
    if (prev && !this.reachable(prev, f)) {
      this.c.droppedStartup += buf.length;
      buf.length = 0;
    }
    buf.push(f);
    if (buf.length < this.o.startConfirmFixes) return 'held';
    this.startup = [];
    let outcome: FixOutcome = 'held';
    for (const b of buf) outcome = this.accept(b, false);
    return outcome;
  }

  /** A jump back is being confirmed: hold fixes until it is settled. */
  private pushPending(f: Fix): FixOutcome {
    const p = this.pending!;
    const last = p.fixes[p.fixes.length - 1]!;
    const agrees =
      this.reachable(last, f) &&
      Math.hypot(f.x - p.from.x, f.y - p.from.y) >= this.o.excursionMinM &&
      this.lineDistance(p.cp, f) <= this.returnRadius(p.cp, f);
    if (!agrees) return this.resolvePending(false, f);
    p.fixes.push(f);
    if (p.fixes.length < this.o.returnConfirmFixes) return 'held';
    return this.resolvePending(true);
  }

  /**
   * Settles a jump-back candidate: undo the excursion and replay the held
   * fixes, or replay them as ordinary fixes (the first can't start a new
   * candidate). `extra` is a fix that arrived and broke the confirmation.
   */
  private resolvePending(confirmed: boolean, extra?: Fix): FixOutcome {
    const p = this.pending;
    if (!p) return extra ? this.process(extra, true) : 'held';
    this.pending = undefined;
    const fixes = extra ? [...p.fixes, extra] : p.fixes;
    if (confirmed) this.rollback(p.cp);
    let outcome: FixOutcome = 'held';
    fixes.forEach((f, i) => {
      outcome = this.pending ? this.pushPending(f) : this.process(f, confirmed || i > 0);
    });
    return outcome;
  }

  /** An ordinary good fix after start-up. */
  private process(f: Fix, allowReturn: boolean): FixOutcome {
    const maxAge = this.o.excursionMaxSec * 1000;
    this.checkpoints = this.checkpoints.filter((cp) => f.t - cp.anchor.t <= maxAge);

    const outcome = this.gate(f);
    if (allowReturn && !this.anchorBridged && this.jumpFromAnchor(f)) {
      // Newest first: the latest saved state the stream jumps back to.
      for (let i = this.checkpoints.length - 1; i >= 0; i--) {
        const cp = this.checkpoints[i]!;
        if (this.c.accepted > cp.acceptedAt && this.startsReturn(cp, f)) {
          this.pending = { cp, from: this.anchor!, fixes: [f] };
          return this.o.returnConfirmFixes <= 1 ? this.resolvePending(true) : 'held';
        }
      }
    }
    if (
      outcome === 'dropped-speed' &&
      !this.anchorBridged &&
      this.anchor &&
      Math.hypot(f.x - this.anchor.x, f.y - this.anchor.y) >= this.o.excursionMinM
    ) {
      // A fast jump: remember the state before it, or before the last fix if
      // that one was already off the walker's line (the jump's first step).
      this.saveCheckpoint(this.surprise ?? this.checkpoint());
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
        this.checkpoints = [];
        this.surprise = undefined;
        this.est = undefined;
        this.lastKept = undefined;
        this.history = [];
        this.stillAt = undefined;
        this.pendingBreak = this.kept.length > 0;
        return this.accept(f, false);
      }
      return outcome;
    }

    const jumped = this.jumpFromAnchor(f);
    const afterRejection = this.rejected.length > 0;
    this.checkpoints = this.checkpoints.filter((cp) => {
      if (this.c.accepted === cp.acceptedAt) {
        // First fix through after the jump that saved it: if it's on the
        // walker's own line rather than where the jump went, the jump was a
        // spike and there's nothing to undo.
        if (!afterRejection) return true;
        const nearJump = this.rejected.some(
          (r) => Math.hypot(r.x - f.x, r.y - f.y) < this.o.excursionMinM,
        );
        return nearJump && this.lineDistance(cp, f) >= this.o.excursionMinM;
      }
      // Walked back onto the saved line without a jump: nothing to undo.
      return jumped || this.lineDistance(cp, f) >= this.o.excursionMinM / 2;
    });
    // A fix well off the predicted line may be an excursion creeping in
    // without a fast step (its fixes report poor accuracy, so the speed gate
    // allows more slack): save the state before it too, unless one is
    // already waiting.
    const off = this.est !== undefined && this.offLine(this.est, f);
    this.surprise = off ? this.checkpoint() : undefined;
    if (off && this.checkpoints.length === 0) this.saveCheckpoint(this.surprise!);
    return this.accept(f, false);
  }

  private saveCheckpoint(cp: Checkpoint): void {
    const newest = this.checkpoints[this.checkpoints.length - 1];
    if (newest && newest.acceptedAt === cp.acceptedAt) return;
    this.checkpoints.push(cp);
    if (this.checkpoints.length > MAX_CHECKPOINTS) this.checkpoints.shift();
  }

  // -------------------------------------------------------------------------
  // Excursions

  /** The current state, to return to if an excursion starts here. */
  private checkpoint(): Checkpoint {
    return {
      anchor: this.anchor!,
      anchorBridged: this.anchorBridged,
      est: { ...this.est! },
      lastKept: this.lastKept ? { ...this.lastKept } : undefined,
      pendingBreak: this.pendingBreak,
      dist: this.dist,
      moving: this.moving,
      keptLength: this.kept.length,
      breakLength: this.breakIdx.length,
      history: this.history.slice(),
      stillAt: this.stillAt ? { ...this.stillAt } : undefined,
      acceptedAt: this.c.accepted,
      peakOffM: 0,
    };
  }

  /**
   * Distance from `f` to where the checkpoint says the walker should be by
   * `f.t`: a stretch of its line of travel around the predicted position,
   * ± (3 m + 10% of the distance it would have walked), allowing for small
   * changes of pace. Kept narrow so a jump along the line of travel still
   * counts as off it.
   */
  private lineDistance(cp: Checkpoint, f: { x: number; y: number; t: number }): number {
    const e = cp.est;
    const speed = Math.hypot(e.vx, e.vy);
    const dt = Math.max(0, (f.t - e.t) / 1000);
    if (speed < 0.1) return Math.hypot(f.x - e.x, f.y - e.y);
    const ux = e.vx / speed;
    const uy = e.vy / speed;
    const centre = speed * dt;
    const half = 3 + 0.1 * centre;
    const along = Math.max(
      Math.max(0, centre - half),
      Math.min(centre + half, (f.x - e.x) * ux + (f.y - e.y) * uy),
    );
    return Math.hypot(f.x - (e.x + ux * along), f.y - (e.y + uy * along));
  }

  /** How close to the line a jump back must land. */
  private returnRadius(cp: Checkpoint, f: Fix): number {
    const speed = Math.hypot(cp.est.vx, cp.est.vy);
    const dt = Math.max(0, (f.t - cp.est.t) / 1000);
    return Math.max(this.o.excursionMinM, f.acc) + 0.1 * speed * dt;
  }

  /**
   * `f` jumped onto the checkpoint's line after the stream had been clearly
   * off it (now, or at its furthest since), and is plausible from the
   * checkpoint's anchor.
   */
  private startsReturn(cp: Checkpoint, f: Fix): boolean {
    if (!this.anchor || !this.reachable(cp.anchor, f)) return false;
    const r = this.returnRadius(cp, f);
    const off = Math.max(cp.peakOffM, this.lineDistance(cp, this.anchor));
    return this.lineDistance(cp, f) <= r && off >= r + this.o.excursionMinM / 2;
  }

  private rollback(cp: Checkpoint): void {
    this.c.droppedExcursion += this.c.accepted - cp.acceptedAt;
    this.c.accepted = cp.acceptedAt;
    this.anchor = cp.anchor;
    this.anchorBridged = cp.anchorBridged;
    this.est = cp.est;
    this.lastKept = cp.lastKept;
    this.apex = undefined;
    this.pendingBreak = cp.pendingBreak;
    this.dist = cp.dist;
    this.moving = cp.moving;
    this.kept.length = cp.keptLength;
    this.breakIdx.length = cp.breakLength;
    this.history = cp.history;
    this.stillAt = cp.stillAt;
    this.rejected = [];
    this.checkpoints = this.checkpoints.slice(0, this.checkpoints.indexOf(cp));
    this.surprise = undefined;
  }

  /**
   * The step from the anchor to `f` is a jump: at least `excursionMinM` / 2
   * and faster than `maxSpeedKmh`, ignoring accuracy. (A long step after a
   * fix gap is not a jump.)
   */
  private jumpFromAnchor(f: Fix): boolean {
    if (!this.anchor) return false;
    const d = Math.hypot(f.x - this.anchor.x, f.y - this.anchor.y);
    const dt = (f.t - this.anchor.t) / 1000;
    return d >= this.o.excursionMinM / 2 && d > this.maxSpeedMps * dt;
  }

  /** The fix is at least half an excursion away from where the walker was heading. */
  private offLine(e: Estimate, f: Fix): boolean {
    const p = this.predict(e, f.t, false);
    return Math.hypot(f.x - p.x, f.y - p.y) >= this.o.excursionMinM / 2;
  }

  // -------------------------------------------------------------------------
  // Gates and smoothing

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

  private accept(f: Fix, bridged: boolean): FixOutcome {
    this.rejected = [];
    this.anchor = f;
    this.anchorBridged = bridged;
    this.c.accepted++;
    if (!bridged) this.lastGoodT = f.t;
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
    const e = this.est;
    if (!bridged) {
      for (const cp of this.checkpoints)
        cp.peakOffM = Math.max(cp.peakOffM, this.lineDistance(cp, f));
    }
    this.history.push({ t: e.t, x: e.x, y: e.y });
    const horizon = e.t - (this.o.stillWindowSec + 10) * 1000;
    while (this.history.length > 2 && this.history[1]!.t <= horizon) this.history.shift();

    if (!this.lastKept) {
      this.keep(e.x, e.y, e.t, e.p00);
      return 'kept';
    }
    const minStep = bridged
      ? Math.max(this.o.minMoveM, f.acc / 2)
      : Math.max(this.o.minMoveM, Math.sqrt(e.p00));
    const still = this.standingStill(f.acc);
    let step = Math.hypot(e.x - this.lastKept.x, e.y - this.lastKept.y);
    if (!this.apex || step > this.apex.d) {
      this.apex = { x: e.x, y: e.y, t: e.t, p00: e.p00, d: step };
    }
    const ap = this.apex;
    if (
      !still &&
      step < minStep &&
      (this.recentSpeed() ?? Infinity) >= this.o.stillSpeedMps &&
      ap.d >= Math.max(APEX_MIN_M, minStep / 2) &&
      Math.hypot(e.x - ap.x, e.y - ap.y) >= minStep &&
      // Turned back by more than 90°.
      (ap.x - this.lastKept.x) * (e.x - ap.x) + (ap.y - this.lastKept.y) * (e.y - ap.y) < 0
    ) {
      // The track turned back before reaching a full step (a U-turn at the
      // end of a short detour): keep the turning point, or the minimum step
      // would cut the tip off.
      this.keep(ap.x, ap.y, ap.t, ap.p00);
      step = Math.hypot(e.x - ap.x, e.y - ap.y);
    }
    if (step >= minStep && !still) {
      this.keep(e.x, e.y, e.t, e.p00);
      return 'kept';
    }
    return 'smoothed';
  }

  /** The smoothed position at least `secAgo` before the current one. */
  private historyAt(secAgo: number): { t: number; x: number; y: number } | undefined {
    const cutoff = this.est!.t - secAgo * 1000;
    let found: { t: number; x: number; y: number } | undefined;
    for (const h of this.history) {
      if (h.t <= cutoff) found = h;
      else break;
    }
    return found;
  }

  /** Smoothed speed over the last 20 s (m/s), or undefined without 20 s of history. */
  private recentSpeed(): number | undefined {
    const e = this.est!;
    const recent = this.historyAt(STILL_SPEED_SEC);
    if (!recent) return undefined;
    return Math.hypot(e.x - recent.x, e.y - recent.y) / ((e.t - recent.t) / 1000);
  }

  /**
   * Standing still: slow over the last 20 s and barely moved over the last
   * minute (or at least the last 30 s at the start of a segment). Once still,
   * the walker stays still until they are max(`stillMinMoveM`, accuracy)
   * from where the stop began and moving again, so drifting fixes at a café
   * table don't add distance.
   */
  private standingStill(acc: number): boolean {
    const e = this.est!;
    const radius = Math.max(this.o.stillMinMoveM, acc);
    const speed = this.recentSpeed();
    if (this.stillAt) {
      const away = Math.hypot(e.x - this.stillAt.x, e.y - this.stillAt.y);
      if (away < radius || speed === undefined || speed < this.o.stillSpeedMps) return true;
      this.stillAt = undefined;
      return false;
    }
    const first = this.history[0];
    const old =
      this.historyAt(this.o.stillWindowSec) ??
      (first && e.t - first.t >= STILL_MIN_WINDOW_SEC * 1000 ? first : undefined);
    if (!old || speed === undefined) return false;
    const moved = Math.hypot(e.x - old.x, e.y - old.y);
    if (speed >= this.o.stillSpeedMps || moved >= radius) return false;
    // Centre the stop on the recent positions.
    const recent = this.history.filter((h) => h.t >= old.t);
    this.stillAt = {
      x: recent.reduce((sum, h) => sum + h.x, 0) / recent.length,
      y: recent.reduce((sum, h) => sum + h.y, 0) / recent.length,
    };
    return true;
  }

  private keep(x: number, y: number, t: number, p00: number): void {
    if (this.lastKept && !this.pendingBreak) {
      const step = Math.hypot(x - this.lastKept.x, y - this.lastKept.y);
      const dt = (t - this.lastKept.t) / 1000;
      this.dist += step;
      this.moving +=
        dt <= this.o.pauseAfterSec ? dt : Math.min(dt, step / Math.max(this.o.slowWalkMps, 1e-6));
    }
    if (this.pendingBreak) {
      this.breakIdx.push(this.kept.length);
      this.pendingBreak = false;
    }
    const [lng, lat] = this.toPosition(x, y);
    this.kept.push({ lat, lng, t, accuracy: Math.sqrt(p00) });
    this.lastKept = { x, y, t };
    this.apex = undefined;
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
