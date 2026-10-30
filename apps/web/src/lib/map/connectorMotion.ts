// The bin line's motion (DESIGN.md §5, M8): it draws from the walker towards the bin when it is
// shown, and fades out when it is hidden. MapLibre has no `line-trim-offset` (and a `line-gradient`
// cannot be dashed), so the draw is the line's own geometry growing, one `setData` per frame on a
// source of one two-point feature; the fade is `line-opacity`.
import { distanceMeters, lineLengthMeters, type Line, type Position } from '@offlead/core';
import { dur } from '../../ui/motion/tokens';
import { pointAtFraction } from './lines';

/** The line draws over 600 ms on `ease-in-out` (a route line, DESIGN.md §5, M8). */
export const CONNECTOR_DRAW_MS = 600;
/** It fades out over `dur-quick`; under reduced motion it fades in and out over `dur-reduced`. */
export const CONNECTOR_FADE_OUT_MS = dur.quick;
export const CONNECTOR_FADE_REDUCED_MS = dur.reduced;

/** Where the bin line's motion is: `entering` (drawing), `exiting` (fading out) or `settled`. */
export type ConnectorMotionState = 'entering' | 'exiting' | 'settled';

/**
 * The first `share` (0–1) of a line by distance, as a line ending at that point. A dashed line
 * keeps its dashes where they were, so a growing one reads as drawn rather than stretched.
 */
export function partialLine(line: Line, share: number): Line {
  const first = line[0];
  if (!first || share <= 0) return first ? [first] : [];
  if (share >= 1) return line;
  const limit = lineLengthMeters(line) * share;
  const out: Line = [first];
  let walked = 0;
  for (let i = 1; i < line.length; i += 1) {
    walked += distanceMeters(line[i - 1] as Position, line[i] as Position);
    if (walked >= limit) break;
    out.push(line[i] as Position);
  }
  out.push(pointAtFraction(line, share) as Position);
  return out;
}
