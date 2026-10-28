import { describe, expect, it, vi } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';
import { ApiErrorSchema, LOOPS_CALLS_PER_REQUEST, LoopsResponseSchema } from '@offlead/core';
import {
  BUSY_STATUSES,
  GRAPHHOPPER_AUTH_BREAKER_MS,
  GRAPHHOPPER_BREAKER_MS,
  breakerFor,
} from '../src/breaker';
import { candidateKey, snapStart, targetBucket } from '../src/cache';
import { FAIL_OPEN_PER_MINUTE, LIMITS, REQUEST_ID_TTL_SECONDS } from '../src/limits';
import { ORS_FALLBACK_MAX_CALLS, REQUEST_DEADLINE_MS, callTimeout } from '../src/loops';
import { orsRequestLength } from '../src/router/ors';
import { graphHopperRequestLength } from '../src/router/graphhopper';
import tuningDelta from '../src/router/graphhopper-delta.json';
import tunedProfile from '../../../pipeline/spikes/graphhopper/foot-green-tuned.json';
import spikeDelta from '../../../pipeline/spikes/graphhopper/tuning-water-estates.json';
import spikeGreen from '../../../pipeline/spikes/graphhopper/foot-green.json';
import serviceGreen from '../../../services/graphhopper/models/foot-green.json';
import serviceTuned from '../../../services/graphhopper/models/foot-green-tuned.json';
import {
  emptyRoute,
  graphHopperEmpty,
  graphHopperLoop,
  loopBySeed,
  orsLoopWithWayTypes,
  rateLimitedBody,
} from './fixtures';
import {
  COORD_NEEDLES,
  GH_TOKEN,
  GH_URL,
  HASH,
  HASH_B,
  LONDON,
  ORIGIN,
  SECRET,
  countCache,
  fakeLimiter,
  get,
  ghEnv,
  json,
  postJson,
  range,
  rows,
  seedOf,
  send,
  testEnv,
  useHarness,
} from './helpers';

const h = useHarness();

/** Request ids (one per load or shuffle), lower-case UUIDs. */
const REQ = '0f8b2c1e-4d3a-4b5c-9e7f-1a2b3c4d5e6f';
const REQ_B = '7c1d9e2f-3a4b-4c5d-8e6f-0a1b2c3d4e5f';
const reqId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const body = { start: LONDON, targetMeters: 3000, count: 6, installHash: HASH };
/**
 * For GraphHopper tests about mechanics (fallback, timeouts, breaker, cache): a target above
 * OVERSAMPLE_UP_TO_METERS, so one request generates exactly `count` loops. Oversampling has its
 * own tests below.
 */
const ghBody = { ...body, targetMeters: 5000 };
const post = (payload: unknown, e = testEnv(), init: RequestInit = {}) =>
  postJson('/loops', payload, e, init);
const seedsCalled = (kind: 'ors' | 'graphhopper' = 'ors') =>
  h
    .callsOf(kind)
    .map(seedOf)
    .sort((a, b) => a - b);
const cachedCount = (router: 'ors' | 'graphhopper', seeds: number[], bucket = 3000) =>
  countCache(
    h.cache,
    seeds.map((s) => candidateKey(router, snapStart(LONDON), bucket, s)),
  );

describe('POST /loops (ORS)', () => {
  it('returns candidates mapped from ORS GeoJSON, 8 by default', async () => {
    const res = await post({ ...body, count: undefined, targetMeters: 3000 });
    expect(res.status).toBe(200);
    const out = LoopsResponseSchema.parse(await res.json());
    expect(out.cached).toBe(false);
    expect(out.candidates).toHaveLength(8);
    expect(h.callsOf('ors')).toHaveLength(8);

    const first = out.candidates.find((c) => c.seed === 0)!;
    const feature = (loopBySeed[0] as { features: { geometry: { coordinates: number[][] } }[] })
      .features[0]!;
    expect(first.coordinates).toEqual(feature.geometry.coordinates);
    expect(first.distanceMeters).toBe(2900);
    expect(first.durationSeconds).toBe(2088);
    // [lng, lat] order, and closed.
    expect(first.coordinates[0]![0]).toBeLessThan(0);
    expect(first.coordinates[0]![1]).toBeGreaterThan(51);
    expect(first.coordinates.at(0)).toEqual(first.coordinates.at(-1));
    expect(new Set(out.candidates.map((c) => c.seed)).size).toBe(8);
  });

  it('sends the ORS round_trip request: calibrated length, waytype, lean, key in Authorization', async () => {
    await post({ ...body, count: 2 });
    const calls = h.callsOf('ors');
    expect(calls).toHaveLength(2);
    const call = calls[0]!;
    expect(call.url).toBe(
      'https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson',
    );
    expect(call.headers.get('Authorization')).toBe(SECRET);
    // Snapped to 3 decimals (~100 m) and in [lng, lat] order.
    expect(call.body.coordinates).toEqual([[-0.139, 51.462]]);
    expect(call.body.instructions).toBe(false);
    expect(call.body.elevation).toBe(false);
    expect(call.body.extra_info).toEqual(['waytype']);
    // 3000 / (1.025 + 0.54 / 3) = 2489.6
    expect(call.body.options.round_trip).toMatchObject({ length: 2490, points: 5 });
    expect(new Set(calls.map(seedOf)).size).toBe(2);
    expect(call.signal).toBeInstanceOf(AbortSignal);
  });

  it('calibrates the requested length by the live-measured overshoot, target / (1.025 + 0.54 / km)', () => {
    // 20 min walk at 1.4 km: ORS overshoots about 1.41x, so ask for 0.71x.
    expect(orsRequestLength(1400)).toBe(Math.round(1400 / (1.025 + 0.54 / 1.4)));
    expect(orsRequestLength(1400)).toBe(992);
    expect(orsRequestLength(3000)).toBe(2490);
    expect(orsRequestLength(5000)).toBe(Math.round(5000 / 1.133));
    // The longer the walk, the smaller the correction.
    expect(orsRequestLength(20_000) / 20_000).toBeGreaterThan(orsRequestLength(1000) / 1000);
    // Never asks for a degenerate length.
    expect(orsRequestLength(500)).toBeGreaterThanOrEqual(200);
  });

  it('honours count (default 8, max 8)', async () => {
    await post({ ...body, count: 8 });
    expect(h.callsOf('ors')).toHaveLength(8);
    expect((await post({ ...body, count: 9 })).status).toBe(400);
  });

  it('maps ORS waytype to wayKinds: 1-3 road, 4-8 path, the rest other', async () => {
    h.mock({ ors: (call) => Response.json(orsLoopWithWayTypes(seedOf(call))) });
    const out = LoopsResponseSchema.parse(await (await post({ ...body, count: 1 })).json());
    // footway(7)+path(4) merge into one path range; street(3)+state road(1) into one road range.
    expect(out.candidates[0]!.wayKinds).toEqual([
      [0, 20, 'path'],
      [20, 44, 'road'],
      [44, 48, 'other'],
    ]);
  });

  it('leaves wayKinds out when ORS sends no waytype', async () => {
    const out = LoopsResponseSchema.parse(await (await post({ ...body, count: 1 })).json());
    expect(out.candidates[0]).not.toHaveProperty('wayKinds');
  });

  it('serves a repeat request from cache with no upstream calls', async () => {
    const first = await post(body);
    expect((await json<{ cached: boolean }>(first)).cached).toBe(false);
    const before = h.calls.length;

    const out = LoopsResponseSchema.parse(await (await post(body)).json());
    expect(out.cached).toBe(true);
    expect(out.candidates).toHaveLength(6);
    expect(h.calls.length).toBe(before);
  });

  it('caches each candidate (real Cache API, 24 h) under router + snapped cell + bucket + seed', async () => {
    await post(body);
    expect(await cachedCount('ors', range(0, 5))).toBe(6);
    expect(await cachedCount('ors', [6])).toBe(0);
    const stored = await h.cache.match(candidateKey('ors', snapStart(LONDON), 3000, 0));
    expect(stored!.headers.get('Cache-Control')).toContain('max-age=86400');
    expect(candidateKey('ors', LONDON, 3000, 0).url).toContain(
      'r=ors&lat=51.462&lng=-0.139&d=3000&seed=0',
    );
  });

  it('shares cache entries across nearby starts and nearby targets', async () => {
    await post(body);
    // Same ~100 m cell, same distance bucket (3000 for 2925..3074).
    const near = await post({
      start: { lat: 51.4619, lng: -0.1388 },
      targetMeters: 3040,
      count: 6,
      installHash: HASH,
    });
    expect((await json<{ cached: boolean }>(near)).cached).toBe(true);
    expect(h.callsOf('ors')).toHaveLength(6);

    // A different bucket and a different cell each miss.
    const farBucket = await post({ ...body, targetMeters: 3300 });
    expect((await json<{ cached: boolean }>(farBucket)).cached).toBe(false);
    const farCell = await post({ ...body, start: { lat: 51.4717, lng: -0.1385 } });
    expect((await json<{ cached: boolean }>(farCell)).cached).toBe(false);
  });

  it('reuses cached seeds and fetches only the missing ones', async () => {
    await post(body); // seeds 0..5
    h.calls.length = 0;
    const out = LoopsResponseSchema.parse(await (await post({ ...body, count: 8 })).json());
    expect(seedsCalled()).toEqual([6, 7]);
    expect(out.candidates.map((c) => c.seed)).toEqual(range(0, 7));
    // Not every candidate came from cache.
    expect(out.cached).toBe(false);
  });

  it('respects excludeSeeds, and a repeated shuffle is served from cache', async () => {
    await post(body); // seeds 0..5
    h.calls.length = 0;

    const shuffle = { ...body, excludeSeeds: range(0, 5) };
    const first = LoopsResponseSchema.parse(await (await post(shuffle)).json());
    expect(seedsCalled()).toEqual(range(6, 11));
    expect(first.candidates.map((c) => c.seed)).toEqual(range(6, 11));
    expect(first.cached).toBe(false);

    h.calls.length = 0;
    const again = LoopsResponseSchema.parse(await (await post(shuffle)).json());
    expect(h.callsOf('ors')).toHaveLength(0);
    expect(again.cached).toBe(true);
    expect(again.candidates.map((c) => c.seed)).toEqual(range(6, 11));
  });

  it('skips excluded seeds that are not contiguous', async () => {
    await post({ ...body, excludeSeeds: [0, 1, 2, 4] });
    expect(seedsCalled()).toEqual([3, 5, 6, 7, 8, 9]);
  });

  it('drops empty candidates and keeps the rest', async () => {
    h.mock({ ors: (call) => (seedOf(call) === 1 ? Response.json(emptyRoute) : undefined) });
    const out = LoopsResponseSchema.parse(await (await post(body)).json());
    expect(out.candidates).toHaveLength(5);
    expect(out.candidates.some((c) => c.seed === 1)).toBe(false);
  });

  it('caches successful seeds when a sibling fails, and retries only the failed one', async () => {
    h.mock({
      ors: (call) => (seedOf(call) === 1 ? new Response('boom', { status: 500 }) : undefined),
    });
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(LoopsResponseSchema.parse(await res.json()).candidates).toHaveLength(5);
    expect(await cachedCount('ors', range(0, 5))).toBe(5);

    h.calls.length = 0;
    h.mock();
    const retry = LoopsResponseSchema.parse(await (await post(body)).json());
    expect(seedsCalled()).toEqual([1]);
    expect(retry.candidates).toHaveLength(6);
  });
});

