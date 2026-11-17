// Loop scoring and best-3 selection (SPEC §8 F3).
//
// The score is a plain weighted sum of terms that each sit in a known range,
// so a weight reads as "how many points of green share this is worth".
// Tune SCORE_WEIGHTS here; everything else derives from it.
//
// Every candidate has its dead-end spurs and its short closed detours cut out
// first (trimCandidate), and is measured and shown without them.
import type { LoopCandidate } from './api';
import type { Line } from './geo';
import {
  greenShare,
  overlapWithRecent,
  PreparedAreas,
  sharedShare,
  type AreaInput,
} from './geometry';
import { DEFAULT_PACE, TARGET_TOLERANCE } from './goal';
import {
  loopShape,
  remapWayKinds,
  trimExcursions,
  wayKindShares,
  type Detour,
  type DetourOptions,
  type Spur,
  type SpurOptions,
} from './shape';

/**
 * Score weights. Each term's input range is given; its contribution is
 * `weight × input` (penalties are subtracted).
 *
 * - `green` (input 0–1, the share of length inside parks, woods and grass) is
 *   the dominant term: 10 points of green share are worth 0.1.
 * - `parkPath` (input 0–1, the share of length on footpaths and tracks that
 *   are in green; needs the router's `wayKinds`). 0.6 on top of `green`, so a
 *   path across the park is worth 1.6 per unit and the pavement along its
 *   edge only 1.0 less the road penalty. This is the founder's "choose roads
 *   over good park paths" complaint. 0 for every candidate without way kinds.
 * - `road` (input 0–1, the share of length on roads, pavements included;
 *   needs `wayKinds`). −0.4 per unit: an all-road loop costs 40 points of
 *   green, so a loop has to be much greener to win on roads. 0 without way
 *   kinds.
 * - `retraced` (input r, 0–0.5: the share of length within ~8 m of a part
 *   walked ≥ 60 m earlier, in any direction, after cutting spurs and
 *   allowing 120 m of stem from the door; see `loopShape`). Two slopes, so
 *   high values cost far more than low ones:
 *   - up to RETRACED_SOFT_LIMIT (0.15) it costs 0.8 per unit. That covers a
 *     few crossings and the rest of a long stem: r = 0.1 costs 0.08, i.e. 8
 *     points of green.
 *   - above it, `retracedExcess` adds 1.5 per unit, so r = 0.3 (60% of the
 *     walk is the same path out and back: "go to the nearest park") costs
 *     0.47 and only wins if it is ~45 points greener than a proper loop.
 *   The slopes are T4's out-and-back slopes, re-used: `retraced` replaces the
 *   opposite-direction-only `outAndBackRatio`, which missed folds and
 *   crossings at junctions. It reads ~0.1 lower on a lollipop, because the
 *   first 120 m of stem are free.
 * - `selfTouch` (input: self-touches beyond the first, counting at most
 *   SELF_TOUCH_CAP). −0.04 each: a loop may cross itself once (a figure of
 *   eight, or one junction walked twice); every further place it comes back
 *   onto itself costs 4 points of green, at most 0.16 in all. Small on
 *   purpose, because `retraced` already charges for the length.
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
  parkPath: 0.6,
  road: 0.4,
  retraced: 0.8,
  retracedExcess: 1.5,
  selfTouch: 0.04,
  variety: 0.3,
  closeness: 0.05,
  offLead: 0.3,
  pins: 0.02,
} as const;

export type ScoreWeights = { readonly [K in keyof typeof SCORE_WEIGHTS]: number };

/** Retraced share above which the steeper `retracedExcess` slope applies. */
export const RETRACED_SOFT_LIMIT = 0.15;

/** Self-touches up to this many are free (one crossing is fine). */
export const FREE_SELF_TOUCHES = 1;

/** Self-touches beyond this many cost nothing more. */
export const SELF_TOUCH_CAP = 5;

