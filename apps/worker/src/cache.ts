import type { LatLng, LoopCandidate } from '@offlead/core';

export const CACHE_TTL_SECONDS = 24 * 60 * 60;
const TARGET_BUCKET_METERS = 200;

/** Rounds to 3 decimal places (~100 m of latitude). */
export function roundCoord(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** The target length snapped to a 200 m bucket (e.g. 3090 -> 3000, 3110 -> 3200). */
export function targetBucket(targetMeters: number): number {
  return Math.round(targetMeters / TARGET_BUCKET_METERS) * TARGET_BUCKET_METERS;
}

export function snapStart(start: LatLng): LatLng {
  return { lat: roundCoord(start.lat), lng: roundCoord(start.lng) };
}

/**
 * Synthetic cache key. The Cache API needs a GET request URL; this host is
 * never fetched. The coordinates are only ever in the key, never in logs.
 */
export function cacheKey(start: LatLng, bucket: number, count: number): Request {
  const { lat, lng } = snapStart(start);
  return new Request(
    `https://cache.offlead.invalid/loops?lat=${lat.toFixed(3)}&lng=${lng.toFixed(3)}&t=${bucket}&n=${count}`,
  );
}

function defaultCache(): Cache | null {
  // `caches` is undefined outside the Workers runtime (e.g. plain Node tests).
  const store = (globalThis as { caches?: { default?: Cache } }).caches;
  return store?.default ?? null;
}

/** Returns cached candidates, or null on a miss. Cache failures are misses. */
export async function readCache(key: Request): Promise<LoopCandidate[] | null> {
  try {
    const hit = await defaultCache()?.match(key);
    if (!hit) return null;
    const body = (await hit.json()) as { candidates?: LoopCandidate[] };
    return Array.isArray(body.candidates) && body.candidates.length > 0 ? body.candidates : null;
  } catch {
    return null;
  }
}

/** Stores candidates for 24 h. Cache failures are swallowed. */
export async function writeCache(key: Request, candidates: LoopCandidate[]): Promise<void> {
  try {
    await defaultCache()?.put(
      key,
      new Response(JSON.stringify({ candidates }), {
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
