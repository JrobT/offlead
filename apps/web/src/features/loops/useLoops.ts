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
// Every call carries the weekly install hash, and one request id per load or
// shuffle: the Worker charges a load's first call to its rate limits and lets
// its top-ups through free (at most LOOPS_CALLS_PER_REQUEST calls per id).
import {
  bboxAround,
  bboxOfLines,
  clearAreaContextCache,
  EMPTY_DOG_DATA,
  goalToDistance,
  loadAreaContext,
  LOOPS_CALLS_PER_REQUEST,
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
import { installHash } from '../../lib/installHash';
import { loadSettings } from '../../lib/settings';
import { strings } from '../../strings';
import type { LoopsState, UseLoops, UseLoopsResult } from './contract';
import { withParkScores } from './parkScores';
import { rankLoops, type ShownLoop } from './rankLoops';
import { trackLoopsShown } from '../../lib/telemetry';
import { isOnline } from '../../lib/platform/network';

/** The Worker accepts at most this many excluded seeds (`LoopsRequestSchema`). */
export const MAX_EXCLUDED_SEEDS = 64;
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

interface Session {
  key: string;
  /** Every seed received for this query, shown or not. */
  seeds: Set<number>;
  /** Every loop shown for this query. */
  shown: ShownLoop[];
  /** What `retry` repeats. */
  lastKind: RunKind;
}

interface View {
  key: string | null;
  state: LoopsState;
  shuffling: boolean;
}

const LOADING: LoopsState = { status: 'loading' };

function queryKey(goal: Goal, start: LatLng): string {
  return JSON.stringify({ goal, start: { lat: start.lat, lng: start.lng } });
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

/** What every call of one load or shuffle sends besides the query. */
interface CallIds {
  requestId: string;
  installHash: string | undefined;
}

/**
 * The Worker routes from the start rounded to 3 decimal places (about 100 m) and caches on it,
 * so the exact start (often home) is never sent (privacy audit PRIV-07). Same rounding as there.
 */
export function startForRequest(start: LatLng): LatLng {
  return { lat: Math.round(start.lat * 1000) / 1000, lng: Math.round(start.lng * 1000) / 1000 };
}

async function requestCandidates(
  start: LatLng,
  targetMeters: number,
  exclude: Iterable<number>,
  ids: CallIds,
  signal: AbortSignal,
): Promise<LoopCandidate[]> {
  const excludeSeeds = [...exclude].sort((a, b) => a - b).slice(-MAX_EXCLUDED_SEEDS);
  const body: LoopsRequest = {
    start: startForRequest(start),
    targetMeters,
    requestId: ids.requestId,
  };
  if (ids.installHash) body.installHash = ids.installHash;
  if (excludeSeeds.length > 0) body.excludeSeeds = excludeSeeds;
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

async function runQuery(session: Session, kind: RunKind, signal: AbortSignal): Promise<LoopsState> {
  const { goal, start } = JSON.parse(session.key) as { goal: Goal; start: LatLng };
  const [{ settings }, db] = await Promise.all([loadSettings(), appDatabase()]);
  checkAborted(signal);
  const pace: Pace = {
    metresPerMinute: settings.metresPerMinute,
    metresPerStep: settings.metresPerStep,
  };
  const targetMeters = targetFor(goal, pace);
  const now = Date.now();
  // One id for this load's calls; no hash (rather than no loops) if Web Crypto is missing.
  const ids: CallIds = {
    requestId: crypto.randomUUID(),
    installHash: await installHash(settings.installId, now).catch(() => undefined),
  };
  checkAborted(signal);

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
    ids,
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
      const more = await requestCandidates(start, targetMeters, session.seeds, ids, signal);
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
  const session = useRef<Session | null>(null);

  useEffect(() => {
    if (!key) return;
    if (session.current?.key !== key) {
      session.current = { key, seeds: new Set(), shown: [], lastKind: 'fresh' };
    } else if (request.kind !== 'retry') {
      session.current.lastKind = request.kind;
    }
    const current = session.current;
    const kind = current.lastKind;
    const controller = new AbortController();
    runQuery(current, kind, controller.signal).then(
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
