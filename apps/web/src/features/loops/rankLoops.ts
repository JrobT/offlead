// From router candidates to the `Loop` records the cards show (T10). Pure:
// the hook does the fetching and saving, this does the scoring, picking,
// off-lead estimate and naming, all with `@offlead/core`.
import {
  encodePolyline,
  excludeShown,
  favouriteMatcher,
  loopDirection,
  loopId,
  nameLoops,
  OffLeadEstimator,
  minGreenShareFor,
  pickBest,
  placesPassed,
  prepareAreas,
  scoreCandidates,
  type AreaContext,
  type LatLng,
  type Line,
  type Loop,
  type LoopCandidate,
  type OffLeadScore,
  type Pace,
  type ScoredLoop,
  type Shortfall,
} from '@offlead/core';
import { strings } from '../../strings';

/** Loops shown at once (SPEC F3). */
export const LOOPS_SHOWN = 3;

export interface ShownLoop {
  id: string;
  line: Line;
}

export interface RankInput {
  candidates: readonly LoopCandidate[];
  targetMeters: number;
  start: LatLng;
  area: Pick<AreaContext, 'green' | 'roads' | 'places' | 'coverage'>;
  /** Tracks of walks from the last 7 days (`recentTracks`). */
  recentTracks: readonly Line[];
  favouriteIds: readonly string[];
  /** Loops already shown for this query (a shuffle never repeats them). */
  shown: readonly ShownLoop[];
  pace: Pace;
  now: number;
}

export interface Ranked {
  /** Best first, at most LOOPS_SHOWN. */
  loops: Loop[];
  /** Null when LOOPS_SHOWN loops passed. */
  shortfall: Shortfall | null;
  /** Every candidate as scored (for the dev page and logs). */
  scored: ScoredLoop[];
  /** Candidates dropped because they repeat a loop already shown. */
  repeats: number;
  /** Why each candidate that wasn't picked was dropped, by seed (logs and the dev page). */
  dropped: { seed: number; reason: string; detail: string }[];
}

const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places;

export function rankLoops(input: RankInput): Ranked {
  const { start, area } = input;
  const green = prepareAreas(area.green);
  const estimator = new OffLeadEstimator(
    { green: area.green, roads: area.roads, coverage: area.coverage },
    [start.lng, start.lat],
  );
  // Scoring asks for the estimate per (trimmed) candidate; keep it for the record.
  const offLead = new Map<number, OffLeadScore>();
  const estimateFor = (c: LoopCandidate) => {
    let o = offLead.get(c.seed);
    if (!o) {
      o = estimator.estimate(c.coordinates as Line);
      offLead.set(c.seed, o);
    }
    return o;
  };

  const scored = scoreCandidates(input.candidates, {
    targetMeters: input.targetMeters,
    green,
    recentTracks: input.recentTracks,
    isFavourite: favouriteMatcher(input.favouriteIds),
    offLeadEstimate: (c) => estimateFor(c).score,
  });
  const { kept, repeats } = excludeShown(scored, input.shown);
  const {
    picks,
    shortfall: picked,
    dropped,
  } = pickBest(kept, LOOPS_SHOWN, {
    minGreenShare: minGreenShareFor(input.targetMeters),
  });

  // Nothing new because the router only had loops already shown: say so.
  let shortfall = picked;
  if (
    picked &&
    repeats.length > 0 &&
    (picked.reason === 'none_in_window' || picked.reason === 'too_few_in_window')
  ) {
    shortfall = { ...picked, reason: 'too_similar' };
  }

  const described = picks.map((pick) => {
    const line = pick.candidate.coordinates as Line;
    return {
      pick,
      line,
      passed: placesPassed(line, area.places, area.green),
      direction: loopDirection(line, start),
    };
  });
  const names = nameLoops(described, strings.loops.naming);

  const loops = described.map(({ pick, line, passed }, i): Loop => {
    const geometry = encodePolyline(line);
    const distanceM = Math.round(pick.candidate.distanceMeters);
    return {
      id: loopId(geometry),
      geometry,
      distanceM,
      estDurationSec: Math.round((distanceM / input.pace.metresPerMinute) * 60),
      greenShare: round(pick.metrics.greenShare, 3),
      offLead: estimateFor(pick.candidate),
      pins: [],
      parksPassed: [...new Set(passed.flatMap((p) => (p.parkId ? [p.parkId] : [])))],
      autoName: names[i]!,
      seed: pick.candidate.seed,
      start: { lat: start.lat, lng: start.lng },
      createdAt: input.now,
    };
  });

  return {
    loops,
    shortfall,
    scored,
    repeats: repeats.length,
    dropped: [
      ...repeats.map((r) => ({
        seed: r.candidate.seed,
        reason: 'already_shown',
        detail: 'repeats a loop shown',
      })),
      ...dropped.map((d) => ({ seed: d.loop.candidate.seed, reason: d.reason, detail: d.detail })),
    ],
  };
}
