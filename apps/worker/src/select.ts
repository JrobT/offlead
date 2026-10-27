import { trimCandidate, withinWindow, type LoopCandidate } from '@offlead/core';

/**
 * GraphHopper only: one round trip is a draw from a wide spread (the length
 * after spur trimming runs from about 0.6x to 2x the target at 15 to 20
 * minutes, and only 15% to 20% of draws fall in the client's +-10% window), so
 * for targets up to this length the Worker generates more loops than it
 * returns and keeps the ones that fit (see `selectByLength`).
 * 3,240 m is 45 minutes at the default pace; beyond it 16 candidates already
 * give at least 3 in the window nearly every time (docs/evidence/GH-CAL).
 */
export const OVERSAMPLE_UP_TO_METERS = 3_240;
/**
 * Loops generated per loop returned, rounded up. Bounded by the free plan's 50
 * subrequests: each loop costs a cache read, a GraphHopper call and a cache
 * write, so 12 loops are 36 and the rest of a request (D1 and the fallback)
 * fits under 50, while 16 would not.
 */
export const OVERSAMPLE_FACTOR = 1.5;

/** How many loops to generate to return `count`, for a target length. */
export function poolSize(count: number, targetMeters: number): number {
  return targetMeters <= OVERSAMPLE_UP_TO_METERS ? Math.ceil(count * OVERSAMPLE_FACTOR) : count;
}

/**
 * Keeps `count` of the candidates, preferring what the client can use: first
 * those whose length after spur trimming (the client trims with the same
 * `trimCandidate` before judging) is inside the +-10% window, lowest seed
 * first so the headings stay spread; then the rest, closest to the target
 * first. Nothing is trimmed when there is nothing to drop. The candidates are
 * returned as the router sent them (the client trims again).
 */
export function selectByLength(
  candidates: readonly LoopCandidate[],
  targetMeters: number,
  count: number,
): LoopCandidate[] {
  if (candidates.length <= count) return [...candidates];
  const measured = candidates.map((candidate) => {
    const length = trimCandidate(candidate).candidate.distanceMeters;
    return {
      candidate,
      inside: withinWindow(length, targetMeters),
      off: Math.abs(length - targetMeters),
    };
  });
  measured.sort((a, b) => {
    if (a.inside !== b.inside) return a.inside ? -1 : 1;
    return a.inside ? a.candidate.seed - b.candidate.seed : a.off - b.off;
  });
  return measured.slice(0, count).map((m) => m.candidate);
}
