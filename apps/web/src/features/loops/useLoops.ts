// T10: the loops hook (SPEC §8 F3, plan Task 10). Implements `UseLoops` from
// ./contract.ts:
//
// 1. asks the Worker for candidates (`POST /loops`), while it warms the
//    area's tiles (green polygons, roads and park names, from the same
//    OpenFreeMap tiles the map draws);
// 2. scores them in core (green share, shape, variety against the last 7
//    days of walks, off-lead estimate, dog pins within 50 m), picks the best
//    3 that pass the quality bar, and names them. The dog pins and the extra
//    green (OS Greenspace) come from the dog-data PMTiles when
//    VITE_DATA_BASE is set (lib/dogData), never straight from the bucket;
// 3. when fewer than 3 clear the usual bars (`clearsUsualBar`), makes a top-up
//    request with every seed received so far (and every seed the Worker
//    reported empty) in `excludeSeeds` (two for walks of 45 minutes or less,
//    one otherwise), then shows what passed. Loops that clear only the bars
//    decision 70 lowers where little is green round the start fill gaps, so a
//    load keeps asking until three clear the usual ones. A top-up asks for
//    the length that centres the loops already received on the target
//    (`lengthPercent`, from `loopsLengthScale`): GraphHopper's round trips run
//    long or short by place. With GraphHopper a call brings up to 30 loops, so
//    most loads need none;
// 4. saves the loops shown to Dexie.
//
// A shuffle sends every seed received for the query and never shows a loop
// already shown. A new query, or unmounting, aborts the request in flight.
//
// Every call names the walker's ~500 m grid square, never their position, and
// carries no install id (decision 67): the Worker plans round the square's centre
// and ranking starts each loop at its point nearest the walker (rankLoops). The
// length sent is the Worker's distance bucket (`targetBucket`), not the walker's
// own target (goal x calibrated pace would be a fingerprint). The other reads that
// leave the phone (the dog-data ranges, the map tiles for scoring, the park-scores
// box) are built from the square, the bucket and the Worker's loops only, so two
// walkers in one square asking for one bucket ask for the same things. One
// request id per load or shuffle: the Worker charges a load's first call to its
// daily caps and lets its top-ups through free (at most LOOPS_CALLS_PER_REQUEST
// calls per id). The seeds received are kept per square and target, so a
// shuffle excludes every seed this square has given for this walk length.
import {
  bboxAround,
  bboxOfLines,
  cellCentre,
  cellKey,
  cellOf,
  clearAreaContextCache,
  EMPTY_DOG_DATA,
  goalToDistance,
  GRID_LAT_DEG,
  GRID_LNG_DEG,
  loadAreaContext,
  LOOPS_CALLS_PER_REQUEST,
  loopsLengthScale,
  MAX_EXCLUDE_SEEDS,
  LoopsResponseSchema,
  recentTracks,
  targetBucket,
  TileLoadError,
  type AreaContext,
  type DogData,
  type Goal,
  type GridCell,
  type LatLng,
  type Line,
  type LoopCandidate,
  type LoopMode,
  type LoopsRequest,
  type LoopsResponse,
  type Pace,
} from '@offlead/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiFailure, postJson } from '../../lib/api/client';
import { configuredDogData } from '../../lib/dogData/config';
import { loadDogData } from '../../lib/dogData/load';
import type { OffleadDB } from '../../lib/db/schema';
import { loadSettings } from '../../lib/settings';
import { strings } from '../../strings';
import type { LoopsState, UseLoops, UseLoopsResult } from './contract';
import { normalizeLoopModes } from './loopModes';
import { withParkScores } from './parkScores';
import { rankLoops, type ShownLoop } from './rankLoops';
import { trackLoopsShown } from '../../lib/telemetry';
import { isOnline } from '../../lib/platform/network';

/** The Worker accepts at most this many excluded seeds (`LoopsRequestSchema`). */
export const MAX_EXCLUDED_SEEDS = MAX_EXCLUDE_SEEDS;
/**
 * Short loops vary most in length (docs/evidence/GH-CAL): up to this target a
 * second top-up lifts "3 loops in the window" from about 80% to over 90%.
 * A load's calls (the first and its top-ups) must fit one request id.
 */
export const SHORT_LOOP_MAX_M = 45 * 72;
export function topUpsFor(targetMeters: number): number {
  return Math.min(targetMeters <= SHORT_LOOP_MAX_M ? 2 : 1, LOOPS_CALLS_PER_REQUEST - 1);
}
/** Tiles warmed around the square's centre while the Worker routes, as a share of the bucket. */
const WARM_RADIUS_SHARE = 0.35;
/** Margin round the candidates when loading their area (m). */
const AREA_MARGIN_M = 100;
const RECENT_MS = 7 * 86_400_000;

