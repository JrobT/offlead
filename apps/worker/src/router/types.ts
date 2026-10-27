import type { LatLng, LoopCandidate } from '@offlead/core';

export type RouterId = 'graphhopper' | 'ors';

export interface RouteResult {
  distanceMeters: number;
  durationSeconds: number;
  /** [lng, lat] positions. */
  coordinates: [number, number][];
}

/**
 * A routing backend. `loop` returns `null` for an unusable (empty) result and
 * throws `RouterError` on HTTP, network or timeout failures. Neither errors nor
 * logs may carry coordinates.
 */
export interface RequestOptions {
  /** Lets the caller cancel sibling requests once one reports a quota problem. */
  signal?: AbortSignal | undefined;
  /** This call's deadline in ms; the router's own default when absent. */
  timeoutMs?: number | undefined;
}

export interface LoopRouter {
  readonly id: RouterId;
  /**
   * One round-trip walking loop of about `targetMeters` (the length the user
   * wants; the router applies its own overshoot calibration).
   */
  loop(
    start: LatLng,
    targetMeters: number,
    seed: number,
    options?: RequestOptions,
  ): Promise<LoopCandidate | null>;
  /** Walking directions between two points. */
  route(from: LatLng, to: LatLng, options?: RequestOptions): Promise<RouteResult | null>;
}

/** An upstream failure. `upstreamStatus` is 0 for network errors, timeouts and aborts. */
export class RouterError extends Error {
  readonly router: RouterId;
  readonly upstreamStatus: number;
  constructor(router: RouterId, upstreamStatus: number) {
    super(`${router} request failed (${upstreamStatus})`);
    this.name = 'RouterError';
    this.router = router;
    this.upstreamStatus = upstreamStatus;
  }
}

export type WayKindRange = [number, number, 'path' | 'road' | 'other'];

/** Sorts by start and merges neighbouring ranges of the same kind. */
export function mergeWayKinds(ranges: readonly WayKindRange[]): WayKindRange[] {
  const sorted = [...ranges]
    .filter(([from, to]) => to > from)
    .sort((a, b) => a[0] - b[0])
    .map((r): WayKindRange => [r[0], r[1], r[2]]);
  const out: WayKindRange[] = [];
  for (const range of sorted) {
    const last = out[out.length - 1];
    if (last && last[2] === range[2] && last[1] === range[0]) last[1] = range[1];
    else out.push(range);
  }
  return out;
}
