import { describe, expect, it, vi } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';
import {
  ApiErrorSchema,
  ParkIdSchema,
  ParkScoresResponseSchema,
  ReportResponseSchema,
} from '@offlead/core';
import { hmacHex } from '../src/hmac';
import { LIMITS } from '../src/limits';
import { MAX_PARK_SCORES, PARK_SCORES_SQL } from '../src/reports';
import {
  COORD_NEEDLES,
  HASH,
  HASH_B,
  ORIGIN,
  PARK,
  PARK2,
  REPORTS_SECRET,
  fakeLimiter,
  get,
  postJson,
  rows,
  send,
  testEnv,
  useHarness,
} from './helpers';

const h = useHarness();

/** An OS Greenspace park from the fixture (an `os:` id). */
const OS_PARK = 'os:49E9C6F4-BD09-A491-E063-8CCAA00A0EF3';

const report = (overrides: Record<string, unknown> = {}) => ({
  parkId: PARK,
  answer: 'yes',
  installHash: HASH,
  ...overrides,
});

/** Each install posts from its own address unless a test says otherwise. */
const ipOf = (installHash: unknown) =>
  `198.51.100.${parseInt(String(installHash).slice(0, 2), 16) % 250}`;

const post = (payload: unknown, e = testEnv(), init: RequestInit = {}) => {
  const installHash = (payload as { installHash?: unknown } | null)?.installHash;
  return postJson('/reports', payload, e, {
    ...init,
    headers: { 'cf-connecting-ip': ipOf(installHash), ...init.headers },
  });
};
const scores = (query: string, e = testEnv()) => get(`/park-scores?bbox=${query}`, e);
const BBOX = '-0.2,51.4,-0.1,51.5';
const totals = (parkId = PARK) =>
  rows<{ yes: number; no: number; unsure: number }>(
    'SELECT "yes", "no", unsure FROM park_scores WHERE park_id = ?',
    parkId,
  );
const today = () => new Date().toISOString().slice(0, 10);

describe('the parks table (from the pipeline exporter)', () => {
  it('holds London parks with pipeline ids, valid positions and names', async () => {
    const parks = await rows<{ park_id: string; lat: number; lng: number; name: string | null }>(
      'SELECT * FROM parks',
    );
    expect(parks.length).toBeGreaterThan(200);
    for (const p of parks) {
      expect(ParkIdSchema.safeParse(p.park_id).success, p.park_id).toBe(true);
      expect(p.lat).toBeGreaterThan(51.4);
      expect(p.lat).toBeLessThan(51.5);
      expect(p.lng).toBeGreaterThan(-0.2);
      expect(p.lng).toBeLessThan(-0.1);
    }
    expect(parks.find((p) => p.park_id === PARK)?.name).toBe('Clapham Common');
    expect(parks.some((p) => p.park_id.startsWith('os:'))).toBe(true);
  });
});

