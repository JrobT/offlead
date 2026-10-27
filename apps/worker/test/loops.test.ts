import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiErrorSchema, LoopsResponseSchema } from '@offlead/core';
import { app } from '../src/index';
import { resetBreaker } from '../src/breaker';
import { targetBucket } from '../src/cache';
import { emptyRoute, loopBySeed, rateLimitedBody } from './fixtures';

const SECRET = 'ors-test-key-7f3a9c2e1b';
const ORIGIN = 'http://localhost:5173';
const env = { ALLOWED_ORIGINS: ORIGIN, ORS_API_KEY: SECRET };
const HASH = 'a'.repeat(64);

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
  signal: AbortSignal | null | undefined;
  body: {
    coordinates: number[][];
    instructions: boolean;
    elevation: boolean;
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

const seedOf = (call: OrsCall) => call.body.options.round_trip.seed;
const seedsCalled = () => orsCalls.map(seedOf).sort((a, b) => a - b);
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

function post(payload: unknown, e: object = env, init: RequestInit = {}) {
  return app.request(
    '/loops',
    {
      method: 'POST',
      body: typeof payload === 'string' ? payload : JSON.stringify(payload),
      ...init,
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...init.headers },
    },
    e,
  );
}

type Handler = (call: OrsCall) => Response | Promise<Response> | undefined;

/** Default ORS mock: serves the fixture matching the requested seed. */
function mockOrs(handler?: Handler) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const call: OrsCall = {
        url,
        headers: new Headers(init.headers),
        signal: init.signal,
        body: JSON.parse(init.body as string),
      };
      orsCalls.push(call);
      const custom = handler?.(call);
      if (custom) return custom;
      const fixture = loopBySeed[seedOf(call)];
      return fixture
        ? Response.json(fixture)
        : Response.json({ error: 'no fixture for seed' }, { status: 500 });
    }),
  );
}

const json = async <T = unknown>(res: Response) => (await res.json()) as T;

