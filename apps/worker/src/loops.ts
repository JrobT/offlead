import type { Context } from 'hono';
import {
  LoopsRequestSchema,
  type LatLng,
  type LoopCandidate,
  type LoopsResponse,
} from '@offlead/core';
import type { Env } from './env';
import { BUSY_STATUSES, breakerFor } from './breaker';
import { candidateKey, readCandidate, snapStart, targetBucket, writeCandidate } from './cache';
import {
  apiError,
  clientIp,
  defer,
  internalError,
  logLine,
  readBody,
  tooManyRequests,
} from './guards';
import {
  LIMITS,
  PRUNE_PROBABILITY,
  consumeSubjects,
  pruneExpired,
  reserveOrsCalls,
} from './limits';
import { allowRequest } from './ratelimit';
import { RouterError, createRouters, type LoopRouter, type RouterId } from './router';

export const DEFAULT_COUNT = 8;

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

interface FanOut {
  fresh: LoopCandidate[];
  statuses: number[];
  busy: boolean;
}

/** One request per missing seed, in parallel, through one router. */
async function fanOut(
  router: LoopRouter,
  start: LatLng,
  bucket: number,
  seeds: readonly number[],
): Promise<FanOut> {
  const abort = new AbortController();
  const breaker = breakerFor(router.id);
  const results = await Promise.allSettled(
    seeds.map((seed) =>
      router.loop(start, bucket, seed, abort.signal).catch((err: unknown) => {
        // ORS: a 429 or 403 means "slow down" or "quota gone": stop the siblings too.
        if (
          router.id === 'ors' &&
          err instanceof RouterError &&
          BUSY_STATUSES.includes(err.upstreamStatus)
        ) {
          breaker.trip();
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
    }
  }
  // GraphHopper: every call failed (down, timing out, erroring) -> skip it for a while,
  // so each request does not wait for the timeout before the fallback.
  if (router.id === 'graphhopper' && out.statuses.every((s) => s !== 200)) breaker.trip();
  return out;
}

export async function handleLoops(c: Context<{ Bindings: Env }>): Promise<Response> {
  const startedAt = Date.now();

  const body = await readBody(c, LoopsRequestSchema);
  if ('response' in body) return body.response;
  const { start, targetMeters, excludeSeeds = [], installHash } = body.data;
  const count = body.data.count ?? DEFAULT_COUNT;
  const bucket = targetBucket(targetMeters);
  const cacheBypass = excludeSeeds.length > 0;

  const state = {
    router: 'none' as RouterId | 'cache' | 'none',
    fallback: false,
    budgetExhausted: false,
  };
  /** One line per request. Deliberately has no access to coordinates, hashes or the key. */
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
      ...f,
      latencyMs: Date.now() - startedAt,
    });

  const ip = clientIp(c);
  if (!(await allowRequest(c.env.LOOPS_LIMITER, ip, installHash))) {
    log({ candidates: 0, cached: false, upstreamStatuses: [], status: 429 });
    return tooManyRequests(c, 60);
  }
  const hourly = await consumeSubjects(
    c.env.DB,
    'loops',
    'hour',
    { ip, installHash },
    { ip: LIMITS.loopsPerHourIp, install: LIMITS.loopsPerHourInstall },
  );
  if (!hourly.allowed) {
    log({ candidates: 0, cached: false, upstreamStatuses: [], status: 429 });
    return tooManyRequests(c, hourly.retryAfter);
  }
  if (Math.random() < PRUNE_PROBABILITY) await defer(c, pruneExpired(c.env.DB));

  const routers = createRouters(c.env);
  if (routers.length === 0) {
    console.error(JSON.stringify({ route: 'POST /loops', cause: 'no_router_configured' }));
    log({ candidates: 0, cached: false, upstreamStatuses: [], status: 500 });
    return internalError(c);
  }

  // Cache per candidate (router + snapped cell + distance bucket + seed), so
  // shuffles, overlapping requests and retries after a partial failure reuse
  // earlier work. Routers are tried in order; a later one only fills the seeds
  // the earlier ones could not.
  const snapped = snapStart(start);
  const found = new Map<number, LoopCandidate>();
  let missing = pickSeeds(count, excludeSeeds);
  const upstreamStatuses: number[] = [];
  const fetchedBy = new Set<RouterId>();
  const freshBy = new Set<RouterId>();
  let busy = false;

  for (const [index, router] of routers.entries()) {
    if (missing.length === 0) break;
    if (index > 0) state.fallback = true;

    const hits = await Promise.all(
      missing.map((seed) => readCandidate(candidateKey(router.id, snapped, bucket, seed))),
    );
    hits.forEach((hit) => {
      if (hit) found.set(hit.seed, hit);
    });
    missing = missing.filter((_, i) => hits[i] === null);
    if (missing.length === 0) break;

    if (breakerFor(router.id).isBusy()) {
      busy ||= router.id === 'ors';
      continue;
    }
    if (router.id === 'ors') {
      const budget = await reserveOrsCalls(c.env, missing.length);
      if (!budget.allowed) {
        state.budgetExhausted = true;
        busy = true;
        continue;
      }
    }

    const result = await fanOut(router, snapped, bucket, missing);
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
          writeCandidate(candidateKey(router.id, snapped, bucket, cand.seed), cand),
        ),
      ),
    );
    result.fresh.forEach((cand) => found.set(cand.seed, cand));
    missing = missing.filter((seed) => !found.has(seed));
    break; // some loops came back: no mixing in a second router's answers
  }

  const [freshRouter] = [...freshBy];
  state.router = freshRouter ?? (found.size > 0 ? 'cache' : 'none');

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
