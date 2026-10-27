import type { Context } from 'hono';
import {
  LoopsRequestSchema,
  type ApiError,
  type LoopCandidate,
  type LoopsResponse,
} from '@offlead/core';
import type { Env } from './env';
import { cacheKey, readCache, snapStart, targetBucket, writeCache } from './cache';
import { OrsError, fetchLoop } from './ors';

const DEFAULT_COUNT = 6;

function apiError(c: Context, status: 400 | 500 | 502 | 503, body: ApiError): Response {
  return c.json(body, status);
}

/**
 * The first `count` non-negative seeds that are not in `exclude`. Starting at
 * 0 keeps a fresh request deterministic (and so cacheable); a shuffle passes
 * the seeds already shown and gets the next ones.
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
 * the target bucket, counts, latency and status may appear (SPEC F14).
 */
function logRequest(fields: {
  bucket: number;
  count: number;
  candidates: number;
  cached: boolean;
  status: number;
  startedAt: number;
}): void {
  const { startedAt, ...rest } = fields;
  console.log(JSON.stringify({ route: 'POST /loops', ...rest, latencyMs: Date.now() - startedAt }));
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
  const { start, targetMeters, excludeSeeds = [] } = parsed.data;
  const count = parsed.data.count ?? DEFAULT_COUNT;
  const bucket = targetBucket(targetMeters);

  const apiKey = c.env.ORS_API_KEY;
  if (!apiKey) {
    logRequest({ bucket, count, candidates: 0, cached: false, status: 500, startedAt });
    return apiError(c, 500, {
      error: 'upstream_error',
      message: 'Loop generation is not configured on this server (missing routing API key).',
    });
  }

  // A shuffle (excludeSeeds) must see fresh loops, so it bypasses the cache
  // and does not overwrite the base entry.
  const useCache = excludeSeeds.length === 0;
  const key = cacheKey(start, bucket, count);
  if (useCache) {
    const hit = await readCache(key);
    if (hit) {
      logRequest({ bucket, count, candidates: hit.length, cached: true, status: 200, startedAt });
      return c.json({ candidates: hit, cached: true } satisfies LoopsResponse);
    }
  }

  // Ask ORS from the snapped start and the bucketed length, so a cached answer
  // is valid for every request that maps to the same key.
  const snapped = snapStart(start);
  const seeds = pickSeeds(count, excludeSeeds);
  const results = await Promise.allSettled(
    seeds.map((seed) => fetchLoop(apiKey, snapped, bucket, seed)),
  );

  const candidates: LoopCandidate[] = [];
  const failures: OrsError[] = [];
  for (const r of results) {
    if (r.status === 'fulfilled') {
      if (r.value) candidates.push(r.value);
    } else {
      failures.push(r.reason instanceof OrsError ? r.reason : new OrsError(0));
    }
  }

  if (candidates.length === 0) {
    const busy = failures.some((f) => f.upstreamStatus === 429);
    const status = busy ? 503 : 502;
    logRequest({ bucket, count, candidates: 0, cached: false, status, startedAt });
    return busy
      ? apiError(c, 503, {
          error: 'upstream_busy',
          message: 'The routing service is busy. Try again in a minute.',
        })
      : apiError(c, 502, {
          error: 'upstream_error',
          message: 'The routing service could not generate loops.',
        });
  }

  // Do not pin a degraded set for 24 h when some requests failed upstream
  // (e.g. a burst of 429s); the next request should try again.
  if (useCache && failures.length === 0) await writeCache(key, candidates);

  logRequest({
    bucket,
    count,
    candidates: candidates.length,
    cached: false,
    status: 200,
    startedAt,
  });
  return c.json({ candidates, cached: false } satisfies LoopsResponse);
}
