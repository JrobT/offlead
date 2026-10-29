import { cellKey, type GridCell, type LoopCandidate } from '@offlead/core';
import type { RouterId } from './router/types';

export const CACHE_TTL_SECONDS = 24 * 60 * 60;

/** The distance bucket lives in core: the app sends it as its target (decision 67). */
export { targetBucket } from '@offlead/core';

/**
 * Synthetic per-candidate cache key: router (a GraphHopper loop and an ORS
 * loop for the same seed are different routes), grid square, distance bucket
 * and seed. Loops are planned around the square's centre, so one key serves
 * every walker in the square (decision 67). The version changes with the
 * planning or the length calibration (v5: by grid square; v4: GraphHopper
 * asks for 3/4 of the target), so loops cached under an old one are not
 * served. The Cache API needs a GET request URL; this host is never fetched.
 * The square exists only here and in the request, never in logs.
 */
export function candidateKey(
  router: RouterId,
  cell: GridCell,
  bucket: number,
  seed: number,
): Request {
  return new Request(
    `https://cache.offlead.invalid/loops/v5?r=${router}&cell=${cellKey(cell)}&d=${bucket}&seed=${seed}`,
  );
}

export function defaultCache(): Cache | null {
  // `caches` is undefined outside the Workers runtime (e.g. plain Node tests).
  const store = (globalThis as { caches?: { default?: Cache } }).caches;
  return store?.default ?? null;
}

function isCandidate(v: unknown): v is LoopCandidate {
  const c = v as Partial<LoopCandidate> | null;
  return (
    !!c &&
    typeof c.seed === 'number' &&
    typeof c.distanceMeters === 'number' &&
    typeof c.durationSeconds === 'number' &&
    Array.isArray(c.coordinates) &&
    c.coordinates.length >= 2
  );
}

/** Returns the cached candidate, or null on a miss. Cache failures are misses. */
export async function readCandidate(key: Request): Promise<LoopCandidate | null> {
  try {
    const hit = await defaultCache()?.match(key);
    if (!hit) return null;
    const body: unknown = await hit.json();
    return isCandidate(body) ? body : null;
  } catch {
    return null;
  }
}

/** Stores one candidate for 24 h. Cache failures are swallowed. */
export async function writeCandidate(key: Request, candidate: LoopCandidate): Promise<void> {
  try {
    await defaultCache()?.put(
      key,
      new Response(JSON.stringify(candidate), {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}`,
        },
      }),
    );
  } catch {
    // A cache that cannot be written only costs us an upstream call later.
  }
}
