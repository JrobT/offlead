import type { RouterId } from './router/types';

/**
 * Upstream circuit breakers, one per router. After ORS says "slow down" or
 * "quota gone", every request for the next 60 s is answered without calling
 * ORS, so a quota-exhausted key is not hammered by full fan-outs. After a
 * GraphHopper outage (every call failed) requests skip it for 30 s instead of
 * each paying the 5 s timeout before the ORS fallback.
 *
 * State is per isolate (module level): a best-effort guard, not a global one.
 */
export class Breaker {
  private busyUntil = 0;
  constructor(readonly durationMs: number) {}

  isBusy(now = Date.now()): boolean {
    return now < this.busyUntil;
  }

  trip(now = Date.now()): void {
    this.busyUntil = now + this.durationMs;
  }

  reset(): void {
    this.busyUntil = 0;
  }
}

export const BREAKER_MS = 60_000;
export const GRAPHHOPPER_BREAKER_MS = 30_000;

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
