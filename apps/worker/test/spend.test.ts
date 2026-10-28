// T33: the spend guards as a whole. Every D1-backed limit is bounded by a
// global daily cap, so the rows written in a day stay inside D1's free 100k
// even when an attacker hits every cap with fresh addresses and install
// hashes; and each costly feature has a kill switch. The per-row costs in
// `WRITES_PER_UNIT` are measured here against the real local D1.
import { beforeEach, describe, expect, it } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';
import { LOOPS_CALLS_PER_REQUEST } from '@offlead/core';
import type { Env } from '../src/env';
import {
  D1_FREE_WRITES_PER_DAY,
  D1_WRITE_PLAN,
  EVENTS_WRITES_PER_CALL,
  EVENTS_WRITES_PER_EVENT,
  KILL_SWITCHES,
  LIMITS,
  LOOPS_WORST_ROWS,
  PARK_SCORES_MIN_ROWS,
  REPORT_WRITES,
  ROUTE_HOME_WORST_ROWS,
  WRITES_PER_UNIT,
  dailyWriteBudget,
  dataR2Budget,
  featureOn,
  globalCap,
  graphHopperBudget,
  ipShare,
  limitSubjectIp,
  orsBudget,
} from '../src/limits';
import { allowRequest } from '../src/ratelimit';
import { poolSize } from '../src/select';
import { loopBySeed } from './fixtures';
import {
  GH_URL,
  LONDON,
  ORIGIN,
  PARK,
  PARK2,
  fakeLimiter,
  get,
  ghEnv,
  postJson,
  rows,
  send,
  testEnv,
  useHarness,
} from './helpers';

const h = useHarness();

/** The real local D1, wrapped to add up `rows_written` and count round trips. */
function meteredDb() {
  const real = workerEnv.DB;
  const m = { written: 0, read: 0, trips: 0 };
  const add = (meta: D1Meta | undefined) => {
    m.written += meta?.rows_written ?? 0;
    m.read += meta?.rows_read ?? 0;
  };
  const originals = new WeakMap<object, D1PreparedStatement>();
  const wrap = (stmt: D1PreparedStatement): D1PreparedStatement => {
    const wrapped = {
      bind: (...args: unknown[]) => wrap(stmt.bind(...args)),
      all: async () => {
        m.trips++;
        const r = await stmt.all();
        add(r.meta);
        return r;
      },
      run: async () => {
        m.trips++;
        const r = await stmt.run();
        add(r.meta);
        return r;
      },
      first: async (column?: string) => {
        m.trips++;
        const r = await stmt.all<Record<string, unknown>>();
        add(r.meta);
        const row = r.results[0];
        if (!row) return null;
        return column ? row[column] : row;
      },
      raw: (...args: unknown[]) => (stmt.raw as (...a: unknown[]) => unknown)(...args),
    } as unknown as D1PreparedStatement;
    originals.set(wrapped, stmt);
    return wrapped;
  };
  const db = {
    prepare: (sql: string) => wrap(real.prepare(sql)),
    batch: async (stmts: D1PreparedStatement[]) => {
      m.trips++;
      const results = await real.batch(stmts.map((s) => originals.get(s) ?? s));
      results.forEach((r) => add(r.meta));
      return results;
    },
    exec: (sql: string) => real.exec(sql),
  } as unknown as D1Database;
  return { db, m };
}

let ipCounter = 0;
/** A fresh address and install hash for each request: the attacker's worst case (every counter is a new row). */
const fresh = () => {
  ipCounter++;
  return {
    ip: `198.51.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`,
    hash: ipCounter.toString(16).padStart(64, 'c'),
  };
};
/** Rows the daily cron deletes later: limit counters, report guards (PRIV-02) and install buckets (PRIV-11). */
const counterRows = async () =>
  (
    await rows<{ n: number }>(
      `SELECT (SELECT COUNT(*) FROM limit_counters) + (SELECT COUNT(*) FROM report_guards)
         + (SELECT COUNT(*) FROM events_seen) AS n`,
    )
  )[0]!.n;

/**
 * Rows one request writes over its life: what D1 reports now, plus 1 for each
 * new row the daily cron deletes later (a delete is 1 row written): counters,
 * report guards and install buckets.
 */
