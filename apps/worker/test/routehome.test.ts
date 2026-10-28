import { describe, expect, it, vi } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';
import { ApiErrorSchema, RouteHomeResponseSchema } from '@offlead/core';
import { breakerFor } from '../src/breaker';
import { ROUTE_HOME_WORST_ROWS, ipShare } from '../src/limits';
import { haversineMeters } from '../src/routehome';
import {
  emptyRoute,
  graphHopperEmpty,
  graphHopperLoop,
  loopBySeed,
  rateLimitedBody,
} from './fixtures';
import {
  COORD_NEEDLES,
  GH_TOKEN,
  GH_URL,
  ORIGIN,
  SECRET,
  fakeLimiter,
  ghEnv,
  json,
  postJson,
  rows,
  send,
  testEnv,
  useHarness,
} from './helpers';

const h = useHarness();

const FROM = { lat: 51.461734, lng: -0.138529 };
const TO = { lat: 51.470912, lng: -0.151377 };
const body = { from: FROM, to: TO };
const post = (payload: unknown, e = testEnv(), init: RequestInit = {}) =>
  postJson('/route-home', payload, e, init);

const orsRoute = () => ({ ors: () => Response.json(loopBySeed[0]) });
const ghRoute = () => ({ graphhopper: () => Response.json(graphHopperLoop(0)) });

describe('POST /route-home', () => {
  it('walks via GraphHopper first, with plain directions (no custom model, no round trip)', async () => {
    h.mock({ ...ghRoute(), ...orsRoute() });
    const res = await post(body, ghEnv());
    expect(res.status).toBe(200);
    const out = RouteHomeResponseSchema.parse(await res.json());
    expect(out.distanceMeters).toBe(2900);
    expect(out.durationSeconds).toBe(2088);
    expect(out.coordinates.length).toBeGreaterThan(2);
    expect(h.callsOf('ors')).toHaveLength(0);

    const [call] = h.callsOf('graphhopper');
    expect(call!.url).toBe(`${GH_URL}/route`);
    expect(call!.headers.get('Authorization')).toBe(`Bearer ${GH_TOKEN}`);
    expect(call!.body).toMatchObject({
      profile: 'foot',
      points: [
        [FROM.lng, FROM.lat],
        [TO.lng, TO.lat],
      ],
      points_encoded: false,
      instructions: false,
    });
    expect(call!.body).not.toHaveProperty('algorithm');
    expect(call!.body).not.toHaveProperty('custom_model');
    const line = JSON.parse(h.logs.find((l) => l.includes('POST /route-home'))!);
    expect(line).toMatchObject({ router: 'graphhopper', fallback: false, status: 200 });
  });

  it('uses ORS when GraphHopper is not configured', async () => {
    h.mock(orsRoute());
    const res = await post(body);
    expect(res.status).toBe(200);
    RouteHomeResponseSchema.parse(await res.json());
    const [call] = h.callsOf('ors');
    expect(call!.headers.get('Authorization')).toBe(SECRET);
    expect(call!.body.coordinates).toEqual([
      [FROM.lng, FROM.lat],
      [TO.lng, TO.lat],
    ]);
    expect(call!.body.options).toBeUndefined(); // directions, not a round trip
  });

  it.each([
    ['an error', () => new Response('boom', { status: 500 })],
    ['an empty path', () => Response.json(graphHopperEmpty)],
    [
      'a network failure',
      () => {
        throw new TypeError('connect failed');
      },
    ],
  ])('falls back to ORS when GraphHopper gives %s', async (_name, graphhopper) => {
    h.mock({ graphhopper, ...orsRoute() });
    const res = await post(body, ghEnv());
    expect(res.status).toBe(200);
    expect(h.callsOf('graphhopper')).toHaveLength(1);
    expect(h.callsOf('ors')).toHaveLength(1);
    const line = JSON.parse(h.logs.find((l) => l.includes('POST /route-home'))!);
    expect(line).toMatchObject({ router: 'ors', fallback: true, status: 200 });
  });

  it('answers 502 upstream_error when every router fails or finds nothing', async () => {
    h.mock({
      graphhopper: () => new Response('boom', { status: 500 }),
      ors: () => Response.json(emptyRoute),
    });
    const res = await post(body, ghEnv());
    expect(res.status).toBe(502);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('upstream_error');
  });

  it.each([401, 403])(
    'a refused GraphHopper token (%i) opens its breaker: the next walk home goes straight to ORS',
    async (status) => {
      h.mock({ graphhopper: () => new Response('refused', { status }), ...orsRoute() });
      expect((await post(body, ghEnv())).status).toBe(200);
      expect(breakerFor('graphhopper').isBusy()).toBe(true);
      h.calls.length = 0;
      expect((await post(body, ghEnv())).status).toBe(200);
      expect(h.callsOf('graphhopper')).toHaveLength(0);
      expect(h.callsOf('ors')).toHaveLength(1);
    },
  );

  it('a GraphHopper 400 (a point outside the graph) does not open its breaker', async () => {
    h.mock({ graphhopper: () => new Response('bad point', { status: 400 }), ...orsRoute() });
    expect((await post(body, ghEnv())).status).toBe(200);
    expect(breakerFor('graphhopper').isBusy()).toBe(false);
  });

  it('answers 503 upstream_busy on ORS 429, and opens the ORS breaker', async () => {
    h.mock({ ors: () => Response.json(rateLimitedBody, { status: 429 }) });
    const res = await post(body);
    expect(res.status).toBe(503);
    expect(res.headers.get('Retry-After')).toBe('60');
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('upstream_busy');
    expect(breakerFor('ors').isBusy()).toBe(true);
    h.calls.length = 0;
    expect((await post(body)).status).toBe(503);
    expect(h.calls).toHaveLength(0);
  });

  it('counts an ORS fallback in the daily ORS budget, but not a GraphHopper answer', async () => {
    h.mock({ ...ghRoute(), ...orsRoute() });
    await post(body, ghEnv());
    expect(await rows('SELECT * FROM limit_counters WHERE key LIKE ?', 'ors:%')).toHaveLength(0);
    h.mock({ graphhopper: () => new Response('boom', { status: 500 }), ...orsRoute() });
    await post(body, ghEnv());
    const [row] = await rows<{ count: number }>(
      'SELECT count FROM limit_counters WHERE key LIKE ?',
      'ors:%',
    );
    expect(row!.count).toBe(1);
  });

  it('answers 503 and makes no ORS call once the daily ORS budget is spent', async () => {
    h.mock(orsRoute());
    const e = testEnv({ ORS_DAILY_BUDGET: '1' });
    expect((await post(body, e)).status).toBe(200);
    h.calls.length = 0;
    const res = await post(body, e);
    expect(res.status).toBe(503);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('upstream_busy');
    expect(h.calls).toHaveLength(0);
    const line = JSON.parse(h.logs.filter((l) => l.includes('POST /route-home')).at(-1)!);
    expect(line.budgetExhausted).toBe(true);
  });

  it('answers a generic 500 when no router is configured', async () => {
    const res = await post(body, testEnv({ ORS_API_KEY: undefined }));
    expect(res.status).toBe(500);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('internal');
    expect(h.logs.some((l) => l.includes('no_router_configured'))).toBe(true);
  });
});