describe('POST /reports', () => {
  it('stores the report and the park totals, and returns the totals with 201', async () => {
    const res = await post(report());
    expect(res.status).toBe(201);
    const out = ReportResponseSchema.parse(await res.json());
    expect(out).toEqual({ parkId: PARK, yes: 1, no: 0, unsure: 0 });
    expect(await totals()).toEqual([{ yes: 1, no: 0, unsure: 0 }]);
    expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(1);
  });

  it('stores the report as park, answer and day only: nothing to link it to anyone (PRIV-02)', async () => {
    await post(report(), testEnv(), { headers: { 'cf-connecting-ip': '203.0.113.7' } });
    const [stored] = await rows<Record<string, unknown>>('SELECT * FROM offlead_reports');
    expect(Object.keys(stored!).sort()).toEqual(['answer', 'created_at', 'day', 'id', 'park_id']);
    expect(stored).toMatchObject({ park_id: PARK, answer: 'yes', day: today() });
    // Timestamps are rounded to the day: 00:00 UTC.
    expect(stored!.created_at).toBe(Date.parse(`${today()}T00:00:00Z`));
  });

  it('keeps the duplicate guard apart, as HMACs of the install hash and IP for the day, and no raw values', async () => {
    await post(report(), testEnv(), { headers: { 'cf-connecting-ip': '203.0.113.7' } });
    const [guard] = await rows<Record<string, unknown>>('SELECT * FROM report_guards');
    expect(Object.keys(guard!).sort()).toEqual(['day', 'install_hmac', 'ip_hmac', 'park_id']);
    expect(guard).toMatchObject({ park_id: PARK, day: today() });
    expect(guard!.install_hmac).toBe(await hmacHex(REPORTS_SECRET, `install:${HASH}:${today()}`));
    expect(guard!.ip_hmac).toBe(await hmacHex(REPORTS_SECRET, `ip:203.0.113.7:${today()}`, 32));
    expect(guard!.install_hmac).toMatch(/^[a-f0-9]{64}$/);
    expect(guard!.ip_hmac).toMatch(/^[a-f0-9]{32}$/);
    // Nothing in any table holds the raw hash or address.
    const everything = JSON.stringify([
      ...(await rows('SELECT * FROM offlead_reports')),
      ...(await rows('SELECT * FROM report_guards')),
      ...(await rows('SELECT * FROM park_scores')),
      ...(await rows('SELECT * FROM limit_counters')),
    ]);
    expect(everything).not.toContain(HASH);
    expect(everything).not.toContain('203.0.113.7');
  });

  it('keys the guard HMACs on REPORTS_SECRET and on the day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-27T12:00:00Z'));
    await post(report());
    vi.setSystemTime(new Date('2026-10-28T12:00:00Z'));
    await post(report());
    await post(report({ installHash: HASH_B }), testEnv({ REPORTS_SECRET: 'another-secret' }));
    const stored = await rows<{ install_hmac: string; day: string }>(
      'SELECT install_hmac, day FROM report_guards ORDER BY day, install_hmac',
    );
    expect(stored).toHaveLength(3);
    // The same install on two days: nothing to join them on.
    const [first, ...today28] = stored;
    expect(first!.day).toBe('2026-10-27');
    expect(today28.map((g) => g.install_hmac)).not.toContain(first!.install_hmac);
    expect(today28.map((g) => g.install_hmac)).toContain(
      await hmacHex('another-secret', `install:${HASH_B}:2026-10-28`),
    );
  });

  it('copies the park position into its totals with the first report, for GET /park-scores', async () => {
    await post(report());
    await post(report({ installHash: HASH_B }));
    const [park] = await rows<{ lat: number; lng: number }>(
      'SELECT lat, lng FROM parks WHERE park_id = ?',
      PARK,
    );
    expect(await rows('SELECT lat, lng FROM park_scores WHERE park_id = ?', PARK)).toEqual([park]);
  });

  it('fixes a totals row with no position, or an old one, with the next report (review S6)', async () => {
    const [park] = await rows<{ lat: number; lng: number }>(
      'SELECT lat, lng FROM parks WHERE park_id = ?',
      PARK,
    );
    // A row left NULL by migration 0006 (the park was not loaded then): invisible to the box.
    await workerEnv.DB.prepare(
      'INSERT INTO park_scores (park_id, "yes", "no", unsure, updated_at) VALUES (?, 5, 0, 0, 0)',
    )
      .bind(PARK)
      .run();
    expect((await (await scores(BBOX)).json()) as unknown).toEqual({ scores: [] });
    expect((await post(report())).status).toBe(201);
    expect(await rows('SELECT lat, lng FROM park_scores WHERE park_id = ?', PARK)).toEqual([park]);
    const out = ParkScoresResponseSchema.parse(await (await scores(BBOX)).json());
    expect(out.scores).toEqual([{ parkId: PARK, yes: 6, no: 0, unsure: 0 }]);
    // The weekly pipeline moves the park: the next report moves its totals too.
    await workerEnv.DB.prepare('UPDATE parks SET lat = lat + 0.001 WHERE park_id = ?')
      .bind(PARK)
      .run();
    expect((await post(report({ installHash: HASH_B }))).status).toBe(201);
    const [moved] = await rows<{ lat: number }>(
      'SELECT lat FROM park_scores WHERE park_id = ?',
      PARK,
    );
    expect(moved!.lat).toBeCloseTo(park!.lat + 0.001, 9);
  });

  it('aggregates answers from different installs into the park score', async () => {
    const hashes = ['1', '2', '3', '4', '5'].map((c) => c.repeat(64));
    const answers = ['yes', 'yes', 'no', 'unsure', 'yes'];
    for (const [i, answer] of answers.entries()) {
      expect((await post(report({ answer, installHash: hashes[i] }))).status).toBe(201);
    }
    expect(await totals()).toEqual([{ yes: 3, no: 1, unsure: 1 }]);
    const out = ParkScoresResponseSchema.parse(await (await scores(BBOX)).json());
    expect(out.scores).toEqual([{ parkId: PARK, yes: 3, no: 1, unsure: 1 }]);
  });

  it('accepts a report for an OS Greenspace park', async () => {
    expect((await post(report({ parkId: OS_PARK }))).status).toBe(201);
    expect(await totals(OS_PARK)).toEqual([{ yes: 1, no: 0, unsure: 0 }]);
  });

  describe('only parks from the pipeline', () => {
    it.each(['osm:w999999999', 'osm:r1', 'os:NOT-A-REAL-SITE'])(
      'answers 404 not_found for the well-formed but unknown park %s, and stores nothing',
      async (parkId) => {
        const res = await post(report({ parkId }));
        expect(res.status).toBe(404);
        expect(ApiErrorSchema.parse(await res.json()).error).toBe('not_found');
        expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(0);
        expect(await rows('SELECT * FROM park_scores')).toHaveLength(0);
      },
    );

    it('does not accept a position from the client: a sent `center` is ignored and never stored', async () => {
      const res = await post({ ...report(), center: { lat: 51.461734, lng: -0.138529 } });
      expect(res.status).toBe(201);
      const stored = JSON.stringify([
        ...(await rows('SELECT * FROM offlead_reports')),
        ...(await rows('SELECT * FROM park_scores')),
      ]);
      for (const needle of COORD_NEEDLES) expect(stored).not.toContain(needle);
    });

    it('does not let a report create a park', async () => {
      const before = await rows('SELECT * FROM parks');
      await post(report({ parkId: 'osm:w999999999' }));
      expect(await rows('SELECT * FROM parks')).toHaveLength(before.length);
    });
  });

  describe('one report per park per day', () => {
    it('409 for a second report for the same park from the same install on the same day', async () => {
      expect((await post(report())).status).toBe(201);
      const dup = await post(report({ answer: 'no' }));
      expect(dup.status).toBe(409);
      expect(ApiErrorSchema.parse(await dup.json()).error).toBe('conflict');
      // The duplicate changed nothing: one report, one guard, one yes.
      expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(1);
      expect(await rows('SELECT * FROM report_guards')).toHaveLength(1);
      expect(await totals()).toEqual([{ yes: 1, no: 0, unsure: 0 }]);
    });

    it('409 for ballot stuffing: fresh install hashes from the same IP on the same park', async () => {
      const ip = { 'cf-connecting-ip': '203.0.113.20' };
      expect((await post(report({ installHash: HASH }), testEnv(), { headers: ip })).status).toBe(
        201,
      );
      for (const c of ['c', 'd', 'e']) {
        const res = await post(report({ installHash: c.repeat(64) }), testEnv(), { headers: ip });
        expect(res.status).toBe(409);
      }
      expect(await totals()).toEqual([{ yes: 1, no: 0, unsure: 0 }]);
      // The same address may report on another park, and another address on this one.
      expect(
        (
          await post(report({ parkId: PARK2, installHash: 'c'.repeat(64) }), testEnv(), {
            headers: ip,
          })
        ).status,
      ).toBe(201);
      expect(
        (
          await post(report({ installHash: 'f'.repeat(64) }), testEnv(), {
            headers: { 'cf-connecting-ip': '203.0.113.21' },
          })
        ).status,
      ).toBe(201);
    });

    it('allows the same install to report on another park, and another install on the same park', async () => {
      await post(report());
      expect((await post(report({ parkId: PARK2 }))).status).toBe(201);
      expect((await post(report({ installHash: HASH_B, answer: 'no' }))).status).toBe(201);
      expect(await totals()).toEqual([{ yes: 1, no: 1, unsure: 0 }]);
    });

    it('allows the same install and address to report on the same park the next UTC day', async () => {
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
  });

  describe('limits', () => {
    const parkIds = async (n: number) =>
      (
        await rows<{ park_id: string }>('SELECT park_id FROM parks ORDER BY park_id LIMIT ?', n)
      ).map((r) => r.park_id);

    it('allows 20 reports a day per install hash, then 429 with Retry-After', async () => {
      expect(LIMITS.reportsPerDay).toBe(20);
      const ids = await parkIds(21);
      for (const [i, parkId] of ids.slice(0, 20).entries()) {
        // Its own address each time, so only the install limit can stop it.
        const res = await post(report({ parkId }), testEnv(), {
          headers: { 'cf-connecting-ip': `192.0.2.${i + 1}` },
        });
        expect(res.status, `report ${i + 1}`).toBe(201);
      }
      const res = await post(report({ parkId: ids[20] }), testEnv(), {
        headers: { 'cf-connecting-ip': '192.0.2.99' },
      });
      expect(res.status).toBe(429);
      expect(ApiErrorSchema.parse(await res.json()).error).toBe('rate_limited');
      expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0);
      expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(20);
      expect(await totals(ids[20])).toHaveLength(0);
    });

    it('allows 20 reports a day per IP too, even when the install hash changes each time', async () => {
      const ids = await parkIds(21);
      const ip = { 'cf-connecting-ip': '203.0.113.20' };
      for (const [i, parkId] of ids.slice(0, 20).entries()) {
        const installHash = i.toString(16).padStart(2, '0').repeat(32);
        expect(
          (await post(report({ parkId, installHash }), testEnv(), { headers: ip })).status,
        ).toBe(201);
      }
      const res = await post(report({ parkId: ids[20], installHash: 'ff'.repeat(32) }), testEnv(), {
        headers: ip,
      });
      expect(res.status).toBe(429);
      // Another address is not affected.
      expect(
        (
          await post(report({ parkId: ids[20], installHash: 'ee'.repeat(32) }), testEnv(), {
            headers: { 'cf-connecting-ip': '203.0.113.21' },
          })
        ).status,
      ).toBe(201);
    });

    it('keeps the limit counters free of raw hashes and IP addresses', async () => {
      await post(report(), testEnv(), { headers: { 'cf-connecting-ip': '203.0.113.20' } });
      const keys = (await rows<{ key: string }>('SELECT key FROM limit_counters')).map(
        (r) => r.key,
      );
      // The IP and install counters, and the global daily counter (no subject in it).
      expect(keys).toHaveLength(3);
      expect(keys.filter((k) => /^reports:\d+$/.test(k))).toHaveLength(1);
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
  });

  it.each([
    ['not JSON', 'nope{'],
    ['missing parkId', { answer: 'yes', installHash: HASH }],
    ['empty parkId', report({ parkId: '' })],
    ['a free-form park id', report({ parkId: 'park-clapham-common' })],
    ['a node id with letters', report({ parkId: 'osm:n12abc' })],
    ['an unknown scheme', report({ parkId: 'gb:123' })],
    ['a park id over 64 characters', report({ parkId: `os:${'A'.repeat(64)}` })],
    ['SQL in the park id', report({ parkId: "osm:w1'); DROP TABLE parks; --" })],
    ['unknown answer', report({ answer: 'maybe' })],
    ['missing installHash', { parkId: PARK, answer: 'yes' }],
    ['malformed installHash', report({ installHash: 'abc' })],
    ['uppercase installHash', report({ installHash: 'A'.repeat(64) })],
  ])('rejects %s with 400 invalid_request and stores nothing', async (_name, payload) => {
    const res = await post(payload);
    expect(res.status).toBe(400);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('invalid_request');
    expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(0);
    expect(await rows('SELECT * FROM limit_counters')).toHaveLength(0);
    expect(await rows("SELECT name FROM sqlite_master WHERE name = 'parks'")).toHaveLength(1);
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

  it('answers a generic 500 without a database, without REPORTS_SECRET, and for a database error', async () => {
    const generic = { error: 'internal', message: 'Something went wrong.' };
    const noDb = await post(report(), testEnv({ DB: undefined }));
    expect(noDb.status).toBe(500);
    expect(ApiErrorSchema.parse(await noDb.json())).toEqual(generic);
    expect(h.logs.some((l) => l.includes('missing_db'))).toBe(true);

    // No secret: nothing is stored under an unkeyed hash.
    const noSecret = await post(report(), testEnv({ REPORTS_SECRET: undefined }));
    expect(noSecret.status).toBe(500);
    expect(ApiErrorSchema.parse(await noSecret.json())).toEqual(generic);
    expect(h.logs.some((l) => l.includes('missing_reports_secret'))).toBe(true);
    expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(0);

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
    const failed = await post(report({ parkId: PARK2 }), testEnv({ DB: flaky }));
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain('fire');
    const all = h.logs.join('\n');
    expect(all).toContain('Error');
    expect(all).not.toContain('fire');
  });

  it('logs only status and latency: no park id, install hash, address or coordinates', async () => {
    await post(report(), testEnv(), { headers: { 'cf-connecting-ip': '203.0.113.7' } });
    await post(report(), testEnv(), { headers: { 'cf-connecting-ip': '203.0.113.7' } }); // 409
    await post(report({ answer: 'x' })); // 400
    await post(report({ parkId: 'osm:w999999999', installHash: HASH_B })); // 404
    const all = h.logs.join('\n');
    expect(h.logs.length).toBeGreaterThan(0);
    expect(all).not.toContain(HASH);
    expect(all).not.toContain('203.0.113.7');
    expect(all).not.toContain('r1290065');
    expect(all).not.toContain('w999999999');
    for (const needle of COORD_NEEDLES) expect(all).not.toContain(needle);
    const line = JSON.parse(h.logs.find((l) => l.includes('POST /reports'))!);
    expect(Object.keys(line).sort()).toEqual(['latencyMs', 'route', 'status']);
  });
});

describe('GET /park-scores', () => {
  /** Totals for a park, inserted directly, with its position copied from the parks table (as a report does). */
  const seed = async (rowsToInsert: [string, number, number, number][]) => {
    await workerEnv.DB.batch(
      rowsToInsert.map(([id, yes, no, unsure]) =>
        workerEnv.DB.prepare(
          `INSERT INTO park_scores (park_id, "yes", "no", unsure, updated_at, lat, lng)
           VALUES (?1, ?2, ?3, ?4, 0,
             (SELECT lat FROM parks WHERE park_id = ?1), (SELECT lng FROM parks WHERE park_id = ?1))`,
        ).bind(id, yes, no, unsure),
      ),
    );
  };
  const position = async (parkId: string) =>
    (
      await rows<{ lat: number; lng: number }>(
        'SELECT lat, lng FROM parks WHERE park_id = ?',
        parkId,
      )
    )[0]!;

  it('returns an empty list when nothing is reported', async () => {
    const res = await scores(BBOX);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ scores: [] });
  });

  it('returns the counts for parks in the box, most-reported first, and leaves out parks elsewhere', async () => {
    await seed([
      [PARK, 4, 2, 1],
      [PARK2, 1, 0, 0],
      [OS_PARK, 1, 0, 0],
    ]);
    const clapham = await position(PARK);
    const tight = `${clapham.lng - 0.002},${clapham.lat - 0.002},${clapham.lng + 0.002},${clapham.lat + 0.002}`;
    const out = ParkScoresResponseSchema.parse(await (await scores(tight)).json());
    expect(out.scores).toEqual([{ parkId: PARK, yes: 4, no: 2, unsure: 1 }]);

    const wide = ParkScoresResponseSchema.parse(await (await scores(BBOX)).json());
    // 7 reports first, then the two with 1 each by park id ("os:" sorts before "osm:").
    expect(wide.scores.map((s) => s.parkId)).toEqual([PARK, OS_PARK, PARK2]);

    // A box over Manchester has none of them.
    expect(await (await scores('-2.3,53.4,-2.2,53.5')).json()).toEqual({ scores: [] });
  });

  it('only returns parks the parks table knows: a score without a position is left out', async () => {
    await seed([
      ['osm:w999999999', 9, 9, 9],
      [PARK, 1, 0, 0],
    ]);
    const out = ParkScoresResponseSchema.parse(await (await scores(BBOX)).json());
    expect(out.scores.map((s) => s.parkId)).toEqual([PARK]);
    // Whatever the box, the orphan never turns up (no "OR position IS NULL").
    for (const box of [BBOX, '-180,-90,-179.5,-89.5', '-0.5,51,0.4,51.9']) {
      const r = ParkScoresResponseSchema.parse(await (await scores(box)).json());
      expect(r.scores.map((s) => s.parkId)).not.toContain('osm:w999999999');
    }
  });

  it('uses the index on the scored parks position, not a scan of a table', async () => {
    const plan = await rows<{ detail: string }>(
      `EXPLAIN QUERY PLAN ${PARK_SCORES_SQL}`,
      51.4,
      51.5,
      -0.2,
      -0.1,
      MAX_PARK_SCORES,
    );
    const text = plan.map((p) => p.detail).join('\n');
    expect(text).toMatch(/park_scores_position/);
    expect(text).not.toMatch(/SCAN (parks|park_scores)\b/);
    expect(text).not.toMatch(/\bparks\b/);
  });

  it('reads only parks that have reports, not every park in the latitude band', async () => {
    // 20k parks in a 0.11-degree band across the country, 600 of them with reports, as in
    // the spend audit's measurement (the old query read 11,078 rows for this box).
    const N = 20_000;
    const id = (i: number) => `osm:w${8_000_000_000 + i}`;
    const lat = (i: number) => 51.42 + ((i * 7919) % 11_000) / 100_000;
    const lng = (i: number) => -5 + (i % 1000) * 0.0067;
    try {
      for (let from = 0; from < N; from += 500) {
        const values = Array.from(
          { length: 500 },
          (_, k) => `('${id(from + k)}', ${lat(from + k)}, ${lng(from + k)})`,
        );
        await workerEnv.DB.exec(`INSERT INTO parks (park_id, lat, lng) VALUES ${values.join(',')}`);
      }
      const scored = Array.from({ length: 600 }, (_, k) => k * 33);
      await workerEnv.DB.exec(
        `INSERT INTO park_scores (park_id, "yes", "no", unsure, updated_at, lat, lng) VALUES ${scored
          .map((i) => `('${id(i)}', 1, 0, 0, 0, ${lat(i)}, ${lng(i)})`)
          .join(',')}`,
      );
      // A loop-sized box (about 2 km) inside the band.
      const box = [-0.17, 51.44, -0.12, 51.48] as const;
      const { meta } = await workerEnv.DB.prepare(PARK_SCORES_SQL)
        .bind(box[1], box[3], box[0], box[2], MAX_PARK_SCORES)
        .all();
      // At most the scored parks in the band (600) and their index entries.
      expect(meta.rows_read).toBeLessThanOrEqual(2 * 600);
    } finally {
      await workerEnv.DB.prepare("DELETE FROM parks WHERE park_id LIKE 'osm:w80000%'").run();
    }
  });

  it('returns counts only: no install hashes, no timestamps, no positions', async () => {
    await post(report());
    const text = await (await scores(BBOX)).text();
    expect(text).not.toContain(HASH);
    expect(text).not.toContain('51.4');
    expect(Object.keys(JSON.parse(text).scores[0]).sort()).toEqual([
      'no',
      'parkId',
      'unsure',
      'yes',
    ]);
  });

  it(`caps the answer at ${MAX_PARK_SCORES} parks`, async () => {
    const ids = Array.from({ length: MAX_PARK_SCORES + 10 }, (_, i) => `osm:w${9_000_000_000 + i}`);
    try {
      await workerEnv.DB.batch(
        ids.flatMap((id) => [
          workerEnv.DB.prepare(
            'INSERT INTO parks (park_id, lat, lng) VALUES (?, 51.45, -0.15)',
          ).bind(id),
          workerEnv.DB.prepare(
            'INSERT INTO park_scores (park_id, "yes", "no", unsure, updated_at, lat, lng) VALUES (?, 1, 0, 0, 0, 51.45, -0.15)',
          ).bind(id),
        ]),
      );
      const out = ParkScoresResponseSchema.parse(await (await scores(BBOX)).json());
      expect(out.scores).toHaveLength(MAX_PARK_SCORES);
    } finally {
      await workerEnv.DB.prepare("DELETE FROM parks WHERE park_id LIKE 'osm:w9000%'").run();
    }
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