async function lifetimeWrites(run: (db: D1Database) => Promise<Response>, expectStatus: number) {
  const before = await counterRows();
  const { db, m } = meteredDb();
  const res = await run(db);
  expect(res.status).toBe(expectStatus);
  return m.written + ((await counterRows()) - before);
}

/** Today's global counter of a scope (0 before its first charge). */
const globalCount = async (scope: string) =>
  (
    await rows<{ count: number }>(
      `SELECT count FROM limit_counters WHERE key GLOB '${scope}:[0-9]*' AND key NOT GLOB '*:*:*'`,
    )
  )[0]?.count ?? 0;

/** A launch day (review M1): a few hundred walkers, each loading loops about 10 times. */
const LAUNCH_LOADS = 250 * 10;

/** testEnv with the spend variables (kill switches, caps) that only src/limits/ reads. */
const spendEnv = (over: Partial<Env>) => testEnv(over);
const reportsEnv = (db: D1Database) => testEnv({ DB: db });

describe('the daily D1 write plan', () => {
  it('every cap at once, all from fresh subjects, stays under D1’s free 100k rows written a day', () => {
    const budget = dailyWriteBudget();
    const total = Object.values(budget).reduce((a, b) => a + b, 0);
    expect(total).toBeLessThanOrEqual(D1_WRITE_PLAN);
    expect(D1_WRITE_PLAN).toBeLessThan(D1_FREE_WRITES_PER_DAY);
    // Telemetry and reports have their own write budgets (T31 S-3), well under the routing ones.
    expect(budget.events).toBe(LIMITS.eventsDailyWrites);
    expect(budget.reports).toBe(LIMITS.reportsDailyWrites);
    expect(budget.events! + budget.reports!).toBeLessThan(D1_FREE_WRITES_PER_DAY / 4);
  });

  it('one address can use about a tenth of the GraphHopper budget at most, through its loops and route-home shares (M1)', () => {
    // No counter of its own: an address's loads are capped by its loops share, and each load
    // makes at most 3 calls of 12 loops (8 asked for, oversampled at short targets).
    const loads = Math.floor(ipShare(testEnv(), 'loops') / LOOPS_WORST_ROWS);
    const walksHome = Math.floor(ipShare(testEnv(), 'route-home') / ROUTE_HOME_WORST_ROWS);
    const perLoad = LOOPS_CALLS_PER_REQUEST * poolSize(8, 1000);
    expect(perLoad).toBe(36);
    expect(loads * perLoad + walksHome).toBeLessThanOrEqual(0.1 * LIMITS.graphHopperDailyBudget);
    // ORS has its own per-address share.
    expect(LIMITS.orsDailyIpShare / LIMITS.orsDailyBudget).toBeLessThanOrEqual(0.06);
  });

  it('Worker variables can only lower a cap, never raise it past the audited default', () => {
    const big: Env = {
      ...testEnv(),
      LOOPS_DAILY_ROWS: '999999',
      EVENTS_DAILY_WRITES: '999999',
      ORS_DAILY_BUDGET: '5000',
      DATA_R2_DAILY_BUDGET: '300000',
      GRAPHHOPPER_DAILY_BUDGET: '1000000',
    };
    expect(globalCap(big, 'loops').limit).toBe(LIMITS.loopsDailyRows);
    expect(globalCap(big, 'events').limit).toBe(LIMITS.eventsDailyWrites);
    expect(orsBudget(big)).toBe(LIMITS.orsDailyBudget);
    expect(dataR2Budget(big)).toBe(LIMITS.dataR2DailyBudget);
    expect(graphHopperBudget(big)).toBe(LIMITS.graphHopperDailyBudget);
    expect(globalCap({ ...testEnv(), LOOPS_DAILY_ROWS: '10' }, 'loops').limit).toBe(10);
    const lowered = dailyWriteBudget({ ...testEnv(), LOOPS_DAILY_ROWS: '10' });
    expect(lowered.loops).toBe(10);
  });

  it('a typo in a cap variable keeps the default and says so, instead of a cap of 1 (S7)', () => {
    for (const typo of ['1,000', '1e4', '1.5k', ' 12x', '-5']) {
      expect(globalCap({ ...testEnv(), LOOPS_DAILY_ROWS: typo }, 'loops').limit).toBe(
        LIMITS.loopsDailyRows,
      );
    }
    expect(h.logs.join('\n')).toContain('"cause":"bad_cap_setting","name":"LOOPS_DAILY_ROWS"');
    expect(globalCap({ ...testEnv(), LOOPS_DAILY_ROWS: ' 900 ' }, 'loops').limit).toBe(900);
    expect(globalCap({ ...testEnv(), LOOPS_DAILY_ROWS: '0' }, 'loops').limit).toBe(0);
  });

  it('keeps the R2 reads of a month under the 10M free Class B operations', () => {
    expect(LIMITS.dataR2DailyBudget * 31).toBeLessThan(10_000_000);
    expect(LIMITS.dataR2DailyIpShare).toBeLessThan(LIMITS.dataR2DailyBudget);
  });
});

