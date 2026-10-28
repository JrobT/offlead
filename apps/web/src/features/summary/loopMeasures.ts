// Green share and parks for a walk from the loop it followed. The reasoning is in
// finishWalk.ts. Pure: no database.
import { nearShare, type Line, type Loop, type WalkSummary } from '@offlead/core';
import { decodeLoopLine } from '../loops/polyline';

export const FOLLOW_RADIUS_M = 40;
export const FOLLOW_MIN_SHARE = 0.6;
export const PROGRESS_ALL = 0.9;
/**
 * Below this share of the loop walked, nothing is borrowed from it: standing at
 * the start (found on the A15: 40 m "walked", 49% green) is on the loop's line
 * but says nothing about the loop.
 */
export const MIN_PROGRESS = 0.15;

export interface LoopMeasures {
  greenShare: number;
  parksPassed: string[];
}

/** Green share and parks for a walk, taken from the loop it followed. Pure. */
export function measuresFromLoop(
  summary: Pick<WalkSummary, 'cleanTrack' | 'distanceM'>,
  loop: Loop | undefined,
  loopLine: Line = loop ? decodeLoopLine(loop.geometry) : [],
): LoopMeasures {
  const none: LoopMeasures = { greenShare: 0, parksPassed: [] };
  if (!loop || loopLine.length < 2 || summary.cleanTrack.length < 2) return none;
  const walked: Line = summary.cleanTrack.map((p) => [p.lng, p.lat]);
  const followed = nearShare(walked, [loopLine], { radiusMeters: FOLLOW_RADIUS_M });
  if (followed < FOLLOW_MIN_SHARE) return none;
  const progress = loop.distanceM > 0 ? Math.min(1, summary.distanceM / loop.distanceM) : 0;
  if (progress < MIN_PROGRESS) return none;
  const parks = [...new Set(loop.parksPassed)];
  const count = progress >= PROGRESS_ALL ? parks.length : Math.floor(parks.length * progress);
  return { greenShare: loop.greenShare, parksPassed: parks.slice(0, count) };
}
