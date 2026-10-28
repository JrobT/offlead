// Bucket labels for event dimensions (SPEC F15). A dimension is a short label
// the Worker accepts only if it can't carry a position or an id (`isAllowedDim`
// in core): never a raw duration, distance or id.

/** Walk length, as the dimension of `walk_completed`. */
export function durationBucket(durationSec: number): string {
  const min = durationSec / 60;
  if (!Number.isFinite(min) || min < 5) return '<5min';
  if (min < 20) return '5-20min';
  if (min < 40) return '20-40min';
  if (min < 60) return '40-60min';
  if (min < 90) return '60-90min';
  return '90+min';
}

/**
 * How much of the loop was walked, as a whole percentage 0..100, for
 * `walk_completed`'s value. 0 for a walk that followed no loop.
 */
export function completionPct(walkedMeters: number, loopMeters: number | undefined): number {
  if (!loopMeters || loopMeters <= 0 || !Number.isFinite(walkedMeters)) return 0;
  return Math.round(Math.min(1, Math.max(0, walkedMeters / loopMeters)) * 100);
}

/** Time from asking for loops to showing them, as part of `loops_shown`'s dimension. */
export function latencyBucket(latencyMs: number): string {
  if (!Number.isFinite(latencyMs) || latencyMs < 2000) return '<2s';
  if (latencyMs < 5000) return '2-5s';
  if (latencyMs < 10_000) return '5-10s';
  return '10s+';
}
