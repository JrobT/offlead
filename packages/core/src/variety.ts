// Variety (SPEC §8 F3, decision 8: "New sniffs every day").
//
// - A loop that repeats walks from the last RECENT_WALK_DAYS days scores
//   lower: `scoreLoop`'s `variety` term charges SCORE_WEIGHTS.variety (0.3)
//   per unit of overlap, so repeating yesterday's loop exactly costs 30 points
//   of green. Favourites are exempt.
// - A shuffle never shows a loop already shown for the same query, even when
//   the router returns it again under a new seed.
import type { LoopCandidate } from './api';
import type { Line, Position } from './geo';
import { sharedShare } from './geometry';
import { encodePolyline, loopId } from './polyline';
import { DUPLICATE_SHARE, type ScoredLoop } from './scoring';
import type { Walk } from './walk';

/** Walks this recent count against a loop. */
export const RECENT_WALK_DAYS = 7;
const DAY_MS = 86_400_000;

/** The tracks of walks started in the last `days` days, as lines (oldest walks dropped). */
export function recentTracks(
  walks: readonly Pick<Walk, 'startedAt' | 'track'>[],
  now: number,
  days: number = RECENT_WALK_DAYS,
): Line[] {
  const since = now - days * DAY_MS;
  return walks
    .filter((w) => w.startedAt >= since && w.startedAt <= now && w.track.length >= 2)
    .map((w) => w.track.map((p): Position => [p.lng, p.lat]));
}

/** The id a candidate is saved under (hash of its encoded geometry). */
export function candidateLoopId(candidate: Pick<LoopCandidate, 'coordinates'>): string {
  return loopId(encodePolyline(candidate.coordinates as Line));
}

/** `ScoreContext.isFavourite` for a set of favourite loop ids. */
export function favouriteMatcher(
  favouriteIds: Iterable<string>,
): (candidate: LoopCandidate) => boolean {
  const ids = new Set(favouriteIds);
  if (ids.size === 0) return () => false;
  return (candidate) => ids.has(candidateLoopId(candidate));
}

export interface ShownFilter {
  kept: ScoredLoop[];
  /** Candidates that repeat a loop already shown. */
  repeats: ScoredLoop[];
}

/**
 * Drops candidates that repeat a loop already shown for this query: the same
 * id, or sharing more than `share` (default DUPLICATE_SHARE, 60%) of their
 * length with it.
 */
export function excludeShown(
  loops: readonly ScoredLoop[],
  shown: readonly { id: string; line: Line }[],
  share: number = DUPLICATE_SHARE,
): ShownFilter {
  if (shown.length === 0) return { kept: [...loops], repeats: [] };
  const ids = new Set(shown.map((s) => s.id));
  const kept: ScoredLoop[] = [];
  const repeats: ScoredLoop[] = [];
  for (const loop of loops) {
    const line = loop.candidate.coordinates as Line;
    const repeat =
      ids.has(candidateLoopId(loop.candidate)) ||
      shown.some((s) => sharedShare(line, s.line) > share);
    (repeat ? repeats : kept).push(loop);
  }
  return { kept, repeats };
}