/** The (positive) retrace penalty for a retraced share r. */
export function retracedPenalty(r: number, weights: ScoreWeights = SCORE_WEIGHTS): number {
  const share = Math.max(0, Math.min(1, r));
  return (
    weights.retraced * share + weights.retracedExcess * Math.max(0, share - RETRACED_SOFT_LIMIT)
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

/** Everything the score is computed from. Shape metrics are of the trimmed loop. */
export interface LoopMetrics {
  /** After cutting spurs. */
  distanceMeters: number;
  targetMeters: number;
  /** 0–1. */
  greenShare: number;
  /** 0–1 (0–0.5 in practice): any-direction retrace, see `loopShape`. Scored. */
  retraced: number;
  /** The street from the door walked out and back (m). Up to 120 m is free. */
  stemMeters: number;
  /** Separate places the loop comes back onto itself, outside the home zone. */
  selfTouches: number;
  /** Dead-end spurs cut out before measuring, and the length they took. */
  spursTrimmed: number;
  spurMeters: number;
  /** Short closed detours (C8) cut out before measuring, and the length they took. */
  detoursTrimmed: number;
  detourMeters: number;
  /** 0–1 shares from the router's `wayKinds`; undefined without them. */
  roadShare?: number | undefined;
  pathShare?: number | undefined;
  parkPathShare?: number | undefined;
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
  parkPath: number;
  road: number;
  retraced: number;
  selfTouches: number;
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
  const clamp01 = (v: number | undefined) => Math.max(0, Math.min(1, v ?? 0));
  // 0 − x rather than −x, so a penalty that doesn't apply is 0, not −0.
  const parts: ScoreParts = {
    green: weights.green * clamp01(metrics.greenShare),
    parkPath: weights.parkPath * clamp01(metrics.parkPathShare),
    road: 0 - weights.road * clamp01(metrics.roadShare),
    retraced: 0 - retracedPenalty(metrics.retraced, weights),
    selfTouches:
      0 -
      weights.selfTouch *
        Math.max(0, Math.min(SELF_TOUCH_CAP, metrics.selfTouches) - FREE_SELF_TOUCHES),
    variety: metrics.isFavourite ? 0 : 0 - weights.variety * clamp01(metrics.recentOverlap),
    closeness: weights.closeness * closenessToTarget(metrics.distanceMeters, metrics.targetMeters),
    offLead: weights.offLead * clamp01(metrics.offLead),
    pins: weights.pins * Math.min(PIN_CAP, Math.max(0, metrics.pinCount)),
  };
  const total = Object.values(parts).reduce((sum, part) => sum + part, 0);
  return { total, parts, inWindow: withinWindow(metrics.distanceMeters, metrics.targetMeters) };
}

// ---------------------------------------------------------------------------
// Trimming and measuring candidates

export interface TrimmedCandidate {
  /** The candidate without its spurs and detours: coordinates, distance, duration and way kinds. */
  candidate: LoopCandidate;
  /** Length cut out, spurs and detours (m). */
  trimmedMeters: number;
  spurs: Spur[];
  detours: Detour[];
  /** Of `trimmedMeters`, what the spurs and what the detours took. */
  spurMeters: number;
  detourMeters: number;
}

/**
 * Cuts dead-end spurs and short closed detours out of a candidate (see
 * `trimExcursions`):
 * - dead ends up to SPUR_MAX_RETURN_M (600 m) in and out, including those
 *   ending in a turning circle. Longer dead ends stay on the loop, where
 *   `retraced` charges for them, so a loop can still be shown with one;
 * - closed detours up to DETOUR_MAX_M (200 m): a self-touch enclosing a
 *   little sub-loop (C8). Longer sub-loops stay, and `selfTouches` charges.
 *
 * Recomputes the distance (the router's distance less what was cut) and
 * scales the duration to match. Way kinds are re-indexed onto the new
 * coordinates. Returns the same candidate when there is nothing to cut.
 */
export function trimCandidate(
  candidate: LoopCandidate,
  options: SpurOptions & DetourOptions = {},
): TrimmedCandidate {
  const trimmed = trimExcursions(candidate.coordinates as Line, options);
  if (trimmed.spurs.length === 0 && trimmed.detours.length === 0) {
    return { candidate, trimmedMeters: 0, spurs: [], detours: [], spurMeters: 0, detourMeters: 0 };
  }
  const distanceMeters = Math.max(0, candidate.distanceMeters - trimmed.trimmedMeters);
  const scale = candidate.distanceMeters > 0 ? distanceMeters / candidate.distanceMeters : 1;
  const out: LoopCandidate = {
    ...candidate,
    coordinates: trimmed.line,
    distanceMeters: Math.round(distanceMeters * 10) / 10,
    durationSeconds: Math.round(candidate.durationSeconds * scale),
  };
  if (candidate.wayKinds) out.wayKinds = remapWayKinds(candidate.wayKinds, trimmed.sourceIndex);
  return {
    candidate: out,
    trimmedMeters: trimmed.trimmedMeters,
    spurs: trimmed.spurs,
    detours: trimmed.detours,
    spurMeters: trimmed.spurMeters,
    detourMeters: trimmed.detourMeters,
  };
}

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
  /** The candidate as measured and to be shown: spurs cut out. */
  candidate: LoopCandidate;
  /** The candidate as the router sent it. */
  original: LoopCandidate;
  /** The spurs cut out of `original`. */
  spurs: Spur[];
  /** The short closed detours cut out of `original`. */
  detours: Detour[];
  metrics: LoopMetrics;
  score: LoopScore;
}

function measureTrimmed(
  trimmed: TrimmedCandidate,
  context: ScoreContext & { green: PreparedAreas },
): LoopMetrics {
  const { candidate } = trimmed;
  const line = candidate.coordinates as Line;
  const shape = loopShape(line);
  const ways = wayKindShares(candidate, context.green);
  return {
    distanceMeters: candidate.distanceMeters,
    targetMeters: context.targetMeters,
    greenShare: greenShare(line, context.green),
    retraced: shape.retracedShare,
    stemMeters: shape.stemMeters,
    selfTouches: shape.selfTouches,
    spursTrimmed: trimmed.spurs.length,
    spurMeters: trimmed.spurMeters,
    detoursTrimmed: trimmed.detours.length,
    detourMeters: trimmed.detourMeters,
    roadShare: ways?.road,
    pathShare: ways?.path,
    parkPathShare: ways?.parkPath,
    recentOverlap: context.recentTracks?.length ? overlapWithRecent(line, context.recentTracks) : 0,
    offLead: context.offLeadEstimate?.(candidate) ?? 0,
    pinCount: context.pinCount?.(candidate) ?? 0,
    isFavourite: context.isFavourite?.(candidate) ?? false,
  };
}

/** Measures one candidate, after cutting its spurs (`trimCandidate`). */
export function measureLoop(
  candidate: LoopCandidate,
  context: ScoreContext & { green: PreparedAreas },
): LoopMetrics {
  return measureTrimmed(trimCandidate(candidate), context);
}

/**
 * Cuts spurs from, measures and scores every candidate (polygons are indexed
 * once). Each result carries the trimmed candidate to show.
 */
export function scoreCandidates(
  candidates: readonly LoopCandidate[],
  context: ScoreContext,
): ScoredLoop[] {
  const green =
    context.green instanceof PreparedAreas ? context.green : new PreparedAreas(context.green);
  const ctx = { ...context, green };
  return candidates.map((original) => {
    const trimmed = trimCandidate(original);
    const metrics = measureTrimmed(trimmed, ctx);
    return {
      candidate: trimmed.candidate,
      original,
      spurs: trimmed.spurs,
      detours: trimmed.detours,
      metrics,
      score: scoreLoop(metrics, context.weights),
    };
  });
}

// ---------------------------------------------------------------------------
// Picking the best n

/**
 * Why a loop wasn't picked. `messy_shape` and `mostly_roads` come from the
 * strict shape bar (on by default; `strictShape: false` turns it off).
 */
export type DropReason =
  | 'out_of_window'
  | 'below_quality_bar'
  | 'messy_shape'
  | 'mostly_roads'
  | 'near_duplicate'
  | 'outranked';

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
 * and back) is "mostly out-and-back". Measured with the any-direction
 * `retraced` since the scoring upgrade (decision 42's intent, better
 * measured).
 */
