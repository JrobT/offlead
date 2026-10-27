// Loop scoring and best-3 selection (SPEC §8 F3).
//
// The score is a plain weighted sum of terms that each sit in a known range,
// so a weight reads as "how many points of green share this is worth".
// Tune SCORE_WEIGHTS here; everything else derives from it.
import type { LoopCandidate } from './api';
import type { Line } from './geo';
import {
  greenShare,
  outAndBackRatio,
  overlapWithRecent,
  PreparedAreas,
  sharedShare,
  type AreaInput,
} from './geometry';
import { TARGET_TOLERANCE } from './goal';

/**
 * Score weights. Each term's input range is given; its contribution is
 * `weight × input` (penalties are subtracted).
 *
 * - `green` (input 0–1, the share of length inside parks, woods and grass) is
 *   the dominant term: 10 points of green share are worth 0.1.
 * - `outAndBack` (input r, 0–0.5: the share of length that retraces an earlier
 *   part of the loop the other way; the stretch walked twice is 2r of the
 *   walk). Two slopes, so high values cost far more than low ones:
 *   - up to OUT_AND_BACK_SOFT_LIMIT (0.15) it costs 0.8 per unit. That covers
 *     the street from your door and the short spurs routers add: r = 0.1
 *     costs 0.08, i.e. 8 points of green.
 *   - above it, `outAndBackExcess` adds 1.5 per unit, so r = 0.3 (60% of the
 *     walk is the same path out and back: "go to the nearest park") costs
 *     0.47 and only wins if it is ~45 points greener than a proper loop.
 *   The excess slope was added after the T4 spike renders, where 0.8 alone
 *   still picked two ~30% out-and-backs over proper loops (README).
 * - `variety` (input 0–1, the share within 20 m of a walk from the last 7
 *   days; waived for favourites). 0.3 means repeating yesterday's loop
 *   exactly costs 30 points of green.
 * - `closeness` (input 0–1: 1 at the exact target, 0 at the ±10% edge). A
 *   tie-breaker only: a perfect hit is worth 5 points of green.
 * - `offLead` (input 0–1, the off-lead estimate). Placeholder: the input is 0
 *   until T10 supplies the estimate. Re-tune when it lands.
 * - `pins` (input: dog pins within 50 m, capped at PIN_CAP). Placeholder: the
 *   input is 0 until T23. At most 0.1.
 */
export const SCORE_WEIGHTS = {
  green: 1,
  outAndBack: 0.8,
  outAndBackExcess: 1.5,
  variety: 0.3,
  closeness: 0.05,
  offLead: 0.3,
  pins: 0.02,
} as const;

export type ScoreWeights = { readonly [K in keyof typeof SCORE_WEIGHTS]: number };

/** Out-and-back share above which the steeper `outAndBackExcess` slope applies. */
export const OUT_AND_BACK_SOFT_LIMIT = 0.15;

/** The (positive) out-and-back penalty for a retraced share r. */
export function outAndBackPenalty(r: number, weights: ScoreWeights = SCORE_WEIGHTS): number {
  const share = Math.max(0, Math.min(1, r));
  return (
    weights.outAndBack * share +
    weights.outAndBackExcess * Math.max(0, share - OUT_AND_BACK_SOFT_LIMIT)
  );
}

/** Pins beyond this many don't add to the score. */
export const PIN_CAP = 5;

/** Loops sharing more than this share of their length are near-duplicates. */
export const DUPLICATE_SHARE = 0.6;

/** Whether a distance is inside the ±10% window around the target (inclusive). */
export function withinWindow(distance: number, target: number): boolean {
  return distance >= target * (1 - TARGET_TOLERANCE) && distance <= target * (1 + TARGET_TOLERANCE);
}

/** 1 at the exact target, falling linearly to 0 at the window edge and beyond. */
export function closenessToTarget(distance: number, target: number): number {
  if (target <= 0) return 0;
  const deviation = Math.abs(distance - target) / target;
  return Math.max(0, 1 - deviation / TARGET_TOLERANCE);
}

/** Everything the score is computed from. */
export interface LoopMetrics {
  distanceMeters: number;
  targetMeters: number;
  /** 0–1. */
  greenShare: number;
  /** 0–0.5 in practice. */
  outAndBack: number;
  /** 0–1. */
  recentOverlap: number;
  /** 0–1. Placeholder (0) until T10. */
  offLead: number;
  /** Placeholder (0) until T23. */
  pinCount: number;
  /** Favourites skip the variety penalty (SPEC F3). */
  isFavourite: boolean;
}

/** Signed, weighted contribution of each term. */
export interface ScoreParts {
  green: number;
  outAndBack: number;
  variety: number;
  closeness: number;
  offLead: number;
  pins: number;
}

export interface LoopScore {
  total: number;
  parts: ScoreParts;
  inWindow: boolean;
}