beforeEach(() => {
  orsCalls = [];
  logs = [];
  cache = new MemoryCache();
  resetBreaker();
  vi.stubGlobal('caches', { default: cache });
  mockOrs();
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    });
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('POST /loops', () => {
  it('returns candidates mapped from ORS GeoJSON', async () => {
    const res = await post(body);
    expect(res.status).toBe(200);
    const out = LoopsResponseSchema.parse(await res.json());
    expect(out.cached).toBe(false);
    expect(out.candidates).toHaveLength(6);

    const first = out.candidates.find((c) => c.seed === 0)!;
    const feature = (loopBySeed[0] as OrsFixture).features[0]!;
    expect(first.distanceMeters).toBe(feature.properties.summary.distance);
    expect(first.durationSeconds).toBe(feature.properties.summary.duration);
    expect(first.coordinates).toEqual(feature.geometry.coordinates);
    // [lng, lat] order, and closed.
    expect(first.coordinates[0]![0]).toBeLessThan(0);
    expect(first.coordinates[0]![1]).toBeGreaterThan(51);
    expect(first.coordinates.at(0)).toEqual(first.coordinates.at(-1));
    expect(new Set(out.candidates.map((c) => c.seed)).size).toBe(6);
  });

  it('sends the ORS round_trip request, lean, with the key in Authorization', async () => {
    await post({ ...body, count: 2 });
    expect(orsCalls).toHaveLength(2);
    const call = orsCalls[0]!;
    expect(call.url).toBe(
      'https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson',
    );
    expect(call.headers.get('Authorization')).toBe(SECRET);
    // Snapped to 3 decimals (~100 m) and in [lng, lat] order.
    expect(call.body.coordinates).toEqual([[-0.139, 51.462]]);
    expect(call.body.instructions).toBe(false);
    expect(call.body.elevation).toBe(false);
    expect(call.body.options.round_trip).toMatchObject({ length: 3000, points: 5 });
    expect(new Set(orsCalls.map(seedOf)).size).toBe(2);
    expect(call.signal).toBeInstanceOf(AbortSignal);
  });

  it('honours count (default 6, max 8)', async () => {
    await post({ ...body, count: 8 });
    expect(orsCalls).toHaveLength(8);
    expect((await post({ ...body, count: 9 })).status).toBe(400);
  });

  it('serves a repeat request from cache with no upstream calls', async () => {
    const first = await post(body);
    expect((await json<{ cached: boolean }>(first)).cached).toBe(false);
    const before = orsCalls.length;

    const out = LoopsResponseSchema.parse(await (await post(body)).json());
    expect(out.cached).toBe(true);
    expect(out.candidates).toHaveLength(6);
    expect(orsCalls.length).toBe(before);
  });

  it('caches each candidate for 24 h under snapped cell + bucket + seed', async () => {
    await post(body);
    expect(cache.store.size).toBe(6);
    const urls = [...cache.store.keys()].sort();
    expect(urls[0]).toContain('lat=51.462&lng=-0.139&d=3000&seed=0');
    for (const stored of cache.store.values()) {
      expect(stored.headers.get('Cache-Control')).toContain('max-age=86400');
    }
  });

  it('shares cache entries across nearby starts and nearby targets', async () => {
    await post(body);
    // Same ~100 m cell, same distance bucket (3000 for 2925..3074).
    const near = await post({ start: { lat: 51.4619, lng: -0.1388 }, targetMeters: 3040 });
    expect((await json<{ cached: boolean }>(near)).cached).toBe(true);
    expect(orsCalls).toHaveLength(6);

    // A different bucket and a different cell each miss.
    const farBucket = await post({ ...body, targetMeters: 3300 });
    expect((await json<{ cached: boolean }>(farBucket)).cached).toBe(false);
    const farCell = await post({ start: { lat: 51.4717, lng: -0.1385 }, targetMeters: 3000 });
    expect((await json<{ cached: boolean }>(farCell)).cached).toBe(false);
  });

  it('reuses cached seeds and fetches only the missing ones', async () => {
    await post(body); // seeds 0..5
    orsCalls.length = 0;
    const out = LoopsResponseSchema.parse(await (await post({ ...body, count: 8 })).json());
    expect(seedsCalled()).toEqual([6, 7]);
    expect(out.candidates.map((c) => c.seed)).toEqual(range(0, 7));
    // Not every candidate came from cache.
    expect(out.cached).toBe(false);
  });

  it('respects excludeSeeds, and a repeated shuffle is served from cache', async () => {
    await post(body); // seeds 0..5
    orsCalls.length = 0;

    const shuffle = { ...body, excludeSeeds: range(0, 5) };
    const first = LoopsResponseSchema.parse(await (await post(shuffle)).json());
    expect(seedsCalled()).toEqual(range(6, 11));
    expect(first.candidates.map((c) => c.seed)).toEqual(range(6, 11));
    expect(first.cached).toBe(false);

    orsCalls.length = 0;
    const again = LoopsResponseSchema.parse(await (await post(shuffle)).json());
    expect(orsCalls).toHaveLength(0);
    expect(again.cached).toBe(true);
    expect(again.candidates.map((c) => c.seed)).toEqual(range(6, 11));
  });

  it('skips excluded seeds that are not contiguous', async () => {
    await post({ ...body, excludeSeeds: [0, 1, 2, 4] });
    expect(seedsCalled()).toEqual([3, 5, 6, 7, 8, 9]);
  });

  it('drops empty candidates and keeps the rest', async () => {
    mockOrs((call) => (seedOf(call) === 1 ? Response.json(emptyRoute) : undefined));
    const out = LoopsResponseSchema.parse(await (await post(body)).json());
    expect(out.candidates).toHaveLength(5);
    expect(out.candidates.some((c) => c.seed === 1)).toBe(false);
  });

  it('caches successful seeds when a sibling fails, and retries only the failed one', async () => {
    mockOrs((call) => (seedOf(call) === 1 ? new Response('boom', { status: 500 }) : undefined));
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(LoopsResponseSchema.parse(await res.json()).candidates).toHaveLength(5);
    expect(cache.store.size).toBe(5);

    orsCalls.length = 0;
    mockOrs();
    const retry = LoopsResponseSchema.parse(await (await post(body)).json());
    expect(seedsCalled()).toEqual([1]);
    expect(retry.candidates).toHaveLength(6);
  });
});

