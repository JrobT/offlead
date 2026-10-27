/**
 * Upstream circuit breaker. After ORS says "slow down" or "quota gone", every
 * request for the next 60 s is answered 503 without calling ORS, so a
 * quota-exhausted key is not hammered by full fan-outs.
 *
 * State is per isolate (module level): a best-effort guard, not a global one.
 */
export const BREAKER_MS = 60_000;

/** 429 = per-minute rate limit; 403 = daily quota exhausted (community-reported, not in ORS docs). */
export const BUSY_STATUSES: readonly number[] = [429, 403];

let busyUntil = 0;

export function isBusy(now = Date.now()): boolean {
  return now < busyUntil;
}

export function tripBreaker(now = Date.now()): void {
  busyUntil = now + BREAKER_MS;
}

export function resetBreaker(): void {
  busyUntil = 0;
}
