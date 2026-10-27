// Off-route detection (SPEC §8 F5, plan T13): more than 40 m off the loop for
// 10 s gives a `nudge` (haptic and a "Back this way" arrow); more than 60 s
// off gives `offerWayHome` ("Find a way home from here"). Brief wobbles give
// nothing.
//
// A state machine fed by fixes and driven only by fix timestamps: no timers,
// because Android freezes page timers with the screen off (T5 lesson). After
// a gap in fixes, the next fix catches the state up at once.
//
//   on ──(> offDistanceM)──▶ drifting ──(≥ nudgeAfterSec)──▶ off ──(≥ wayHomeAfterSec)──▶ farOff
//    ▲                         │ (≤ offDistanceM: a wobble, no event)       │                    │
//    └──────────── backOnRoute: ≤ backOnDistanceM for ≥ backOnAfterSec ◀────┴────────────────────┘
//
// Distance is to the nearest point of the whole line, so being on another
// part of the loop isn't "off route". Pure, DOM-free and Node-free.
import type { Line, Position } from './geo';
import { bearingDegrees, PreparedRoute, toPosition } from './routeLine';

export interface OffRouteOptions {
  /** Off route beyond this distance from the line (m). Default 40. */
  offDistanceM?: number;
  /**
   * Back on route within this distance (m), for hysteresis. Default 30;
   * never more than 75% of `offDistanceM`.
   */
  backOnDistanceM?: number;
  /** Off this long gives a nudge (s). Default 10. */
  nudgeAfterSec?: number;
  /** Off this long offers a way home (s). Default 60. */
  wayHomeAfterSec?: number;
  /** Back within `backOnDistanceM` this long ends an off-route episode (s). Default 3. */
  backOnAfterSec?: number;
  /** Fixes reporting worse accuracy are ignored (m). Default 20. */
  maxAccuracyM?: number;
}

export const OFF_ROUTE_DEFAULTS: Required<OffRouteOptions> = {
  offDistanceM: 40,
  backOnDistanceM: 30,
  nudgeAfterSec: 10,
  wayHomeAfterSec: 60,
  backOnAfterSec: 3,
  maxAccuracyM: 20,
};

export type OffRouteStatus = 'on' | 'drifting' | 'off' | 'farOff';
export type OffRouteEvent = 'nudge' | 'offerWayHome' | 'backOnRoute';

/** A fix for the detector: a position, its time and (optionally) its accuracy. */
export type OffRouteFix = ({ lat: number; lng: number } | { position: Position }) & {
  /** Epoch milliseconds. */
  t: number;
  accuracy?: number;
};

export interface OffRouteUpdate {
  status: OffRouteStatus;
  /** Set on the fix where something happens, otherwise null. */
  event: OffRouteEvent | null;
  /** Distance from the walker to the line (m). */
  distanceM: number;
  /** Seconds since the walker first went beyond `offDistanceM` this episode (0 when on). */
  offForSec: number;
  /** The nearest point on the line. */
  nearest: Position | undefined;
  /** Bearing from the walker to `nearest`, degrees clockwise from north. */
  bearingDeg: number | undefined;
  /** False when the fix was ignored (stale, out of order or inaccurate). */
  used: boolean;
}

/** Detects when a walker leaves the loop (or the way-home route). */
export class OffRouteDetector {
  private route: PreparedRoute;
  private readonly o: Required<OffRouteOptions>;
  private readonly backOnM: number;
  private status: OffRouteStatus = 'on';
  private offSince: number | undefined;
  private backSince: number | undefined;
  private lastT = -Infinity;
  private last: OffRouteUpdate = {
    status: 'on',
    event: null,
    distanceM: 0,
    offForSec: 0,
    nearest: undefined,
    bearingDeg: undefined,
    used: false,
  };

  constructor(line: Line | PreparedRoute, options: OffRouteOptions = {}) {
    this.route = line instanceof PreparedRoute ? line : new PreparedRoute(line);
    this.o = { ...OFF_ROUTE_DEFAULTS, ...options };
    this.backOnM = Math.min(this.o.backOnDistanceM, 0.75 * this.o.offDistanceM);
  }

  /** Swaps the line (for example to the way-home route) and resets to `on`. */
  setRoute(line: Line | PreparedRoute): void {
    this.route = line instanceof PreparedRoute ? line : new PreparedRoute(line);
    this.reset();
  }

  /** Back to `on`, keeping the line. */
  reset(): void {
    this.status = 'on';
    this.offSince = undefined;
    this.backSince = undefined;
  }

  get state(): OffRouteStatus {
    return this.status;
  }

  update(fix: OffRouteFix): OffRouteUpdate {
    const position = 'position' in fix ? fix.position : toPosition(fix);
    const { t } = fix;
    if (
      !Number.isFinite(t) ||
      t <= this.lastT ||
      (fix.accuracy !== undefined && !(fix.accuracy <= this.o.maxAccuracyM)) ||
      !Number.isFinite(position[0]) ||
      !Number.isFinite(position[1])
    ) {
      return { ...this.last, event: null, used: false };
    }
    this.lastT = t;

    const hit = this.route.nearestTo(position);
    const distanceM = hit ? hit.distanceM : Infinity;
    const nearest = hit ? this.route.toPosition(hit.x, hit.y) : undefined;
    const event = this.step(distanceM, t);
    this.last = {
      status: this.status,
      event,
      distanceM,
      offForSec: this.offSince === undefined ? 0 : (t - this.offSince) / 1000,
      nearest,
      bearingDeg: nearest && distanceM > 0 ? bearingDegrees(position, nearest) : undefined,
      used: true,
    };
    return this.last;
  }

  private step(d: number, t: number): OffRouteEvent | null {
    const o = this.o;
    const isOff = d > o.offDistanceM;
    switch (this.status) {
      case 'on':
        if (!isOff) return null;
        this.status = 'drifting';
        this.offSince = t;
        return null;
      case 'drifting': {
        if (!isOff) {
          // A wobble: back within the threshold before the nudge.
          this.status = 'on';
          this.offSince = undefined;
          return null;
        }
        const offFor = (t - this.offSince!) / 1000;
        if (offFor >= o.wayHomeAfterSec) {
          // A gap in fixes can skip the nudge; the bigger offer covers it.
          this.status = 'farOff';
          return 'offerWayHome';
        }
        if (offFor >= o.nudgeAfterSec) {
          this.status = 'off';
          return 'nudge';
        }
        return null;
      }
      case 'off':
      case 'farOff': {
        if (d <= this.backOnM) {
          this.backSince ??= t;
          if ((t - this.backSince) / 1000 >= o.backOnAfterSec) {
            this.status = 'on';
            this.offSince = undefined;
            this.backSince = undefined;
            return 'backOnRoute';
          }
          return null;
        }
        if (isOff) this.backSince = undefined;
        if (this.status === 'off' && (t - this.offSince!) / 1000 >= o.wayHomeAfterSec) {
          this.status = 'farOff';
          return 'offerWayHome';
        }
        return null;
      }
    }
  }
}