describe('POST /loops with GraphHopper', () => {
  it('asks GraphHopper first and never touches ORS when it answers', async () => {
    const res = await post(ghBody, ghEnv());
    expect(res.status).toBe(200);
    expect(LoopsResponseSchema.parse(await res.json()).candidates).toHaveLength(6);
    expect(h.callsOf('graphhopper')).toHaveLength(6);
    expect(h.callsOf('ors')).toHaveLength(0);
    const line = JSON.parse(h.logs.find((l) => l.includes('POST /loops'))!);
    expect(line).toMatchObject({ router: 'graphhopper', fallback: false, status: 200 });
  });

  it('sends /route with algorithm=round_trip, the tuned profile, four points, a heading, no custom model, and only the details the graph has', async () => {
    await post({ ...body, count: 2 }, ghEnv());
    const call = h.callsOf('graphhopper')[0]!;
    expect(call.url).toBe(`${GH_URL}/route`);
    expect(call.headers.get('Authorization')).toBe(`Bearer ${GH_TOKEN}`);
    expect(call.body).toMatchObject({
      profile: 'foot_green_tuned',
      algorithm: 'round_trip',
      // 3000 / (4 / 3) = 2250: the target, corrected for the overshoot.
      'round_trip.distance': 2250,
      'round_trip.points': 4,
      'ch.disable': true,
      points_encoded: false,
      instructions: false,
      // `surface` is not in the graph's encoded values: GraphHopper would answer 400.
      details: ['road_class', 'road_environment'],
      // [lng, lat], snapped to ~100 m.
      points: [[-0.139, 51.462]],
    });
    expect(graphHopperRequestLength(3000)).toBe(2250);
    const seed = call.body['round_trip.seed'] as number;
    expect(seed).toBeTypeOf('number');
    // The first heading is the golden angle times the seed, in whole degrees.
    expect(call.body.headings).toEqual([Math.round((seed * 137.5) % 360)]);
    // The tuned profile carries its own model: nothing is sent with the request.
    expect(call.body).not.toHaveProperty('custom_model');
    expect(call.signal).toBeInstanceOf(AbortSignal);
  });

  it('spreads the headings over the seeds and asks for 3/4 of each target', async () => {
    await post({ ...body, count: 4 }, ghEnv()); // 3000 m: 6 loops generated for 4 returned
    const calls = h.callsOf('graphhopper');
    const bySeed = new Map(calls.map((c) => [c.body['round_trip.seed'] as number, c.body]));
    expect(bySeed.size).toBe(6);
    for (const [seed, request] of bySeed) {
      expect(request.headings).toEqual([Math.round((seed * 137.5) % 360)]);
    }
    expect(new Set([...bySeed.values()].map((r) => r.headings[0])).size).toBe(6);
    h.calls.length = 0;
    await post({ ...body, count: 1, targetMeters: 5000 }, ghEnv());
    // 5000 / (4 / 3) = 3750: the same factor at any length.
    expect(h.callsOf('graphhopper')[0]!.body['round_trip.distance']).toBe(3750);
  });

  it('sends only the tuning delta, as the custom model, when GRAPHHOPPER_CUSTOM_MODEL is "true"', async () => {
    await post({ ...body, count: 1 }, ghEnv({ GRAPHHOPPER_CUSTOM_MODEL: 'true' }));
    const sent = h.callsOf('graphhopper')[0]!.body.custom_model;
    expect(sent).toEqual(tuningDelta);
    // Not the whole model: no base rules, no distance_influence (the profile has them).
    expect(sent).not.toHaveProperty('distance_influence');
    expect(sent.priority).toHaveLength(2);
    h.calls.length = 0;
    await post(
      { ...body, count: 1, targetMeters: 5000 },
      ghEnv({ GRAPHHOPPER_CUSTOM_MODEL: 'false' }),
    );
    expect(h.callsOf('graphhopper')[0]!.body).not.toHaveProperty('custom_model');
  });

  it('uses the configured profile and sends no Authorization without a token', async () => {
    await post(
      { ...body, count: 1 },
      ghEnv({ GRAPHHOPPER_PROFILE: 'hike', GRAPHHOPPER_TOKEN: undefined }),
    );
    const call = h.callsOf('graphhopper')[0]!;
    expect(call.body.profile).toBe('hike');
    expect(call.headers.has('Authorization')).toBe(false);
  });

  it('maps lower-case road_class details (GraphHopper 11.1) to wayKinds', async () => {
    const out = LoopsResponseSchema.parse(
      await (await post({ ...ghBody, count: 1 }, ghEnv())).json(),
    );
    const c = out.candidates[0]!;
    expect(c.wayKinds).toEqual([
      [0, 20, 'path'], // footway + path
      [20, 44, 'road'], // residential + primary
      [44, 48, 'other'], // platform
    ]);
    // GraphHopper's time is in milliseconds.
    expect(c.durationSeconds).toBe(2088);
    expect(c.distanceMeters).toBe(2900);
    expect(c.coordinates).toHaveLength(49);
    expect(c.coordinates[0]).toHaveLength(2);
  });

  it('falls back to ORS when GraphHopper answers with an error, with at most 4 ORS calls', async () => {
    h.mock({ graphhopper: () => new Response('boom', { status: 500 }) });
    const res = await post({ ...ghBody, count: 8 }, ghEnv());
    expect(res.status).toBe(200);
    const out = LoopsResponseSchema.parse(await res.json());
    expect(h.callsOf('graphhopper')).toHaveLength(8);
    expect(h.callsOf('ors')).toHaveLength(ORS_FALLBACK_MAX_CALLS);
    expect(ORS_FALLBACK_MAX_CALLS).toBe(4);
    expect(out.candidates.map((c) => c.seed)).toEqual([0, 1, 2, 3]);
    // The fallback's answers are cached under ORS, not GraphHopper.
    expect(await cachedCount('ors', range(0, 3), 5000)).toBe(4);
    expect(await cachedCount('graphhopper', range(0, 7), 5000)).toBe(0);
    const line = JSON.parse(h.logs.find((l) => l.includes('POST /loops'))!);
    expect(line).toMatchObject({ router: 'ors', fallback: true, status: 200 });
    // ORS spent only what it was asked for.
    const [row] = await rows<{ count: number }>(
      "SELECT count FROM limit_counters WHERE key LIKE 'ors:%'",
    );
    expect(row!.count).toBe(4);
  });

  it('does not cap ORS at 4 when it is the only router', async () => {
    await post({ ...body, count: 8 });
    expect(h.callsOf('ors')).toHaveLength(8);
  });

  it('falls back to ORS when GraphHopper cannot be reached', async () => {
    h.mock({
      graphhopper: () => {
        throw new TypeError('connect failed');
      },
    });
    const res = await post(ghBody, ghEnv());
    expect(res.status).toBe(200);
    expect(h.callsOf('ors')).toHaveLength(4);
  });

  it('falls back to ORS on an empty GraphHopper result', async () => {
    h.mock({ graphhopper: () => Response.json(graphHopperEmpty) });
    const res = await post(ghBody, ghEnv());
    expect(LoopsResponseSchema.parse(await res.json()).candidates).toHaveLength(4);
    expect(h.callsOf('ors')).toHaveLength(4);
  });

  it('gives GraphHopper about 3 s and ORS the rest of one 8 s deadline', async () => {
    const timeouts: number[] = [];
    const real = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
      timeouts.push(ms);
      return real(ms);
    });
    expect(REQUEST_DEADLINE_MS).toBe(8000);
    // GraphHopper answers slowly (400 ms) and then fails: ORS gets what is left.
    h.mock({
      graphhopper: () =>
        new Promise<Response>((resolve) =>
          setTimeout(() => resolve(new Response('no', { status: 503 })), 400),
        ),
    });
    await post({ ...ghBody, count: 2 }, ghEnv());
    const gh = timeouts.slice(0, 2);
    const ors = timeouts.slice(2);
    expect(gh).toEqual([3000, 3000]);
    expect(ors).toHaveLength(2);
    for (const ms of ors) {
      expect(ms).toBeLessThanOrEqual(7_700);
      expect(ms).toBeGreaterThan(6_500);
    }
  });

  it('gives ORS the whole deadline when it is the only router', async () => {
    const timeouts: number[] = [];
    const real = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
      timeouts.push(ms);
      return real(ms);
    });
    await post({ ...body, count: 1 });
    expect(timeouts).toHaveLength(1);
    expect(timeouts[0]).toBeGreaterThan(7_500);
    expect(timeouts[0]).toBeLessThanOrEqual(8_000);
  });

  it('computes call timeouts from one deadline', () => {
    const deadline = Date.now() + 8_000;
    expect(callTimeout('graphhopper', true, deadline)).toBe(3_000);
    expect(callTimeout('graphhopper', false, deadline)).toBeGreaterThan(7_500);
    expect(callTimeout('ors', false, deadline)).toBeGreaterThan(7_500);
    // Nearly out of time: still a usable minimum, never zero or negative.
    expect(callTimeout('ors', false, Date.now() - 5_000)).toBe(1_000);
    expect(callTimeout('graphhopper', true, Date.now() + 1_500)).toBeLessThanOrEqual(1_500);
  });

  it('times GraphHopper out after about 3 s and falls back', { timeout: 20_000 }, async () => {
    h.mock({
      graphhopper: (call) =>
        new Promise<Response>((_, reject) => {
          call.signal?.addEventListener('abort', () => reject(call.signal!.reason));
        }),
    });
    const started = Date.now();
    const res = await post({ ...ghBody, count: 2 }, ghEnv());
    const elapsed = Date.now() - started;
    expect(res.status).toBe(200);
    expect(elapsed).toBeGreaterThanOrEqual(2_900);
    expect(elapsed).toBeLessThan(5_000);
    expect(h.callsOf('ors')).toHaveLength(2);
  });

  describe('oversampling short targets', () => {
    /** A GraphHopper answer for `seed` whose router-reported length is `meters`. */
    const sized = (seed: number, meters: number) => {
      const response = graphHopperLoop(seed) as { paths: { distance: number }[] };
      response.paths[0]!.distance = meters;
      return Response.json(response);
    };

    it('generates and returns 12 loops for the default 8 up to 45 minutes', async () => {
      const out = LoopsResponseSchema.parse(
        await (await post({ ...body, count: undefined, targetMeters: 2880 }, ghEnv())).json(),
      );
      expect(seedsCalled('graphhopper')).toEqual(range(0, 11));
      expect(out.candidates.map((c) => c.seed)).toEqual(range(0, 11));
      const line = JSON.parse(h.logs.find((l) => l.includes('POST /loops'))!);
      expect(line).toMatchObject({ count: 8, pool: 12, candidates: 12, router: 'graphhopper' });
      expect(await cachedCount('graphhopper', range(0, 11), targetBucket(2880))).toBe(12);
    });

    it('returns every loop whatever its length: the client judges them (docs/evidence/C6-C7)', async () => {
      const length = [6_000, 4_000, 5_000, 3_500, 2_900, 2_950];
      h.mock({ graphhopper: (call) => sized(seedOf(call), length[seedOf(call)]!) });
      const out = LoopsResponseSchema.parse(
        await (await post({ ...body, targetMeters: 2900, count: 4 }, ghEnv())).json(),
      );
      expect(seedsCalled('graphhopper')).toHaveLength(6);
      expect(out.candidates.map((c) => c.seed)).toEqual(range(0, 5));
    });

    it('a top-up asks for a fresh pool, and a repeat of it comes from the cache', async () => {
      const request = { ...body, targetMeters: 2_900, count: 6 };
      const first = LoopsResponseSchema.parse(await (await post(request, ghEnv())).json());
      expect(seedsCalled('graphhopper')).toEqual(range(0, 8));
      const received = first.candidates.map((c) => c.seed);
      expect(received).toEqual(range(0, 8));
      h.calls.length = 0;
      const topUp = { ...request, excludeSeeds: received };
      const second = LoopsResponseSchema.parse(await (await post(topUp, ghEnv())).json());
      expect(seedsCalled('graphhopper')).toEqual(range(9, 17));
      expect(second.candidates.map((c) => c.seed)).toEqual(range(9, 17));
      h.calls.length = 0;
      await post(topUp, ghEnv());
      expect(h.calls).toHaveLength(0);
    });

    it('does not generate extra loops above 45 minutes or when ORS is the only router', async () => {
      await post({ ...body, count: undefined, targetMeters: 3_300 }, ghEnv());
      expect(h.callsOf('graphhopper')).toHaveLength(8);
      h.calls.length = 0;
      await post({ ...body, count: undefined, targetMeters: 2_000 });
      expect(h.callsOf('ors')).toHaveLength(8);
      expect(h.callsOf('graphhopper')).toHaveLength(0);
    });

    it('stays inside the free plan\u2019s 50 subrequests, fetches and cache operations together', async () => {
      const operations: string[] = [];
      const cache = h.cache;
      for (const name of ['match', 'put'] as const) {
        const original = cache[name].bind(cache) as (...args: unknown[]) => Promise<unknown>;
        vi.spyOn(cache, name).mockImplementation(((...args: unknown[]) => {
          operations.push(name);
          return original(...args);
        }) as never);
      }
      // Every D1 round trip is a subrequest too: count them (a batch is one).
      let statements = 0;
      const db = new Proxy(workerEnv.DB, {
        get(target, prop) {
          if (prop === 'prepare') {
            return (sql: string) => {
              statements++;
              return target.prepare(sql);
            };
          }
          if (prop === 'batch') {
            return (stmts: D1PreparedStatement[]) => {
              statements -= stmts.length - 1;
              return target.batch(stmts);
            };
          }
          const value = Reflect.get(target, prop) as unknown;
          return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
        },
      });
      await post(
        { start: LONDON, targetMeters: 1_080, installHash: HASH, requestId: REQ },
        ghEnv({ DB: db }),
      );
      // A cold request: 12 reads, 12 GraphHopper calls and 12 writes, and D1: the request id's
      // check, the IP counter (gated on the daily cap), the global and install counters (one
      // batch), the request id's record and the GraphHopper budget. No prune (the cron does it).
      expect(statements).toBe(5);
      const total = operations.length + h.calls.length + statements;
      expect(h.callsOf('graphhopper')).toHaveLength(12);
      expect(total).toBeLessThanOrEqual(50);
    });
  });

  describe('partial GraphHopper answers', () => {
    it('does not top up from ORS when GraphHopper returned at least 3 loops', async () => {
      h.mock({
        graphhopper: (call) =>
          seedOf(call) >= 3 ? new Response('no', { status: 500 }) : undefined,
      });
      const out = LoopsResponseSchema.parse(await (await post(ghBody, ghEnv())).json());
      expect(out.candidates.map((c) => c.seed)).toEqual([0, 1, 2]);
      expect(h.callsOf('ors')).toHaveLength(0);
    });

    it('tops up from ORS when GraphHopper returned fewer than 3', async () => {
      h.mock({
        graphhopper: (call) =>
          seedOf(call) >= 1 ? new Response('no', { status: 503 }) : undefined,
      });
      const res = await post({ ...ghBody, count: 6 }, ghEnv());
      const out = LoopsResponseSchema.parse(await res.json());
      // GraphHopper gave seed 0; ORS was asked for 4 of the other seeds (1..4).
      expect(h.callsOf('ors').map(seedOf).sort()).toEqual([1, 2, 3, 4]);
      expect(out.candidates.map((c) => c.seed)).toEqual([0, 1, 2, 3, 4]);
      const line = JSON.parse(h.logs.find((l) => l.includes('POST /loops'))!);
      expect(line).toMatchObject({ router: 'mixed', fallback: true });
      // Each router's answers sit under its own cache key.
      expect(await cachedCount('graphhopper', [0], 5000)).toBe(1);
      expect(await cachedCount('ors', [1, 2, 3, 4], 5000)).toBe(4);
    });

    it('does not top up when count is below 3 and GraphHopper met it', async () => {
      await post({ ...ghBody, count: 2 }, ghEnv());
      expect(h.callsOf('ors')).toHaveLength(0);
    });
  });

  describe('GraphHopper breaker', () => {
    it('trips when half of the calls or more fail with 5xx, so later requests skip it', async () => {
      h.mock({
        graphhopper: (call) => (seedOf(call) < 3 ? new Response('no', { status: 500 }) : undefined),
      });
      await post(ghBody, ghEnv()); // 3 of 6 failed: exactly 50%
      expect(breakerFor('graphhopper').isBusy()).toBe(true);
      h.calls.length = 0;
      h.mock();
      const res = await post({ ...ghBody, targetMeters: 4000 }, ghEnv());
      expect(res.status).toBe(200);
      expect(h.callsOf('graphhopper')).toHaveLength(0);
      expect(h.callsOf('ors')).toHaveLength(4);
    });

    it('does not trip when fewer than half of the calls fail', async () => {
      h.mock({
        graphhopper: (call) => (seedOf(call) < 2 ? new Response('no', { status: 500 }) : undefined),
      });
      await post(ghBody, ghEnv()); // 2 of 6
      expect(breakerFor('graphhopper').isBusy()).toBe(false);
    });

    it('trips on network errors and timeouts (status 0)', async () => {
      h.mock({
        graphhopper: () => {
          throw new TypeError('connect failed');
        },
      });
      await post(ghBody, ghEnv());
      expect(breakerFor('graphhopper').isBusy()).toBe(true);
    });

    it('never trips on 4xx, such as a start point outside the graph', async () => {
      h.mock({
        graphhopper: () =>
          Response.json(
            { message: 'Cannot find point 0: 51.46,-0.13', hints: [] },
            { status: 400 },
          ),
      });
      const res = await post(ghBody, ghEnv());
      // Every call failed with 400: ORS covers for it, and GraphHopper stays in service.
      expect(res.status).toBe(200);
      expect(h.callsOf('ors')).toHaveLength(4);
      expect(breakerFor('graphhopper').isBusy()).toBe(false);
      h.calls.length = 0;
      await post({ ...body, targetMeters: 5000 }, ghEnv());
      expect(h.callsOf('graphhopper')).toHaveLength(6);
    });

    it.each([401, 403])(
      'trips at once on a refused token (%i), for 5 minutes: later requests go straight to ORS',
      async (status) => {
        h.mock({ graphhopper: () => new Response('refused', { status }) });
        const first = await post(ghBody, ghEnv());
        expect(first.status).toBe(200); // ORS covered
        const now = Date.now();
        expect(breakerFor('graphhopper').isBusy(now)).toBe(true);
        // Longer than an outage's 30 s: a wrong token does not fix itself.
        expect(breakerFor('graphhopper').isBusy(now + GRAPHHOPPER_BREAKER_MS + 1000)).toBe(true);
        expect(breakerFor('graphhopper').isBusy(now + GRAPHHOPPER_AUTH_BREAKER_MS + 1000)).toBe(
          false,
        );
        h.calls.length = 0;
        const res = await post({ ...ghBody, targetMeters: 4000 }, ghEnv());
        expect(res.status).toBe(200);
        expect(h.callsOf('graphhopper')).toHaveLength(0);
        expect(h.callsOf('ors')).toHaveLength(4);
      },
    );

    it('counts a refused token towards the share even when mixed with answers', async () => {
      // One 401 in six: the token is refused, so the breaker opens anyway.
      h.mock({
        graphhopper: (call) =>
          seedOf(call) === 5 ? new Response('no', { status: 401 }) : undefined,
      });
      await post(ghBody, ghEnv());
      expect(breakerFor('graphhopper').isBusy()).toBe(true);
    });

    it('does not trip on a 429 either (a 4xx)', async () => {
      h.mock({ graphhopper: () => new Response('slow down', { status: 429 }) });
      await post(ghBody, ghEnv());
      expect(breakerFor('graphhopper').isBusy()).toBe(false);
    });
  });

  it('serves ORS-cached loops while GraphHopper is down, with no upstream calls', async () => {
    h.mock({ graphhopper: () => new Response('down', { status: 503 }) });
    await post(ghBody, ghEnv()); // fallback fills the ORS cache (4 seeds) and opens the GH breaker
    h.calls.length = 0;
    const again = LoopsResponseSchema.parse(
      await (await post({ ...ghBody, count: 4 }, ghEnv())).json(),
    );
    expect(h.calls).toHaveLength(0);
    expect(again.cached).toBe(true);
    expect(again.candidates).toHaveLength(4);
  });

  it('keys the cache by router: GraphHopper loops are not served as ORS loops', async () => {
    await post(ghBody, ghEnv());
    expect(await cachedCount('graphhopper', range(0, 5), 5000)).toBe(6);
    h.calls.length = 0;
    const out = LoopsResponseSchema.parse(await (await post(body, testEnv())).json());
    expect(out.cached).toBe(false);
    expect(h.callsOf('ors')).toHaveLength(6);
    // And the other way: the GraphHopper entries are still there.
    h.calls.length = 0;
    expect((await json<{ cached: boolean }>(await post(ghBody, ghEnv()))).cached).toBe(true);
    expect(h.calls).toHaveLength(0);
  });

  it('works with GraphHopper alone (no ORS key), and answers 502 when it fails', async () => {
    const e = ghEnv({ ORS_API_KEY: undefined });
    expect((await post(body, e)).status).toBe(200);
    h.mock({ graphhopper: () => new Response('boom', { status: 500 }) });
    const res = await post({ ...body, targetMeters: 5000 }, e);
    expect(res.status).toBe(502);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('upstream_error');
  });

  it('does not use the ORS daily budget for GraphHopper calls; with D1 down it still routes (M2)', async () => {
    await post(ghBody, ghEnv());
    expect(await rows('SELECT * FROM limit_counters WHERE key LIKE ?', 'ors%')).toHaveLength(0);
    expect(await rows('SELECT * FROM limit_counters WHERE key LIKE ?', 'graphhopper:%')).toEqual([
      expect.objectContaining({ count: h.callsOf('graphhopper').length }),
    ]);
    const broken = {
      prepare: () => {
        throw new Error('D1 down');
      },
    } as unknown as D1Database;
    expect((await post(ghBody, ghEnv({ DB: broken }))).status).toBe(200); // cached
    h.calls.length = 0;
    // Uncached: neither router can bill, so their budgets fail open and GraphHopper answers.
    expect((await post({ ...ghBody, targetMeters: 8000 }, ghEnv({ DB: broken }))).status).toBe(200);
    expect(h.callsOf('graphhopper').length).toBeGreaterThan(0);
    // A metered GraphHopper fails closed; ORS (no payment method) still answers, so no 503.
    h.calls.length = 0;
    const metered = ghEnv({ DB: broken, GRAPHHOPPER_METERED: 'true' });
    expect((await post({ ...ghBody, targetMeters: 9000 }, metered)).status).toBe(200);
    expect(h.callsOf('graphhopper')).toHaveLength(0);
    expect(h.callsOf('ors').length).toBeGreaterThan(0);
  });

  it('refuses a GRAPHHOPPER_URL that is not https (or localhost) and uses ORS', async () => {
    const res = await post(ghBody, ghEnv({ GRAPHHOPPER_URL: 'http://gh.example.com' }));
    expect(res.status).toBe(200);
    expect(h.callsOf('graphhopper')).toHaveLength(0);
    expect(h.callsOf('ors')).toHaveLength(6);
    expect(h.logs.some((l) => l.includes('graphhopper_url_refused'))).toBe(true);
    expect(h.logs.join('\n')).not.toContain('gh.example.com');
  });

  it('accepts a GRAPHHOPPER_URL on localhost over http', async () => {
    await post({ ...ghBody, count: 1 }, ghEnv({ GRAPHHOPPER_URL: 'http://127.0.0.1:8990' }));
    expect(h.callsOf('graphhopper')[0]!.url).toBe('http://127.0.0.1:8990/route');
  });
});

