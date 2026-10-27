import type { LatLng, LoopCandidate } from '@offlead/core';
import type { RouterId } from './router/types';

export const CACHE_TTL_SECONDS = 24 * 60 * 60;
const MIN_BUCKET_STEP_METERS = 50;
/** From here up the step doubles each time the target doubles. */
const STEP_REFERENCE_METERS = 1000;

/** Rounds to 3 decimal places (~100 m of latitude). */
export function roundCoord(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * The target length snapped to a grid whose step is 5% of the target (at
 * least 50 m). The step is fixed per octave (50 m up to 2 km, 100 m for
 * 2-4 km, 200 m for 4-8 km, ...) so that nearby targets share a bucket: a step
 * that is exactly 5% of each individual target would never merge any two.
 * The bucket is at most 2.5% from the target (5% at 500 m, the 50 m floor),
 * well inside the client's +/-10% window. E.g. 720 -> 700, 3040 -> 3000.
 */
export function targetBucket(targetMeters: number): number {
  const octaves = Math.max(0, Math.floor(Math.log2(targetMeters / STEP_REFERENCE_METERS)));
  const step = MIN_BUCKET_STEP_METERS * 2 ** octaves;
  return Math.round(targetMeters / step) * step;
}

export function snapStart(start: LatLng): LatLng {
  return { lat: roundCoord(start.lat), lng: roundCoord(start.lng) };
}

/**
 * Synthetic per-candidate cache key, per router (a GraphHopper loop and an
 * ORS loop for the same seed are different routes). The version changes with
 * the length calibration (v4: GraphHopper asks for 3/4 of the target), so
 * loops cached under an old calibration are not served for 24 hours. The Cache API needs a GET
 * request URL; this host is never fetched. Coordinates exist only here, never
 * in logs.
 */
export function candidateKey(
  router: RouterId,
  start: LatLng,
  bucket: number,
  seed: number,
): Request {
  const { lat, lng } = snapStart(start);
  return new Request(
    `https://cache.offlead.invalid/loops/v4?r=${router}&lat=${lat.toFixed(3)}&lng=${lng.toFixed(3)}&d=${bucket}&seed=${seed}`,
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
