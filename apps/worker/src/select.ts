import { SHORT_WALK_MAX_METERS } from '@offlead/core';

/**
 * GraphHopper only: one round trip is a draw from a wide spread (the length
 * after spur trimming runs from about 0.6x to 2x the target at 15 to 20
 * minutes, and only 15% to 25% of draws fall in the client's +-10% window),
 * and at short targets many of the loops that fit are under the client's
 * green bar (docs/evidence/C6-C7). So for targets up to this length the
 * Worker generates more loops than `count` and returns them all: the client
 * judges every one (length after trimming, green, shape), and a top-up asks
 * for fresh seeds.
 * 3,240 m is 45 minutes at the default pace, the client's short-walk length
 * (`SHORT_WALK_MAX_METERS` in core); beyond it `count` candidates already give
 * at least 3 in the window nearly every time (docs/evidence/GH-CAL).
 */
export const OVERSAMPLE_UP_TO_METERS = SHORT_WALK_MAX_METERS;
/**
 * Loops generated (and returned) per loop asked for, rounded up. Bounded by
 * the free plan's 50 subrequests: each loop costs a cache read, a GraphHopper
 * call and a cache write, so 12 loops are 36 and the rest of a request (D1 and
 * the fallback) fits under 50, while 16 would not. 1 turns oversampling off.
 */
export const OVERSAMPLE_FACTOR = 1.5;

/** How many loops to generate and return for `count`, at a target length. */
export function poolSize(count: number, targetMeters: number): number {
  return targetMeters <= OVERSAMPLE_UP_TO_METERS ? Math.ceil(count * OVERSAMPLE_FACTOR) : count;
}
