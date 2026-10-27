import { describe, expect, it, vi } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';
import { ApiErrorSchema, ParkScoresResponseSchema } from '@offlead/core';
import { LIMITS } from '../src/limits';
import { MAX_PARK_SCORES } from '../src/reports';
import {
  COORD_NEEDLES,
  HASH,
  HASH_B,
  ORIGIN,
  fakeLimiter,
  get,
  postJson,
  rows,
  send,
  testEnv,
  useHarness,
} from './helpers';

const h = useHarness();

const report = (overrides: Record<string, unknown> = {}) => ({
  parkId: 'park-clapham-common',
  answer: 'yes',
  installHash: HASH,
  ...overrides,
});
const post = (payload: unknown, e = testEnv(), init: RequestInit = {}) =>
  postJson('/reports', payload, e, init);
const scores = (query: string, e = testEnv()) => get(`/park-scores?bbox=${query}`, e);
const BBOX = '-0.2,51.4,-0.1,51.5';
const totals = (parkId = 'park-clapham-common') =>
  rows<{ yes: number; no: number; unsure: number }>(
    'SELECT "yes", "no", unsure FROM park_scores WHERE park_id = ?',
    parkId,
  );

describe('POST /reports', () => {
  it('stores the report and the park totals, and returns the totals with 201', async () => {
    const res = await post(report());
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ parkId: 'park-clapham-common', yes: 1, no: 0, unsure: 0 });

    const [stored] = await rows<Record<string, unknown>>('SELECT * FROM offlead_reports');
    expect(stored).toMatchObject({
      park_id: 'park-clapham-common',
      answer: 'yes',
      install_hash: HASH,
    });
    expect(stored!.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(stored!.created_at).toBeTypeOf('number');
    expect(await totals()).toEqual([{ yes: 1, no: 0, unsure: 0 }]);
  });

  it('aggregates answers from different installs into the park score', async () => {
    const hashes = ['1', '2', '3', '4', '5'].map((c) => c.repeat(64));
    const answers = ['yes', 'yes', 'no', 'unsure', 'yes'];
    for (const [i, answer] of answers.entries()) {
      expect((await post(report({ answer, installHash: hashes[i] }))).status).toBe(201);
    }
    expect(await totals()).toEqual([{ yes: 3, no: 1, unsure: 1 }]);
    const out = ParkScoresResponseSchema.parse(await (await scores(BBOX)).json());
    expect(out.scores).toEqual([{ parkId: 'park-clapham-common', yes: 3, no: 1, unsure: 1 }]);
  });

  it('rejects a second report for the same park from the same install on the same day with 409', async () => {
    expect((await post(report())).status).toBe(201);
    const dup = await post(report({ answer: 'no' }));
    expect(dup.status).toBe(409);
    expect(ApiErrorSchema.parse(await dup.json()).error).toBe('conflict');
    // The duplicate changed nothing: one report, one yes.
    expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(1);
    expect(await totals()).toEqual([{ yes: 1, no: 0, unsure: 0 }]);
  });

  it('allows the same install to report on another park, and another install on the same park', async () => {
    await post(report());
    expect((await post(report({ parkId: 'park-tooting-common' }))).status).toBe(201);
    expect((await post(report({ installHash: HASH_B, answer: 'no' }))).status).toBe(201);
    expect(await totals()).toEqual([{ yes: 1, no: 1, unsure: 0 }]);
  });

  it('allows the same install to report on the same park again the next UTC day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-27T23:59:00Z'));
    expect((await post(report())).status).toBe(201);
    expect((await post(report())).status).toBe(409);
    vi.setSystemTime(new Date('2026-10-28T00:01:00Z'));
    expect((await post(report({ answer: 'no' }))).status).toBe(201);
    expect(await totals()).toEqual([{ yes: 1, no: 1, unsure: 0 }]);
    const days = await rows<{ day: string }>('SELECT day FROM offlead_reports ORDER BY id');
    expect(days.map((d) => d.day)).toEqual(['2026-10-27', '2026-10-28']);
  });

  it('allows 20 reports a day per install hash, then 429 with Retry-After', async () => {
    expect(LIMITS.reportsPerDay).toBe(20);
    for (let i = 0; i < 20; i++) {
      expect((await post(report({ parkId: `park-${i}` }))).status, `report ${i + 1}`).toBe(201);
    }
    const res = await post(report({ parkId: 'park-21' }));
    expect(res.status).toBe(429);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('rate_limited');
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(20);
    expect(await totals('park-21')).toHaveLength(0);
  });

  it('allows 20 reports a day per IP too, even when the install hash changes each time', async () => {
    const ip = { 'cf-connecting-ip': '203.0.113.20' };
    for (let i = 0; i < 20; i++) {
      const installHash = i.toString(16).padStart(2, '0').repeat(32);
      expect((await post(report({ installHash }), testEnv(), { headers: ip })).status).toBe(201);
    }
    const res = await post(report({ installHash: 'ff'.repeat(32) }), testEnv(), { headers: ip });
    expect(res.status).toBe(429);
    // Another address is not affected.
    expect(
      (
        await post(report({ installHash: 'ee'.repeat(32) }), testEnv(), {
          headers: { 'cf-connecting-ip': '203.0.113.21' },
        })
      ).status,
    ).toBe(201);
  });

  it('keeps the limit counters free of raw hashes and IP addresses', async () => {
    await post(report(), testEnv(), { headers: { 'cf-connecting-ip': '203.0.113.20' } });
    const keys = (await rows<{ key: string }>('SELECT key FROM limit_counters')).map((r) => r.key);
    expect(keys).toHaveLength(2);
    for (const key of keys) {
      expect(key).not.toContain(HASH);
      expect(key).not.toContain('203.0.113.20');
    }
  });

  it('429s on the per-minute binding (by IP and install hash)', async () => {
    const l = fakeLimiter((key) => key.startsWith('install:'));
    const res = await post(report(), testEnv({ API_LIMITER: l.binding }), {
      headers: { 'cf-connecting-ip': '203.0.113.5' },
    });
    expect(res.status).toBe(429);
    expect(l.keys).toEqual(['ip:203.0.113.5', `install:${HASH}`]);
    expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(0);
  });

  it.each([
    ['not JSON', 'nope{'],
    ['missing parkId', { answer: 'yes', installHash: HASH }],
    ['empty parkId', report({ parkId: '' })],
    ['parkId over 64 characters', report({ parkId: 'p'.repeat(65) })],
    ['unknown answer', report({ answer: 'maybe' })],
    ['missing installHash', { parkId: 'p', answer: 'yes' }],
    ['malformed installHash', report({ installHash: 'abc' })],
    ['uppercase installHash', report({ installHash: 'A'.repeat(64) })],
    ['center out of range', report({ center: { lat: 99, lng: 0 } })],
  ])('rejects %s with 400 invalid_request and stores nothing', async (_name, payload) => {
    const res = await post(payload);
    expect(res.status).toBe(400);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('invalid_request');
    expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(0);
    expect(await rows('SELECT * FROM limit_counters')).toHaveLength(0);
  });

  it('is safe against SQL in the park id (parameters only)', async () => {
    const evil = "x'); DROP TABLE offlead_reports; --";
    expect((await post(report({ parkId: evil }))).status).toBe(201);
    expect(await rows('SELECT park_id FROM offlead_reports')).toEqual([{ park_id: evil }]);
  });

  it('stores the park centroid rounded to ~100 m, and keeps the first one', async () => {
    await post(report({ center: { lat: 51.46173, lng: -0.13853 } }));
    await post(report({ installHash: HASH_B, center: { lat: 52.0, lng: 1.0 } }));
    expect(await rows('SELECT lat, lng FROM park_scores')).toEqual([{ lat: 51.462, lng: -0.139 }]);
  });

  it.each(['text/plain', 'text/plain;charset=UTF-8', 'application/x-www-form-urlencoded', ''])(
    'rejects Content-Type %j with 415 before any work',
    async (contentType) => {
      const res = await post(JSON.stringify(report()), testEnv(), {
        headers: { 'Content-Type': contentType },
      });
      expect(res.status).toBe(415);
      expect(ApiErrorSchema.parse(await res.json()).error).toBe('invalid_request');
      expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(0);
      expect(await rows('SELECT * FROM limit_counters')).toHaveLength(0);
    },
  );

  it('rejects a foreign Origin with 403 and stores nothing; allows no Origin', async () => {
    const bad = await post(report(), testEnv(), { headers: { Origin: 'https://evil.example' } });
    expect(bad.status).toBe(403);
    expect(ApiErrorSchema.parse(await bad.json()).error).toBe('forbidden');
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
    expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(0);
    const none = await send(
      '/reports',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(report()),
      },
      testEnv(),
    );
    expect(none.status).toBe(201);
  });

  it('rejects an oversized body with 413', async () => {
    const res = await post({ ...report(), padding: 'x'.repeat(2000) });
    expect(res.status).toBe(413);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('invalid_request');
  });

  it('answers the CORS preflight and tags responses for allowed origins', async () => {
    const pre = await send(
      '/reports',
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
    expect((await post(report())).headers.get('access-control-allow-origin')).toBe(ORIGIN);
  });

  it('answers a generic 500 without a database, and for a database error', async () => {
    const res = await post(report(), testEnv({ DB: undefined }));
    expect(res.status).toBe(500);
    expect(ApiErrorSchema.parse(await res.json())).toEqual({
      error: 'internal',
      message: 'Something went wrong.',
    });
    expect(h.logs.some((l) => l.includes('missing_db'))).toBe(true);

    // A D1 that fails the batch with something other than a duplicate.
    const real = workerEnv.DB;
    const flaky = new Proxy(real, {
      get(target, prop) {
        if (prop === 'batch') {
          return async () => {
            throw new Error('D1_ERROR: disk on fire 51.4617');
          };
        }
        const value = Reflect.get(target, prop, target) as unknown;
        return typeof value === 'function'
          ? (value as (...a: unknown[]) => unknown).bind(target)
          : value;
      },
    });
    const failed = await post(report({ parkId: 'other' }), testEnv({ DB: flaky }));
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain('fire');
    const all = h.logs.join('\n');
    expect(all).toContain('Error');
    expect(all).not.toContain('fire');
  });

  it('logs only status and latency: no park id, install hash or coordinates', async () => {
    await post(report({ center: { lat: 51.461734, lng: -0.138529 } }));
    await post(report()); // 409
    await post(report({ answer: 'x' })); // 400
    const all = h.logs.join('\n');
    expect(h.logs.length).toBeGreaterThan(0);
    expect(all).not.toContain(HASH);
    expect(all).not.toContain('clapham');
    for (const needle of COORD_NEEDLES) expect(all).not.toContain(needle);
    const line = JSON.parse(h.logs.find((l) => l.includes('POST /reports'))!);
    expect(Object.keys(line).sort()).toEqual(['latencyMs', 'route', 'status']);
  });
});

