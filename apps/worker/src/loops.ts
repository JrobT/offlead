import type { Context } from 'hono';
import { LoopsRequestSchema, type LoopCandidate, type LoopsResponse } from '@offlead/core';
import type { Env } from './env';
import { BUSY_STATUSES, isBusy, tripBreaker } from './breaker';
import { candidateKey, readCandidate, snapStart, targetBucket, writeCandidate } from './cache';
import { apiError, defer } from './guards';
import { OrsError, fetchLoop } from './ors';
import { allowRequest } from './ratelimit';

const DEFAULT_COUNT = 6;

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

/**
 * Logs one line per request. Deliberately has no access to coordinates: only
 * the target bucket, counts, upstream statuses, latency and status may appear
 * (SPEC F14).
 */
function logRequest(fields: {
  bucket: number;
  count: number;
  candidates: number;
  cached: boolean;
  cacheBypass: boolean;
  upstreamStatuses: number[];
  status: number;
  startedAt: number;
}): void {
  const { startedAt, ...rest } = fields;
  console.log(JSON.stringify({ route: 'POST /loops', ...rest, latencyMs: Date.now() - startedAt }));
}

function bySeed(a: LoopCandidate, b: LoopCandidate): number {
  return a.seed - b.seed;
}

export async function handleLoops(c: Context<{ Bindings: Env }>): Promise<Response> {
  const startedAt = Date.now();

  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return apiError(c, 400, { error: 'invalid_request', message: 'Request body must be JSON.' });
  }
  const parsed = LoopsRequestSchema.safeParse(raw);
  if (!parsed.success) {
    // Zod messages describe the constraint, they do not echo the input value.
    const message = parsed.error.issues
      .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
      .join('; ');
    return apiError(c, 400, { error: 'invalid_request', message });
  }
  const { start, targetMeters, excludeSeeds = [], installHash } = parsed.data;
  const count = parsed.data.count ?? DEFAULT_COUNT;
  const bucket = targetBucket(targetMeters);
  const cacheBypass = excludeSeeds.length > 0;
  const log = (f: {
    candidates: number;
    cached: boolean;
    upstreamStatuses: number[];
    status: number;
  }) => logRequest({ bucket, count, cacheBypass, startedAt, ...f });

  if (!(await allowRequest(c.env, c.req.header('cf-connecting-ip'), installHash))) {
    log({ candidates: 0, cached: false, upstreamStatuses: [], status: 429 });
    c.header('Retry-After', '60');
    return apiError(c, 429, {
      error: 'rate_limited',
      message: 'Too many requests. Try again in a minute.',
    });
  }

  const apiKey = c.env.ORS_API_KEY;
  if (!apiKey) {
    console.error(JSON.stringify({ route: 'POST /loops', cause: 'missing_ors_key' }));
    log({ candidates: 0, cached: false, upstreamStatuses: [], status: 500 });
    return apiError(c, 500, { error: 'internal', message: 'Something went wrong.' });
  }

  // Cache per candidate (snapped cell + distance bucket + seed), so shuffles,
  // overlapping requests and retries after a partial failure reuse earlier work.
  const snapped = snapStart(start);
  const seeds = pickSeeds(count, excludeSeeds);
  const keys = seeds.map((seed) => candidateKey(snapped, bucket, seed));
  const hits = await Promise.all(keys.map((key) => readCandidate(key)));
  const fromCache = hits.filter((h): h is LoopCandidate => h !== null);
  const missing = seeds.filter((_, i) => hits[i] === null);

  if (missing.length === 0) {
    log({ candidates: fromCache.length, cached: true, upstreamStatuses: [], status: 200 });
    return c.json({ candidates: fromCache.sort(bySeed), cached: true } satisfies LoopsResponse);
  }

  if (isBusy()) {
    // Serve what we have; only fail when there is nothing to show.
    if (fromCache.length > 0) {
      log({ candidates: fromCache.length, cached: false, upstreamStatuses: [], status: 200 });
      return c.json({ candidates: fromCache.sort(bySeed), cached: false } satisfies LoopsResponse);
    }
    log({ candidates: 0, cached: false, upstreamStatuses: [], status: 503 });
    return busyResponse(c);
  }

  // Ask ORS from the snapped start and the bucketed length, so a cached
  // candidate is valid for every request that maps to the same key.
  const abort = new AbortController();
  const results = await Promise.allSettled(
    missing.map((seed) =>
      fetchLoop(apiKey, snapped, bucket, seed, abort.signal).catch((err: unknown) => {
        if (err instanceof OrsError && BUSY_STATUSES.includes(err.upstreamStatus)) {
          tripBreaker();
          abort.abort();
        }
        throw err;
      }),
    ),
  );

  const fresh: LoopCandidate[] = [];
  const upstreamStatuses: number[] = [];
  let busy = false;
  results.forEach((r) => {
    if (r.status === 'fulfilled') {
      upstreamStatuses.push(200);
      if (r.value) fresh.push(r.value);
    } else {
      const status = r.reason instanceof OrsError ? r.reason.upstreamStatus : 0;
      upstreamStatuses.push(status);
      if (BUSY_STATUSES.includes(status)) busy = true;
    }
  });

  // Successful candidates are cached even when their siblings failed.
  if (fresh.length > 0) {
    await defer(
      c,
      Promise.all(
        fresh.map((cand) => writeCandidate(candidateKey(snapped, bucket, cand.seed), cand)),
      ),
    );
  }

  const candidates = [...fromCache, ...fresh].sort(bySeed);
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

  log({ candidates: candidates.length, cached: false, upstreamStatuses, status: 200 });
  return c.json({ candidates, cached: false } satisfies LoopsResponse);
}

function busyResponse(c: Context): Response {
  c.header('Retry-After', '60');
  return apiError(c, 503, {
    error: 'upstream_busy',
    message: 'The routing service is busy. Try again in a minute.',
  });
}