describe('GraphHopper tuning delta', () => {
  // GraphHopper reads a multiplier as a number or a numeric string ("2.2").
  type Rule = { if?: string; else_if?: string; multiply_by: number | string };
  const priority = (tuningDelta as { priority: Rule[] }).priority;
  const factor = (rule: Rule) => Number(rule.multiply_by);

  it('is the spike delta, and is exactly the tuned profile\u2019s last two rules', () => {
    expect(tuningDelta).toEqual(spikeDelta);
    const tuned = (tunedProfile as { priority: Rule[] }).priority;
    expect(tuned.slice(-priority.length)).toEqual(priority);
  });

  it('the service folder keeps the same models as the spike', () => {
    expect(serviceTuned).toEqual(tunedProfile);
    expect(serviceGreen).toEqual(spikeGreen);
  });

  it('only adjusts paths by water and housing estates', () => {
    expect(priority.map((r) => r.if)).toEqual([
      expect.stringContaining('in_water'),
      expect.stringContaining('in_residential'),
    ]);
  });

  it('uses positive numbers as multipliers; GraphHopper allows more than 1 (boosts)', () => {
    for (const rule of priority) {
      expect(['number', 'string']).toContain(typeof rule.multiply_by);
      expect(String(rule.multiply_by).trim()).not.toBe('');
      expect(Number.isFinite(factor(rule))).toBe(true);
      expect(factor(rule)).toBeGreaterThan(0);
    }
    // A boost for paths by water, a penalty for estates.
    expect(factor(priority[0]!)).toBeGreaterThan(1);
    expect(factor(priority[1]!)).toBeLessThan(1);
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
    ['missing installHash', { start: LONDON, targetMeters: 3000, count: 6 }],
    ['malformed installHash', { ...body, installHash: 'nope' }],
    [
      'too many excluded seeds',
      { ...body, excludeSeeds: Array.from({ length: 257 }, (_, i) => i) },
    ],
  ])('rejects %s with 400 invalid_request', async (_name, payload) => {
    const res = await post(payload);
    expect(res.status).toBe(400);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('invalid_request');
    expect(h.calls).toHaveLength(0);
  });

  describe('Great Britain only', () => {
    it.each([
      ['Paris', { lat: 48.8566, lng: 2.3522 }],
      ['New York', { lat: 40.7128, lng: -74.006 }],
      ['Madrid', { lat: 40.4168, lng: -3.7038 }],
      ['the Atlantic', { lat: 55, lng: -20 }],
      ['null island', { lat: 0, lng: 0 }],
    ])('rejects a start in %s with 400 and spends nothing', async (_name, start) => {
      const res = await post({ ...body, start });
      expect(res.status).toBe(400);
      const err = ApiErrorSchema.parse(await res.json());
      expect(err.error).toBe('invalid_request');
      expect(err.message).toContain('United Kingdom');
      expect(h.calls).toHaveLength(0);
      expect(await rows('SELECT * FROM limit_counters')).toHaveLength(0);
    });

    it.each([
      ['London', { lat: 51.4617, lng: -0.1385 }],
      ['Edinburgh', { lat: 55.9533, lng: -3.1883 }],
      ['Belfast', { lat: 54.5973, lng: -5.9301 }],
      ['Penzance', { lat: 50.1186, lng: -5.5371 }],
      ['Lerwick', { lat: 60.1546, lng: -1.1494 }],
      ['Lowestoft', { lat: 52.4814, lng: 1.7546 }],
    ])('serves a start in %s', async (_name, start) => {
      expect((await post({ ...body, start, count: 1 })).status).toBe(200);
    });

    it('checks the box before the rate limiters, so foreign requests cost no counters', async () => {
      const l = fakeLimiter();
      const res = await post(
        { ...body, start: { lat: 48.8, lng: 2.3 } },
        testEnv({ LOOPS_LIMITER: l.binding }),
      );
      expect(res.status).toBe(400);
      expect(l.keys).toHaveLength(0);
    });
  });

  it('accepts an installHash', async () => {
    expect((await post({ ...body, installHash: HASH })).status).toBe(200);
  });

  it.each(['text/plain', 'text/plain;charset=UTF-8', 'application/x-www-form-urlencoded', ''])(
    'rejects Content-Type %j with 415 before doing any work',
    async (contentType) => {
      const res = await post(JSON.stringify(body), testEnv(), {
        headers: { 'Content-Type': contentType },
      });
      expect(res.status).toBe(415);
      expect(ApiErrorSchema.parse(await res.json()).error).toBe('invalid_request');
      expect(h.calls).toHaveLength(0);
      expect(await cachedCount('ors', range(0, 5))).toBe(0);
      expect(await rows('SELECT * FROM limit_counters')).toHaveLength(0);
    },
  );

  it('accepts application/json with a charset parameter', async () => {
    const res = await post(body, testEnv(), {
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
    expect(res.status).toBe(200);
  });

  it('rejects a present but non-allowlisted Origin with 403 forbidden', async () => {
    const res = await post(body, testEnv(), { headers: { Origin: 'https://evil.example' } });
    expect(res.status).toBe(403);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('forbidden');
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    expect(h.calls).toHaveLength(0);
  });

  it('rejects the literal Origin "null" (sandboxed iframes, file://)', async () => {
    const res = await post(body, testEnv(), { headers: { Origin: 'null' } });
    expect(res.status).toBe(403);
  });

  it('allows requests with no Origin header (curl, the native app)', async () => {
    const res = await send(
      '/loops',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      testEnv(),
    );
    expect(res.status).toBe(200);
  });

  it('ignores empty entries in ALLOWED_ORIGINS', async () => {
    const res = await post(body, testEnv({ ALLOWED_ORIGINS: `,, ${ORIGIN} ,` }));
    expect(res.status).toBe(200);
    const bad = await post(body, testEnv({ ALLOWED_ORIGINS: ',' }), { headers: { Origin: '' } });
    expect(bad.status).toBe(403);
  });

  it('rejects an oversized body with 413', async () => {
    const res = await post({ ...body, excludeSeeds: [], padding: 'x'.repeat(3000) });
    expect(res.status).toBe(413);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('invalid_request');
    expect(h.calls).toHaveLength(0);
  });

  it('rejects an oversized body that declares its Content-Length', async () => {
    const big = JSON.stringify({ ...body, padding: 'x'.repeat(3000) });
    const res = await post(big, testEnv(), { headers: { 'Content-Length': String(big.length) } });
    expect(res.status).toBe(413);
  });
});

describe('POST /loops per-minute rate limit (Workers Rate Limiting binding)', () => {
  it('keys by cf-connecting-ip and installHash', async () => {
    const l = fakeLimiter();
    const e = testEnv({ LOOPS_LIMITER: l.binding });
    await post(body, e, { headers: { 'cf-connecting-ip': '203.0.113.9' } });
    await post({ ...body, installHash: HASH_B }, e, {
      headers: { 'cf-connecting-ip': '203.0.113.9' },
    });
    expect(l.keys).toEqual([
      'ip:203.0.113.9',
      `install:${HASH}`,
      'ip:203.0.113.9',
      `install:${HASH_B}`,
    ]);
  });

  it('returns 429 rate_limited with Retry-After and spends no upstream quota', async () => {
    // Warm the cache so we can prove a limited request is not served either.
    await post(body);
    h.calls.length = 0;
    const denied = fakeLimiter(() => true);
    const res = await post(body, testEnv({ LOOPS_LIMITER: denied.binding }));
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('60');
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('rate_limited');
    expect(h.calls).toHaveLength(0);
  });

  it('limits by install hash even when the IP differs', async () => {
    const l = fakeLimiter((key) => key.startsWith('install:'));
    const res = await post({ ...body, installHash: HASH }, testEnv({ LOOPS_LIMITER: l.binding }), {
      headers: { 'cf-connecting-ip': '198.51.100.7' },
    });
    expect(res.status).toBe(429);
  });

  it('fails open when the limiter errors', async () => {
    const e = testEnv({
      LOOPS_LIMITER: {
        limit: async () => {
          throw new Error('binding down');
        },
      } as RateLimit,
    });
    expect((await post(body, e)).status).toBe(200);
  });

  it('is enforced by the real local binding: the 10th request in a minute gets 429', async () => {
    const e = testEnv({ LOOPS_LIMITER: workerEnv.LOOPS_LIMITER });
    const headers = { 'cf-connecting-ip': '203.0.113.77' };
    const statuses: number[] = [];
    for (let i = 0; i < 10; i++) statuses.push((await post(body, e, { headers })).status);
    expect(statuses).toEqual([...Array<number>(9).fill(200), 429]);
  });
});

describe('POST /loops hourly limit per install hash (D1)', () => {
  it('allows 30 an hour per install hash, then 429 with Retry-After and no upstream calls', async () => {
    expect(LIMITS.loopsPerHourInstall).toBe(30);
    const payload = { ...body, count: 1, installHash: HASH };
    for (let i = 0; i < 30; i++) {
      expect((await post(payload)).status, `request ${i + 1}`).toBe(200);
    }
    h.calls.length = 0;
    const res = await post(payload);
    expect(res.status).toBe(429);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('rate_limited');
    const retryAfter = Number(res.headers.get('Retry-After'));
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(3600);
    expect(h.calls).toHaveLength(0);

    // Another install is unaffected.
    expect((await post({ ...payload, installHash: HASH_B })).status).toBe(200);
  });

  it('starts a new count the next hour', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-27T12:10:00Z'));
    const payload = { ...body, count: 1, installHash: HASH };
    for (let i = 0; i < 30; i++) await post(payload);
    expect((await post(payload)).status).toBe(429);
    vi.setSystemTime(new Date('2026-10-27T13:00:01Z'));
    expect((await post(payload)).status).toBe(200);
  });

  it('counts cache hits too (the limit is on requests, not on upstream calls)', async () => {
    const payload = { ...body, count: 1, installHash: HASH };
    await post(payload);
    for (let i = 0; i < 29; i++) await post(payload);
    expect((await post(payload)).status).toBe(429);
  });

  it('stores no raw install hash or IP address in the counters', async () => {
    await post({ ...body, count: 1, installHash: HASH }, testEnv(), {
      headers: { 'cf-connecting-ip': '203.0.113.9' },
    });
    const keys = (await rows<{ key: string }>('SELECT key FROM limit_counters')).map((r) => r.key);
    expect(keys.length).toBeGreaterThanOrEqual(2);
    for (const key of keys) {
      expect(key).not.toContain(HASH);
      expect(key).not.toContain('203.0.113.9');
    }
  });

  it('is not charged for requests that fail validation, the guards, or the per-minute limit', async () => {
    await post({ ...body, count: 0, installHash: HASH });
    await post({ ...body, installHash: HASH }, testEnv(), {
      headers: { Origin: 'https://evil.example' },
    });
    const denied = fakeLimiter(() => true);
    await post({ ...body, installHash: HASH }, testEnv({ LOOPS_LIMITER: denied.binding }));
    expect(await rows('SELECT * FROM limit_counters')).toHaveLength(0);
  });

  it('fails open when D1 is unavailable (a cached request is still served)', async () => {
    await post(body);
    const broken = {
      prepare: () => {
        throw new Error('D1 down');
      },
    } as unknown as D1Database;
    expect((await post(body, testEnv({ DB: broken }))).status).toBe(200);
    expect(h.logs.some((l) => l.includes('limits_unavailable'))).toBe(true);
  });

  it('skips the per-subject counters, and logs it, when LIMITS_SECRET is missing (a cached request is served)', async () => {
    await post(body);
    expect((await post(body, testEnv({ LIMITS_SECRET: undefined }))).status).toBe(200);
    expect(h.logs.some((l) => l.includes('missing_limits_secret'))).toBe(true);
  });
});

describe('POST /loops request ids: one load or shuffle is one rate-limit unit', () => {
  const ip = { 'cf-connecting-ip': '203.0.113.21' };
  const load = { ...body, count: 1, installHash: HASH };
  const loggedCharged = () =>
    h.logs
      .filter((l) => l.includes('POST /loops'))
      .map((l) => (JSON.parse(l) as { charged: boolean }).charged);
  const installCount = async () =>
    (
      await rows<{ count: number }>(
        "SELECT count FROM limit_counters WHERE key LIKE 'loops-install:%'",
      )
    )[0]?.count ?? 0;

  it('charges the first call only: a first call and two top-ups cost one unit', async () => {
    const l = fakeLimiter();
    const e = testEnv({ LOOPS_LIMITER: l.binding });
    for (let i = 0; i < LOOPS_CALLS_PER_REQUEST; i++) {
      const res = await post({ ...load, requestId: REQ, excludeSeeds: range(0, i - 1) }, e, {
        headers: ip,
      });
      expect(res.status).toBe(200);
    }
    // The per-minute limiter saw the first call only (by IP and install), the hourly counter is 1.
    expect(l.keys).toEqual(['ip:203.0.113.21', `install:${HASH}`]);
    expect(await installCount()).toBe(1);
    expect(loggedCharged()).toEqual([true, false, false]);
  });

  it('charges a call past the cap of 3 per id again, which then covers two more', async () => {
    const l = fakeLimiter();
    const e = testEnv({ LOOPS_LIMITER: l.binding });
    for (let i = 0; i < 6; i++) await post({ ...load, requestId: REQ }, e, { headers: ip });
    expect(loggedCharged()).toEqual([true, false, false, true, false, false]);
    expect(await installCount()).toBe(2);
  });

  it('charges every call without an id, and every new id', async () => {
    const e = testEnv({ LOOPS_LIMITER: fakeLimiter().binding });
    await post(load, e, { headers: ip });
    await post(load, e, { headers: ip });
    await post({ ...load, requestId: REQ }, e, { headers: ip });
    await post({ ...load, requestId: REQ_B }, e, { headers: ip });
    expect(loggedCharged()).toEqual([true, true, true, true]);
    expect(await installCount()).toBe(4);
  });

  it('cannot get round a refusal: a refused call earns no free follow-ups', async () => {
    const denied = fakeLimiter(() => true);
    const e = testEnv({ LOOPS_LIMITER: denied.binding });
    expect((await post({ ...load, requestId: REQ }, e, { headers: ip })).status).toBe(429);
    // The same id again is not a follow-up of anything: it is charged, and refused.
    expect((await post({ ...load, requestId: REQ }, e, { headers: ip })).status).toBe(429);
    expect(denied.keys.filter((k) => k.startsWith('ip:'))).toHaveLength(2);
    expect(await rows('SELECT * FROM limit_counters')).toHaveLength(0);
  });

  it('cannot get round the hourly limit: 30 loads of 3 calls, then the 31st load is refused', async () => {
    const e = testEnv();
    for (let n = 0; n < LIMITS.loopsPerHourInstall; n++) {
      for (let call = 0; call < LOOPS_CALLS_PER_REQUEST; call++) {
        const res = await post({ ...load, requestId: reqId(n) }, e, { headers: ip });
        expect(res.status, `load ${n + 1}, call ${call + 1}`).toBe(200);
      }
    }
    h.calls.length = 0;
    const res = await post({ ...load, requestId: reqId(999) }, e, { headers: ip });
    expect(res.status).toBe(429);
    // A used-up id is charged too, so it is refused as well.
    expect((await post({ ...load, requestId: reqId(0) }, e, { headers: ip })).status).toBe(429);
    expect(h.calls).toHaveLength(0);
  });

  it('scopes an id to its caller: the same id from another address or install is charged', async () => {
    const e = testEnv({ LOOPS_LIMITER: fakeLimiter().binding });
    await post({ ...load, requestId: REQ }, e, { headers: ip });
    await post({ ...load, requestId: REQ }, e, { headers: { 'cf-connecting-ip': '198.51.100.4' } });
    await post({ ...load, installHash: HASH_B, requestId: REQ }, e, { headers: ip });
    expect(loggedCharged()).toEqual([true, true, true]);
  });

  it('lets parallel follow-ups through only up to the cap', async () => {
    const e = testEnv({ LOOPS_LIMITER: fakeLimiter().binding });
    await post({ ...load, requestId: REQ }, e, { headers: ip });
    h.logs.length = 0;
    await Promise.all(range(1, 5).map(() => post({ ...load, requestId: REQ }, e, { headers: ip })));
    const charged = loggedCharged();
    expect(charged.filter((c) => !c)).toHaveLength(LOOPS_CALLS_PER_REQUEST - 1);
    expect(charged.filter((c) => c)).toHaveLength(3);
  });

  it('expires an id ten minutes after its charged call', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-28T12:00:00Z'));
    const e = testEnv({ LOOPS_LIMITER: fakeLimiter().binding });
    await post({ ...load, requestId: REQ }, e, { headers: ip });
    vi.setSystemTime(
      new Date(Date.parse('2026-10-28T12:00:00Z') + (REQUEST_ID_TTL_SECONDS - 5) * 1000),
    );
    await post({ ...load, requestId: REQ }, e, { headers: ip });
    vi.setSystemTime(
      new Date(Date.parse('2026-10-28T12:00:00Z') + (REQUEST_ID_TTL_SECONDS + 1) * 1000),
    );
    await post({ ...load, requestId: REQ }, e, { headers: ip });
    expect(loggedCharged()).toEqual([true, false, true]);
  });

  it('rejects a malformed request id with 400, before any counter', async () => {
    const l = fakeLimiter();
    const e = testEnv({ LOOPS_LIMITER: l.binding });
    for (const requestId of ['load-1', REQ.toUpperCase(), `${REQ}0`, 'x'.repeat(36), 7]) {
      const res = await post({ ...load, requestId }, e, { headers: ip });
      expect(res.status).toBe(400);
    }
    expect(l.keys).toHaveLength(0);
    expect(await rows('SELECT * FROM limit_counters')).toHaveLength(0);
  });

  it('stores only an HMAC of the id, address and install hash', async () => {
    await post({ ...load, requestId: REQ }, testEnv(), { headers: ip });
    const keys = (await rows<{ key: string }>('SELECT key FROM limit_counters')).map((r) => r.key);
    const idKeys = keys.filter((k) => k.startsWith('loops-req:'));
    expect(idKeys).toHaveLength(1);
    expect(idKeys[0]).toMatch(/^loops-req:[0-9a-f]{32}$/);
    for (const key of keys) {
      expect(key).not.toContain(REQ);
      expect(key).not.toContain(HASH);
      expect(key).not.toContain('203.0.113.21');
    }
  });

  it('charges follow-ups when D1 is down or LIMITS_SECRET is missing (errors fall on charging)', async () => {
    const broken = {
      prepare: () => {
        throw new Error('D1 down');
      },
    } as unknown as D1Database;
    for (const e of [testEnv({ DB: broken }), testEnv({ LIMITS_SECRET: undefined })]) {
      const l = fakeLimiter();
      const env = { ...e, LOOPS_LIMITER: l.binding };
      await post({ ...load, requestId: REQ }, env, { headers: ip });
      await post({ ...load, requestId: REQ }, env, { headers: ip });
      expect(l.keys.filter((k) => k.startsWith('ip:'))).toHaveLength(2);
    }
  });

  it('with the real local binding, 9 loads of 3 calls fit in a minute and the 10th load is refused', async () => {
    const e = testEnv({ LOOPS_LIMITER: workerEnv.LOOPS_LIMITER });
    const headers = { 'cf-connecting-ip': '203.0.113.78' };
    const statuses: number[] = [];
    for (let n = 0; n < 10; n++) {
      for (let call = 0; call < LOOPS_CALLS_PER_REQUEST; call++) {
        statuses.push(
          (
            await post({ ...body, installHash: 'd'.repeat(64), requestId: reqId(n) }, e, {
              headers,
            })
          ).status,
        );
      }
    }
    expect(statuses.slice(0, 27)).toEqual(Array<number>(27).fill(200));
    expect(statuses[27]).toBe(429);
  });
});

