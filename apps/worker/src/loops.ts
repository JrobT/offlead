import type { Context } from 'hono';
import {
  LOOPS_CALLS_PER_REQUEST,
  LoopsRequestSchema,
  cellCentre,
  type LatLng,
  type LoopCandidate,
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
import { candidateKey, readCandidate, targetBucket, writeCandidate } from './cache';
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
import { GRAPHHOPPER_TIMEOUT_MS } from './router/graphhopper';
import { poolSize } from './select';

export const DEFAULT_COUNT = 8;
/** One deadline for the whole request: GraphHopper gets its share, ORS what is left. */
export const REQUEST_DEADLINE_MS = 10_000;
/** The least upstream time worth starting a call with. */
const MIN_CALL_MS = 1_000;
/** Fewer loops than this (or than `count`, if smaller) from one router and the next one tops up. */
export const MIN_CANDIDATES = 3;
/** The most ORS calls one request makes when ORS is only the fallback behind GraphHopper. */
export const ORS_FALLBACK_MAX_CALLS = 4;
/** Trip the GraphHopper breaker when this share of a fan-out failed (5xx, 429, network, timeout, refused token). */
export const GRAPHHOPPER_TRIP_SHARE = 0.5;

/**
 * The first `count` non-negative seeds that are not in `exclude`. Starting at
 * 0 keeps a fresh request deterministic (and so cacheable); a shuffle passes
 * every seed already received and gets the next ones.
 */
export function pickSeeds(count: number, exclude: readonly number[] = []): number[] {
  const skip = new Set(exclude);
  const seeds: number[] = [];
  for (let seed = 0; seeds.length < count; seed++) {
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
  statuses: number[];
  busy: boolean;
}

/** One request per seed, in parallel, through one router. */
async function fanOut(
  router: LoopRouter,
  start: LatLng,
  bucket: number,
  seeds: readonly number[],
  timeoutMs: number,
): Promise<FanOut> {
  const abort = new AbortController();
  const breaker = breakerFor(router.id);
  const results = await Promise.allSettled(
    seeds.map((seed) =>
      router
        .loop(start, bucket, seed, { signal: abort.signal, timeoutMs })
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
  const out: FanOut = { fresh: [], statuses: [], busy: false };
  for (const r of results) {
    if (r.status === 'fulfilled') {
      out.statuses.push(200);
      if (r.value) out.fresh.push(r.value);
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
  const { cell, targetMeters, excludeSeeds = [], requestId } = body.data;
  const count = body.data.count ?? DEFAULT_COUNT;
  const bucket = targetBucket(targetMeters);
  const cacheBypass = excludeSeeds.length > 0;
  const start = cellCentre(cell);

  const state = {
    router: 'none' as RouterId | 'mixed' | 'cache' | 'none',
    fallback: false,
    budgetExhausted: false,
    /** Loops generated per request (more than `count` when GraphHopper oversamples). */
    pool: count,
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
      charged: state.charged,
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

  // Cache per candidate (router + grid square + distance bucket + seed), so
  // every walker in the square, shuffles, overlapping requests and retries
  // after a partial failure reuse earlier work. Routers are tried in order; a
  // later one only tops up when the earlier ones left fewer than
  // MIN_CANDIDATES loops, for the seeds still missing.
  const found = new Map<number, LoopCandidate>();
  const hasGraphHopper = routers.some((r) => r.id === 'graphhopper');
  // GraphHopper loops are wide draws: generate and return more than `count` (short targets
  // only; select.ts). ORS keeps its own count and calibration.
  state.pool = hasGraphHopper ? poolSize(count, targetMeters) : count;
  let missing = pickSeeds(state.pool, excludeSeeds);
  const wanted = Math.min(MIN_CANDIDATES, count);
  const upstreamStatuses: number[] = [];
  const fetchedBy = new Set<RouterId>();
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
    const hits = await Promise.all(
      reach.map((seed) => readCandidate(candidateKey(router.id, cell, bucket, seed))),
    );
    hits.forEach((hit) => {
      if (hit) found.set(hit.seed, hit);
    });
    const seeds = reach.filter((_, i) => hits[i] === null);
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
    );
    fetchedBy.add(router.id);
    upstreamStatuses.push(...result.statuses);
    busy ||= result.busy;
    if (result.fresh.length === 0) continue; // empty or failed: try the next router

    freshBy.add(router.id);
    // Successful candidates are cached even when their siblings failed.
    await defer(
      c,
      Promise.all(
        result.fresh.map((cand) =>
          writeCandidate(candidateKey(router.id, cell, bucket, cand.seed), cand),
        ),
      ),
    );
    result.fresh.forEach((cand) => found.set(cand.seed, cand));
    missing = missing.filter((seed) => !found.has(seed));
  }

  state.router =
    freshBy.size === 0
      ? found.size > 0
        ? 'cache'
        : 'none'
      : freshBy.size === 1
        ? [...freshBy][0]!
        : 'mixed';

  // Every loop generated goes back (up to the pool): the client judges them all (select.ts).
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

  const cached = fetchedBy.size === 0 && missing.length === 0;
  log({ candidates: candidates.length, cached, upstreamStatuses, status: 200 });
  return c.json({ candidates, cached } satisfies LoopsResponse);
}

function busyResponse(c: Context): Response {
  c.header('Retry-After', '60');
  return apiError(c, 503, {
    error: 'upstream_busy',
    message: 'The routing service is busy. Try again in a minute.',
  });
}
