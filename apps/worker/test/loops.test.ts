import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoopsResponseSchema, ApiErrorSchema } from '@offlead/core';
import { app } from '../src/index';
import { cacheKey } from '../src/cache';
import { emptyRoute, loopBySeed, rateLimitedBody } from './fixtures';

const SECRET = 'ors-test-key-7f3a9c2e1b';
const env = { ALLOWED_ORIGINS: 'http://localhost:5173', ORS_API_KEY: SECRET };
const ORIGIN = 'http://localhost:5173';

// A London start with distinctive digits, so a leak is easy to grep for.
const LONDON = { lat: 51.461734, lng: -0.138529 };
const body = { start: LONDON, targetMeters: 3000 };

/** Minimal in-memory stand-in for `caches.default`. */
class MemoryCache {
  readonly store = new Map<string, Response>();
  readonly puts: Request[] = [];
  async match(req: Request) {
    return this.store.get(req.url)?.clone();
  }
  async put(req: Request, res: Response) {
    this.puts.push(req);
    this.store.set(req.url, res.clone());
  }
}

type OrsCall = {
  url: string;
  headers: Headers;
  body: {
    coordinates: number[][];
    options: { round_trip: { length: number; points: number; seed: number } };
  };
};
type OrsFixture = {
  features: {
    geometry: { coordinates: number[][] };
    properties: { summary: { distance: number; duration: number } };
  }[];
};
let orsCalls: OrsCall[];
let cache: MemoryCache;
let logs: string[];

function post(payload: unknown, e: object = env, init: RequestInit = {}) {
  return app.request(
    '/loops',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: typeof payload === 'string' ? payload : JSON.stringify(payload),
      ...init,
    },
    e,
  );
}

/** Default ORS mock: serves the fixture matching the requested seed. */
function mockOrs(handler?: (call: OrsCall) => Response | undefined) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const call: OrsCall = {
        url,
        headers: new Headers(init.headers),
        body: JSON.parse(init.body as string),
      };
      orsCalls.push(call);
      const custom = handler?.(call);
      if (custom) return custom;
      const fixture = loopBySeed[call.body.options.round_trip.seed];
      return fixture
        ? Response.json(fixture)
        : Response.json({ error: 'no fixture for seed' }, { status: 500 });
    }),
  );
}

