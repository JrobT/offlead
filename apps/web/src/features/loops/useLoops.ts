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
// 3. when fewer than 3 pass, makes a top-up request with every seed received
//    so far in `excludeSeeds` (two for walks of 45 minutes or less, one
//    otherwise), then shows what passed;
// 4. saves the loops shown to Dexie.
//
// A shuffle sends every seed received for the query and never shows a loop
// already shown. A new query, or unmounting, aborts the request in flight.
//
// Every call names the walker's ~500 m grid square, never their position, and
// carries no install id (decision 67): the Worker plans round the square's centre
// and ranking starts each loop at its point nearest the walker (rankLoops). One
// request id per load or shuffle: the Worker charges a load's first call to its
// daily caps and lets its top-ups through free (at most LOOPS_CALLS_PER_REQUEST
// calls per id). The seeds received are kept per square and target, so a
// shuffle excludes every seed this square has given for this walk length.
import {
  bboxAround,
  bboxOfLines,
  cellKey,
  cellOf,
  clearAreaContextCache,
  EMPTY_DOG_DATA,
  goalToDistance,
  loadAreaContext,
  LOOPS_CALLS_PER_REQUEST,
  MAX_EXCLUDE_SEEDS,
  LoopsResponseSchema,
  recentTracks,
  TileLoadError,
  type AreaContext,
  type DogData,
  type Goal,
  type LatLng,
  type Line,
  type LoopCandidate,
  type LoopsRequest,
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
/** Tiles warmed around the start while the Worker routes, as a share of the target. */
const WARM_RADIUS_SHARE = 0.35;
/** Margin round the candidates when loading their area (m). */
const AREA_MARGIN_M = 100;
const RECENT_MS = 7 * 86_400_000;

type RunKind = 'fresh' | 'shuffle';

/** What one square and target has given so far. */
interface Session {
  /** `sessionKey`: the square and the target, never the position. */
  key: string;
  /** Every seed received for this square and target, shown or not. */
  seeds: Set<number>;
  /** Every loop shown since the last fresh load (a shuffle never repeats them). */
  shown: ShownLoop[];
}

interface LoopsQuery {
  goal: Goal;
  start: LatLng;
}

interface View {
  key: string | null;
  state: LoopsState;
  shuffling: boolean;
}

const LOADING: LoopsState = { status: 'loading' };

/** A new goal or position is a new load: the loops start at the walker, wherever they are. */
function queryKey(goal: Goal, start: LatLng): string {
  return JSON.stringify({ goal, start: { lat: start.lat, lng: start.lng } });
}

/** Seeds and shown loops are kept per square and target. */
export function sessionKey(start: LatLng, targetMeters: number): string {
  return `${cellKey(cellOf(start))}:${targetMeters}`;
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
 * The body of `POST /loops`: the walker's grid square, never their position, and no install id
 * (decision 67, privacy audit PRIV-07). `requestId` names the load, not the install.
 */
export function loopsRequestBody(
  start: LatLng,
  targetMeters: number,
  exclude: Iterable<number>,
  requestId: string,
): LoopsRequest {
  const excludeSeeds = [...exclude].sort((a, b) => a - b).slice(-MAX_EXCLUDED_SEEDS);
  const body: LoopsRequest = { cell: cellOf(start), targetMeters, requestId };
  if (excludeSeeds.length > 0) body.excludeSeeds = excludeSeeds;
  return body;
}

async function requestCandidates(
  start: LatLng,
  targetMeters: number,
  exclude: Iterable<number>,
  requestId: string,
  signal: AbortSignal,
): Promise<LoopCandidate[]> {
  const body = loopsRequestBody(start, targetMeters, exclude, requestId);
  const res = await postJson('/loops', body, LoopsResponseSchema, { signal });
  return res.candidates;
}

async function loadArea(
  start: LatLng,
  candidates: readonly LoopCandidate[],
  signal: AbortSignal,
): Promise<AreaContext> {
  const lines: Line[] = [[[start.lng, start.lat]], ...candidates.map((c) => c.coordinates as Line)];
  const area = await loadAreaContext(bboxOfLines(lines, AREA_MARGIN_M), { signal });
  // Not one tile loaded: scoring would call every loop grey. Better to say so.
  if (area.tileCount > 0 && area.coverage === 0) throw new TileLoadError('no tiles loaded');
  return area;
}

/**
 * The dog pins and green for the same area (none without config, outside the
 * archives' bounds, or when a read fails: loops still work without them).
 */
async function loadDog(
  start: LatLng,
  candidates: readonly LoopCandidate[],
  signal: AbortSignal,
): Promise<DogData> {
  const urls = configuredDogData();
  if (!urls) return EMPTY_DOG_DATA;
  const lines: Line[] = [[[start.lng, start.lat]], ...candidates.map((c) => c.coordinates as Line)];
  return loadDogData(bboxOfLines(lines, AREA_MARGIN_M), urls, { signal });
}

function targetFor(goal: Goal, pace: Pace): number {
  return Math.min(20_000, Math.max(500, Math.round(goalToDistance(goal, pace).target)));
}

async function runQuery(
  { goal, start }: LoopsQuery,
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
  const now = Date.now();
  // One id for this load's calls.
  const requestId = crypto.randomUUID();
  const key = sessionKey(start, targetMeters);
  let session = sessions.current;
  if (session?.key !== key) {
    session = { key, seeds: new Set(), shown: [] };
    sessions.current = session;
  } else if (kind === 'fresh') {
    // A fresh load shows loops afresh; the square's seeds stay excluded from later shuffles.
    session.shown = [];
  }

  // Warm the tiles round the start while the Worker routes; failures surface later.
  loadAreaContext(bboxAround(start, targetMeters * WARM_RADIUS_SHARE), { signal }).catch(
    () => undefined,
  );
  loadDogData(bboxAround(start, targetMeters * WARM_RADIUS_SHARE), configuredDogData(), {
    signal,
  }).catch(() => undefined);
  const history = Promise.all([
    db.walks
      .where('startedAt')
      .aboveOrEqual(now - RECENT_MS)
      .toArray(),
    db.favourites.toArray(),
  ]);

  const received = (candidates: LoopCandidate[]) => {
    for (const c of candidates) session.seeds.add(c.seed);
  };
  const first = await requestCandidates(
    start,
    targetMeters,
    kind === 'shuffle' ? session.seeds : [],
    requestId,
    signal,
  );
  checkAborted(signal);
  received(first);

  const [walks, favourites] = await history;
  const rank = async (candidates: LoopCandidate[]) => {
    const [area, dog] = await Promise.all([
      loadArea(start, candidates, signal),
      loadDog(start, candidates, signal),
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
    });
  };

  let pool = first;
  let ranked = await rank(pool);
  for (let i = 0; i < topUpsFor(targetMeters) && ranked.loops.length < 3; i++) {
    // A top-up, with every seed received so far.
    try {
      const more = await requestCandidates(start, targetMeters, session.seeds, requestId, signal);
      checkAborted(signal);
      received(more);
      const seen = new Set(pool.map((c) => c.seed));
      pool = [...pool, ...more.filter((c) => !seen.has(c.seed))];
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
  const loops = await withParkScores(ranked.loops, start, targetMeters, signal);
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
  const key = query ? queryKey(query.goal, query.start) : null;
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