describe('rows written per request, measured (fresh address and install hash each time)', () => {
  beforeEach(async () => {
    // Today's global counters exist already: the steady state, not the first request of the day.
    const warm = fresh();
    await postJson('/reports', { parkId: PARK, answer: 'yes', installHash: warm.hash }, testEnv(), {
      headers: { 'cf-connecting-ip': warm.ip },
    });
    await postJson('/events', { installHash: warm.hash, events: [{ name: 'app_open' }] });
  });

  it('a charged /loops load and its two follow-ups', async () => {
    const s = fresh();
    const headers = { 'cf-connecting-ip': s.ip };
    const warmed = await postJson(
      '/loops',
      { start: LONDON, targetMeters: 3000, installHash: 'a'.repeat(64) },
      ghEnv(),
      {
        headers: { 'cf-connecting-ip': fresh().ip },
      },
    );
    expect(warmed.status).toBe(200);
    const requestId = crypto.randomUUID();
    const writes = await lifetimeWrites(async (db) => {
      let last: Response | undefined;
      for (let call = 0; call < LOOPS_CALLS_PER_REQUEST; call++) {
        last = await postJson(
          '/loops',
          {
            start: { lat: LONDON.lat + 0.01 * (call + 1), lng: LONDON.lng },
            targetMeters: 3000,
            installHash: s.hash,
            requestId,
          },
          ghEnv({ DB: db }),
          { headers },
        );
      }
      return last!;
    }, 200);
    expect(h.callsOf('graphhopper').length).toBeGreaterThan(0);
    // Its counters, request id and GraphHopper reservations are within the worst case...
    expect(writes).toBeLessThanOrEqual(LOOPS_WORST_ROWS);
  });

  it('the loops cap is charged the rows a load really writes (review M1)', async () => {
    const s = fresh();
    const headers = { 'cf-connecting-ip': s.ip };
    const load = (db: D1Database | undefined, install: string, lat: number) =>
      postJson(
        '/loops',
        {
          start: { lat, lng: LONDON.lng },
          targetMeters: 3000,
          installHash: install,
          requestId: crypto.randomUUID(),
        },
        ghEnv(db ? { DB: db } : {}),
        { headers },
      );
    expect((await load(undefined, s.hash, LONDON.lat)).status).toBe(200); // today's rows exist
    const measure = async (install: string, lat: number) => {
      const before = await globalCount('loops');
      const writes = await lifetimeWrites((db) => load(db, install, lat), 200);
      const charged = (await globalCount('loops')) - before;
      // Never less than it wrote (the counter is honest), never more than the worst case.
      expect(charged).toBeGreaterThanOrEqual(writes);
      expect(charged).toBeLessThanOrEqual(LOOPS_WORST_ROWS);
      return charged;
    };
    // A returning walker in the same hour, and in a new hour (a new install counter row).
    const sameHour = await measure(s.hash, LONDON.lat + 0.01);
    const newHour = await measure(fresh().hash, LONDON.lat + 0.02);
    expect(sameHour).toBeLessThan(newHour);
    expect(newHour).toBeLessThan(LOOPS_WORST_ROWS);
    // So the rows cap serves a launch day of real loads, and park scores last as long (S4).
    expect(LIMITS.loopsDailyRows / newHour).toBeGreaterThanOrEqual(LAUNCH_LOADS);
    expect(LIMITS.parkScoresDailyRows / PARK_SCORES_MIN_ROWS).toBeGreaterThanOrEqual(
      LIMITS.loopsDailyRows / newHour,
    );
  });

  it('a /route-home call through ORS (its counters and the ORS reservation)', async () => {
    h.mock({ ors: () => Response.json(loopBySeed[0]) });
    const call = (ip: string, db?: D1Database) =>
      postJson(
        '/route-home',
        { from: LONDON, to: { lat: LONDON.lat + 0.01, lng: LONDON.lng } },
        testEnv(db ? { DB: db } : {}),
        { headers: { 'cf-connecting-ip': ip } },
      );
    expect((await call(fresh().ip)).status).toBe(200); // today's global rows
    const before = await globalCount('route-home');
    const writes = await lifetimeWrites((db) => call(fresh().ip, db), 200);
    expect(writes).toBeLessThanOrEqual(ROUTE_HOME_WORST_ROWS + WRITES_PER_UNIT.ors);
    // Charged in rows (review M1); the ORS reservation is under the ORS budget instead.
    const charged = (await globalCount('route-home')) - before;
    expect(charged).toBeGreaterThanOrEqual(writes - WRITES_PER_UNIT.ors);
    expect(charged).toBeLessThanOrEqual(ROUTE_HOME_WORST_ROWS);
  });

  it('a report: at most REPORT_WRITES rows, which is what it is charged', async () => {
    const s = fresh();
    // The first report on a park is the worst case: it creates the park's totals row.
    expect(await rows('SELECT * FROM park_scores WHERE park_id = ?', PARK2)).toHaveLength(0);
    const writes = await lifetimeWrites(
      (db) =>
        postJson('/reports', { parkId: PARK2, answer: 'no', installHash: s.hash }, reportsEnv(db), {
          headers: { 'cf-connecting-ip': s.ip },
        }),
      201,
    );
    // +1: the report row is purged after 90 days.
    expect(writes + 1).toBeLessThanOrEqual(REPORT_WRITES);
    expect(writes + 1).toBeGreaterThan(REPORT_WRITES - 3); // the charge is not far above the cost
    // A park the pipeline moved: its totals row moves with the next report (S6), within the charge.
    await workerEnv.DB.prepare('UPDATE parks SET lat = lat + 0.001 WHERE park_id = ?')
      .bind(PARK2)
      .run();
    const t = fresh();
    const moved = await lifetimeWrites(
      (db) =>
        postJson(
          '/reports',
          { parkId: PARK2, answer: 'yes', installHash: t.hash },
          reportsEnv(db),
          {
            headers: { 'cf-connecting-ip': t.ip },
          },
        ),
      201,
    );
    expect(moved + 1).toBeLessThanOrEqual(REPORT_WRITES);
  });

  it('events with made-up labels: at most what they are charged, per call and per event', async () => {
    for (const n of [1, 50]) {
      const s = fresh();
      const events = Array.from({ length: n }, (_, i) => ({
        name: i % 2 ? 'loops_shown' : 'share_sent',
        dim: `zz${i}`,
      }));
      const before = await globalCount('events');
      const writes = await lifetimeWrites(
        (db) =>
          postJson('/events', { installHash: s.hash, events }, testEnv({ DB: db }), {
            headers: { 'cf-connecting-ip': s.ip },
          }),
        202,
      );
      expect(writes).toBeLessThanOrEqual(EVENTS_WRITES_PER_CALL + n * EVENTS_WRITES_PER_EVENT);
      // Charged what it wrote, not its worst case.
      expect((await globalCount('events')) - before).toBeGreaterThanOrEqual(writes);
    }
  });

  it('a returning install’s events are charged far less than their worst case', async () => {
    const s = fresh();
    const send = (db?: D1Database) =>
      postJson(
        '/events',
        { installHash: s.hash, events: [{ name: 'app_open' }, { name: 'walk_started' }] },
        testEnv(db ? { DB: db } : {}),
        { headers: { 'cf-connecting-ip': s.ip } },
      );
    expect((await send()).status).toBe(202);
    const before = await globalCount('events');
    const writes = await lifetimeWrites((db) => send(db), 202);
    const charged = (await globalCount('events')) - before;
    expect(charged).toBeGreaterThanOrEqual(writes);
    expect(charged).toBeLessThan((EVENTS_WRITES_PER_CALL + 2 * EVENTS_WRITES_PER_EVENT) / 2);
  });

  it('a park-scores call', async () => {
    await get('/park-scores?bbox=-0.2,51.4,-0.1,51.5', testEnv(), {
      'cf-connecting-ip': fresh().ip,
    });
    const s = fresh();
    const writes = await lifetimeWrites(
      (db) =>
        get('/park-scores?bbox=-0.2,51.4,-0.1,51.5', testEnv({ DB: db }), {
          'cf-connecting-ip': s.ip,
        }),
      200,
    );
    expect(writes).toBeLessThanOrEqual(WRITES_PER_UNIT.parkScoresPerCall);
  });

  it('a geocode miss sent to postcodes.io', async () => {
    const s = fresh();
    await get('/geocode?q=SW1A 1AA', testEnv(), { 'cf-connecting-ip': fresh().ip }); // today's row
    const writes = await lifetimeWrites(
      (db) => get('/geocode?q=SW4 0AA', testEnv({ DB: db }), { 'cf-connecting-ip': s.ip }),
      404,
    );
    expect(writes).toBeLessThanOrEqual(WRITES_PER_UNIT.geocode);
  });
});