beforeEach(() => {
  orsCalls = [];
  logs = [];
  cache = new MemoryCache();
  vi.stubGlobal('caches', { default: cache });
  mockOrs();
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    });
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('POST /loops', () => {
  it('returns candidates mapped from ORS GeoJSON', async () => {
    const res = await post(body);
    expect(res.status).toBe(200);
    const json = LoopsResponseSchema.parse(await res.json());
    expect(json.cached).toBe(false);
    expect(json.candidates).toHaveLength(6);

    const first = json.candidates.find((c) => c.seed === 0)!;
    const fixture = loopBySeed[0] as OrsFixture;
    const feature = fixture.features[0]!;
    expect(first.distanceMeters).toBe(feature.properties.summary.distance);
    expect(first.durationSeconds).toBe(feature.properties.summary.duration);
    expect(first.coordinates).toEqual(feature.geometry.coordinates);
    // [lng, lat] order, and closed.
    expect(first.coordinates[0]![0]).toBeLessThan(0);
    expect(first.coordinates[0]![1]).toBeGreaterThan(51);
    expect(first.coordinates.at(0)).toEqual(first.coordinates.at(-1));
    expect(new Set(json.candidates.map((c) => c.seed)).size).toBe(6);
  });

  it('sends the documented ORS round_trip request with the key in Authorization', async () => {
    await post({ ...body, count: 2 });
    expect(orsCalls).toHaveLength(2);
    const call = orsCalls[0]!;
    expect(call.url).toBe('https://api.openrouteservice.org/v2/directions/foot-walking/geojson');
    expect(call.headers.get('Authorization')).toBe(SECRET);
    // Snapped to 3 decimals (~100 m) and in [lng, lat] order.
    expect(call.body.coordinates).toEqual([[-0.139, 51.462]]);
    expect(call.body.options.round_trip).toMatchObject({ length: 3000, points: 5 });
    const seeds = orsCalls.map((c) => c.body.options.round_trip.seed);
    expect(new Set(seeds).size).toBe(2);
  });

  it('honours count (default 6, max 8)', async () => {
    await post({ ...body, count: 8 });
    expect(orsCalls).toHaveLength(8);
    expect((await post({ ...body, count: 9 })).status).toBe(400);
  });

  it('serves a repeat request from cache with no upstream calls', async () => {
    const first = await post(body);
    expect(((await first.json()) as { cached: boolean }).cached).toBe(false);
    const upstreamBefore = orsCalls.length;

    const second = await post(body);
    const json = LoopsResponseSchema.parse(await second.json());
    expect(json.cached).toBe(true);
    expect(json.candidates).toHaveLength(6);
    expect(orsCalls.length).toBe(upstreamBefore);
  });

  it('keys the cache by ~100 m start and 200 m target buckets', async () => {
    await post(body);
    // Same ~100 m cell and the same 200 m bucket (2900..3099).
    const near = await post({ start: { lat: 51.4619, lng: -0.1388 }, targetMeters: 3090 });
    expect(((await near.json()) as { cached: boolean }).cached).toBe(true);
    expect(orsCalls).toHaveLength(6);

    // A different bucket and a different cell each miss.
    expect(
      ((await (await post({ ...body, targetMeters: 3200 })).json()) as { cached: boolean }).cached,
    ).toBe(false);
    expect(
      (
        (await (
          await post({ start: { lat: 51.4617 + 0.01, lng: -0.1385 }, targetMeters: 3000 })
        ).json()) as {
          cached: boolean;
        }
      ).cached,
    ).toBe(false);

    const key = cacheKey(LONDON, 3000, 6);
    expect(cache.store.has(key.url)).toBe(true);
  });

  it('stores entries with a 24 h TTL', async () => {
    await post(body);
    const stored = [...cache.store.values()][0]!;
    expect(stored.headers.get('Cache-Control')).toContain('max-age=86400');
  });

  it('respects excludeSeeds and bypasses the cache for shuffles', async () => {
    await post(body); // warms the cache with seeds 0..5
    orsCalls.length = 0;

    const res = await post({ ...body, excludeSeeds: [0, 1, 2, 4] });
    const json = LoopsResponseSchema.parse(await res.json());
    expect(json.cached).toBe(false);
    const requested = orsCalls.map((c) => c.body.options.round_trip.seed).sort((a, b) => a - b);
    expect(requested).toEqual([3, 5, 6, 7, 8, 9]);
    expect(json.candidates.map((c) => c.seed).sort((a, b) => a - b)).toEqual(requested);
    // The shuffle must not overwrite the base entry.
    expect(cache.puts).toHaveLength(1);
  });

  it('drops empty candidates and keeps the rest', async () => {
    mockOrs((call) =>
      call.body.options.round_trip.seed === 1 ? Response.json(emptyRoute) : undefined,
    );
    const json = LoopsResponseSchema.parse(await (await post(body)).json());
    expect(json.candidates).toHaveLength(5);
    expect(json.candidates.some((c) => c.seed === 1)).toBe(false);
  });

  it('does not cache a degraded set when some upstream calls failed', async () => {
    mockOrs((call) =>
      call.body.options.round_trip.seed === 1
        ? Response.json(rateLimitedBody, { status: 429 })
        : undefined,
    );
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(LoopsResponseSchema.parse(await res.json()).candidates).toHaveLength(5);
    expect(cache.puts).toHaveLength(0);
  });
});