type RunKind = 'fresh' | 'shuffle';

/** What one square and target has given so far. */
interface Session {
  /** `sessionKey`: the square and the distance bucket, never the position. */
  key: string;
  /** Every seed received for this square and bucket, shown or not. */
  seeds: Set<number>;
  /** Every loop shown since the last fresh load (a shuffle never repeats them). */
  shown: ShownLoop[];
}

interface LoopsQuery {
  goal: Goal;
  start: LatLng;
  /** Loop options (T39), normalised; none is the usual loops. */
  modes: LoopMode[];
}

interface View {
  key: string | null;
  state: LoopsState;
  shuffling: boolean;
}

const LOADING: LoopsState = { status: 'loading' };

/**
 * A new goal, position or set of loop options is a new load: the loops start at the walker,
 * wherever they are, and an option changes the loops the router finds.
 */
function queryKey(goal: Goal, start: LatLng, modes: readonly LoopMode[] = []): string {
  const q: LoopsQuery = {
    goal,
    start: { lat: start.lat, lng: start.lng },
    modes: normalizeLoopModes(modes),
  };
  return JSON.stringify(q);
}

/**
 * Seeds and shown loops are kept per square, distance bucket and loop options: what the Worker
 * plans for (a seed gives another loop with other options).
 */
export function sessionKey(
  start: LatLng,
  targetMeters: number,
  modes: readonly LoopMode[] = [],
): string {
  const options = modes.length > 0 ? `:${modes.join('.')}` : '';
  return `${cellKey(cellOf(start))}:${targetBucket(targetMeters)}${options}`;
}

/** The square's south-west and north-east corners, as a line for `bboxOfLines`. */
function squareCorners(cell: GridCell): Line {
  return [
    [cell.x * GRID_LNG_DEG, cell.y * GRID_LAT_DEG],
    [(cell.x + 1) * GRID_LNG_DEG, (cell.y + 1) * GRID_LAT_DEG],
  ];
}

async function appDatabase(): Promise<OffleadDB> {
  return (await import('../../lib/db/schema')).db;
}

/** The copy for a state (DESIGN.md §9). Partial copy depends on how many loops passed. */
export function loopsStateCopy(state: LoopsState): string {
  switch (state.status) {
    case 'loading':
      return strings.loops.loading;
    case 'ready':
      return strings.loops.ready;
    case 'partial':
      return state.loops.length >= 2 ? strings.loops.onlyTwo : strings.loops.weakHidden;
    case 'none':
      return strings.loops.noneGood;
    case 'offline':
      return strings.errors.noSignal;
    case 'busy':
      return strings.errors.routingBusy;
    case 'error':
      return strings.loops.error;
  }
}

/** What a failure means to the screen. */
export function failureState(error: unknown): LoopsState {
  if (error instanceof ApiFailure) {
    if (error.kind === 'offline' || error.kind === 'timeout') return { status: 'offline' };
    // 429 from our limits, or 503 when the router is out of quota: both are "busy".
    if (error.kind === 'busy' || (error.status === 503 && error.body?.error === 'upstream_busy')) {
      return error.retryAfterSec === undefined
        ? { status: 'busy' }
        : { status: 'busy', retryAfterSec: error.retryAfterSec };
    }
    return { status: 'error' };
  }
  if (!isOnline()) return { status: 'offline' };
  return { status: 'error' };
}

class Aborted extends Error {
  constructor() {
    super('aborted');
    this.name = 'AbortError';
  }
}

function checkAborted(signal: AbortSignal) {
  if (signal.aborted) throw new Aborted();
}

/**
 * The body of `POST /loops`: the walker's grid square, never their position, the distance bucket,
 * never their own target, and no install id (decision 67, privacy audit PRIV-07). `requestId`
 * names the load, not the install. Loop options (T39) go as flags, only when there are some.
 */
export function loopsRequestBody(
  start: LatLng,
  targetMeters: number,
  exclude: Iterable<number>,
  requestId: string,
  lengthScale = 1,
  modes: readonly LoopMode[] = [],
): LoopsRequest {
  const sorted = [...exclude].sort((a, b) => a - b);
  const excludeSeeds = sorted.slice(-MAX_EXCLUDED_SEEDS);
  const body: LoopsRequest = {
    cell: cellOf(start),
    targetMeters: targetBucket(targetMeters),
    requestId,
  };
  if (excludeSeeds.length > 0) body.excludeSeeds = excludeSeeds;
  // Past the cap (a load can receive up to 90 seeds), the oldest are dropped from the list:
  // `seedsFrom` tells the Worker to skip everything below the ones kept, so it does not hand
  // them out again.
  if (sorted.length > excludeSeeds.length) body.seedsFrom = excludeSeeds[0];
  // A top-up's length scale (decision 70): from the square's loops, never the position.
  const lengthPercent = Math.round(lengthScale * 100);
  if (lengthPercent !== 100) body.lengthPercent = lengthPercent;
  if (modes.length > 0) body.modes = [...modes];
  return body;
}

