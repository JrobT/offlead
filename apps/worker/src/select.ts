import { SHORT_WALK_MAX_METERS } from '@offlead/core';

/**
 * GraphHopper only: one round trip is a draw from a wide spread (the length
 * after spur trimming runs from about 0.6x to 2x the target at 15 to 20
 * minutes, and only 15% to 25% of draws fall in the client's +-10% window),
 * and many of the loops that fit are under the client's green bar
 * (docs/evidence/C6-C7, STRICT-LIVE: 71% of loops out of the window, 62% of
 * the rest under the green bar). So the Worker generates more loops than a
 * client asks for and returns them all: the client judges every one (length
 * after trimming, green, shape), and a top-up asks for fresh seeds.
 */
export const OVERSAMPLE_UP_TO_METERS = SHORT_WALK_MAX_METERS;
/**
 * Loops generated (and returned) per loop asked for, rounded up, when a
 * client sends `count` (at most 8). 1 turns oversampling off.
 */
export const OVERSAMPLE_FACTOR = 1.5;

/** How many loops to generate and return for an explicit `count`, at a target length. */
export function poolSize(count: number, targetMeters: number): number {
  return targetMeters <= OVERSAMPLE_UP_TO_METERS ? Math.ceil(count * OVERSAMPLE_FACTOR) : count;
}

/**
 * Loops one call generates and returns when GraphHopper is the router and the
 * client leaves `count` out (the app always does), at every length. GraphHopper
 * answers a round trip in 10 to 30 ms (docs/evidence/GH-EV) on our own
 * fixed-price server, so the limit is the Worker's: the free plan's 50
 * subrequests (`GRAPHHOPPER_SUBREQUESTS`). docs/evidence/MORE-LOOPS measured it.
 */
export const GRAPHHOPPER_POOL = 30;

/**
 * Workers Free: 50 subrequests per request, and the Cache API's calls share
 * them (developers.cloudflare.com/workers/platform/limits, checked 2026-10-30).
 */
export const SUBREQUEST_LIMIT = 50;
/**
 * D1 round trips one `POST /loops` makes at most (loops.test.ts counts them):
 * the request id's check, the daily cap's read, the request id's record with
 * the charge (one batch), the GraphHopper and the ORS reservations. Counted
 * here although Cloudflare lists D1 under a separate 1,000 for internal
 * services: conservative.
 */
export const D1_SUBREQUESTS = 5;
/** The most ORS calls one request makes when ORS is only the fallback behind GraphHopper. */
export const ORS_FALLBACK_MAX_CALLS = 4;
/** An ORS fallback's subrequests: a cache read, a call and a cache write per seed. */
export const ORS_FALLBACK_SUBREQUESTS = 3 * ORS_FALLBACK_MAX_CALLS;
/**
 * What GraphHopper may use of one request's subrequests: its cache blocks
 * (a read and a write each) and one call per seed, with room kept for D1 and a
 * full ORS fallback.
 */
export const GRAPHHOPPER_SUBREQUESTS = SUBREQUEST_LIMIT - D1_SUBREQUESTS - ORS_FALLBACK_SUBREQUESTS;