describe('global daily caps: an attacker with fresh addresses and install hashes', () => {
  it('reports: stop at the write budget, and every refusal writes nothing', async () => {
    const e = (db?: D1Database) =>
      spendEnv({ ...(db ? { DB: db } : {}), REPORTS_DAILY_WRITES: String(3 * REPORT_WRITES) });
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) {
      const s = fresh();
      const res = await postJson(
        '/reports',
        { parkId: PARK, answer: 'yes', installHash: s.hash },
        e(),
        {
          headers: { 'cf-connecting-ip': s.ip },
        },
      );
      statuses.push(res.status);
    }
    expect(statuses).toEqual([201, 201, 201]);
    for (let i = 0; i < 5; i++) {
      const s = fresh();
      const { db, m } = meteredDb();
      const res = await postJson(
        '/reports',
        { parkId: PARK, answer: 'yes', installHash: s.hash },
        e(db),
        {
          headers: { 'cf-connecting-ip': s.ip },
        },
      );
      expect(res.status).toBe(429);
      expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0);
      expect(m.written).toBe(0);
    }
    expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(3);
  });

  it('events: stop at the write budget; loops keep working', async () => {
    const e = spendEnv({ EVENTS_DAILY_WRITES: '100' });
    const statuses: number[] = [];
    for (let i = 0; i < 20; i++) {
      const s = fresh();
      const res = await postJson(
        '/events',
        { installHash: s.hash, events: [{ name: 'share_sent', dim: `zz${i}` }] },
        e,
        { headers: { 'cf-connecting-ip': s.ip } },
      );
      statuses.push(res.status);
    }
    expect(statuses[0]).toBe(202);
    expect(statuses.at(-1)).toBe(429);
    // Charged in rows written after each call, gated on room for the worst case before it.
    expect(await globalCount('events')).toBeLessThanOrEqual(100);
    expect(
      (
        await postJson(
          '/loops',
          { start: LONDON, targetMeters: 3000, installHash: 'a'.repeat(64) },
          e,
        )
      ).status,
    ).toBe(200);
  });

  it('loops: stop at the daily rows cap, before any upstream call', async () => {
    // A fresh load without a request id writes 10 rows and needs room for 20 (its worst case):
    // the third finds 20 used, and 20 more would pass 39.
    const e = spendEnv({ LOOPS_DAILY_ROWS: String(2 * LOOPS_WORST_ROWS - 1) });
    for (let i = 0; i < 2; i++) {
      const s = fresh();
      const res = await postJson(
        '/loops',
        { start: LONDON, targetMeters: 3000, installHash: s.hash },
        e,
        {
          headers: { 'cf-connecting-ip': s.ip },
        },
      );
      expect(res.status).toBe(200);
    }
    h.calls.length = 0;
    const s = fresh();
    const res = await postJson(
      '/loops',
      { start: { lat: 51.5, lng: -0.12 }, targetMeters: 3000, installHash: s.hash },
      e,
      { headers: { 'cf-connecting-ip': s.ip } },
    );
    expect(res.status).toBe(429);
    expect(h.calls).toHaveLength(0);
  });

  it('park-scores: charges the rows its query read, and stops when the day’s rows are spent', async () => {
    const e = spendEnv({ PARK_SCORES_DAILY_ROWS: String(2 * PARK_SCORES_MIN_ROWS) });
    // Each address gets one call here: its share is never smaller than one call.
    const ip = (n: number) => ({ 'cf-connecting-ip': `198.51.100.${n}` });
    expect((await get('/park-scores?bbox=-0.2,51.4,-0.1,51.5', e, ip(1))).status).toBe(200);
    expect(await globalCount('park-scores')).toBeGreaterThanOrEqual(PARK_SCORES_MIN_ROWS);
    expect((await get('/park-scores?bbox=-0.2,51.4,-0.1,51.5', e, ip(1))).status).toBe(429);
    expect((await get('/park-scores?bbox=-0.2,51.4,-0.1,51.5', e, ip(2))).status).toBe(200);
    const refused = await get('/park-scores?bbox=-0.2,51.4,-0.1,51.5', e, {
      'cf-connecting-ip': '198.51.100.200',
    });
    expect(refused.status).toBe(429);
  });

  it('geocode: cache hits are free; misses stop at the daily cap without calling postcodes.io', async () => {
    const e = spendEnv({ GEOCODE_DAILY_BUDGET: '2' });
    const ip = (n: number) => ({ 'cf-connecting-ip': `198.51.100.${n}` });
    expect((await get('/geocode?q=SW4 0AA', e, ip(1))).status).toBe(404);
    expect((await get('/geocode?q=SW4 0AA', e, ip(1))).status).toBe(404); // cached: not counted
    expect((await get('/geocode?q=SW4 0AB', e, ip(1))).status).toBe(429); // its share is 1
    expect((await get('/geocode?q=SW4 0AB', e, ip(2))).status).toBe(404);
    h.calls.length = 0;
    expect((await get('/geocode?q=SW4 0AD', e, ip(3))).status).toBe(429);
    expect(h.callsOf('postcodes')).toHaveLength(0);
  });

  it('GraphHopper: a spent budget falls back to ORS; GraphHopper is never called past it', async () => {
    const e = ghEnv(spendEnv({ GRAPHHOPPER_DAILY_BUDGET: '3' }));
    const res = await postJson(
      '/loops',
      { start: LONDON, targetMeters: 3000, installHash: 'a'.repeat(64) },
      e,
    );
    expect(res.status).toBe(200);
    expect(h.callsOf('graphhopper')).toHaveLength(0); // 6 seeds do not fit in 3
    expect(h.callsOf('ors').length).toBeGreaterThan(0);
    expect(h.calls.every((c) => !c.url.startsWith(GH_URL))).toBe(true);
  });
});

