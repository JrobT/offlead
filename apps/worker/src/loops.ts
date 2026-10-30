import type { Context } from 'hono';
import {
  LOOPS_CALLS_PER_REQUEST,
  LoopsRequestSchema,
  cellCentre,
  type GridCell,
  type LatLng,
  type LoopCandidate,
  type LoopMode,
  type LoopsResponse,
} from '@offlead/core';
import type { Env } from './env';
import {
  BUSY_STATUSES,
  GRAPHHOPPER_AUTH_BREAKER_MS,
  GRAPHHOPPER_AUTH_STATUSES,
  GRAPHHOPPER_BUSY_STATUSES,
  breakerFor,
  graphHopperFailed,
} from './breaker';
import {
  blockKey,
  blockOf,
  candidateKey,
  fitGraphHopperSeeds,
  readBlock,
  readCandidate,
  targetBucket,
  writeBlock,
  writeCandidate,
  type CandidateBlock,
} from './cache';
import { NOT_IN_UK_MESSAGE, inUk } from './geo';
import { apiError, defer, internalError, logLine, readBody, tooManyRequests } from './guards';
import {
  LOOPS_FOLLOW_UP_ROWS,
  chargeGlobal,
  checkCap,
  claimFollowUp,
  recordCharged,
  reserveRouterCalls,
} from './limits';
import { RouterError, createRouters, type LoopRouter, type RouterId } from './router';
import { GRAPHHOPPER_TIMEOUT_MS, normalizeModes } from './router/graphhopper';
import { GRAPHHOPPER_POOL, ORS_FALLBACK_MAX_CALLS, poolSize } from './select';

export const DEFAULT_COUNT = 8;
/** One deadline for the whole request: GraphHopper gets its share, ORS what is left. */
export const REQUEST_DEADLINE_MS = 8_000;
/** The least upstream time worth starting a call with. */
const MIN_CALL_MS = 1_000;
/** Fewer loops than this (or than `count`, if smaller) from one router and the next one tops up. */
export const MIN_CANDIDATES = 3;
export { ORS_FALLBACK_MAX_CALLS };
/** Trip the GraphHopper breaker when this share of a fan-out failed (5xx, 429, network, timeout, refused token). */
export const GRAPHHOPPER_TRIP_SHARE = 0.5;

/**
 * The first `count` seeds from `from` (default 0) that are not in `exclude`.
 * Starting at 0 keeps a fresh request deterministic (and so cacheable); a
 * shuffle passes every seed already received and gets the next ones.
 */
export function pickSeeds(count: number, exclude: readonly number[] = [], from = 0): number[] {
  const skip = new Set(exclude);
  const seeds: number[] = [];
  for (let seed = from; seeds.length < count; seed++) {
    if (!skip.has(seed)) seeds.push(seed);
  }
  return seeds;
}

function bySeed(a: LoopCandidate, b: LoopCandidate): number {
  return a.seed - b.seed;
}

/** The time one call may take: GraphHopper its share while a fallback follows, otherwise what is left. */
export function callTimeout(router: RouterId, hasFallback: boolean, deadline: number): number {
  const remaining = Math.max(MIN_CALL_MS, deadline - Date.now());
  return router === 'graphhopper' && hasFallback
    ? Math.min(GRAPHHOPPER_TIMEOUT_MS, remaining)
    : remaining;
}

interface FanOut {
  fresh: LoopCandidate[];
  /** Seeds the router answered (200) without a usable loop. */
  empty: number[];
  statuses: number[];
  busy: boolean;
}

/**
 * Where one router's loops are cached for a request: one entry per seed (ORS,
 * a few calls at most) or one per block of seeds (GraphHopper, 30 a call: the
 * Cache API shares the free plan's 50 subrequests with `fetch`). Both are keyed
 * by router, grid square, distance bucket and seed, never a position. Counts
 * its Cache API calls for the log line.
 */
interface CandidateStore {
  /** The cached loops for `seeds`, and the seeds known to give none. */
  read(seeds: readonly number[]): Promise<{ hits: LoopCandidate[]; empty: number[] }>;
  /** Stores fresh loops (and seeds that gave none). */
  write(fresh: readonly LoopCandidate[], empty: readonly number[]): Promise<unknown>;
  reads: number;
  writes: number;
}

