// Walkers' off-lead reports on the loop cards (SPEC F6, plan Task 16).
//
// `GET /park-scores?bbox=` returns counts per park. A park's reports replace
// our estimate only from MIN_REPORTS answers; with fewer, the loop keeps the
// estimate rankLoops gave it ("Estimate" badge). A loop through several parks
// pools the counts of those that qualify.
import {
  bboxAround,
  ParkScoresResponseSchema,
  type BBox,
  type LatLng,
  type Loop,
  type OffLeadScore,
} from '@offlead/core';
import { getJson } from '../../lib/api/client';

type ParkScore = (typeof ParkScoresResponseSchema)['_output']['scores'][number];

/** Reports a park needs before walkers' answers replace the estimate. */
export const MIN_REPORTS = 3;
/** Reports at which confidence stops growing. */
const FULL_CONFIDENCE_REPORTS = 10;
/** Above any estimate's confidence (0.4), so a reported park shows "Walkers say". */
const REPORT_CONFIDENCE_FROM = 0.5;
const REPORT_CONFIDENCE_TO = 0.9;
/** The Worker refuses boxes wider than a degree; stay well inside. */
const MAX_RADIUS_M = 40_000;

/** `GET /park-scores` for a box; the Worker answers counts only. */
export async function fetchParkScores(bbox: BBox, signal?: AbortSignal): Promise<ParkScore[]> {
  const query = bbox.map((n) => n.toFixed(5)).join(',');
  const res = await getJson(
    `/park-scores?bbox=${query}`,
    ParkScoresResponseSchema,
    signal ? { signal } : {},
  );
  return res.scores;
}

/** The loop with walkers' score when its parks have enough reports; otherwise the same loop. */
export function applyParkScores(loop: Loop, scores: readonly ParkScore[]): Loop {
  const byPark = new Map(scores.map((s) => [s.parkId, s]));
  let yes = 0;
  let no = 0;
  let unsure = 0;
  for (const id of new Set(loop.parksPassed)) {
    const s = byPark.get(id);
    if (!s || s.yes + s.no + s.unsure < MIN_REPORTS) continue;
    yes += s.yes;
    no += s.no;
    unsure += s.unsure;
  }
  const total = yes + no + unsure;
  if (total < MIN_REPORTS) return loop;
  const share = Math.min(1, total / FULL_CONFIDENCE_REPORTS);
  const offLead: OffLeadScore = {
    // "Not sure" counts for half: it neither confirms nor denies.
    score: Math.round(((yes + unsure / 2) / total) * 100) / 100,
    confidence:
      Math.round(
        (REPORT_CONFIDENCE_FROM + (REPORT_CONFIDENCE_TO - REPORT_CONFIDENCE_FROM) * share) * 100,
      ) / 100,
    source: 'reports',
  };
  return { ...loop, offLead };
}

/**
 * The loops with walkers' scores applied. Reports only improve the card, so
 * any failure (offline, busy, no parks) leaves the estimates as they are.
 */
export async function withParkScores(
  loops: Loop[],
  start: LatLng,
  radiusMeters: number,
  signal?: AbortSignal,
): Promise<Loop[]> {
  if (!loops.some((l) => l.parksPassed.length > 0)) return loops;
  try {
    const scores = await fetchParkScores(
      bboxAround(start, Math.min(MAX_RADIUS_M, radiusMeters)),
      signal,
    );
    return loops.map((l) => applyParkScores(l, scores));
  } catch {
    return loops;
  }
}