describe('kill switches', () => {
  const env = spendEnv;
  const cases = (e: Env) =>
    [
      [
        'routing',
        'POST /loops',
        () =>
          postJson('/loops', { start: LONDON, targetMeters: 3000, installHash: 'a'.repeat(64) }, e),
      ],
      [
        'routing',
        'POST /route-home',
        () => postJson('/route-home', { from: LONDON, to: LONDON }, e),
      ],
      [
        'reports',
        'POST /reports',
        () => postJson('/reports', { parkId: PARK, answer: 'yes', installHash: 'a'.repeat(64) }, e),
      ],
      ['reports', 'GET /park-scores', () => get('/park-scores?bbox=-0.2,51.4,-0.1,51.5', e)],
      [
        'events',
        'POST /events',
        () =>
          postJson('/events', { installHash: 'a'.repeat(64), events: [{ name: 'app_open' }] }, e),
      ],
    ] as const;

  it('are on unless set to off (any case), one variable per feature', () => {
    expect(KILL_SWITCHES).toEqual({
      routing: 'ROUTING_SERVING',
      reports: 'REPORTS_SERVING',
      events: 'EVENTS_SERVING',
    });
    expect(featureOn(env({}), 'routing')).toBe(true);
    expect(featureOn(env({ ROUTING_SERVING: 'on' }), 'routing')).toBe(true);
    for (const off of ['off', 'OFF', ' Off ', 'false', '0', 'no']) {
      expect(featureOn(env({ ROUTING_SERVING: off }), 'routing')).toBe(false);
    }
    expect(featureOn(env({ ROUTING_SERVING: 'off' }), 'reports')).toBe(true);
  });

  it('answer 503 before any D1 statement, rate-limit count or upstream call', async () => {
    const { db, m } = meteredDb();
    const limiter = fakeLimiter();
    const e = env({
      DB: db,
      API_LIMITER: limiter.binding,
      LOOPS_LIMITER: limiter.binding,
      GRAPHHOPPER_URL: GH_URL,
      ROUTING_SERVING: 'off',
      REPORTS_SERVING: 'off',
      EVENTS_SERVING: 'off',
    });
    for (const [feature, route, call] of cases(e)) {
      const res = await call();
      expect(res.status, route).toBe(503);
      expect(res.headers.get('Retry-After')).toBe('3600');
      expect((await res.json()) as { error: string }).toMatchObject({ error: 'upstream_busy' });
      expect(h.logs.some((l) => l.includes(`"off":"${feature}"`))).toBe(true);
    }
    expect(m.trips).toBe(0);
    expect(limiter.keys).toEqual([]);
    expect(h.calls).toHaveLength(0);
    // Geocoding and health are not behind a switch.
    expect((await get('/health', e)).status).toBe(200);
  });

  it('one switch leaves the other features working', async () => {
    const e = env({ EVENTS_SERVING: 'off' });
    expect(
      (
        await postJson(
          '/loops',
          { start: LONDON, targetMeters: 3000, installHash: 'a'.repeat(64) },
          e,
        )
      ).status,
    ).toBe(200);
    expect((await get('/park-scores?bbox=-0.2,51.4,-0.1,51.5', e)).status).toBe(200);
  });

  it('still answer CORS preflights, so the app can read the 503', async () => {
    const res = await send(
      '/loops',
      {
        method: 'OPTIONS',
        headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST' },
      },
      env({ ROUTING_SERVING: 'off' }),
    );
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
  });
});