export const MOSTLY_OUT_AND_BACK = 0.25;

/** Loops with less green than this are "barely green". */
export const MIN_GREEN_SHARE = 0.15;

/**
 * Short walks (founder, C6): suburban 20-minute loops are often 10–15% green,
 * so up to SHORT_WALK_MAX_METERS the bar is SHORT_WALK_MIN_GREEN_SHARE. Those
 * loops only fill gaps: `pickBest` takes every loop that clears
 * MIN_GREEN_SHARE first.
 */
export const SHORT_WALK_MIN_GREEN_SHARE = 0.1;
/**
 * 45 minutes at the default pace (3,240 m). The Worker oversamples GraphHopper
 * loops up to the same length (`OVERSAMPLE_UP_TO_METERS` in apps/worker).
 */
export const SHORT_WALK_MAX_METERS = 45 * DEFAULT_PACE.metresPerMinute;

/**
 * Where the ground within GREEN_AROUND_RADIUS_M of the start is less green than
 * the usual bar, the bar comes down to that share, but never below this
 * (decision 70, docs/evidence/FEWER-EMPTY): city centres such as Leeds,
 * Manchester or Birmingham have 1 to 4% green within 500 m, and few routed
 * loops there reach 10 or 15%. A loop must then be at least as green as the
 * ground round it. The loops this lets through in city centres are mostly
 * canal and riverside paths (Birmingham New Street, 40 minutes: 4% green, 2%
 * road, 95% path); a 5% floor showed nothing in one more search of 90.
 */