/** One weighted score for a measured loop. Higher is better. */
export function scoreLoop(metrics: LoopMetrics, weights: ScoreWeights = SCORE_WEIGHTS): LoopScore {
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  const parts: ScoreParts = {
    green: weights.green * clamp01(metrics.greenShare),
    outAndBack: -outAndBackPenalty(metrics.outAndBack, weights),
    variety: metrics.isFavourite ? 0 : -weights.variety * clamp01(metrics.recentOverlap),
    closeness: weights.closeness * closenessToTarget(metrics.distanceMeters, metrics.targetMeters),
    offLead: weights.offLead * clamp01(metrics.offLead),
    pins: weights.pins * Math.min(PIN_CAP, Math.max(0, metrics.pinCount)),
  };
  const total =
    parts.green + parts.outAndBack + parts.variety + parts.closeness + parts.offLead + parts.pins;
  return { total, parts, inWindow: withinWindow(metrics.distanceMeters, metrics.targetMeters) };
}

// ---------------------------------------------------------------------------
// Measuring candidates

export interface ScoreContext {
  targetMeters: number;
  /** Green polygons for the area; prepare them once with `prepareAreas`. */
  green: PreparedAreas | readonly AreaInput[];
  /** Tracks of walks from the last 7 days (the caller filters by date). */
  recentTracks?: readonly Line[];
  isFavourite?: (candidate: LoopCandidate) => boolean;
  /** T10 fills this in (0–1). */
  offLeadEstimate?: (candidate: LoopCandidate) => number;
  /** T23 fills this in: dog pins within 50 m of the loop. */
  pinCount?: (candidate: LoopCandidate) => number;
  weights?: ScoreWeights;
}

export interface ScoredLoop {
  candidate: LoopCandidate;
  metrics: LoopMetrics;
  score: LoopScore;
}

/** Measures one candidate. */
export function measureLoop(
  candidate: LoopCandidate,
  context: ScoreContext & { green: PreparedAreas },
): LoopMetrics {
  const line = candidate.coordinates as Line;
  return {
    distanceMeters: candidate.distanceMeters,
    targetMeters: context.targetMeters,
    greenShare: greenShare(line, context.green),
    outAndBack: outAndBackRatio(line),
    recentOverlap: context.recentTracks?.length ? overlapWithRecent(line, context.recentTracks) : 0,
    offLead: context.offLeadEstimate?.(candidate) ?? 0,
    pinCount: context.pinCount?.(candidate) ?? 0,
    isFavourite: context.isFavourite?.(candidate) ?? false,
  };
}

/** Measures and scores every candidate (polygons are indexed once). */
export function scoreCandidates(
  candidates: readonly LoopCandidate[],
  context: ScoreContext,
): ScoredLoop[] {
  const green =
    context.green instanceof PreparedAreas ? context.green : new PreparedAreas(context.green);
  const ctx = { ...context, green };
  return candidates.map((candidate) => {
    const metrics = measureLoop(candidate, ctx);
    return { candidate, metrics, score: scoreLoop(metrics, context.weights) };
  });
}

// ---------------------------------------------------------------------------
// Picking the best n

export type DropReason = 'out_of_window' | 'below_quality_bar' | 'near_duplicate' | 'outranked';

export interface DroppedLoop {
  loop: ScoredLoop;
  reason: DropReason;
  /** Plain-English detail for logs and the spike; not user copy. */
  detail: string;
  /** For near-duplicates: the seed of the pick it repeats, and how much they share. */
  duplicateOf?: number;
  shared?: number;
}

/**
 * A loop retracing at least this share (half the walk is the same path out
 * and back) is "mostly out-and-back".
 */
export const MOSTLY_OUT_AND_BACK = 0.25;

/** Loops with less green than this are "barely green". */
export const MIN_GREEN_SHARE = 0.15;

export function isMostlyOutAndBack(loop: ScoredLoop): boolean {
  return loop.metrics.outAndBack >= MOSTLY_OUT_AND_BACK;
}

/**
 * The quality bar (founder decision, Checkpoint A): a loop that is mostly
 * out-and-back or barely green is never shown, even if that means fewer than
 * three loops. "Considered loops, never 'walk to the park and back'."
 */
export function belowQualityBar(loop: ScoredLoop): boolean {
  return isMostlyOutAndBack(loop) || loop.metrics.greenShare < MIN_GREEN_SHARE;
}

/**
 * Why fewer than n loops came back:
 * - `none_in_window`: no candidate was within ±10% of the target;
 * - `below_quality_bar`: loops fitted the window but were mostly
 *   out-and-back or barely green, and hiding them took the count below n;
 * - `too_similar`: loops in the window repeated a pick (when both this and
 *   the quality bar hid loops, the one that hid more is named);
 * - `too_few_in_window`: fewer than n were in the window and none repeated.
 */