async function requestCandidates(
  start: LatLng,
  targetMeters: number,
  exclude: Iterable<number>,
  requestId: string,
  signal: AbortSignal,
  lengthScale = 1,
  modes: readonly LoopMode[] = [],
): Promise<LoopsResponse> {
  const body = loopsRequestBody(start, targetMeters, exclude, requestId, lengthScale, modes);
  return postJson('/loops', body, LoopsResponseSchema, { signal });
}

/**
 * The box scoring reads: the whole square (so it holds the walker, wherever they are in it) and
 * the loops, with a margin. Built from the square, never the position.
 */
function scoringBox(cell: GridCell, candidates: readonly LoopCandidate[]) {
  const lines: Line[] = [squareCorners(cell), ...candidates.map((c) => c.coordinates as Line)];
  return bboxOfLines(lines, AREA_MARGIN_M);
}

async function loadArea(
  cell: GridCell,
  candidates: readonly LoopCandidate[],
  signal: AbortSignal,
): Promise<AreaContext> {
  const area = await loadAreaContext(scoringBox(cell, candidates), { signal });
  // Not one tile loaded: scoring would call every loop grey. Better to say so.
  if (area.tileCount > 0 && area.coverage === 0) throw new TileLoadError('no tiles loaded');
  return area;
}

/**
 * The dog pins and green for the same area (none without config, outside the
 * archives' bounds, or when a read fails: loops still work without them).
 */
async function loadDog(
  cell: GridCell,
  candidates: readonly LoopCandidate[],
  signal: AbortSignal,
): Promise<DogData> {
  const urls = configuredDogData();
  if (!urls) return EMPTY_DOG_DATA;
  return loadDogData(scoringBox(cell, candidates), urls, { signal });
}

function targetFor(goal: Goal, pace: Pace): number {
  return Math.min(20_000, Math.max(500, Math.round(goalToDistance(goal, pace).target)));
}