describe('GET /park-scores', () => {
  const seed = async (
    rowsToInsert: [string, number, number, number, number | null, number | null][],
  ) => {
    await workerEnv.DB.batch(
      rowsToInsert.map(([id, yes, no, unsure, lat, lng]) =>
        workerEnv.DB.prepare(
          'INSERT INTO park_scores (park_id, "yes", "no", unsure, updated_at, lat, lng) VALUES (?, ?, ?, ?, 0, ?, ?)',
        ).bind(id, yes, no, unsure, lat, lng),
      ),
    );
  };

  it('returns an empty list when nothing is reported', async () => {
    const res = await scores(BBOX);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ scores: [] });
  });

  it('returns the counts for parks in the box, most-reported first, and leaves out parks elsewhere', async () => {
    await seed([
      ['inside-a', 1, 0, 0, 51.46, -0.14],
      ['inside-b', 4, 2, 1, 51.45, -0.15],
      ['edge', 0, 1, 0, 51.4, -0.2],
      ['outside-north', 9, 9, 9, 53.4, -2.2],
      ['outside-west', 9, 9, 9, 51.46, -1.5],
    ]);
    const res = await scores(BBOX);
    const out = ParkScoresResponseSchema.parse(await res.json());
    expect(out.scores).toEqual([
      { parkId: 'inside-b', yes: 4, no: 2, unsure: 1 },
      // Equal totals: by park id.
      { parkId: 'edge', yes: 0, no: 1, unsure: 0 },
      { parkId: 'inside-a', yes: 1, no: 0, unsure: 0 },
    ]);
  });

  it('includes parks whose centroid is not known yet (older clients), so none is hidden', async () => {
    await seed([['no-centre', 3, 0, 0, null, null]]);
    expect((await (await scores(BBOX)).json()) as unknown).toEqual({
      scores: [{ parkId: 'no-centre', yes: 3, no: 0, unsure: 0 }],
    });
  });

  it('returns counts only: no install hashes, no timestamps, no positions', async () => {
    await post(report({ center: { lat: 51.46, lng: -0.14 } }));
    const text = await (await scores(BBOX)).text();
    expect(text).not.toContain(HASH);
    expect(text).not.toContain('51.46');
    expect(Object.keys(JSON.parse(text).scores[0]).sort()).toEqual([
      'no',
      'parkId',
      'unsure',
      'yes',
    ]);
  });

  it(`caps the answer at ${MAX_PARK_SCORES} parks`, async () => {
    await seed(
      Array.from(
        { length: MAX_PARK_SCORES + 10 },
        (_, i): [string, number, number, number, number, number] => [
          `p${String(i).padStart(4, '0')}`,
          1,
          0,
          0,
          51.45,
          -0.15,
        ],
      ),
    );
    const out = ParkScoresResponseSchema.parse(await (await scores(BBOX)).json());
    expect(out.scores).toHaveLength(MAX_PARK_SCORES);
  });

  it('allows a short public cache', async () => {
    expect((await scores(BBOX)).headers.get('Cache-Control')).toBe('public, max-age=300');
  });

  it.each([
    ['missing', ''],
    ['three numbers', '-0.2,51.4,-0.1'],
    ['five numbers', '-0.2,51.4,-0.1,51.5,1'],
    ['not numbers', 'a,b,c,d'],
    ['empty parts', ',,,'],
    ['min above max', '-0.1,51.4,-0.2,51.5'],
    ['min equal to max', '-0.1,51.4,-0.1,51.5'],
    ['latitude out of range', '-0.2,51.4,-0.1,95'],
    ['longitude out of range', '-190,51.4,-0.1,51.5'],
    ['wider than 1 degree', '-1.2,51.4,-0.1,51.5'],
    ['taller than 1 degree', '-0.2,50.4,-0.1,51.5'],
  ])('rejects bbox %s with 400 invalid_request', async (_name, bbox) => {
    const res = await scores(bbox);
    expect(res.status).toBe(400);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('invalid_request');
  });

  it('answers 429 on the per-minute binding', async () => {
    const l = fakeLimiter(() => true);
    const res = await scores(BBOX, testEnv({ API_LIMITER: l.binding }));
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('60');
  });

  it('rejects a foreign Origin with 403, allows no Origin, and sets CORS for allowed ones', async () => {
    expect(
      (await get(`/park-scores?bbox=${BBOX}`, testEnv(), { Origin: 'https://evil.example' }))
        .status,
    ).toBe(403);
    expect((await send(`/park-scores?bbox=${BBOX}`, {}, testEnv())).status).toBe(200);
    expect((await scores(BBOX)).headers.get('access-control-allow-origin')).toBe(ORIGIN);
  });

  it('answers a generic 500 without a database', async () => {
    const res = await scores(BBOX, testEnv({ DB: undefined }));
    expect(res.status).toBe(500);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('internal');
  });

  it('does not log the bbox', async () => {
    await scores('-0.139,51.461,-0.138,51.462');
    const all = h.logs.join('\n');
    expect(all).not.toContain('51.46');
    expect(all).not.toContain('0.139');
    const line = JSON.parse(h.logs.find((l) => l.includes('GET /park-scores'))!);
    expect(Object.keys(line).sort()).toEqual(['latencyMs', 'route', 'scores', 'status']);
  });
});