export type ShortfallReason =
  'none_in_window' | 'below_quality_bar' | 'too_few_in_window' | 'too_similar';

export interface PickCounts {
  candidates: number;
  /** Candidates within ±10% of the target. */
  inWindow: number;
  /** In-window candidates dropped as near-duplicates of a pick. */
  duplicates: number;
  /** In-window candidates that are mostly out-and-back. */
  outAndBack: number;
  /** In-window candidates hidden by the quality bar. */
  belowBar: number;
  /** Picks that are mostly out-and-back. */
  outAndBackPicks: number;
}

export interface Shortfall extends PickCounts {
  reason: ShortfallReason;
}

export interface PickResult {
  picks: ScoredLoop[];
  dropped: DroppedLoop[];
  counts: PickCounts;
  /** Null when n loops came back. */
  shortfall: Shortfall | null;
}

export interface PickOptions {
  /** Share of length above which two loops are near-duplicates (default 0.6). */
  duplicateShare?: number;
  /** Distance within which two loops count as sharing a stretch (default 20 m). */
  duplicateRadiusMeters?: number;
  /** Apply the quality bar (default true). Off only for spike comparisons. */
  qualityBar?: boolean;
}

function byScore(a: ScoredLoop, b: ScoredLoop): number {
  return (
    b.score.total - a.score.total ||
    b.score.parts.closeness - a.score.parts.closeness ||
    a.candidate.seed - b.candidate.seed
  );
}

/**
 * Keeps loops within the ±10% window, skips near-duplicates of better loops
 * (sharing more than ~60% of their length) and returns the best `n`, plus
 * every dropped loop with its reason.
 */
export function pickBest(
  candidates: readonly ScoredLoop[],
  n = 3,
  options: PickOptions = {},
): PickResult {
  const duplicateShare = options.duplicateShare ?? DUPLICATE_SHARE;
  const radiusMeters = options.duplicateRadiusMeters ?? 20;
  const qualityBar = options.qualityBar ?? true;
  const picks: ScoredLoop[] = [];
  const dropped: DroppedLoop[] = [];

  const ordered = [...candidates].sort(byScore);
  let inWindowCount = 0;
  for (const loop of ordered) {
    const { distanceMeters, targetMeters } = loop.metrics;
    if (!loop.score.inWindow) {
      const off = ((distanceMeters - targetMeters) / targetMeters) * 100;
      dropped.push({
        loop,
        reason: 'out_of_window',
        detail: `${Math.round(distanceMeters)} m is ${off > 0 ? '+' : ''}${off.toFixed(1)}% from ${Math.round(targetMeters)} m`,
      });
      continue;
    }
    inWindowCount++;
    if (qualityBar && belowQualityBar(loop)) {
      const { greenShare, outAndBack } = loop.metrics;
      dropped.push({
        loop,
        reason: 'below_quality_bar',
        detail: `${Math.round(greenShare * 100)}% green, ${Math.round(outAndBack * 100)}% retraced`,
      });
      continue;
    }
    if (picks.length >= n) {
      dropped.push({ loop, reason: 'outranked', detail: `ranked below the top ${n}` });
      continue;
    }
    const line = loop.candidate.coordinates as Line;
    let duplicate: { pick: ScoredLoop; shared: number } | null = null;
    for (const pick of picks) {
      const shared = sharedShare(line, pick.candidate.coordinates as Line, { radiusMeters });
      if (shared > duplicateShare) {
        duplicate = { pick, shared };
        break;
      }
    }
    if (duplicate) {
      dropped.push({
        loop,
        reason: 'near_duplicate',
        detail: `shares ${Math.round(duplicate.shared * 100)}% with seed ${duplicate.pick.candidate.seed}`,
        duplicateOf: duplicate.pick.candidate.seed,
        shared: duplicate.shared,
      });
      continue;
    }
    picks.push(loop);
  }

  const counts: PickCounts = {
    candidates: candidates.length,
    inWindow: inWindowCount,
    duplicates: dropped.filter((d) => d.reason === 'near_duplicate').length,
    outAndBack: ordered.filter((l) => l.score.inWindow && isMostlyOutAndBack(l)).length,
    belowBar: dropped.filter((d) => d.reason === 'below_quality_bar').length,
    outAndBackPicks: picks.filter(isMostlyOutAndBack).length,
  };
  let shortfall: Shortfall | null = null;
  if (picks.length < n) {
    const reason: ShortfallReason =
      counts.inWindow === 0
        ? 'none_in_window'
        : counts.belowBar === 0 && counts.duplicates === 0
          ? 'too_few_in_window'
          : // Blame whichever hid more loops; quality wins a tie.
            counts.belowBar >= counts.duplicates
            ? 'below_quality_bar'
            : 'too_similar';
    shortfall = { reason, ...counts };
  }
  return { picks, dropped, counts, shortfall };
}