async function runQuery(
  { goal, start, modes }: LoopsQuery,
  kind: RunKind,
  sessions: { current: Session | null },
  signal: AbortSignal,
): Promise<LoopsState> {
  const [{ settings }, db] = await Promise.all([loadSettings(), appDatabase()]);
  checkAborted(signal);
  const pace: Pace = {
    metresPerMinute: settings.metresPerMinute,
    metresPerStep: settings.metresPerStep,
  };
  const targetMeters = targetFor(goal, pace);
  // What leaves the phone: the square and the bucket (decision 67). Scoring keeps the walker's
  // own target and position, on the phone.
  const cell = cellOf(start);
  const bucket = targetBucket(targetMeters);
  const now = Date.now();
  // One id for this load's calls.
  const requestId = crypto.randomUUID();
  const key = sessionKey(start, targetMeters, modes);
  let session = sessions.current;
  if (session?.key !== key) {
    session = { key, seeds: new Set(), shown: [] };
    sessions.current = session;
  } else if (kind === 'fresh') {
    // A fresh load shows loops afresh; the square's seeds stay excluded from later shuffles.
    session.shown = [];
  }

  // Warm the tiles round the square's centre (where the Worker plans) while it routes; failures
  // surface later.
  const warmBox = bboxAround(cellCentre(cell), bucket * WARM_RADIUS_SHARE);
  loadAreaContext(warmBox, { signal }).catch(() => undefined);
  loadDogData(warmBox, configuredDogData(), { signal }).catch(() => undefined);
  const history = Promise.all([
    db.walks
      .where('startedAt')
      .aboveOrEqual(now - RECENT_MS)
      .toArray(),
    db.favourites.toArray(),
  ]);

  // Seeds that came back, and seeds the Worker tried without a usable loop: neither is asked again.
  const received = (res: LoopsResponse): LoopCandidate[] => {
    for (const c of res.candidates) session.seeds.add(c.seed);
    for (const seed of res.emptySeeds ?? []) session.seeds.add(seed);
    return res.candidates;
  };
  const first = await requestCandidates(
    start,
    targetMeters,
    kind === 'shuffle' ? session.seeds : [],
    requestId,
    signal,
    1,
    modes,
  );
  checkAborted(signal);
  received(first);
  const firstCandidates = first.candidates;

  const [walks, favourites] = await history;
  const rank = async (candidates: LoopCandidate[]) => {
    const [area, dog] = await Promise.all([
      loadArea(cell, candidates, signal),
      loadDog(cell, candidates, signal),
    ]);
    checkAborted(signal);
    return rankLoops({
      candidates,
      dog,
      targetMeters,
      start,
      area,
      recentTracks: recentTracks(walks, now),
      favouriteIds: favourites.map((f) => f.loopId),
      shown: session.shown,
      pace,
      now,
      modes,
    });
  };

  let pool = firstCandidates;
  let ranked = await rank(pool);
  /** The length scale each loop in the pool was asked at (1 for the first call). */
  const scaleOf = new Map<number, number>();
  for (let i = 0; i < topUpsFor(targetMeters) && ranked.usualLoops < 3; i++) {
    // A top-up, with every seed received so far, at the length that centres the loops seen.
    try {
      const lengthScale = loopsLengthScale(
        ranked.scored.map((s) => ({
          ratio: s.metrics.distanceMeters / targetMeters,
          scale: scaleOf.get(s.candidate.seed) ?? 1,
        })),
      );
      const reply = await requestCandidates(
        start,
        targetMeters,
        session.seeds,
        requestId,
        signal,
        lengthScale,
        modes,
      );
      checkAborted(signal);
      const more = received(reply);
      const seen = new Set(pool.map((c) => c.seed));
      const fresh = more.filter((c) => !seen.has(c.seed));
      for (const c of fresh) scaleOf.set(c.seed, lengthScale);
      pool = [...pool, ...fresh];
      ranked = await rank(pool);
    } catch (error) {
      if (signal.aborted) throw error;
      // Show what passed; only a top-up failure with nothing to show is reported.
      if (ranked.loops.length === 0) throw error;
      break;
    }
  }
  checkAborted(signal);

  const { shortfall } = ranked;
  // Walkers' reports replace the estimate for parks with 3 or more (see parkScores.ts).
  const loops = await withParkScores(ranked.loops, cell, bucket, signal);
  if (import.meta.env.DEV) {
    // Dev only: why candidates were dropped, for /dev/loops and the console.
    (globalThis as { __loopsDebug?: unknown }).__loopsDebug = {
      targetMeters,
      shortfall,
      dropped: ranked.dropped,
    };
  }
  if (loops.length > 0) await db.loops.bulkPut(loops);
  checkAborted(signal);
  for (const loop of loops) {
    const pick = ranked.scored.find((s) => s.candidate.seed === loop.seed);
    if (pick) session.shown.push({ id: loop.id, line: pick.candidate.coordinates as Line });
  }

  if (loops.length > 0) trackLoopsShown(loops.length, Date.now() - now);
  if (loops.length === 0) return { status: 'none', reason: shortfall?.reason ?? 'none_in_window' };
  if (shortfall) return { status: 'partial', loops, reason: shortfall.reason };
  return { status: 'ready', loops };
}

export const useLoops: UseLoops = (query) => {
  const key = query ? queryKey(query.goal, query.start, query.modes) : null;
  const [view, setView] = useState<View>({ key: null, state: LOADING, shuffling: false });
  const [request, setRequest] = useState<{ n: number; kind: RunKind | 'retry' }>({
    n: 0,
    kind: 'fresh',
  });
  const sessions = useRef<Session | null>(null);
  /** What `retry` repeats, for the current query. */
  const last = useRef<{ key: string | null; kind: RunKind }>({ key: null, kind: 'fresh' });

  useEffect(() => {
    if (!key) return;
    if (last.current.key !== key) last.current = { key, kind: 'fresh' };
    else if (request.kind !== 'retry') last.current.kind = request.kind;
    const kind = last.current.kind;
    const controller = new AbortController();
    runQuery(JSON.parse(key) as LoopsQuery, kind, sessions, controller.signal).then(
      (state) => {
        if (!controller.signal.aborted) setView({ key, state, shuffling: false });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (!(error instanceof ApiFailure) && !(error instanceof TileLoadError)) {
          console.warn('[loops] failed', error);
        }
        if (error instanceof TileLoadError) clearAreaContextCache();
        setView({ key, state: failureState(error), shuffling: false });
      },
    );
    return () => controller.abort();
  }, [key, request]);

  const shuffle = useCallback(() => {
    setView((v) => ({ ...v, shuffling: true }));
    setRequest((r) => ({ n: r.n + 1, kind: 'shuffle' }));
  }, []);

  const retry = useCallback(() => {
    setView((v) => ({ ...v, state: LOADING, shuffling: false }));
    setRequest((r) => ({ n: r.n + 1, kind: 'retry' }));
  }, []);

  const current = view.key === key && key !== null;
  const result: UseLoopsResult = {
    state: current ? view.state : LOADING,
    shuffle,
    shuffling: current ? view.shuffling : false,
    retry,
  };
  return result;
};
