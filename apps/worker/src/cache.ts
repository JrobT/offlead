import { cellKey, type GridCell, type LoopCandidate, type LoopMode } from '@offlead/core';
import type { RouterId } from './router/types';
import { GRAPHHOPPER_SUBREQUESTS } from './select';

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

/**
 * GraphHopper loops are cached in blocks of this many consecutive seeds (seeds 0 to 29 are
 * block 0, 30 to 59 block 1, ...): one Cache API entry per router, grid square, distance
 * bucket and block. The Cache API shares the free plan's 50 subrequests with `fetch`, so a
 * cache read and a write per seed (the per-seed key) would leave room for about 15 loops;
 * a block costs one read and one write for 30. It equals `GRAPHHOPPER_POOL` (select.ts), so a
 * fresh load or a top-up usually touches one block.
 */
export const SEED_BLOCK = 30;

export function blockOf(seed: number): number {
  return Math.floor(seed / SEED_BLOCK);
}

/**
 * One block's cache key: like `candidateKey`, by router, grid square, distance bucket and
 * seeds (a block of them), never a position. Its own path, so a block is never read as a
 * single loop. v6: GraphHopper requests carry the ferry rule (`GRAPHHOPPER_REQUEST_MODEL`);
 * v7: loops carry `livestockMeters` (T39). A top-up with a length scale (`lengthPercent` other
 * than 100) and each set of loop options (`modes`, normalised) have their own entries.
 */
export function blockKey(
  router: RouterId,
  cell: GridCell,
  bucket: number,
  block: number,
  lengthPercent = 100,
  modes: readonly LoopMode[] = [],
): Request {
  // A top-up's length scale (decision 70) asks GraphHopper for other loops: their own entry.
  const scale = lengthPercent === 100 ? '' : `&s=${lengthPercent}`;
  // Loop options change the route: their own entry too.
  const options = modes.length === 0 ? '' : `&m=${modes.join('.')}`;
  return new Request(
    `https://cache.offlead.invalid/loops/v7-block${SEED_BLOCK}?r=${router}&cell=${cellKey(cell)}&d=${bucket}&block=${block}${scale}${options}`,
  );
}

/** What a block holds: the loops found for its seeds, and the seeds the router answered with no usable loop. */
export interface CandidateBlock {
  candidates: LoopCandidate[];
  empty: number[];
}

/** Returns the cached block, or null on a miss. Cache failures and malformed entries are misses. */
export async function readBlock(key: Request): Promise<CandidateBlock | null> {
  try {
    const hit = await defaultCache()?.match(key);
    if (!hit) return null;
    const body = (await hit.json()) as Partial<CandidateBlock> | null;
    if (!body || !Array.isArray(body.candidates)) return null;
    return {
      candidates: body.candidates.filter(isCandidate),
      empty: Array.isArray(body.empty)
        ? body.empty.filter((s): s is number => Number.isInteger(s))
        : [],
    };
  } catch {
    return null;
  }
}

/** Stores one block for 24 h. Cache failures are swallowed. */
export async function writeBlock(key: Request, block: CandidateBlock): Promise<void> {
  try {
    await defaultCache()?.put(
      key,
      new Response(JSON.stringify(block), {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}`,
        },
      }),
    );
  } catch {
    // A cache that cannot be written only costs us upstream calls later.
  }
}

/**
 * The longest run of `seeds` (in order) whose GraphHopper work fits its share of the request's
 * subrequests (`GRAPHHOPPER_SUBREQUESTS`): a cache read and a write per block touched, and one
 * call per seed (every seed counted as a miss). 30 seeds in one block need 32; spread over two
 * blocks, 29 fit.
 */
export function fitGraphHopperSeeds(
  seeds: readonly number[],
  budget: number = GRAPHHOPPER_SUBREQUESTS,
): number[] {
  const out: number[] = [];
  const blocks = new Set<number>();
  for (const seed of seeds) {
    const blocksAfter = blocks.size + (blocks.has(blockOf(seed)) ? 0 : 1);
    if (out.length + 1 + 2 * blocksAfter > budget) break;
    out.push(seed);
    blocks.add(blockOf(seed));
  }
  return out;
}