describe('POST /loops validation', () => {
  it.each([
    ['not JSON', 'nope{'],
    ['missing start', { targetMeters: 3000 }],
    ['out-of-range latitude', { start: { lat: 95, lng: 0 }, targetMeters: 3000 }],
    ['target too small', { ...body, targetMeters: 100 }],
    ['non-integer target', { ...body, targetMeters: 3000.5 }],
    ['count 0', { ...body, count: 0 }],
    ['negative seed', { ...body, excludeSeeds: [-1] }],
  ])('rejects %s with 400 invalid_request', async (_name, payload) => {
    const res = await post(payload);
    expect(res.status).toBe(400);
    const err = ApiErrorSchema.parse(await res.json());
    expect(err.error).toBe('invalid_request');
    expect(orsCalls).toHaveLength(0);
  });
});

describe('POST /loops upstream failures', () => {
  it('maps upstream 429 to 503 upstream_busy', async () => {
    mockOrs(() => Response.json(rateLimitedBody, { status: 429 }));
    const res = await post(body);
    expect(res.status).toBe(503);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('upstream_busy');
    expect(cache.puts).toHaveLength(0);
  });

  it('maps other upstream failures to 502 upstream_error', async () => {
    mockOrs(() => new Response('boom', { status: 500 }));
    const res = await post(body);
    expect(res.status).toBe(502);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('upstream_error');
  });

  it('maps network errors to 502 upstream_error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network down');
      }),
    );
    const res = await post(body);
    expect(res.status).toBe(502);
  });

  it('maps all-empty results to 502 upstream_error', async () => {
    mockOrs(() => Response.json(emptyRoute));
    expect((await post(body)).status).toBe(502);
  });

  it('returns 500 with a clear message when the key is missing', async () => {
    const res = await post(body, { ALLOWED_ORIGINS: ORIGIN });
    expect(res.status).toBe(500);
    const err = ApiErrorSchema.parse(await res.json());
    expect(err.message).toMatch(/not configured.*key/i);
    expect(orsCalls).toHaveLength(0);
  });
});

describe('POST /loops secrets and privacy', () => {
  it('never puts the ORS key in responses (success or failure)', async () => {
    const ok = await (await post(body)).text();
    mockOrs(() => new Response(`upstream echoed ${SECRET}`, { status: 500 }));
    const bad = await (await post({ ...body, targetMeters: 5000 })).text();
    expect(ok).not.toContain(SECRET);
    expect(bad).not.toContain(SECRET);
  });

  it('never logs the key or any coordinates', async () => {
    await post(body); // miss
    await post(body); // hit
    mockOrs(() => new Response(`echo ${SECRET} 51.461734`, { status: 500 }));
    await post({ ...body, targetMeters: 5000 }); // upstream failure
    await post({ start: { lat: 51.461734, lng: 999 }, targetMeters: 3000 }); // invalid
    await post(body, { ALLOWED_ORIGINS: ORIGIN }); // missing key

    expect(logs.length).toBeGreaterThan(0);
    const all = logs.join('\n');
    expect(all).not.toContain(SECRET);
    for (const needle of ['51.46', '0.1385', '0.138', '0.139', '51.462', '999']) {
      expect(all, `logs contain ${needle}`).not.toContain(needle);
    }
    // What is logged: bucket, counts, latency, status.
    const line = JSON.parse(logs[0]!);
    expect(Object.keys(line).sort()).toEqual(
      ['bucket', 'cached', 'candidates', 'count', 'latencyMs', 'route', 'status'].sort(),
    );
  });
});

describe('CORS on /loops', () => {
  it('answers the preflight for an allowed origin', async () => {
    const res = await app.request(
      '/loops',
      {
        method: 'OPTIONS',
        headers: {
          Origin: ORIGIN,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'content-type',
        },
      },
      env,
    );
    expect(res.status).toBeLessThan(300);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(res.headers.get('access-control-allow-methods')).toContain('POST');
  });

  it('adds CORS headers to responses only for allowed origins', async () => {
    const ok = await post(body);
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    const bad = await post(body, env, {
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    });
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
  });
});
