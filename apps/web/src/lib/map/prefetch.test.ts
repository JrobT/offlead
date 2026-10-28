import { encodePolyline, type Line, type Loop } from '@offlead/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  areaUrls,
  GLYPH_RANGES,
  prefetchArea,
  prefetchLoopTiles,
  STYLE_FONTSTACKS,
} from './prefetch';
import styleDark from './style-dark.json';
import styleLight from './style-light.json';
import {
  cacheKey,
  cachedResponse,
  fromCacheUrl,
  loadCached,
  MAX_ENTRIES,
  pruneCache,
  TILE_CACHE,
  toCacheUrl,
  type CacheEnv,
} from './tileCache';

/** An in-memory Cache Storage: insertion-ordered, a put moves a key to the end. */
function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  const cacheOf = (name: string): Cache => {
    let store = stores.get(name);
    if (!store) stores.set(name, (store = new Map()));
    const entries = store;
    const keyOf = (r: RequestInfo | URL) =>
      new URL(typeof r === 'string' ? r : 'url' in r ? r.url : r.href).href;
    return {
      match: async (r: RequestInfo | URL) => entries.get(keyOf(r))?.clone(),
      put: async (r: RequestInfo | URL, response: Response) => {
        const key = keyOf(r);
        const body = await response.clone().arrayBuffer();
        entries.delete(key);
        entries.set(
          key,
          new Response(body, { status: response.status, headers: response.headers }),
        );
      },
      keys: async () => [...entries.keys()].map((url) => new Request(url)),
      delete: async (r: RequestInfo | URL) => entries.delete(keyOf(r)),
    } as unknown as Cache;
  };
  return {
    stores,
    caches: { open: async (name: string) => cacheOf(name) } as unknown as CacheStorage,
  };
}

const TILEJSON = {
  tiles: ['https://tiles.openfreemap.org/planet/20261020_001001_pt/{z}/{x}/{y}.pbf'],
  minzoom: 0,
  maxzoom: 14,
};

/** A network that serves the TileJSON and every tile and glyph, and records what it was asked. */
function fakeNetwork(options: { offline?: boolean; failing?: RegExp } = {}) {
  const requested: string[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    requested.push(url);
    if (options.offline) throw new TypeError('Failed to fetch');
    if (options.failing?.test(url)) return new Response('nope', { status: 503 });
    if (url === 'https://tiles.openfreemap.org/planet') return Response.json(TILEJSON);
    return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, requested };
}

// The T05 fed route's corners (Clapham Common, about 1 km across).
const LOOP_LINE: Line = [
  [-0.1416, 51.4595],
  [-0.1562, 51.4612],
  [-0.1511, 51.4557],
  [-0.1416, 51.4595],
];

describe('the cache URLs', () => {
  it('routes OpenFreeMap through the cache protocol and back', () => {
    const tile = 'https://tiles.openfreemap.org/planet/20261020_001001_pt/14/8186/5450.pbf';
    expect(toCacheUrl(tile)).toBe(
      'offlead-cache://tiles.openfreemap.org/planet/20261020_001001_pt/14/8186/5450.pbf',
    );
    expect(fromCacheUrl(toCacheUrl(tile))).toBe(tile);
    expect(toCacheUrl('https://example.com/tile.pbf')).toBe('https://example.com/tile.pbf');
    expect(toCacheUrl('pmtiles://https://tiles.openfreemap.org/x')).toBe(
      'pmtiles://https://tiles.openfreemap.org/x',
    );
  });

  it('keys glyph URLs the same with or without encoded spaces', () => {
    expect(cacheKey('https://tiles.openfreemap.org/fonts/Noto Sans Regular/0-255.pbf')).toBe(
      cacheKey('https://tiles.openfreemap.org/fonts/Noto%20Sans%20Regular/0-255.pbf'),
    );
  });
});

describe('areaUrls', () => {
  it('covers the area at z10–14 plus the style glyphs', () => {
    const urls = areaUrls([-0.16, 51.45, -0.13, 51.47], TILEJSON);
    const tiles = urls.filter((u) => u.includes('/planet/'));
    expect(new Set(tiles.map((u) => u.split('/').at(-3)))).toEqual(
      new Set(['10', '11', '12', '13', '14']),
    );
    expect(tiles.length).toBeLessThan(30);
    expect(urls.filter((u) => u.includes('/fonts/'))).toHaveLength(
      STYLE_FONTSTACKS.length * GLYPH_RANGES.length,
    );
  });

  it('respects the TileJSON zoom range, and gives up on a nonsense TileJSON or a huge box', () => {
    expect(
      areaUrls([-0.16, 51.45, -0.13, 51.47], { ...TILEJSON, maxzoom: 12 }).some((u) =>
        /\/1[34]\//.test(u),
      ),
    ).toBe(false);
    expect(areaUrls([-0.16, 51.45, -0.13, 51.47], { tiles: 'nope' })).toEqual([]);
    expect(areaUrls([-2, 50, 1, 53], TILEJSON)).toEqual([]);
  });

  it('knows every font the map styles use', () => {
    const fonts = new Set<string>();
    for (const style of [styleLight, styleDark]) {
      for (const layer of style.layers as { layout?: Record<string, unknown> }[]) {
        const font = layer.layout?.['text-font'];
        if (Array.isArray(font)) font.forEach((f) => fonts.add(String(f)));
      }
    }
    expect([...fonts].sort()).toEqual([...STYLE_FONTSTACKS].sort());
  });
});