export const SPARSE_GREEN_MIN_SHARE = 0.03;
/** The radius `greenAround` is measured over for the green bar (m). */
export const GREEN_AROUND_RADIUS_M = 500;

/**
 * The green bar for a target length: MIN_GREEN_SHARE, or
 * SHORT_WALK_MIN_GREEN_SHARE for short walks (decision 48). With `greenAround`
 * (the share of the ground within GREEN_AROUND_RADIUS_M of the start that is
 * green, see `greenAround`), it is that share when that is lower, and at least
 * SPARSE_GREEN_MIN_SHARE (decision 70). `pickBest` still takes greener loops
 * first (`loopTier`).
 */
export function minGreenShareFor(targetMeters: number, greenAround?: number): number {
  const usual =
    targetMeters <= SHORT_WALK_MAX_METERS ? SHORT_WALK_MIN_GREEN_SHARE : MIN_GREEN_SHARE;
  if (greenAround === undefined || !Number.isFinite(greenAround)) return usual;
  return Math.min(usual, Math.max(SPARSE_GREEN_MIN_SHARE, greenAround));
}

/** Strict bar: more self-touches than this is a messy shape. */
export const STRICT_MAX_SELF_TOUCHES = 2;

/**
 * Strict bar: more road than this (with way kinds) is mostly roads. Decision
 * 57: "hide loops more than 50% on roads". The test is strictly greater, so a
 * loop at exactly 50% road is kept. Loops between this and
 * FILL_MAX_ROAD_SHARE may still fill a gap (decision 70, see `pickBest`).
 */
export const STRICT_MAX_ROAD_SHARE = 0.5;

/**
 * Decision 70 (docs/evidence/FEWER-EMPTY): when fewer than three loops clear
 * every usual bar, loops up to this share of road may fill the gap. STRICT-LIVE
 * found the 50 to 60% band much like the 40 to 50% one that is kept (median
 * 21% green, 16% on park paths); above 60% they are streets with a sliver of
 * green.
 */
export const FILL_MAX_ROAD_SHARE = 0.6;

/**
 * Decision 86: suburbs where every way to the green is along streets (SM5 3PX,
 * 40 minutes: every one of 67 loops over 65% road, every one in the window over
 * 90%, so nothing was shown with Carshalton Park 600 m away). When the loops up
 * to FILL_MAX_ROAD_SHARE still leave a gap, loops with more road may fill it, as
 * long as they clear the green bar, after every loop below FILL_MAX_ROAD_SHARE
 * (`loopTier` 3). Shape and out-and-back limits still hold.
 */
export const STREET_FILL_MAX_ROAD_SHARE = 1;

/**
 * Decision 86: when the loops within the ±10% window can't fill the picks, loops
 * up to this far from the target may, closest to it first, after every loop in
 * the window (with `PickOptions.fillTolerance`). At SM5 3PX the greener loops,
 * through Carshalton Park, came back 11 to 21% long. The card shows each loop's
 * own distance and time.
 */
