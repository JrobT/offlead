import { describe, expect, it, vi } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';
import {
  ApiErrorSchema,
  ParkIdSchema,
  ParkScoresResponseSchema,
  ReportResponseSchema,
} from '@offlead/core';
import { LIMITS } from '../src/limits';
import { MAX_PARK_SCORES, PARK_SCORES_SQL } from '../src/reports';
import {
  COORD_NEEDLES,
  ORIGIN,
  PARK,
  PARK2,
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
/** What an old build still sends alongside a report: stripped by the schema (decision 67). */
const OLD_HASH = 'a'.repeat(64);

const report = (overrides: Record<string, unknown> = {}) => ({
  parkId: PARK,
  answer: 'yes',
  ...overrides,
});

const post = (payload: unknown, e = testEnv(), init: RequestInit = {}) =>
  postJson('/reports', payload, e, init);
const scores = (query: string, e = testEnv()) => get(`/park-scores?bbox=${query}`, e);
const BBOX = '-0.2,51.4,-0.1,51.5';
const totals = (parkId = PARK) =>
  rows<{ yes: number; no: number; unsure: number }>(
    'SELECT "yes", "no", unsure FROM park_scores WHERE park_id = ?',
    parkId,
  );
const today = () => new Date().toISOString().slice(0, 10);
/** Every row of every table the Worker writes, as one string. */
const everything = async () =>
  JSON.stringify([
    ...(await rows('SELECT * FROM offlead_reports')),
    ...(await rows('SELECT * FROM park_scores')),
    ...(await rows('SELECT * FROM limit_counters')),
    ...(await rows('SELECT * FROM events_daily')),
  ]);
/** The rows a test changes, counted, so "nothing written" can be checked. */
const counts = async () =>
  (
    await rows<{ r: number; s: number; c: number }>(
      `SELECT (SELECT COUNT(*) FROM offlead_reports) AS r, (SELECT COUNT(*) FROM park_scores) AS s,
         (SELECT COALESCE(SUM(count), 0) FROM limit_counters) AS c`,
    )
  )[0]!;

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

  it('stores the report as park, answer and day only: nothing to link it to anyone', async () => {
    await post(report(), testEnv(), { headers: { 'cf-connecting-ip': '203.0.113.7' } });
    const [stored] = await rows<Record<string, unknown>>('SELECT * FROM offlead_reports');
    expect(Object.keys(stored!).sort()).toEqual(['answer', 'created_at', 'day', 'id', 'park_id']);
    expect(stored).toMatchObject({ park_id: PARK, answer: 'yes', day: today() });
    // Timestamps are rounded to the day: 00:00 UTC.
    expect(stored!.created_at).toBe(Date.parse(`${today()}T00:00:00Z`));
  });

  it('has no duplicate-guard table any more (migration 0008)', async () => {
    expect(
      await rows("SELECT name FROM sqlite_master WHERE name IN ('report_guards', 'events_seen')"),
    ).toEqual([]);
  });

  it('works without REPORTS_SECRET: nothing about the sender is hashed (decision 67)', async () => {
    const e = testEnv();
    expect('REPORTS_SECRET' in e).toBe(false);
    expect((await post(report(), e)).status).toBe(201);
  });

  it('strips the install hash an old build still sends, and keeps it nowhere, nor the address', async () => {
    const res = await post(report({ installHash: OLD_HASH }), testEnv(), {
      headers: { 'cf-connecting-ip': '203.0.113.7' },
    });
    expect(res.status).toBe(201);
    const stored = await everything();
    expect(stored).not.toContain(OLD_HASH);
    expect(stored).not.toContain('aaaaaaaa');
    expect(stored).not.toContain('203.0.113.7');
  });

  it('counts a second report on the same park the same day: the app stops repeats, not the Worker', async () => {
    expect((await post(report())).status).toBe(201);
    const second = await post(report({ answer: 'no' }));
    expect(second.status).toBe(201);
    expect(ReportResponseSchema.parse(await second.json())).toEqual({
      parkId: PARK,
      yes: 1,
      no: 1,
      unsure: 0,
    });
    expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(2);
    expect(await totals()).toEqual([{ yes: 1, no: 1, unsure: 0 }]);
  });

  it('copies the park position into its totals with the first report, for GET /park-scores', async () => {
    await post(report());
    await post(report());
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
    expect((await post(report())).status).toBe(201);
    const [moved] = await rows<{ lat: number }>(
      'SELECT lat FROM park_scores WHERE park_id = ?',
      PARK,
    );
    expect(moved!.lat).toBeCloseTo(park!.lat + 0.001, 9);
  });

  it('aggregates answers into the park score', async () => {
    const answers = ['yes', 'yes', 'no', 'unsure', 'yes'];
    for (const answer of answers) {
      expect((await post(report({ answer }))).status).toBe(201);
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
      'answers 404 not_found for the well-formed but unknown park %s, and writes nothing',
      async (parkId) => {
        const res = await post(report({ parkId }));
        expect(res.status).toBe(404);
        expect(ApiErrorSchema.parse(await res.json()).error).toBe('not_found');
        expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(0);
        expect(await rows('SELECT * FROM park_scores')).toHaveLength(0);
        expect(await rows('SELECT * FROM limit_counters')).toHaveLength(0);
      },
    );

    it('does not accept a position from the client: a sent `center` is ignored and never stored', async () => {
      const res = await post({ ...report(), center: { lat: 51.461734, lng: -0.138529 } });
      expect(res.status).toBe(201);
      const stored = await everything();
      for (const needle of COORD_NEEDLES) expect(stored).not.toContain(needle);
    });

    it('does not let a report create a park', async () => {
      const before = await rows('SELECT * FROM parks');
      await post(report({ parkId: 'osm:w999999999' }));
      expect(await rows('SELECT * FROM parks')).toHaveLength(before.length);
    });
  });

  describe(`at most ${LIMITS.reportsPerParkPerDay} reports a park a UTC day, from everyone (L-11)`, () => {
    it('takes 20 on one park, then 409 conflict (not a failure) and nothing written; another park still takes one', async () => {
      expect(LIMITS.reportsPerParkPerDay).toBe(20);
      for (let i = 0; i < 20; i++) {
        // A fresh address and old-build hash each time: neither matters any more.
        const res = await post(
          report({ installHash: i.toString(16).padStart(64, '0') }),
          testEnv(),
          { headers: { 'cf-connecting-ip': `192.0.2.${i + 1}` } },
        );
        expect(res.status, `report ${i + 1}`).toBe(201);
      }
      const before = await counts();
      const res = await post(report({ answer: 'no' }), testEnv(), {
        headers: { 'cf-connecting-ip': '192.0.2.99' },
      });
      // 409, which the app treats as "already reported": it stops asking, with no error line.
      expect(res.status).toBe(409);
      const body = ApiErrorSchema.parse(await res.json());
      expect(body.error).toBe('conflict');
      expect(body.message).toMatch(/park has had enough reports for today/);
      expect(res.headers.get('Retry-After')).toBeNull();
      expect(await counts()).toEqual(before);
      expect(await totals()).toEqual([{ yes: 20, no: 0, unsure: 0 }]);
      expect(h.logs.some((l) => l.includes('"refusedBy":"park"'))).toBe(true);

      expect((await post(report({ parkId: PARK2 }))).status).toBe(201);
    });

    it('takes reports on the park again the next UTC day', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-10-27T23:00:00Z'));
      for (let i = 0; i < 20; i++) expect((await post(report())).status).toBe(201);
      expect((await post(report())).status).toBe(409);
      vi.setSystemTime(new Date('2026-10-28T00:01:00Z'));
      expect((await post(report({ answer: 'no' }))).status).toBe(201);
      expect(await totals()).toEqual([{ yes: 20, no: 1, unsure: 0 }]);
      const days = await rows<{ day: string; n: number }>(
        'SELECT day, COUNT(*) AS n FROM offlead_reports GROUP BY day ORDER BY day',
      );
      expect(days).toEqual([
        { day: '2026-10-27', n: 20 },
        { day: '2026-10-28', n: 1 },
      ]);
    });

    it('keeps only global counters and the park’s day count: no subject in any key', async () => {
      await post(report({ installHash: OLD_HASH }), testEnv(), {
        headers: { 'cf-connecting-ip': '203.0.113.20' },
      });
      const keys = (await rows<{ key: string }>('SELECT key FROM limit_counters ORDER BY key')).map(
        (r) => r.key,
      );
      expect(keys).toHaveLength(2);
      expect(keys[0]).toMatch(/^reports-park:\d+:osm:r1290065$/);
      expect(keys[1]).toMatch(/^reports:\d+$/);
    });
  });

  it.each([
    ['not JSON', 'nope{'],
    ['missing parkId', { answer: 'yes' }],
    ['missing answer', { parkId: PARK }],
    ['empty parkId', report({ parkId: '' })],
    ['a free-form park id', report({ parkId: 'park-clapham-common' })],
    ['a node id with letters', report({ parkId: 'osm:n12abc' })],
    ['an unknown scheme', report({ parkId: 'gb:123' })],
    ['a park id over 64 characters', report({ parkId: `os:${'A'.repeat(64)}` })],
    ['SQL in the park id', report({ parkId: "osm:w1'); DROP TABLE parks; --" })],
    ['unknown answer', report({ answer: 'maybe' })],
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

  it('answers a generic 500 without a database, and for a database error', async () => {
    const generic = { error: 'internal', message: 'Something went wrong.' };
    const noDb = await post(report(), testEnv({ DB: undefined }));
    expect(noDb.status).toBe(500);
    expect(ApiErrorSchema.parse(await noDb.json())).toEqual(generic);
    expect(h.logs.some((l) => l.includes('missing_db'))).toBe(true);

    // A D1 that fails the report's batch.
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
    expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(0);
  });

  it('logs only status and latency: no park id, install hash, address or coordinates', async () => {
    await post(report({ installHash: OLD_HASH }), testEnv(), {
      headers: { 'cf-connecting-ip': '203.0.113.7' },
    });
    await post(report({ answer: 'x' })); // 400
    await post(report({ parkId: 'osm:w999999999' })); // 404
    const all = h.logs.join('\n');
    expect(h.logs.length).toBeGreaterThan(0);
    expect(all).not.toContain(OLD_HASH);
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

  it('returns counts only: no timestamps, no positions', async () => {
    await post(report());
    const text = await (await scores(BBOX)).text();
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