describe('POST /route-home validation and guards', () => {
  it.each([
    ['not JSON', 'nope{'],
    ['missing to', { from: FROM }],
    ['missing from', { to: TO }],
    ['latitude out of range', { from: { lat: 91, lng: 0 }, to: TO }],
    ['longitude out of range', { from: FROM, to: { lat: 51, lng: 181 } }],
    ['non-numeric', { from: { lat: '51.4', lng: '-0.1' }, to: TO }],
    ['too far apart', { from: FROM, to: { lat: 52.5, lng: -0.1 } }],
  ])('rejects %s with 400 invalid_request and no upstream call', async (_name, payload) => {
    const res = await post(payload);
    expect(res.status).toBe(400);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('invalid_request');
    expect(h.calls).toHaveLength(0);
  });

  it('accepts the same point for both ends and a walk of about 49 km', async () => {
    h.mock(orsRoute());
    expect((await post({ from: FROM, to: FROM })).status).toBe(200);
    expect(haversineMeters(FROM, { lat: FROM.lat + 0.44, lng: FROM.lng })).toBeLessThan(50_000);
    expect((await post({ from: FROM, to: { lat: FROM.lat + 0.44, lng: FROM.lng } })).status).toBe(
      200,
    );
  });

  it('computes great-circle distance', () => {
    expect(haversineMeters({ lat: 51.5, lng: 0 }, { lat: 51.5, lng: 0 })).toBe(0);
    // One degree of latitude is about 111.2 km.
    expect(haversineMeters({ lat: 51, lng: 0 }, { lat: 52, lng: 0 })).toBeGreaterThan(111_000);
    expect(haversineMeters({ lat: 51, lng: 0 }, { lat: 52, lng: 0 })).toBeLessThan(111_500);
  });

  it.each(['text/plain', 'text/plain;charset=UTF-8', 'application/x-www-form-urlencoded', ''])(
    'rejects Content-Type %j with 415 before any work',
    async (contentType) => {
      const res = await post(JSON.stringify(body), testEnv(), {
        headers: { 'Content-Type': contentType },
      });
      expect(res.status).toBe(415);
      expect(ApiErrorSchema.parse(await res.json()).error).toBe('invalid_request');
      expect(h.calls).toHaveLength(0);
      expect(await rows('SELECT * FROM limit_counters')).toHaveLength(0);
    },
  );

  it('rejects a foreign Origin with 403, allows no Origin', async () => {
    h.mock(orsRoute());
    const bad = await post(body, testEnv(), { headers: { Origin: 'https://evil.example' } });
    expect(bad.status).toBe(403);
    expect(ApiErrorSchema.parse(await bad.json()).error).toBe('forbidden');
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
    expect(h.calls).toHaveLength(0);
    const none = await send(
      '/route-home',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      testEnv(),
    );
    expect(none.status).toBe(200);
  });

  it('rejects an oversized body with 413', async () => {
    const res = await post({ ...body, padding: 'x'.repeat(2000) });
    expect(res.status).toBe(413);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('invalid_request');
  });

  it('answers the CORS preflight and tags responses for allowed origins', async () => {
    h.mock(orsRoute());
    const pre = await send(
      '/route-home',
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
    expect(pre.status).toBeLessThan(300);
    expect(pre.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect((await post(body)).headers.get('access-control-allow-origin')).toBe(ORIGIN);
  });
});

describe('POST /route-home rate limits', () => {
  it('429s on the per-minute binding without calling upstream', async () => {
    const l = fakeLimiter(() => true);
    const res = await post(body, testEnv({ API_LIMITER: l.binding }), {
      headers: { 'cf-connecting-ip': '203.0.113.5' },
    });
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('60');
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('rate_limited');
    expect(l.keys).toEqual(['ip:203.0.113.5']);
    expect(h.calls).toHaveLength(0);
  });

  it('429s on the real local binding after 20 requests a minute', async () => {
    h.mock(orsRoute());
    const e = testEnv({ API_LIMITER: workerEnv.API_LIMITER });
    const headers = { 'cf-connecting-ip': '203.0.113.99' };
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) statuses.push((await post(body, e, { headers })).status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(20);
    expect(statuses[20]).toBe(429);
  });

  it('429s once one IP has used its daily share of the route-home cap (D1, review M1)', async () => {
    const calls = Math.floor(ipShare(testEnv(), 'route-home') / ROUTE_HOME_WORST_ROWS);
    expect(calls).toBe(25);
    h.mock(orsRoute());
    for (let i = 0; i < calls; i++) {
      // Budget raised so only the address's share can stop this.
      expect(
        (await post(body, testEnv({ ORS_DAILY_BUDGET: '1000' }))).status,
        `request ${i + 1}`,
      ).toBe(200);
    }
    h.calls.length = 0;
    const res = await post(body, testEnv({ ORS_DAILY_BUDGET: '1000' }));
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(h.calls).toHaveLength(0);
  });
});

describe('POST /route-home privacy', () => {
  it('never logs coordinates or keys, on any path, and never echoes them in errors', async () => {
    h.mock({ ...ghRoute(), ...orsRoute() });
    await post(body, ghEnv()); // GraphHopper
    h.mock({
      graphhopper: () => new Response(`echo ${GH_TOKEN} 51.461734`, { status: 500 }),
      ors: () => new Response(`echo ${SECRET} 51.461734`, { status: 500 }),
    });
    const failed = await post(body, ghEnv()); // both fail
    await post({ from: FROM, to: { lat: 52.5, lng: -0.1 } }); // too far
    await post({ from: FROM }); // invalid
    await post(body, testEnv({ ORS_API_KEY: undefined })); // not configured
    const all = h.logs.join('\n');
    expect(h.logs.length).toBeGreaterThan(0);
    for (const needle of [...COORD_NEEDLES, '0.1513', '51.4709', SECRET, GH_TOKEN]) {
      expect(all, `logs contain ${needle}`).not.toContain(needle);
    }
    const text = await failed.text();
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('51.46');
    const line = JSON.parse(h.logs.find((l) => l.includes('POST /route-home'))!);
    expect(Object.keys(line).sort()).toEqual(
      [
        'budgetExhausted',
        'fallback',
        'latencyMs',
        'route',
        'router',
        'status',
        'upstreamStatuses',
      ].sort(),
    );
  });

  it('keeps coordinates out of logs and error bodies on the rate-limited, busy and invalid paths', async () => {
    const bodies: string[] = [];
    // Per-minute limit.
    bodies.push(
      await (await post(body, testEnv({ API_LIMITER: fakeLimiter(() => true).binding }))).text(),
    );
    // Upstream busy (ORS 429 opens the breaker, then the next call short-circuits).
    h.mock({ ors: () => Response.json(rateLimitedBody, { status: 429 }) });
    breakerFor('ors').reset();
    bodies.push(await (await post(body)).text());
    bodies.push(await (await post(body)).text());
    breakerFor('ors').reset();
    // Invalid values are named by field, never echoed back.
    bodies.push(await (await post({ from: { lat: 91.123456, lng: -0.138529 }, to: TO })).text());
    bodies.push(await (await post({ from: { lat: '51.461734', lng: -0.138529 }, to: TO })).text());
    // Outside Great Britain.
    bodies.push(await (await post({ from: { lat: 48.858844, lng: 2.294351 }, to: TO })).text());
    const all = [...h.logs, ...bodies].join('\n');
    expect(h.logs.length).toBeGreaterThan(0);
    for (const needle of [...COORD_NEEDLES, '91.1234', '48.8588', '2.2943', '51.4617']) {
      expect(all, `output contains ${needle}`).not.toContain(needle);
    }
  });

  it('returns the route as geometry only', async () => {
    h.mock(orsRoute());
    const out = await json<Record<string, unknown>>(await post(body));
    expect(Object.keys(out).sort()).toEqual(['coordinates', 'distanceMeters', 'durationSeconds']);
  });
});

describe('POST /route-home: Great Britain only, and the ORS limits', () => {
  it.each([
    ['from in Paris', { from: { lat: 48.8566, lng: 2.3522 }, to: TO }],
    ['to in New York', { from: FROM, to: { lat: 40.7128, lng: -74.006 } }],
    ['both in Madrid', { from: { lat: 40.4168, lng: -3.7038 }, to: { lat: 40.42, lng: -3.7 } }],
  ])('rejects %s with 400 and spends nothing', async (_name, payload) => {
    const res = await post(payload);
    expect(res.status).toBe(400);
    const err = ApiErrorSchema.parse(await res.json());
    expect(err.error).toBe('invalid_request');
    expect(err.message).toContain('United Kingdom');
    expect(h.calls).toHaveLength(0);
    expect(await rows('SELECT * FROM limit_counters')).toHaveLength(0);
  });

  it('answers 429 once an address has used its daily ORS share, and still routes when the counters are down', async () => {
    h.mock(orsRoute());
    const e = testEnv({ ORS_DAILY_IP_SHARE: '2' });
    const headers = { 'cf-connecting-ip': '203.0.113.9' };
    expect((await post(body, e, { headers })).status).toBe(200);
    expect((await post(body, e, { headers })).status).toBe(200);
    h.calls.length = 0;
    const res = await post(body, e, { headers });
    expect(res.status).toBe(429);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('rate_limited');
    expect(h.calls).toHaveLength(0);
    // A GraphHopper answer needs no share.
    h.mock({ ...ghRoute(), ...orsRoute() });
    expect((await post(body, ghEnv({ ORS_DAILY_IP_SHARE: '0' }), { headers })).status).toBe(200);

    // The budget fails open (M2): ORS cannot bill, so a D1 outage must not stop the way home.
    const broken = {
      prepare: () => {
        throw new Error('D1 down');
      },
    } as unknown as D1Database;
    h.calls.length = 0;
    h.mock(orsRoute());
    const down = await post(body, testEnv({ DB: broken }));
    expect(down.status).toBe(200);
    expect(h.callsOf('ors')).toHaveLength(1);
  });

  it('gives GraphHopper about 3 s of an 8 s deadline, and ORS the rest', async () => {
    const timeouts: number[] = [];
    const real = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
      timeouts.push(ms);
      return real(ms);
    });
    h.mock({ graphhopper: () => new Response('no', { status: 503 }), ...orsRoute() });
    await post(body, ghEnv());
    expect(timeouts[0]).toBe(3000);
    expect(timeouts[1]).toBeGreaterThan(7_000);
    expect(timeouts[1]).toBeLessThanOrEqual(8_000);
  });

  it('refuses a GRAPHHOPPER_URL that is not https (or localhost)', async () => {
    h.mock(orsRoute());
    const res = await post(body, ghEnv({ GRAPHHOPPER_URL: 'http://gh.example.com' }));
    expect(res.status).toBe(200);
    expect(h.callsOf('graphhopper')).toHaveLength(0);
  });
});