export const FILL_TOLERANCE = 0.2;

/**
 * Whether a loop clears every usual bar for its target: the ±10% window, the
 * green bar of decisions 42 and 48 (`minGreenShareFor` without the green round
 * the start) and the road limit of decision 57. The app stops topping up once three of
 * its picks do; loops that clear only the lowered bars of decision 70 fill the
 * gaps that are left.
 */
export function clearsUsualBar(loop: ScoredLoop): boolean {
  const road = loop.metrics.roadShare;
  return (
    loop.score.inWindow &&
    loop.metrics.greenShare >= minGreenShareFor(loop.metrics.targetMeters) &&
    (road === undefined || road <= STRICT_MAX_ROAD_SHARE)
  );
}

/**
 * Which band a loop is in, best first: 0 clears MIN_GREEN_SHARE, 1 clears
 * SHORT_WALK_MIN_GREEN_SHARE (both within the usual road limit), 2 is
 * everything decision 70's lowered bars let through (less green, or 50 to 60%
 * road), 3 is more road than that (decision 86's street fill).
 * `pickBest` takes a band only when the better ones could not fill the picks,
 * so a lowered bar never puts a loop above one that cleared the usual bars
 * (C6: "so long as we're favouring the higher number ones"). With
 * `roadLimit` false (the strict bar off, spikes only) road plays no part.
 */
export function loopTier(loop: ScoredLoop, roadLimit = true): 0 | 1 | 2 | 3 {
  const road = loop.metrics.roadShare;
  if (roadLimit && road !== undefined && road > FILL_MAX_ROAD_SHARE) return 3;
  if (roadLimit && road !== undefined && road > STRICT_MAX_ROAD_SHARE) return 2;
  if (loop.metrics.greenShare >= MIN_GREEN_SHARE) return 0;
  return loop.metrics.greenShare >= SHORT_WALK_MIN_GREEN_SHARE ? 1 : 2;
}

export function isMostlyOutAndBack(loop: ScoredLoop): boolean {
  return loop.metrics.retraced >= MOSTLY_OUT_AND_BACK;
}

export interface QualityBarOptions {
  /**
   * The green bar (default MIN_GREEN_SHARE). Below MIN_GREEN_SHARE, the
   * greener loops are still picked first (see `pickBest`).
   */
  minGreenShare?: number;
  /**
   * The road limit of the strict bar (default STRICT_MAX_ROAD_SHARE). Above
   * it, the loops that clear it are still picked first (see `pickBest`).
   */
  maxRoadShare?: number;
  /**
   * The strict shape bar (default on, decision 57): also hide loops with more
   * than STRICT_MAX_SELF_TOUCHES self-touches, or more than `maxRoadShare` on
   * roads when the router sent way kinds. Pass `false` only to measure what
   * the bar hides (the pipeline spikes do).
   */
  strictShape?: boolean;
}

/**
 * Why a loop is below the quality bar, or null if it isn't. The approved bar
 * (founder decision 42, Checkpoint A): a loop that is mostly out-and-back or
 * barely green is never shown, even if that means fewer than three loops.
 * "Considered loops, never 'walk to the park and back'." With `strictShape`,
 * messy shapes and mostly-road loops are hidden too (on unless
 * `strictShape: false`).
 */
export function qualityBarReason(
  loop: ScoredLoop,
  options: QualityBarOptions = {},
): 'below_quality_bar' | 'messy_shape' | 'mostly_roads' | null {
  if (
    isMostlyOutAndBack(loop) ||
    loop.metrics.greenShare < (options.minGreenShare ?? MIN_GREEN_SHARE)
  ) {
    return 'below_quality_bar';
  }
  if (options.strictShape === false) return null;
  if (loop.metrics.selfTouches > STRICT_MAX_SELF_TOUCHES) return 'messy_shape';
  const road = loop.metrics.roadShare;
  if (road !== undefined && road > (options.maxRoadShare ?? STRICT_MAX_ROAD_SHARE)) {
    return 'mostly_roads';
  }
  return null;
}

/** Whether a loop is below the quality bar (see `qualityBarReason`). */
export function belowQualityBar(loop: ScoredLoop, options: QualityBarOptions = {}): boolean {
  return qualityBarReason(loop, options) !== null;
}