describe('POST /loops request checks', () => {
  it.each([
    ['not JSON', 'nope{'],
    ['missing start', { targetMeters: 3000 }],
    ['out-of-range latitude', { start: { lat: 95, lng: 0 }, targetMeters: 3000 }],
    ['target too small', { ...body, targetMeters: 100 }],
    ['non-integer target', { ...body, targetMeters: 3000.5 }],
    ['count 0', { ...body, count: 0 }],
    ['negative seed', { ...body, excludeSeeds: [-1] }],
    ['malformed installHash', { ...body, installHash: 'nope' }],
  ])('rejects %s with 400 invalid_request', async (_name, payload) => {
    const res = await post(payload);
    expect(res.status).toBe(400);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('invalid_request');
    expect(orsCalls).toHaveLength(0);
  });

  it('accepts an installHash', async () => {
    expect((await post({ ...body, installHash: HASH })).status).toBe(200);
  });

  it.each(['text/plain', 'text/plain;charset=UTF-8', 'application/x-www-form-urlencoded', ''])(
    'rejects Content-Type %j with 415 before doing any work',
    async (contentType) => {
      const res = await post(JSON.stringify(body), env, {
        headers: { 'Content-Type': contentType },
      });
      expect(res.status).toBe(415);
      expect(ApiErrorSchema.parse(await res.json()).error).toBe('invalid_request');
      expect(orsCalls).toHaveLength(0);
      expect(cache.store.size).toBe(0);
    },
  );

  it('accepts application/json with a charset parameter', async () => {
    const res = await post(body, env, {
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
    expect(res.status).toBe(200);
  });

  it('rejects a present but non-allowlisted Origin with 403 forbidden', async () => {
    const res = await post(body, env, { headers: { Origin: 'https://evil.example' } });
    expect(res.status).toBe(403);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('forbidden');
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    expect(orsCalls).toHaveLength(0);
  });

  it('rejects the literal Origin "null" (sandboxed iframes, file://)', async () => {
    const res = await post(body, env, { headers: { Origin: 'null' } });
    expect(res.status).toBe(403);
  });

  it('allows requests with no Origin header (curl, the native app)', async () => {
    const res = await app.request(
      '/loops',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      env,
    );
    expect(res.status).toBe(200);
  });

  it('ignores empty entries in ALLOWED_ORIGINS', async () => {
    const res = await post(body, { ...env, ALLOWED_ORIGINS: `,, ${ORIGIN} ,` });
    expect(res.status).toBe(200);
    const bad = await post(body, { ...env, ALLOWED_ORIGINS: ',' }, { headers: { Origin: '' } });
    expect(bad.status).toBe(403);
  });

  it('rejects an oversized body with 413', async () => {
    const res = await post({ ...body, excludeSeeds: [], padding: 'x'.repeat(3000) });
    expect(res.status).toBe(413);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('invalid_request');
    expect(orsCalls).toHaveLength(0);
  });

  it('rejects an oversized body that declares its Content-Length', async () => {
    const big = JSON.stringify({ ...body, padding: 'x'.repeat(3000) });
    const res = await post(big, env, {
      headers: { 'Content-Length': String(big.length) },
    });
    expect(res.status).toBe(413);
  });
});

describe('POST /loops rate limit', () => {
  const limiter = (deny: (key: string) => boolean = () => false) => {
    const keys: string[] = [];
    return {
      keys,
      binding: {
        limit: async ({ key }: { key: string }) => {
          keys.push(key);
          return { success: !deny(key) };
        },
      } as RateLimit,
    };
  };

  it('keys by cf-connecting-ip and, when present, installHash', async () => {
    const l = limiter();
    const e = { ...env, LOOPS_LIMITER: l.binding };
    await post(body, e, { headers: { 'cf-connecting-ip': '203.0.113.9' } });
    await post({ ...body, installHash: HASH }, e, {
      headers: { 'cf-connecting-ip': '203.0.113.9' },
    });
    expect(l.keys).toEqual(['ip:203.0.113.9', 'ip:203.0.113.9', `install:${HASH}`]);
  });

  it('returns 429 rate_limited with Retry-After and spends no upstream quota', async () => {
    const l = limiter();
    const e = { ...env, LOOPS_LIMITER: l.binding };
    // Warm the cache so we can prove a limited request is not served either.
    await post(body, { ...env });
    orsCalls.length = 0;
    const denied = limiter(() => true);
    const res = await post(body, { ...env, LOOPS_LIMITER: denied.binding });
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('60');
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('rate_limited');
    expect(orsCalls).toHaveLength(0);
    // And an allowed one still works.
    expect((await post(body, e)).status).toBe(200);
  });

  it('limits by install hash even when the IP differs', async () => {
    const l = limiter((key) => key.startsWith('install:'));
    const e = { ...env, LOOPS_LIMITER: l.binding };
    const res = await post({ ...body, installHash: HASH }, e, {
      headers: { 'cf-connecting-ip': '198.51.100.7' },
    });
    expect(res.status).toBe(429);
  });

  it('fails open when the limiter errors', async () => {
    const e = {
      ...env,
      LOOPS_LIMITER: {
        limit: async () => {
          throw new Error('binding down');
        },
      } as RateLimit,
    };
    expect((await post(body, e)).status).toBe(200);
  });
});

describe('POST /loops upstream failures and circuit breaker', () => {
  it('maps upstream 429 to 503 upstream_busy', async () => {
    mockOrs(() => Response.json(rateLimitedBody, { status: 429 }));
    const res = await post(body);
    expect(res.status).toBe(503);
    expect(res.headers.get('Retry-After')).toBe('60');
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('upstream_busy');
    expect(cache.store.size).toBe(0);
  });

  it('opens the breaker: later requests get 503 with no ORS calls until 60 s pass', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-27T12:00:00Z'));
    mockOrs(() => Response.json(rateLimitedBody, { status: 429 }));
    expect((await post(body)).status).toBe(503);
    const callsAfterTrip = orsCalls.length;
    orsCalls.length = 0;

    mockOrs();
    vi.setSystemTime(new Date('2026-10-27T12:00:30Z'));
    const during = await post(body);
    expect(during.status).toBe(503);
    expect(ApiErrorSchema.parse(await during.json()).error).toBe('upstream_busy');
    expect(orsCalls).toHaveLength(0);
    expect(callsAfterTrip).toBeGreaterThan(0);

    vi.setSystemTime(new Date('2026-10-27T12:01:01Z'));
    expect((await post(body)).status).toBe(200);
    expect(orsCalls).toHaveLength(6);
  });

  it('treats 403 (ORS daily quota) like 429', async () => {
    mockOrs(() =>
      Response.json({ error: { code: 4004, message: 'Quota exceeded' } }, { status: 403 }),
    );
    expect((await post(body)).status).toBe(503);
    orsCalls.length = 0;
    mockOrs();
    expect((await post({ ...body, targetMeters: 5000 })).status).toBe(503);
    expect(orsCalls).toHaveLength(0);
  });

  it('cancels in-flight sibling requests once one returns 429', async () => {
    mockOrs((call) => {
      if (seedOf(call) === 0) return Response.json(rateLimitedBody, { status: 429 });
      return new Promise<Response>((resolve, reject) => {
        const timer = setTimeout(() => resolve(Response.json(loopBySeed[seedOf(call)])), 100);
        call.signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    });
    const started = Date.now();
    const res = await post(body);
    expect(res.status).toBe(503);
    expect(Date.now() - started).toBeLessThan(90);
    const siblings = orsCalls.filter((c) => seedOf(c) !== 0);
    expect(siblings).toHaveLength(5);
    expect(siblings.every((c) => c.signal?.aborted)).toBe(true);
  });

  it('while the breaker is open, serves cached candidates instead of failing', async () => {
    await post({ ...body, count: 3 }); // seeds 0..2 cached
    mockOrs(() => Response.json(rateLimitedBody, { status: 429 }));
    // Seeds 3..5 are missing: they hit 429 and open the breaker, cached ones are returned.
    const partial = await post(body);
    expect(partial.status).toBe(200);
    expect(LoopsResponseSchema.parse(await partial.json()).candidates).toHaveLength(3);

    orsCalls.length = 0;
    const open = await post(body);
    expect(open.status).toBe(200);
    expect(orsCalls).toHaveLength(0);
    const out = LoopsResponseSchema.parse(await open.json());
    expect(out.candidates.map((c) => c.seed)).toEqual([0, 1, 2]);
    expect(out.cached).toBe(false);
  });

  it('a 429 on a few seeds does not discard the successful ones', async () => {
    mockOrs((call) =>
      seedOf(call) === 5 ? Response.json(rateLimitedBody, { status: 429 }) : undefined,
    );
    const res = await post(body);
    expect(res.status).toBe(200);
    // Seed 5 trips the breaker and aborts siblings that were still pending; whatever
    // finished first is kept and cached.
    const out = LoopsResponseSchema.parse(await res.json());
    expect(out.candidates.length).toBeGreaterThan(0);
    expect(cache.store.size).toBe(out.candidates.length);
  });

  it('maps other upstream failures to 502 upstream_error and does not trip the breaker', async () => {
    mockOrs(() => new Response('boom', { status: 500 }));
    const res = await post(body);
    expect(res.status).toBe(502);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('upstream_error');
    orsCalls.length = 0;
    mockOrs();
    expect((await post(body)).status).toBe(200);
  });

  it('maps network errors to 502 upstream_error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network down');
      }),
    );
    expect((await post(body)).status).toBe(502);
  });

  it('maps all-empty results to 502 upstream_error', async () => {
    mockOrs(() => Response.json(emptyRoute));
    expect((await post(body)).status).toBe(502);
  });
});

