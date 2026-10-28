// The offline basemap cache (SPEC F5: tiles for the loop's area are prefetched
// at the start of a walk, so the map still draws with no signal).
//
// MapLibre has no persistent cache of its own, and the WebView's HTTP cache
// can't be relied on offline (OpenFreeMap's TileJSON is short-lived, and the
// cache evicts as it likes). So the app keeps its own, in Cache Storage
// (`offlead-tiles-v1`), and MapLibre reads it through a custom protocol:
// WalkMap's transformRequest rewrites OpenFreeMap URLs to `offlead-cache://`,
// and this module's handler answers them:
//
// - the TileJSON (`/planet`): network first, the cached copy when offline. It
//   names the dated tile URLs, so a cached copy goes with the cached tiles;
// - tiles and glyphs: the cache first, then the network. Tile URLs are dated
//   (immutable), and glyphs don't change.
//
// Only prefetchArea (prefetch.ts) and the TileJSON fill the cache, so it stays
// small: about 20 tiles and 6 glyph ranges a loop, the oldest dropped past
// MAX_ENTRIES. Native app only: on the web the map loads as before.
//
// This module must not import MapLibre: prefetch.ts uses it from the walking
// screen, outside the map's lazy chunk.
import { Capacitor } from '@capacitor/core';
import { OPENFREEMAP_TILEJSON_URL } from '@offlead/core';

export const TILE_CACHE = 'offlead-tiles-v1';
export const CACHE_PROTOCOL = 'offlead-cache';
export const CACHED_HOST = 'tiles.openfreemap.org';
/** Past this, the oldest entries go (Cache Storage keeps insertion order; a re-put moves to the end). */
export const MAX_ENTRIES = 800;

const HTTPS = 'https://';
const CACHE_PREFIX = `${CACHE_PROTOCOL}://`;

/**
 * Where map requests were answered from, since the page loaded (the T14
 * harness shows it). `network` counts fetch() answers, which include the
 * WebView's own HTTP cache; `failures` counts by kind ("tile z12", "glyphs",
 * "tilejson"), never by place.
 */
export const tileCacheStats = {
  cacheHits: 0,
  network: 0,
  failed: 0,
  failures: {} as Record<string, number>,
};

function kindOf(url: string): string {
  if (isTileJson(url)) return 'tilejson';
  if (url.includes('/fonts/')) return 'glyphs';
  const z = /\/(\d+)\/\d+\/\d+\.pbf$/.exec(url)?.[1];
  return z ? `tile z${z}` : 'other';
}

function countFailure(url: string): void {
  tileCacheStats.failed++;
  const kind = kindOf(url);
  tileCacheStats.failures[kind] = (tileCacheStats.failures[kind] ?? 0) + 1;
}

/** The parts of the platform this module uses, injectable for tests. */
export interface CacheEnv {
  caches: CacheStorage;
  fetch: typeof fetch;
}

function defaultEnv(): CacheEnv | null {
  if (typeof caches === 'undefined' || typeof fetch === 'undefined') return null;
  return { caches, fetch: (input, init) => fetch(input, init) };
}

/** True in the Android app, where walks record offline and the map reads the cache. */
export function tileCacheEnabled(): boolean {
  return Capacitor.isNativePlatform() && defaultEnv() !== null;
}

/** An OpenFreeMap URL as MapLibre should request it: through the cache protocol. */
export function toCacheUrl(url: string): string {
  return url.startsWith(`${HTTPS}${CACHED_HOST}/`) ? CACHE_PREFIX + url.slice(HTTPS.length) : url;
}

export function fromCacheUrl(url: string): string {
  return url.startsWith(CACHE_PREFIX) ? HTTPS + url.slice(CACHE_PREFIX.length) : url;
}

/** The cache key for a URL: normalised, so "Noto Sans" and "Noto%20Sans" are one entry. */
export function cacheKey(url: string): string {
  return new URL(url).href;
}

export function isTileJson(url: string): boolean {
  return cacheKey(url) === cacheKey(OPENFREEMAP_TILEJSON_URL);
}

/**
 * The response for an OpenFreeMap URL: the TileJSON from the network (cached
 * on success) or else the cache; anything else from the cache or else the
 * network. Rejects like `fetch` when neither has it.
 */
export async function cachedResponse(
  url: string,
  signal?: AbortSignal,
  env: CacheEnv | null = defaultEnv(),
): Promise<Response> {
  if (!env) return fetch(url, { signal });
  const key = cacheKey(url);
  const cache = await env.caches.open(TILE_CACHE).catch(() => undefined);
  if (isTileJson(key)) {
    try {
      const response = await env.fetch(key, { signal });
      tileCacheStats.network++;
      if (response.ok && cache) await cache.put(key, response.clone()).catch(() => undefined);
      return response;
    } catch (error) {
      if (signal?.aborted) throw error;
      const hit = await cache?.match(key);
      if (hit) {
        tileCacheStats.cacheHits++;
        return hit;
      }
      countFailure(key);
      throw error;
    }
  }
  const hit = await cache?.match(key);
  if (hit) {
    tileCacheStats.cacheHits++;
    return hit;
  }
  try {
    const response = await env.fetch(key, { signal });
    tileCacheStats.network++;
    return response;
  } catch (error) {
    if (!signal?.aborted) countFailure(key);
    throw error;
  }
}

/** A MapLibre-style HTTP error (it reads `status`, e.g. to tell a 404 tile from an outage). */
function httpError(response: Response, url: string): Error {
  return Object.assign(new Error(`${response.status} ${response.statusText}: ${url}`), {
    status: response.status,
    statusText: response.statusText,
    url,
  });
}

/** The parts of MapLibre's request parameters the handler reads. */
export interface ProtocolRequest {
  url: string;
  type?: string;
}

/**
 * The `offlead-cache://` handler for MapLibre's `addProtocol`. WalkMap
 * registers it, so this file stays free of MapLibre.
 */
export async function loadCached(
  request: ProtocolRequest,
  abortController: AbortController,
  env: CacheEnv | null = defaultEnv(),
): Promise<{ data: unknown }> {
  const url = fromCacheUrl(request.url);
  const response = await cachedResponse(url, abortController.signal, env);
  if (!response.ok) throw httpError(response, url);
  if (request.type === 'json') return { data: await response.json() };
  if (request.type === 'string') return { data: await response.text() };
  return { data: await response.arrayBuffer() };
}

/** Drops the oldest entries past `max`. */
export async function pruneCache(cache: Cache, max: number = MAX_ENTRIES): Promise<number> {
  const keys = await cache.keys();
  const extra = keys.slice(0, Math.max(0, keys.length - max));
  await Promise.all(extra.map((request) => cache.delete(request)));
  return extra.length;
}