describe('POST /loops global daily ORS budget and per-IP share (D1)', () => {
  const budgetRow = () =>
    rows<{ key: string; count: number }>(
      "SELECT key, count FROM limit_counters WHERE key LIKE 'ors:%'",
    );
  const shareRows = () =>
    rows<{ key: string; count: number }>(
      "SELECT key, count FROM limit_counters WHERE key LIKE 'ors-ip:%'",
    );

  it('reserves one ORS call per missing seed', async () => {
    await post(body);
    const [row] = await budgetRow();
    expect(row!.count).toBe(6);
  });

  it('does not charge cache hits', async () => {
    await post(body);
    await post(body);
    expect((await budgetRow())[0]!.count).toBe(6);
  });

  it('stops calling ORS at the budget and answers 503 upstream_busy', async () => {
    const e = testEnv({ ORS_DAILY_BUDGET: '10' });
    expect((await post(body, e)).status).toBe(200); // 6 of 10
    h.calls.length = 0;
    const res = await post({ ...body, targetMeters: 5000 }, e); // needs 6 more
    expect(res.status).toBe(503);
    expect(res.headers.get('Retry-After')).toBe('60');
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('upstream_busy');
    expect(h.calls).toHaveLength(0);
    // A refused reservation does not move the counter.
    expect((await budgetRow())[0]!.count).toBe(6);
    const line = JSON.parse(h.logs.filter((l) => l.includes('POST /loops')).at(-1)!);
    expect(line).toMatchObject({ budgetExhausted: true, status: 503 });
    // A smaller request that still fits is served.
    expect((await post({ ...body, targetMeters: 5000, count: 4 }, e)).status).toBe(200);
    expect((await budgetRow())[0]!.count).toBe(10);
  });

  it('uses the default budget of 1,800 a day', async () => {
    expect(LIMITS.orsDailyBudget).toBe(1800);
    // Pre-load the counter with 1,795 calls: 6 more would pass the limit.
    const day = Math.floor(Date.now() / 1000 / 86_400);
    await workerEnv.DB.prepare(
      'INSERT INTO limit_counters (key, count, expires_at) VALUES (?, 1795, ?)',
    )
      .bind(`ors:${day}`, (day + 2) * 86_400)
      .run();
    expect((await post(body)).status).toBe(503);
    expect((await post({ ...body, count: 5, targetMeters: 5000 })).status).toBe(200);
    expect((await budgetRow())[0]!.count).toBe(1800);
    expect((await post({ ...body, count: 1, targetMeters: 7000 })).status).toBe(503);
  });

  it('serves cached candidates when the budget is spent, instead of failing', async () => {
    const e = testEnv({ ORS_DAILY_BUDGET: '3' });
    await post({ ...body, count: 3 }, e);
    h.calls.length = 0;
    const res = await post(body, e); // seeds 3..5 are missing and no budget is left
    expect(res.status).toBe(200);
    expect(LoopsResponseSchema.parse(await res.json()).candidates.map((c) => c.seed)).toEqual([
      0, 1, 2,
    ]);
    expect(h.calls).toHaveLength(0);
  });

  it('counts per UTC day: the next day starts fresh', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-27T23:59:00Z'));
    const e = testEnv({ ORS_DAILY_BUDGET: '6' });
    expect((await post(body, e)).status).toBe(200);
    expect((await post({ ...body, targetMeters: 5000 }, e)).status).toBe(503);
    vi.setSystemTime(new Date('2026-10-28T00:00:30Z'));
    expect((await post({ ...body, targetMeters: 5000 }, e)).status).toBe(200);
  });

  it('applies to the fallback: GraphHopper down and the budget spent gives 503', async () => {
    h.mock({ graphhopper: () => new Response('down', { status: 503 }) });
    const e = ghEnv({ ORS_DAILY_BUDGET: '0' });
    const res = await post(body, e);
    expect(res.status).toBe(503);
    expect(h.callsOf('ors')).toHaveLength(0);
  });

  describe('per-IP daily share', () => {
    it('defaults to 100 a day and is charged with the global budget', async () => {
      expect(LIMITS.orsDailyIpShare).toBe(100);
      await post(body, testEnv(), { headers: { 'cf-connecting-ip': '203.0.113.9' } });
      expect((await shareRows())[0]!.count).toBe(6);
      expect((await budgetRow())[0]!.count).toBe(6);
    });

    it('stops one address at its share with 429 rate_limited, leaving the global budget alone', async () => {
      const e = testEnv({ ORS_DAILY_IP_SHARE: '8' });
      const headers = { 'cf-connecting-ip': '203.0.113.9' };
      expect((await post(body, e, { headers })).status).toBe(200); // 6 of 8
      h.calls.length = 0;
      const res = await post({ ...body, targetMeters: 5000 }, e, { headers }); // needs 6 more
      expect(res.status).toBe(429);
      expect(ApiErrorSchema.parse(await res.json()).error).toBe('rate_limited');
      expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0);
      expect(h.calls).toHaveLength(0);
      expect((await budgetRow())[0]!.count).toBe(6);
      // Another address still has its whole share.
      const other = await post({ ...body, targetMeters: 5000 }, e, {
        headers: { 'cf-connecting-ip': '198.51.100.4' },
      });
      expect(other.status).toBe(200);
    });

    it('cannot be got round by rotating install hashes', async () => {
      const e = testEnv({ ORS_DAILY_IP_SHARE: '6' });
      const headers = { 'cf-connecting-ip': '203.0.113.9' };
      expect((await post({ ...body, installHash: HASH }, e, { headers })).status).toBe(200);
      const second = await post({ ...body, targetMeters: 5000, installHash: HASH_B }, e, {
        headers,
      });
      expect(second.status).toBe(429);
    });

    it('is not charged for GraphHopper answers', async () => {
      await post(ghBody, ghEnv(), { headers: { 'cf-connecting-ip': '203.0.113.9' } });
      expect(await shareRows()).toHaveLength(0);
    });

    it('does not hold a raw address', async () => {
      await post(body, testEnv(), { headers: { 'cf-connecting-ip': '203.0.113.9' } });
      const keys = (await shareRows()).map((r) => r.key);
      expect(keys).toHaveLength(1);
      expect(keys[0]).not.toContain('203.0.113.9');
    });
  });

  describe('fails open when its counter cannot be read (M2: the key has no payment method)', () => {
    const broken = {
      prepare: () => {
        throw new Error('D1 down');
      },
    } as unknown as D1Database;

    it('still routes when D1 errors (a D1 write outage must not stop loops for the day)', async () => {
      const res = await post(body, testEnv({ DB: broken }));
      expect(res.status).toBe(200);
      expect(h.callsOf('ors').length).toBeGreaterThan(0);
      const all = h.logs.join('\n');
      expect(all).toContain('limits_unavailable');
      for (const needle of COORD_NEEDLES) expect(all).not.toContain(needle);
    });

    it('still routes without a database', async () => {
      expect((await post(body, testEnv({ DB: undefined }))).status).toBe(200);
      expect(h.callsOf('ors').length).toBeGreaterThan(0);
    });

    it('still routes without LIMITS_SECRET, and says why in the log', async () => {
      const res = await post(body, testEnv({ LIMITS_SECRET: undefined }));
      expect(res.status).toBe(200);
      expect(h.logs.some((l) => l.includes('missing_limits_secret'))).toBe(true);
    });

    it('answers "busy" once the per-isolate cap is spent, without calling ORS', async () => {
      const e = testEnv({ DB: broken });
      for (let i = 0; i * 6 < FAIL_OPEN_PER_MINUTE.ors - 5; i++) {
        const start = { lat: LONDON.lat + 0.02 * (i + 1), lng: LONDON.lng };
        expect((await post({ ...body, start }, e)).status).toBe(200);
      }
      h.calls.length = 0;
      const res = await post({ ...body, targetMeters: 9000 }, e);
      expect(res.status).toBe(503);
      expect(h.callsOf('ors')).toHaveLength(0);
    });

    it('still serves cached loops', async () => {
      await post(body);
      h.calls.length = 0;
      const res = await post(body, testEnv({ DB: broken }));
      expect(res.status).toBe(200);
      expect(h.calls).toHaveLength(0);
    });
  });
});