describe('error handling', () => {
  it('returns a generic 500 internal when the key is missing, and logs the cause', async () => {
    const res = await post(body, { ALLOWED_ORIGINS: ORIGIN });
    expect(res.status).toBe(500);
    expect(ApiErrorSchema.parse(await res.json())).toEqual({
      error: 'internal',
      message: 'Something went wrong.',
    });
    expect(orsCalls).toHaveLength(0);
    expect(logs.some((l) => l.includes('missing_ors_key'))).toBe(true);
  });

  it('onError returns a generic 500 and logs only the error name', async () => {
    // An unexpected failure inside the handler (here: the request log call blows up).
    vi.spyOn(console, 'log').mockImplementation(() => {
      throw new RangeError('secret ors-key 51.461734,-0.138529');
    });
    const res = await post(body);
    expect(res.status).toBe(500);
    expect(ApiErrorSchema.parse(await res.json())).toEqual({
      error: 'internal',
      message: 'Something went wrong.',
    });
    const all = logs.join('\n');
    expect(all).toContain('RangeError');
    expect(all).not.toContain('secret');
    expect(all).not.toContain('51.46');
  });
});

describe('distance buckets', () => {
  it.each([
    [720, 700],
    [1080, 1100],
    [3040, 3000],
    [3060, 3100],
    [10_000, 10_000],
    [500, 500],
  ])('%i m -> %i m', (target, bucket) => {
    expect(targetBucket(target)).toBe(bucket);
  });

  it('keeps short targets inside +/-10% (720 m and 1,080 m)', () => {
    for (const target of [720, 1080]) {
      const b = targetBucket(target);
      expect(b).toBeGreaterThanOrEqual(target * 0.9);
      expect(b).toBeLessThanOrEqual(target * 1.1);
    }
  });

  it('stays inside +/-10% across the whole allowed range', () => {
    for (let t = 500; t <= 20_000; t += 7) {
      const b = targetBucket(t);
      expect(Math.abs(b - t) / t, `target ${t} -> ${b}`).toBeLessThanOrEqual(0.05);
    }
  });

  it('sends the bucketed length to ORS', async () => {
    await post({ ...body, targetMeters: 720, count: 1 });
    expect(orsCalls[0]!.body.options.round_trip.length).toBe(700);
  });
});

