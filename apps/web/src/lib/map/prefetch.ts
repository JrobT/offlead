// Prefetches the basemap for a walk's area at the start of a walk (SPEC F5),
// so the map still draws if the signal goes (tileCache.ts explains the cache
// and how MapLibre reads it). The walking screen calls prefetchLoopTiles when
// a walk starts and doesn't wait for it: it never throws, and it never blocks
// recording. Native app only.
import {
  bboxOfLines,
  decodePolyline,
  OPENFREEMAP_TILEJSON_URL,
  tilesForBbox,
  type BBox,
  type Line,
  type Loop,
} from '@offlead/core';
import { cacheKey, pruneCache, TILE_CACHE, tileCacheEnabled, type CacheEnv } from './tileCache';

/** Room around the loop: a detour, a way home, or a look around. */
export const PREFETCH_MARGIN_M = 750;
/**
 * Zooms to fetch. OpenFreeMap's vector tiles stop at 14 and MapLibre
 * overzooms them, so z14 serves every street-level view; 10–13 cover
 * zooming out.
 */
export const PREFETCH_MIN_ZOOM = 10;
export const PREFETCH_MAX_ZOOM = 14;
/** The fonts the light and dark styles use (style.test.ts keeps this in step). */
export const STYLE_FONTSTACKS = ['Noto Sans Regular', 'Noto Sans Italic'] as const;
/** Latin, Latin Extended-A (Welsh and Irish place names) and punctuation (’ – …). */
export const GLYPH_RANGES = ['0-255', '256-511', '8192-8447'] as const;
export const GLYPH_URL = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
const REQUEST_TIMEOUT_MS = 10_000;
const CONCURRENCY = 4;
/** More than this many tiles means something is wrong (a huge box); fetch nothing. */
const MAX_TILES = 200;

export interface PrefetchResult {
  /** Tiles and glyph ranges the area needs. */
  wanted: number;
  /** Of those, already in the cache. */
  cached: number;
  /** Fetched and stored now. */
  fetched: number;
  failed: number;
}

interface TileJson {
  tiles?: unknown;
  minzoom?: unknown;
  maxzoom?: unknown;
}

async function fetchWithTimeout(env: CacheEnv, url: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    // no-store: the copy lives in Cache Storage only, not twice (the WebView's
    // HTTP cache would keep tiles too, but evicts them as it likes).
    return await env.fetch(url, { signal: controller.signal, cache: 'no-store' });
  } finally {
    clearTimeout(timer);
  }
}

/** The TileJSON, fresh (and cached) if the network allows, else the cached copy. */
async function tileJson(env: CacheEnv, cache: Cache): Promise<TileJson | null> {
  const key = cacheKey(OPENFREEMAP_TILEJSON_URL);
  try {
    const response = await fetchWithTimeout(env, key);
    if (response.ok) {
      await cache.put(key, response.clone());
      return (await response.json()) as TileJson;
    }
  } catch {
    // offline: try the cache
  }
  const hit = await cache.match(key);
  return hit ? ((await hit.json()) as TileJson) : null;
}

/** Every tile and glyph URL the area needs, given the TileJSON. */
export function areaUrls(bbox: BBox, json: TileJson): string[] {
  const template = Array.isArray(json.tiles) ? json.tiles[0] : undefined;
  if (typeof template !== 'string') return [];
  const min = Math.max(PREFETCH_MIN_ZOOM, typeof json.minzoom === 'number' ? json.minzoom : 0);
  const max = Math.min(PREFETCH_MAX_ZOOM, typeof json.maxzoom === 'number' ? json.maxzoom : 14);
  const urls: string[] = [];
  for (let z = min; z <= max; z++) {
    for (const { x, y } of tilesForBbox(bbox, z)) {
      urls.push(
        template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)),
      );
    }
  }
  if (urls.length > MAX_TILES) return [];
  for (const fontstack of STYLE_FONTSTACKS) {
    for (const range of GLYPH_RANGES) {
      urls.push(GLYPH_URL.replace('{fontstack}', fontstack).replace('{range}', range));
    }
  }
  return urls.map(cacheKey);
}

/** Fetches what the area needs that the cache doesn't have yet. */
export async function prefetchArea(
  lines: readonly Line[],
  env: CacheEnv,
  marginM: number = PREFETCH_MARGIN_M,
): Promise<PrefetchResult> {
  const result: PrefetchResult = { wanted: 0, cached: 0, fetched: 0, failed: 0 };
  const cache = await env.caches.open(TILE_CACHE);
  const json = await tileJson(env, cache);
  if (!json) return result;
  const urls = areaUrls(bboxOfLines(lines, marginM), json);
  result.wanted = urls.length;
  const queue = [...urls];
  const worker = async () => {
    for (let url = queue.shift(); url !== undefined; url = queue.shift()) {
      const hit = await cache.match(url);
      if (hit) {
        result.cached++;
        // Put it back, so it counts as recent and pruning drops older areas first.
        await cache.put(url, hit);
        continue;
      }
      try {
        const response = await fetchWithTimeout(env, url);
        if (response.ok) {
          await cache.put(url, response);
          result.fetched++;
        } else result.failed++;
      } catch {
        result.failed++;
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  await pruneCache(cache);
  return result;
}

/**
 * Prefetches the loop's area (its bounding box plus PREFETCH_MARGIN_M). Never
 * throws; does nothing on the web.
 */
export async function prefetchLoopTiles(loop: Loop): Promise<void> {
  if (!tileCacheEnabled()) return;
  try {
    const result = await prefetchArea([decodePolyline(loop.geometry)], {
      caches,
      fetch: (input, init) => fetch(input, init),
    });
    console.info(
      `[map] prefetch: ${result.wanted} wanted, ${result.cached} cached, ` +
        `${result.fetched} fetched, ${result.failed} failed`,
    );
  } catch (error) {
    console.warn('[map] tile prefetch failed', error);
  }
}