describe('POST /loops upstream failures and circuit breaker', () => {
  it('maps upstream 429 to 503 upstream_busy', async () => {
    h.mock({ ors: () => Response.json(rateLimitedBody, { status: 429 }) });
    const res = await post(body);
    expect(res.status).toBe(503);
    expect(res.headers.get('Retry-After')).toBe('60');
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('upstream_busy');
    expect(await cachedCount('ors', range(0, 5))).toBe(0);
  });

  it('opens the breaker: later requests get 503 with no ORS calls until 60 s pass', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-27T12:00:00Z'));
    h.mock({ ors: () => Response.json(rateLimitedBody, { status: 429 }) });
    expect((await post(body)).status).toBe(503);
    const callsAfterTrip = h.calls.length;
    h.calls.length = 0;

    h.mock();
    vi.setSystemTime(new Date('2026-10-27T12:00:30Z'));
    const during = await post(body);
    expect(during.status).toBe(503);
    expect(ApiErrorSchema.parse(await during.json()).error).toBe('upstream_busy');
    expect(h.calls).toHaveLength(0);
    expect(callsAfterTrip).toBeGreaterThan(0);

    vi.setSystemTime(new Date('2026-10-27T12:01:01Z'));
    expect((await post(body)).status).toBe(200);
    expect(h.callsOf('ors')).toHaveLength(6);
  });

  it('treats 403 (ORS daily quota) like 429', async () => {
    expect(BUSY_STATUSES).toEqual([429, 403]);
    h.mock({
      ors: () =>
        Response.json({ error: { code: 4004, message: 'Quota exceeded' } }, { status: 403 }),
    });
    expect((await post(body)).status).toBe(503);
    h.calls.length = 0;
    h.mock();
    expect((await post({ ...body, targetMeters: 5000 })).status).toBe(503);
    expect(h.calls).toHaveLength(0);
  });

  it('cancels in-flight sibling requests once one returns 429', async () => {
    h.mock({
      ors: (call) => {
        if (seedOf(call) === 0) return Response.json(rateLimitedBody, { status: 429 });
        return new Promise<Response>((resolve, reject) => {
          const timer = setTimeout(() => resolve(Response.json(loopBySeed[seedOf(call)])), 100);
          call.signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      },
    });
    const started = Date.now();
    const res = await post(body);
    expect(res.status).toBe(503);
    expect(Date.now() - started).toBeLessThan(90);
    const siblings = h.callsOf('ors').filter((c) => seedOf(c) !== 0);
    expect(siblings).toHaveLength(5);
    expect(siblings.every((c) => c.signal?.aborted)).toBe(true);
  });

  it('while the breaker is open, serves cached candidates instead of failing', async () => {
    await post({ ...body, count: 3 }); // seeds 0..2 cached
    h.mock({ ors: () => Response.json(rateLimitedBody, { status: 429 }) });
    // Seeds 3..5 are missing: they hit 429 and open the breaker, cached ones are returned.
    const partial = await post(body);
    expect(partial.status).toBe(200);
    expect(LoopsResponseSchema.parse(await partial.json()).candidates).toHaveLength(3);

    h.calls.length = 0;
    const open = await post(body);
    expect(open.status).toBe(200);
    expect(h.calls).toHaveLength(0);
    const out = LoopsResponseSchema.parse(await open.json());
    expect(out.candidates.map((c) => c.seed)).toEqual([0, 1, 2]);
    expect(out.cached).toBe(false);
  });

  it('a 429 on a few seeds does not discard the successful ones', async () => {
    h.mock({
      ors: (call) =>
        seedOf(call) === 5 ? Response.json(rateLimitedBody, { status: 429 }) : undefined,
    });
    const res = await post(body);
    expect(res.status).toBe(200);
    const out = LoopsResponseSchema.parse(await res.json());
    expect(out.candidates.length).toBeGreaterThan(0);
    expect(await cachedCount('ors', range(0, 5))).toBe(out.candidates.length);
  });

  it('maps other upstream failures to 502 upstream_error and does not trip the breaker', async () => {
    h.mock({ ors: () => new Response('boom', { status: 500 }) });
    const res = await post(body);
    expect(res.status).toBe(502);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('upstream_error');
    h.calls.length = 0;
    h.mock();
    expect((await post(body)).status).toBe(200);
  });

  it('maps network errors to 502 upstream_error', async () => {
    h.mock({
      ors: () => {
        throw new TypeError('network down');
      },
    });
    expect((await post(body)).status).toBe(502);
  });

  it('maps all-empty results to 502 upstream_error', async () => {
    h.mock({ ors: () => Response.json(emptyRoute) });
    expect((await post(body)).status).toBe(502);
  });
});

describe('error handling', () => {
  it('returns a generic 500 internal when no router is configured, and logs the cause', async () => {
    const res = await post(body, testEnv({ ORS_API_KEY: undefined }));
    expect(res.status).toBe(500);
    expect(ApiErrorSchema.parse(await res.json())).toEqual({
      error: 'internal',
      message: 'Something went wrong.',
    });
    expect(h.calls).toHaveLength(0);
    expect(h.logs.some((l) => l.includes('no_router_configured'))).toBe(true);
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
    const all = h.logs.join('\n');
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

  it('calibrates from the bucketed length', async () => {
    await post({ ...body, targetMeters: 720, count: 1 });
    expect(h.callsOf('ors')[0]!.body.options.round_trip.length).toBe(orsRequestLength(700));
  });
});

describe('POST /loops secrets and privacy', () => {
  it('never puts the ORS key or the GraphHopper token in responses (success or failure)', async () => {
    const ok = await (await post(body)).text();
    h.mock({
      ors: () => new Response(`upstream echoed ${SECRET}`, { status: 500 }),
      graphhopper: () => new Response(`upstream echoed ${GH_TOKEN}`, { status: 500 }),
    });
    const bad = await (await post({ ...body, targetMeters: 5000 }, ghEnv())).text();
    const noKey = await (await post(body, testEnv({ ORS_API_KEY: undefined }))).text();
    for (const text of [ok, bad, noKey]) {
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain(GH_TOKEN);
    }
  });

  it('never logs the keys, the install hash, the request id or any coordinates, on any path', async () => {
    await post({ ...body, installHash: HASH, requestId: REQ }); // misses
    await post({ ...body, installHash: HASH, requestId: REQ }); // hit, a free follow-up
    await post(ghBody, ghEnv()); // GraphHopper
    h.mock({
      ors: () => new Response(`echo ${SECRET} 51.461734`, { status: 500 }),
      graphhopper: () => new Response(`echo ${GH_TOKEN} 51.461734`, { status: 500 }),
    });
    await post({ ...body, targetMeters: 5000 }, ghEnv()); // both upstreams fail
    await post({ start: { lat: 51.461734, lng: 999 }, targetMeters: 3000 }); // invalid
    await post(body, testEnv({ ORS_API_KEY: undefined })); // not configured
    await post(body, testEnv(), { headers: { Origin: 'https://evil.example' } }); // 403
    await post(body, testEnv(), { headers: { 'Content-Type': 'text/plain' } }); // 415

    expect(h.logs.length).toBeGreaterThan(0);
    const all = h.logs.join('\n');
    expect(all).not.toContain(SECRET);
    expect(all).not.toContain(GH_TOKEN);
    expect(all).not.toContain(HASH);
    expect(all).not.toContain(REQ);
    for (const needle of [...COORD_NEEDLES, '999']) {
      expect(all, `logs contain ${needle}`).not.toContain(needle);
    }
  });

  it('logs only bucket, counts, pool, charged, router, fallback, budget flag, upstream statuses, latency and status', async () => {
    h.mock({
      ors: (call) => (seedOf(call) === 1 ? new Response('boom', { status: 500 }) : undefined),
    });
    await post({ ...body, excludeSeeds: [7] });
    const line = JSON.parse(h.logs.find((l) => l.includes('POST /loops'))!) as Record<
      string,
      unknown
    >;
    expect(Object.keys(line).sort()).toEqual(
      [
        'bucket',
        'budgetExhausted',
        'cacheBypass',
        'cached',
        'candidates',
        'charged',
        'count',
        'fallback',
        'latencyMs',
        'pool',
        'route',
        'router',
        'status',
        'upstreamStatuses',
      ].sort(),
    );
    expect(line.cacheBypass).toBe(true);
    expect(line.candidates).toBe(5);
    expect(line.router).toBe('ors');
    expect([...(line.upstreamStatuses as number[])].sort()).toEqual([200, 200, 200, 200, 200, 500]);
  });

  it('logs which router served a request that came from the cache', async () => {
    await post(ghBody, ghEnv());
    h.logs.length = 0;
    await post(ghBody, ghEnv());
    const line = JSON.parse(h.logs.find((l) => l.includes('POST /loops'))!);
    expect(line).toMatchObject({ router: 'cache', cached: true, fallback: false });
  });
});

describe('CORS on /loops', () => {
  it('answers the preflight for an allowed origin', async () => {
    const res = await send(
      '/loops',
      {
        method: 'OPTIONS',
        headers: {
          Origin: ORIGIN,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'content-type',
        },
      },
      testEnv(),
    );
    expect(res.status).toBeLessThan(300);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(res.headers.get('access-control-allow-methods')).toContain('POST');
  });

  it('adds CORS headers to responses for allowed origins', async () => {
    const ok = await post(body);
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    // And a GET route gets them too.
    expect((await get('/health')).headers.get('access-control-allow-origin')).toBe(ORIGIN);
  });
});