describe('prefetchArea', () => {
  it('fetches the TileJSON, tiles and glyphs once, then only what is missing', async () => {
    const { caches, stores } = fakeCaches();
    const net = fakeNetwork();
    const env: CacheEnv = { caches, fetch: net.fetch };

    const first = await prefetchArea([LOOP_LINE], env);
    expect(first.wanted).toBeGreaterThan(6);
    expect(first).toMatchObject({ cached: 0, fetched: first.wanted, failed: 0 });
    const store = stores.get(TILE_CACHE)!;
    expect(store.has('https://tiles.openfreemap.org/planet')).toBe(true);
    expect(store.size).toBe(first.wanted + 1);

    net.requested.length = 0;
    const again = await prefetchArea([LOOP_LINE], env);
    expect(again).toMatchObject({ cached: again.wanted, fetched: 0 });
    expect(net.requested).toEqual(['https://tiles.openfreemap.org/planet']); // only the fresh TileJSON
  });

  it('keeps prefetched copies out of the HTTP cache (one copy, in Cache Storage)', async () => {
    const { caches } = fakeCaches();
    const net = fakeNetwork();
    await prefetchArea([LOOP_LINE], { caches, fetch: net.fetch });
    const calls = (net.fetch as unknown as { mock: { calls: [unknown, RequestInit?][] } }).mock
      .calls;
    expect(calls.length).toBeGreaterThan(6);
    expect(calls.every(([, init]) => init?.cache === 'no-store')).toBe(true);
  });

  it('counts failures and never stores an error response', async () => {
    const { caches, stores } = fakeCaches();
    const env: CacheEnv = { caches, fetch: fakeNetwork({ failing: /\/fonts\// }).fetch };
    const result = await prefetchArea([LOOP_LINE], env);
    expect(result.failed).toBe(STYLE_FONTSTACKS.length * GLYPH_RANGES.length);
    expect([...stores.get(TILE_CACHE)!.keys()].some((k) => k.includes('/fonts/'))).toBe(false);
  });

  it('does nothing offline without a cached TileJSON', async () => {
    const { caches } = fakeCaches();
    const result = await prefetchArea([LOOP_LINE], {
      caches,
      fetch: fakeNetwork({ offline: true }).fetch,
    });
    expect(result).toEqual({ wanted: 0, cached: 0, fetched: 0, failed: 0 });
  });
});

describe('prefetchLoopTiles', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is a no-op on the web and never throws', async () => {
    const loop = { geometry: encodePolyline(LOOP_LINE) } as Loop;
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(prefetchLoopTiles(loop)).resolves.toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('the offline read path (what MapLibre gets)', () => {
  async function primedEnv(offline: boolean) {
    const { caches } = fakeCaches();
    await prefetchArea([LOOP_LINE], { caches, fetch: fakeNetwork().fetch });
    const net = fakeNetwork({ offline });
    return { env: { caches, fetch: net.fetch } satisfies CacheEnv, net };
  }

  it('serves the TileJSON and prefetched tiles from the cache when offline', async () => {
    const { env } = await primedEnv(true);
    const json = await loadCached(
      { url: 'offlead-cache://tiles.openfreemap.org/planet', type: 'json' },
      new AbortController(),
      env,
    );
    expect(json.data).toEqual(TILEJSON);

    const tileUrl = areaUrls([-0.1416, 51.4595, -0.1416, 51.4595], TILEJSON).find((u) =>
      u.includes('/14/'),
    )!;
    const tile = await loadCached(
      { url: toCacheUrl(tileUrl), type: 'arrayBuffer' },
      new AbortController(),
      env,
    );
    expect(new Uint8Array(tile.data as ArrayBuffer)).toEqual(new Uint8Array([1, 2, 3]));

    const glyph = await loadCached(
      {
        url: 'offlead-cache://tiles.openfreemap.org/fonts/Noto Sans Regular/0-255.pbf',
        type: 'arrayBuffer',
      },
      new AbortController(),
      env,
    );
    expect((glyph.data as ArrayBuffer).byteLength).toBe(3);
  });

  it('fails like the network for a tile outside the area', async () => {
    const { env } = await primedEnv(true);
    await expect(
      loadCached(
        {
          url: 'offlead-cache://tiles.openfreemap.org/planet/20261020_001001_pt/14/1/1.pbf',
          type: 'arrayBuffer',
        },
        new AbortController(),
        env,
      ),
    ).rejects.toThrow('Failed to fetch');
  });

  it('online: a fresh TileJSON, cached tiles without a request, and HTTP errors with their status', async () => {
    const { env, net } = await primedEnv(false);
    await cachedResponse('https://tiles.openfreemap.org/planet', undefined, env);
    const tileUrl = areaUrls([-0.1416, 51.4595, -0.1416, 51.4595], TILEJSON).find((u) =>
      u.includes('/14/'),
    )!;
    await cachedResponse(tileUrl, undefined, env);
    expect(net.requested).toEqual(['https://tiles.openfreemap.org/planet']);

    const failing: CacheEnv = {
      caches: env.caches,
      fetch: fakeNetwork({ failing: /\/9\// }).fetch,
    };
    await expect(
      loadCached(
        { url: 'offlead-cache://tiles.openfreemap.org/planet/x/9/1/1.pbf' },
        new AbortController(),
        failing,
      ),
    ).rejects.toMatchObject({ status: 503 });
  });
});

describe('pruneCache', () => {
  it('drops the oldest entries past the limit', async () => {
    const { caches } = fakeCaches();
    const cache = await caches.open(TILE_CACHE);
    for (let i = 0; i < 5; i++)
      await cache.put(`https://tiles.openfreemap.org/t/${i}`, new Response('x'));
    await cache.put('https://tiles.openfreemap.org/t/0', new Response('y')); // used again: now newest
    expect(await pruneCache(cache, 3)).toBe(2);
    expect((await cache.keys()).map((r) => r.url.split('/').at(-1))).toEqual(['3', '4', '0']);
    expect(MAX_ENTRIES).toBeGreaterThan(200);
  });
});