/** One cache entry per seed (ORS). Seeds without a loop are not stored. */
class SeedStore implements CandidateStore {
  reads = 0;
  writes = 0;
  constructor(
    private readonly router: RouterId,
    private readonly cell: GridCell,
    private readonly bucket: number,
  ) {}

  async read(seeds: readonly number[]) {
    this.reads += seeds.length;
    const hits = await Promise.all(
      seeds.map((seed) => readCandidate(candidateKey(this.router, this.cell, this.bucket, seed))),
    );
    return { hits: hits.filter((h): h is LoopCandidate => h !== null), empty: [] };
  }

  write(fresh: readonly LoopCandidate[]) {
    this.writes += fresh.length;
    return Promise.all(
      fresh.map((cand) =>
        writeCandidate(candidateKey(this.router, this.cell, this.bucket, cand.seed), cand),
      ),
    );
  }
}

/** One cache entry per block of `SEED_BLOCK` seeds (GraphHopper): a read and a write per block. */
class BlockStore implements CandidateStore {
  reads = 0;
  writes = 0;
  private readonly blocks = new Map<number, CandidateBlock | null>();
  constructor(
    private readonly router: RouterId,
    private readonly cell: GridCell,
    private readonly bucket: number,
    private readonly lengthPercent: number,
    private readonly modes: readonly LoopMode[],
  ) {}

  private key(block: number): Request {
    return blockKey(this.router, this.cell, this.bucket, block, this.lengthPercent, this.modes);
  }

  async read(seeds: readonly number[]) {
    const wanted = new Set(seeds);
    const blocks = [...new Set(seeds.map(blockOf))];
    this.reads += blocks.length;
    const entries = await Promise.all(blocks.map((b) => readBlock(this.key(b))));
    const hits: LoopCandidate[] = [];
    const empty: number[] = [];
    blocks.forEach((b, i) => {
      const entry = entries[i] ?? null;
      this.blocks.set(b, entry);
      // A block may hold seeds this request excluded: only the ones asked for go back.
      for (const cand of entry?.candidates ?? []) if (wanted.has(cand.seed)) hits.push(cand);
      for (const seed of entry?.empty ?? []) if (wanted.has(seed)) empty.push(seed);
    });
    return { hits, empty };
  }

  /** Merges into the blocks as read, so a top-up adds to a block instead of replacing it. */
  write(fresh: readonly LoopCandidate[], empty: readonly number[]) {
    const changed = new Map<number, CandidateBlock>();
    const blockFor = (seed: number) => {
      const b = blockOf(seed);
      let entry = changed.get(b);
      if (!entry) {
        const old = this.blocks.get(b);
        entry = { candidates: [...(old?.candidates ?? [])], empty: [...(old?.empty ?? [])] };
        changed.set(b, entry);
      }
      return entry;
    };
    for (const cand of fresh) {
      const entry = blockFor(cand.seed);
      entry.candidates = entry.candidates.filter((c) => c.seed !== cand.seed);
      entry.candidates.push(cand);
    }
    for (const seed of empty) {
      const entry = blockFor(seed);
      if (!entry.empty.includes(seed)) entry.empty.push(seed);
    }
    this.writes += changed.size;
    return Promise.all(
      [...changed].map(([b, entry]) => {
        entry.candidates.sort(bySeed);
        this.blocks.set(b, entry);
        return writeBlock(this.key(b), entry);
      }),
    );
  }
}