/**
 * Why fewer than n loops came back:
 * - `none_in_window`: no candidate was within ±10% of the target;
 * - `below_quality_bar`: loops fitted the window but were mostly
 *   out-and-back or barely green, and hiding them took the count below n;
 * - `messy_shape` / `mostly_roads` (strict bar only): loops in the window
 *   crossed themselves too often, or were mostly on roads;
 * - `too_similar`: loops in the window repeated a pick;
 * - `shortened_by_trim`: loops the router sent within the window fell short
 *   of it once their spurs were cut (`counts.trimmedOutOfWindow`). Also used
 *   instead of `none_in_window` when that is why nothing fitted;
 * - `too_few_in_window`: fewer than n were in the window and none were hidden.
 * When several hid loops, the one that hid most is named; ties go in the
 * order above.
 */
export type ShortfallReason =
  | 'none_in_window'
  | 'below_quality_bar'
  | 'messy_shape'
  | 'mostly_roads'
  | 'too_few_in_window'
  | 'too_similar'
  | 'shortened_by_trim';

export interface PickCounts {
  candidates: number;
  /** Candidates within ±10% of the target. */
  inWindow: number;
  /** In-window candidates dropped as near-duplicates of a pick. */
  duplicates: number;
  /** In-window candidates that are mostly out-and-back. */
  outAndBack: number;
  /** In-window candidates hidden by the approved quality bar. */
  belowBar: number;
  /** In-window candidates hidden by the strict bar as messy shapes. */
  messyShape: number;
  /** In-window candidates hidden by the strict bar as mostly roads. */
  mostlyRoads: number;
  /** Picks that are mostly out-and-back. */
  outAndBackPicks: number;
  /**
   * Candidates the router sent within the window that cutting their spurs
   * took out of it (they're among the out-of-window drops).
   */
  trimmedOutOfWindow: number;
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

export interface PickOptions extends QualityBarOptions {
  /** Share of length above which two loops are near-duplicates (default 0.6). */
  duplicateShare?: number;
  /** Distance within which two loops count as sharing a stretch (default 20 m). */
  duplicateRadiusMeters?: number;
  /** Apply the quality bar (default true). Off only for spike comparisons. */
  qualityBar?: boolean;
  /**
   * Let loops up to this far from the target (a fraction, e.g. FILL_TOLERANCE)
   * fill picks the ±10% window leaves empty, closest first (decision 86).
   * Default: none, the window alone.
   */
  fillTolerance?: number;
}

/** Whether a loop was in the window as sent and isn't once its spurs and detours (C8) are cut. */
function trimmedOutOfWindow(loop: ScoredLoop): boolean {
  return (
    !loop.score.inWindow &&
    (loop.spurs.length > 0 || loop.detours.length > 0) &&
    withinWindow(loop.original.distanceMeters, loop.metrics.targetMeters)
  );
}

function byScore(a: ScoredLoop, b: ScoredLoop): number {
  return (
    b.score.total - a.score.total ||
    b.score.parts.closeness - a.score.parts.closeness ||
    a.candidate.seed - b.candidate.seed
  );
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

function barDetail(loop: ScoredLoop, reason: 'below_quality_bar' | 'messy_shape' | 'mostly_roads') {
  const m = loop.metrics;
  if (reason === 'messy_shape') return `comes back onto itself in ${m.selfTouches} places`;
  if (reason === 'mostly_roads') return `${pct(m.roadShare ?? 0)} on roads`;
  return `${pct(m.greenShare)} green, ${pct(m.retraced)} retraced`;
}

/**
 * Keeps loops within the ±10% window, hides loops below the quality bar,
 * skips near-duplicates of better loops (sharing more than ~60% of their
 * length) and returns the best `n`, plus every dropped loop with its reason.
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

  // With a lowered bar, loops that clear the usual bars come first, the
  // greenest band first, and the rest only fill what's left (`loopTier`).
  const roadLimit = options.strictShape !== false;
  const tier = (loop: ScoredLoop) => loopTier(loop, roadLimit);
  const ordered = [...candidates].sort((a, b) => tier(a) - tier(b) || byScore(a, b));
  const deviation = (loop: ScoredLoop) =>
    Math.abs(loop.metrics.distanceMeters - loop.metrics.targetMeters) / loop.metrics.targetMeters;
  const outOfWindow = (loop: ScoredLoop) => {
    const { distanceMeters, targetMeters } = loop.metrics;
    const off = ((distanceMeters - targetMeters) / targetMeters) * 100;
    const cut = trimmedOutOfWindow(loop)
      ? ` (${Math.round(loop.original.distanceMeters)} m before cutting spurs and detours)`
      : '';
    dropped.push({
      loop,
      reason: 'out_of_window',
      detail: `${Math.round(distanceMeters)} m is ${off > 0 ? '+' : ''}${off.toFixed(1)}% from ${Math.round(targetMeters)} m${cut}`,
    });
  };
  /** Picks `loop` unless it is below the bar, not needed or a near-duplicate of a pick. */
  const consider = (loop: ScoredLoop, notNeeded: () => void) => {
    const barReason = qualityBar ? qualityBarReason(loop, options) : null;
    if (barReason) {
      dropped.push({ loop, reason: barReason, detail: barDetail(loop, barReason) });
      return;
    }
    if (picks.length >= n) {
      notNeeded();
      return;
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
      return;
    }
    picks.push(loop);
  };

  // Decision 86: loops a little off the target length fill what the window left, closest to the
  // target first, before the loops that are mostly streets; those come last, the window's first.
  const street = (loop: ScoredLoop) => tier(loop) === 3;
  const inWindow: ScoredLoop[] = [];
  const stretch: ScoredLoop[] = [];
  for (const loop of ordered) {
    if (loop.score.inWindow) inWindow.push(loop);
    else if (options.fillTolerance !== undefined && deviation(loop) <= options.fillTolerance) {
      stretch.push(loop);
    } else outOfWindow(loop);
  }
  stretch.sort((a, b) => tier(a) - tier(b) || deviation(a) - deviation(b) || byScore(a, b));
  const outranked = (loop: ScoredLoop) => () =>
    dropped.push({ loop, reason: 'outranked', detail: `ranked below the top ${n}` });
  const stretched = (loop: ScoredLoop) => () => outOfWindow(loop);
  for (const loop of inWindow) if (!street(loop)) consider(loop, outranked(loop));
  for (const loop of stretch) if (!street(loop)) consider(loop, stretched(loop));
  for (const loop of inWindow) if (street(loop)) consider(loop, outranked(loop));
  for (const loop of stretch) if (street(loop)) consider(loop, stretched(loop));
  const inWindowCount = inWindow.length;

  const droppedFor = (reason: DropReason) => dropped.filter((d) => d.reason === reason).length;
  const counts: PickCounts = {
    candidates: candidates.length,
    inWindow: inWindowCount,
    duplicates: droppedFor('near_duplicate'),
    outAndBack: ordered.filter((l) => l.score.inWindow && isMostlyOutAndBack(l)).length,
    belowBar: droppedFor('below_quality_bar'),
    messyShape: droppedFor('messy_shape'),
    mostlyRoads: droppedFor('mostly_roads'),
    outAndBackPicks: picks.filter(isMostlyOutAndBack).length,
    trimmedOutOfWindow: ordered.filter(trimmedOutOfWindow).length,
  };
  let shortfall: Shortfall | null = null;
  if (picks.length < n) {
    // Blame whichever hid most loops; ties go in this order.
    const hiders: [ShortfallReason, number][] = [
      ['below_quality_bar', counts.belowBar],
      ['messy_shape', counts.messyShape],
      ['mostly_roads', counts.mostlyRoads],
      ['too_similar', counts.duplicates],
      ['shortened_by_trim', counts.trimmedOutOfWindow],
    ];
    let reason: ShortfallReason = 'too_few_in_window';
    if (counts.inWindow === 0) {
      reason = counts.trimmedOutOfWindow > 0 ? 'shortened_by_trim' : 'none_in_window';
    } else {
      let most = 0;
      for (const [hider, count] of hiders) {
        if (count > most) {
          most = count;
          reason = hider;
        }
      }
    }
    shortfall = { reason, ...counts };
  }
  return { picks, dropped, counts, shortfall };
}