describe('per-IP subjects', () => {
  it('count an IPv6 address as its /64, and keep IPv4 as it is', () => {
    expect(limitSubjectIp('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64');
    expect(limitSubjectIp('2001:db8:1:2::7')).toBe('2001:db8:1:2::/64');
    expect(limitSubjectIp('2001:db8:1:2::/64')).toBe('2001:db8:1:2::/64');
    expect(limitSubjectIp('::ffff:192.0.2.1')).toBe('192.0.2.1');
    expect(limitSubjectIp('203.0.113.9')).toBe('203.0.113.9');
    expect(limitSubjectIp(undefined)).toBe('unknown');
  });

  it('give GET /park-scores its own per-minute allowance in the shared API limiter', async () => {
    const l = fakeLimiter();
    await allowRequest(l.binding, '203.0.113.1', undefined, 'park-scores');
    await allowRequest(l.binding, '203.0.113.1');
    expect(l.keys).toEqual(['park-scores:ip:203.0.113.1', 'ip:203.0.113.1']);
    await get('/park-scores?bbox=-0.2,51.4,-0.1,51.5', testEnv({ API_LIMITER: l.binding }), {
      'cf-connecting-ip': '203.0.113.2',
    });
    expect(l.keys.at(-1)).toBe('park-scores:ip:203.0.113.2');
  });

  it('a refused address costs no D1 row, whatever install hash it sends', async () => {
    const e = testEnv({});
    const ip = '203.0.113.50';
    const sent = async (hash: string, db?: D1Database) =>
      postJson(
        '/reports',
        { parkId: PARK, answer: 'yes', installHash: hash },
        db ? testEnv({ DB: db }) : e,
        {
          headers: { 'cf-connecting-ip': ip },
        },
      );
    // Use up the address (20 reports a day per IP; 409s still count).
    for (let i = 0; i < LIMITS.reportsPerDay; i++) await sent(i.toString(16).padStart(64, 'd'));
    const { db, m } = meteredDb();
    const res = await sent('e'.repeat(64), db);
    expect(res.status).toBe(429);
    expect(m.written).toBe(0);
  });
});
