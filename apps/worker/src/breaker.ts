import type { RouterId } from './router/types';

/**
 * Upstream circuit breakers, one per router. After ORS says "slow down" or
 * "quota gone", every request for the next 60 s is answered without calling
 * ORS, so a quota-exhausted key is not hammered by full fan-outs. After
 * GraphHopper says "slow down" (429), or an outage (half the calls failed
 * with a 5xx, a network error or a timeout), requests skip it for 30 s instead of
 * each paying the 5 s timeout before the ORS fallback. A refused token (401 or
 * 403 from the proxy: GRAPHHOPPER_TOKEN wrong or rotated) skips it for 5
 * minutes, because it will not fix itself; changing the secret deploys a new
 * Worker version, whose isolates start with the breaker closed.
 *
 * State is per isolate (module level): a best-effort guard, not a global one.
 */
export class Breaker {
  private busyUntil = 0;
  constructor(readonly durationMs: number) {}

  isBusy(now = Date.now()): boolean {
    return now < this.busyUntil;
  }

  /** Opens the breaker for its duration, or `durationMs`; never shortens an open one. */
  trip(now = Date.now(), durationMs = this.durationMs): void {
    this.busyUntil = Math.max(this.busyUntil, now + durationMs);
  }

  reset(): void {
    this.busyUntil = 0;
  }
}

export const BREAKER_MS = 60_000;
export const GRAPHHOPPER_BREAKER_MS = 30_000;
/** How long a refused GraphHopper token keeps the Worker on ORS. */
export const GRAPHHOPPER_AUTH_BREAKER_MS = 5 * 60_000;

/** The GraphHopper proxy refused the token (`services/graphhopper/deploy/Caddyfile`). Every call will fail the same way. */
export const GRAPHHOPPER_AUTH_STATUSES: readonly number[] = [401, 403];

/**
 * GraphHopper (or a rate limit in front of it) says "slow down": trip the
 * breaker at once and stop the siblings, as for ORS, instead of spending a
 * full fan-out of reservations on 429s before the ORS fallback (review N5).
 */
export const GRAPHHOPPER_BUSY_STATUSES: readonly number[] = [429];

/**
 * A GraphHopper failure that counts towards its breaker: server-side (5xx,
 * network, timeout), "slow down" (429) or a refused token (review N5).
 */
export function graphHopperFailed(status: number): boolean {
  return (
    status === 0 ||
    status >= 500 ||
    GRAPHHOPPER_BUSY_STATUSES.includes(status) ||
    GRAPHHOPPER_AUTH_STATUSES.includes(status)
  );
}

/** 429 = per-minute rate limit; 403 = daily quota exhausted (community-reported, not in ORS docs). */
export const BUSY_STATUSES: readonly number[] = [429, 403];

const breakers: Record<RouterId, Breaker> = {
  ors: new Breaker(BREAKER_MS),
  graphhopper: new Breaker(GRAPHHOPPER_BREAKER_MS),
};

export function breakerFor(router: RouterId): Breaker {
  return breakers[router];
}

export function resetBreakers(): void {
  for (const b of Object.values(breakers)) b.reset();
}