/** One request per seed, in parallel, through one router. */
async function fanOut(
  router: LoopRouter,
  start: LatLng,
  bucket: number,
  seeds: readonly number[],
  timeoutMs: number,
  lengthScale: number,
  modes: readonly LoopMode[],
): Promise<FanOut> {
  const abort = new AbortController();
  const breaker = breakerFor(router.id);
  const results = await Promise.allSettled(
    seeds.map((seed) =>
      router
        .loop(start, bucket, seed, { signal: abort.signal, timeoutMs, lengthScale, modes })
        .catch((err: unknown) => {
          // ORS: a 429 or 403 means "slow down" or "quota gone": stop the siblings too.
          if (
            router.id === 'ors' &&
            err instanceof RouterError &&
            BUSY_STATUSES.includes(err.upstreamStatus)
          ) {
            breaker.trip();
            abort.abort();
          }
          // GraphHopper: "slow down" (429) is not worth the siblings' reservations (review N5).
          if (
            router.id === 'graphhopper' &&
            err instanceof RouterError &&
            GRAPHHOPPER_BUSY_STATUSES.includes(err.upstreamStatus)
          ) {
            breaker.trip();
            abort.abort();
          }
          // GraphHopper: a refused token (401 or 403) fails every sibling the same way.
          if (
            router.id === 'graphhopper' &&
            err instanceof RouterError &&
            GRAPHHOPPER_AUTH_STATUSES.includes(err.upstreamStatus)
          ) {
            breaker.trip(Date.now(), GRAPHHOPPER_AUTH_BREAKER_MS);
            abort.abort();
          }
          throw err;
        }),
    ),
  );
  const out: FanOut = { fresh: [], empty: [], statuses: [], busy: false };
  for (const [i, r] of results.entries()) {
    if (r.status === 'fulfilled') {
      out.statuses.push(200);
      if (r.value) out.fresh.push(r.value);
      else out.empty.push(seeds[i]!);
    } else {
      const status = r.reason instanceof RouterError ? r.reason.upstreamStatus : 0;
      out.statuses.push(status);
      if (router.id === 'ors' && BUSY_STATUSES.includes(status)) out.busy = true;
      if (router.id === 'graphhopper' && GRAPHHOPPER_BUSY_STATUSES.includes(status))
        out.busy = true;
    }
  }
  // GraphHopper: when half the calls or more failed for a server-side reason (5xx, 429, network
  // error, timeout) or a refused token (401, 403), skip it for a while, so each request
  // does not wait for the timeout, or spend its calls on 401s, before the fallback. Other
  // 4xx (such as "point out of the graph") never count.
  if (router.id === 'graphhopper' && out.statuses.length > 0) {
    const failed = out.statuses.filter(graphHopperFailed).length;
    if (failed / out.statuses.length >= GRAPHHOPPER_TRIP_SHARE) breaker.trip();
  }
  return out;
}

/**
 * POST /loops {cell, targetMeters, ...}: loops around the centre of a ~500 m
 * grid square (decision 67). The app sends its square, never its position,
 * and starts each loop at its point nearest the walker. The square is not
 * logged; loops are cached per square, so every walker in it shares them.
 * Limits: the global daily rows cap and the router budgets only, no
 * per-person or per-address limit.
 */
