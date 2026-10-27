// A FetchLike for the core tile loader that serves tiles from disk first:
// 1. core's saved test fixtures (gzip-compressed), then
// 2. a local cache in pipeline/out/tile-cache, then
// 3. the network (OpenFreeMap needs no key), saving what it gets.
import type { FetchLike, FetchResponseLike } from '@offlead/core';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

const TILE_PATH = /\/(\d+)\/(\d+)\/(\d+)\.pbf$/;
const TILEJSON_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface CachedFetchOptions {
  cacheDir: string;
  /** Directories holding `<z>-<x>-<y>.pbf.gz` files. */
  fixtureDirs?: string[];
  /** Never touch the network; missing tiles fail. */
  offline?: boolean;
}

export interface CacheStats {
  fixture: number;
  cache: number;
  network: number;
  missing: number;
}

function respond(bytes: Uint8Array, status = 200): FetchResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => JSON.parse(new TextDecoder().decode(bytes)) as unknown,
    arrayBuffer: async () =>
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  };
}

export function cachedFetch(options: CachedFetchOptions): { fetch: FetchLike; stats: CacheStats } {
  const stats: CacheStats = { fixture: 0, cache: 0, network: 0, missing: 0 };
  mkdirSync(options.cacheDir, { recursive: true });

  const fetchFn: FetchLike = async (url, init) => {
    const match = TILE_PATH.exec(url);
    const key = match ? `${match[1]}-${match[2]}-${match[3]}` : null;
    const cacheFile = key
      ? join(options.cacheDir, `${key}.pbf`)
      : join(options.cacheDir, `tilejson-${Buffer.from(url).toString('base64url')}.json`);

    if (key) {
      for (const dir of options.fixtureDirs ?? []) {
        const file = join(dir, `${key}.pbf.gz`);
        if (existsSync(file)) {
          stats.fixture++;
          return respond(gunzipSync(readFileSync(file)));
        }
      }
    }
    if (existsSync(cacheFile)) {
      const fresh = key || Date.now() - statSync(cacheFile).mtimeMs < TILEJSON_MAX_AGE_MS;
      if (fresh || options.offline) {
        stats.cache++;
        return respond(readFileSync(cacheFile));
      }
    }
    if (options.offline) {
      stats.missing++;
      return respond(new Uint8Array(0), 404);
    }

    // Pass the loader's abort signal through, so its per-tile timeout cancels the request.
    const response = await fetch(url, { signal: init?.signal as AbortSignal | undefined });
    if (!response.ok) {
      stats.missing++;
      return respond(new Uint8Array(0), response.status);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    writeFileSync(cacheFile, bytes);
    stats.network++;
    return respond(bytes, response.status);
  };

  return { fetch: fetchFn, stats };
}