describe('POST /loops secrets and privacy', () => {
  it('never puts the ORS key in responses (success or failure)', async () => {
    const ok = await (await post(body)).text();
    mockOrs(() => new Response(`upstream echoed ${SECRET}`, { status: 500 }));
    const bad = await (await post({ ...body, targetMeters: 5000 })).text();
    const noKey = await (await post(body, { ALLOWED_ORIGINS: ORIGIN })).text();
    for (const text of [ok, bad, noKey]) expect(text).not.toContain(SECRET);
  });

  it('never logs the key or any coordinates', async () => {
    await post(body); // misses
    await post(body); // hit
    mockOrs(() => new Response(`echo ${SECRET} 51.461734`, { status: 500 }));
    await post({ ...body, targetMeters: 5000 }); // upstream failure
    await post({ start: { lat: 51.461734, lng: 999 }, targetMeters: 3000 }); // invalid
    await post(body, { ALLOWED_ORIGINS: ORIGIN }); // missing key
    await post(body, env, { headers: { Origin: 'https://evil.example' } }); // 403
    await post(body, env, { headers: { 'Content-Type': 'text/plain' } }); // 415

    expect(logs.length).toBeGreaterThan(0);
    const all = logs.join('\n');
    expect(all).not.toContain(SECRET);
    for (const needle of ['51.46', '0.1385', '0.138', '0.139', '51.462', '999']) {
      expect(all, `logs contain ${needle}`).not.toContain(needle);
    }
  });

  it('logs only bucket, counts, upstream statuses, cache bypass, latency and status', async () => {
    mockOrs((call) => (seedOf(call) === 1 ? new Response('boom', { status: 500 }) : undefined));
    await post({ ...body, excludeSeeds: [7] });
    const line = JSON.parse(logs.find((l) => l.includes('POST /loops'))!) as Record<
      string,
      unknown
    >;
    expect(Object.keys(line).sort()).toEqual(
      [
        'bucket',
        'cacheBypass',
        'cached',
        'candidates',
        'count',
        'latencyMs',
        'route',
        'status',
        'upstreamStatuses',
      ].sort(),
    );
    expect(line.cacheBypass).toBe(true);
    expect(line.candidates).toBe(5);
    expect([...(line.upstreamStatuses as number[])].sort()).toEqual([200, 200, 200, 200, 200, 500]);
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

  it('adds CORS headers to responses for allowed origins', async () => {
    const ok = await post(body);
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGIN);
  });
});