export async function handleLoops(c: Context<{ Bindings: Env }>): Promise<Response> {
  const startedAt = Date.now();
  const deadline = startedAt + REQUEST_DEADLINE_MS;

  const body = await readBody(c, LoopsRequestSchema);
  if ('response' in body) return body.response;
  const {
    cell,
    targetMeters,
    excludeSeeds = [],
    seedsFrom = 0,
    lengthPercent = 100,
    requestId,
  } = body.data;
  const count = body.data.count ?? DEFAULT_COUNT;
  // Loop options (T39): each once, in a fixed order, so the cache key is stable.
  const modes = normalizeModes(body.data.modes);
  const bucket = targetBucket(targetMeters);
  const cacheBypass = excludeSeeds.length > 0 || seedsFrom > 0;
  const start = cellCentre(cell);

  const state = {
    router: 'none' as RouterId | 'mixed' | 'cache' | 'none',
    fallback: false,
    budgetExhausted: false,
    /** Seeds asked for (GRAPHHOPPER_POOL with GraphHopper, as its subrequests allow). */
    pool: count,
    /** Cache API calls (they share the free plan's 50 subrequests with `fetch`). */
    cacheReads: 0,
    cacheWrites: 0,
    /** Seeds answered without a usable loop (cached or fresh). */
    empty: 0,
    /** Whether this call was charged to the daily cap (false for a request id's follow-up). */
    charged: false,
  };
  /** One line per request. Deliberately has no access to the square, coordinates or the key. */
  const log = (f: {
    candidates: number;
    cached: boolean;
    upstreamStatuses: number[];
    status: number;
  }) =>
    logLine('POST /loops', {
      bucket,
      count,
      cacheBypass,
      router: state.router,
      fallback: state.fallback,
      budgetExhausted: state.budgetExhausted,
      pool: state.pool,
      lengthPercent,
      // Which loop options were asked for (no position): "lit+quiet", or "none".
      modes: modes.length > 0 ? modes.join('+') : 'none',
      charged: state.charged,
      cacheReads: state.cacheReads,
      cacheWrites: state.cacheWrites,
      empty: state.empty,
      ...f,
      latencyMs: Date.now() - startedAt,
    });

  if (!inUk(start)) {
    log({ candidates: 0, cached: false, upstreamStatuses: [], status: 400 });
    return apiError(c, 400, { error: 'invalid_request', message: NOT_IN_UK_MESSAGE });
  }

  // One load or shuffle is one unit: its first call is charged to the daily cap, and up to
  // two top-ups with the same request id are not (see `claimFollowUp`).
  const followUp =
    requestId !== undefined &&
    (await claimFollowUp(c.env, 'loops', requestId, LOOPS_CALLS_PER_REQUEST));
  if (followUp) {
    // Free of the cap's check, but its claim and router reservation are rows written (review M1).
    await defer(c, chargeGlobal(c.env, 'loops', LOOPS_FOLLOW_UP_ROWS));
  } else {
    state.charged = true;
    const limit = await checkCap(c.env, 'loops');
    if (!limit.allowed) {
      log({ candidates: 0, cached: false, upstreamStatuses: [], status: 429 });
      return tooManyRequests(c, limit.retryAfter);
    }
    // The loops cap counts the rows this call wrote, its request id's included.
    await recordCharged(c.env, 'loops', requestId ?? null, 0);
  }

  const routers = createRouters(c.env);
  if (routers.length === 0) {
    console.error(JSON.stringify({ route: 'POST /loops', cause: 'no_router_configured' }));
    log({ candidates: 0, cached: false, upstreamStatuses: [], status: 500 });
    return internalError(c);
  }

  // Cache by router + grid square + distance bucket + seed (GraphHopper: blocks of seeds), so
  // every walker in the square, shuffles, overlapping requests and retries
  // after a partial failure reuse earlier work. Routers are tried in order; a
  // later one only tops up when the earlier ones left fewer than
  // MIN_CANDIDATES loops, for the seeds still missing.
  const found = new Map<number, LoopCandidate>();
  const hasGraphHopper = routers.some((r) => r.id === 'graphhopper');
  // GraphHopper loops are wide draws: generate and return many (GRAPHHOPPER_POOL, or 1.5x an
  // explicit `count` at short targets; select.ts), as many as GraphHopper's share of the
  // request's subrequests allows. ORS keeps its own count and calibration.
  let missing = hasGraphHopper
    ? fitGraphHopperSeeds(
        pickSeeds(
          body.data.count === undefined ? GRAPHHOPPER_POOL : poolSize(count, targetMeters),
          excludeSeeds,
          seedsFrom,
        ),
      )
    : pickSeeds(count, excludeSeeds, seedsFrom);
  state.pool = missing.length;
  /** Seeds a router answered without a usable loop: the client adds them to `excludeSeeds`. */
  const emptySeeds = new Set<number>();
  const wanted = Math.min(MIN_CANDIDATES, count);
  /**
   * ORS ignores the loop options, and so does GraphHopper until its graph has T39's values
   * (`GRAPHHOPPER_LOOP_OPTIONS`): their loops say so when options were asked for (not cached).
   */
  const mark = (router: LoopRouter, cand: LoopCandidate): LoopCandidate =>
    !router.appliesModes && modes.length > 0 ? { ...cand, modesIgnored: true } : cand;
  const upstreamStatuses: number[] = [];
  const fetchedBy = new Set<RouterId>();
  const stores: CandidateStore[] = [];
  const freshBy = new Set<RouterId>();
  let busy = false;

  for (const [index, router] of routers.entries()) {
    if (missing.length === 0) break;
    if (index > 0) {
      if (found.size >= wanted) break; // enough from the first router: no top-up
      state.fallback = true;
    }

    // ORS behind GraphHopper only tops up: a few seeds, not a full fan-out. Its
    // cache is read only for the seeds it may call (review N6: each read is a subrequest).
    const reach =
      router.id === 'ors' && hasGraphHopper ? missing.slice(0, ORS_FALLBACK_MAX_CALLS) : missing;
    // ORS ignores the loop options, so its loops are cached (and shared) whatever was asked.
    const store: CandidateStore =
      router.id === 'graphhopper'
        ? new BlockStore(router.id, cell, bucket, lengthPercent, router.appliesModes ? modes : [])
        : new SeedStore(router.id, cell, bucket);
    stores.push(store);
    const cachedRead = await store.read(reach);
    cachedRead.hits.forEach((hit) => found.set(hit.seed, mark(router, hit)));
    // Seeds this router is known to answer without a usable loop are not asked of it again
    // (a fallback router may still have one).
    const noLoop = new Set(cachedRead.empty);
    noLoop.forEach((seed) => emptySeeds.add(seed));
    const seeds = reach.filter((seed) => !found.has(seed) && !noLoop.has(seed));
    missing = missing.filter((seed) => !found.has(seed));
    if (missing.length === 0 || seeds.length === 0) continue;
    if (index > 0 && found.size >= wanted) break; // the fallback's own cache was enough

    if (breakerFor(router.id).isBusy()) {
      busy ||= router.id === 'ors';
      continue;
    }

    const budget = await reserveRouterCalls(c.env, router.id, seeds.length);
    if (!budget.allowed) {
      state.budgetExhausted = true;
      busy = true;
      continue;
    }

    const hasFallback = index < routers.length - 1;
    const result = await fanOut(
      router,
      start,
      bucket,
      seeds,
      callTimeout(router.id, hasFallback, deadline),
      // Decision 70: a top-up's length scale goes to GraphHopper only; ORS keeps its calibration.
      router.id === 'graphhopper' ? lengthPercent / 100 : 1,
      modes,
    );
    fetchedBy.add(router.id);
    upstreamStatuses.push(...result.statuses);
    busy ||= result.busy;
    // Successful candidates are cached even when their siblings failed.
    if (result.fresh.length > 0 || result.empty.length > 0) {
      await defer(c, store.write(result.fresh, result.empty));
    }
    result.empty.forEach((seed) => emptySeeds.add(seed));
    if (result.fresh.length === 0) continue; // empty or failed: try the next router

    freshBy.add(router.id);
    result.fresh.forEach((cand) => found.set(cand.seed, mark(router, cand)));
    missing = missing.filter((seed) => !found.has(seed));
  }
  state.empty = emptySeeds.size;
  state.cacheReads = stores.reduce((n, s) => n + s.reads, 0);
  state.cacheWrites = stores.reduce((n, s) => n + s.writes, 0);

  state.router =
    freshBy.size === 0
      ? found.size > 0
        ? 'cache'
        : 'none'
      : freshBy.size === 1
        ? [...freshBy][0]!
        : 'mixed';

  // Every usable loop goes back (up to the pool): the client judges them all (select.ts).
  // GraphHopper's loops too far off the length to ever fit are empty seeds instead.
  const candidates = [...found.values()].sort(bySeed);
  if (candidates.length === 0) {
    const status = busy ? 503 : 502;
    log({ candidates: 0, cached: false, upstreamStatuses, status });
    return busy
      ? busyResponse(c)
      : apiError(c, 502, {
          error: 'upstream_error',
          message: 'The routing service could not generate loops.',
        });
  }

  const cached = fetchedBy.size === 0 && missing.every((seed) => emptySeeds.has(seed));
  log({ candidates: candidates.length, cached, upstreamStatuses, status: 200 });
  const response: LoopsResponse = { candidates, cached };
  // Seeds without a loop (none came back, or too far off the length): the client skips them too.
  const empty = [...emptySeeds].filter((seed) => !found.has(seed)).sort((a, b) => a - b);
  if (empty.length > 0) response.emptySeeds = empty;
  return c.json(response);
}

function busyResponse(c: Context): Response {
  c.header('Retry-After', '60');
  return apiError(c, 503, {
    error: 'upstream_busy',
    message: 'The routing service is busy. Try again in a minute.',
  });
}
