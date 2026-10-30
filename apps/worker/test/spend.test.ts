// T33: the spend guards as a whole. Every D1-backed limit is a global daily
// cap (decision 67: none counts a person, an install or an address), so the
// rows written in a day stay inside D1's free 100k even when every cap is hit;
// and each costly feature has a kill switch. The per-row costs in
// `WRITES_PER_UNIT` and the worst cases per request are measured here against
// the real local D1.
import { beforeEach, describe, expect, it } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';
import { LOOPS_CALLS_PER_REQUEST, type GridCell } from '@offlead/core';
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
  WRITES_PER_UNIT,
  dailyWriteBudget,
  dataR2Budget,
  featureOn,
  globalCap,
  graphHopperBudget,
  orsBudget,
} from '../src/limits';
import { GRAPHHOPPER_POOL } from '../src/select';
import {
  CELL,
  CELL_B,
  GH_URL,
  ORIGIN,
  PARK,
  PARK2,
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

let cellCounter = 0;
/** A square nobody has asked for yet in this file, so its loops are not cached. */
const freshCell = (): GridCell => ({
  x: CELL.x + 1 + (cellCounter % 50),
  y: CELL.y + 2 + Math.floor(cellCounter++ / 50),
});

/**
 * Rows the daily cron deletes later: limit counters (a day after their
 * window) and usage tallies (after 13 months, decision 52).
 */
const laterDeletes = async () =>
  (
    await rows<{ n: number }>(
      `SELECT (SELECT COUNT(*) FROM limit_counters) + (SELECT COUNT(*) FROM events_daily) AS n`,
    )
  )[0]!.n;

/**
 * Rows one request writes over its life: what D1 reports now, plus 1 for each
 * new row the daily cron deletes later (a delete is 1 row written).
 */
async function lifetimeWrites(run: (db: D1Database) => Promise<Response>, expectStatus: number) {
  const before = await laterDeletes();
  const { db, m } = meteredDb();
  const res = await run(db);
  expect(res.status).toBe(expectStatus);
  return { lifetime: m.written + ((await laterDeletes()) - before), written: m.written };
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

const loops = (cell: GridCell, e: Env, extra: Record<string, unknown> = {}) =>
  postJson('/loops', { cell, targetMeters: 3000, ...extra }, e);
const report = (parkId: string, e: Env = testEnv()) =>
  postJson('/reports', { parkId, answer: 'yes' }, e);
const BBOX = '/park-scores?bbox=-0.2,51.4,-0.1,51.5';

describe('the daily D1 write plan', () => {
  it('every cap at once stays under D1’s free 100k rows written a day', () => {
    const budget = dailyWriteBudget();
    const total = Object.values(budget).reduce((a, b) => a + b, 0);
    expect(total).toBeLessThanOrEqual(D1_WRITE_PLAN);
    expect(D1_WRITE_PLAN).toBeLessThan(D1_FREE_WRITES_PER_DAY);
    expect(Object.keys(budget).sort()).toEqual(
      ['data-r2', 'events', 'loops', 'ors', 'park-scores', 'reports'].sort(),
    );
    // Telemetry and reports have their own write budgets (T31 S-3), well under the routing ones.
    expect(budget.events).toBe(LIMITS.eventsDailyWrites);
    expect(budget.reports).toBe(LIMITS.reportsDailyWrites);
    expect(budget.events! + budget.reports!).toBeLessThan(D1_FREE_WRITES_PER_DAY / 4);
  });

  it('the loops cap, not the GraphHopper budget, is what stops loads', () => {
    // Each load makes at most 3 calls of GRAPHHOPPER_POOL loops (MORE-LOOPS).
    const perLoad = LOOPS_CALLS_PER_REQUEST * GRAPHHOPPER_POOL;
    expect(perLoad).toBe(90);
    // The cheapest charged call is 2 rows (no request id): the cap's calls, at worst, each a
    // full pool, fit the GraphHopper budget. Our own fixed-price server: it only spreads load.
    expect((LIMITS.loopsDailyRows / 2) * GRAPHHOPPER_POOL).toBeLessThanOrEqual(
      LIMITS.graphHopperDailyBudget,
    );
    expect(LIMITS.graphHopperDailyBudget).toBe(450_000);
    // ORS keeps its budget: the key's 2,000 a day, less a margin.
    expect(LIMITS.orsDailyBudget).toBe(1800);
  });

  it('a park takes at most a few reports a day, and the reports cap many parks', () => {
    expect(LIMITS.reportsPerParkPerDay).toBe(20);
    expect(LIMITS.reportsDailyWrites / REPORT_WRITES).toBeGreaterThan(
      10 * LIMITS.reportsPerParkPerDay,
    );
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
  });
});

describe('rows written per request, measured', () => {
  beforeEach(async () => {
    // Today's global counters exist already: the steady state, not the first request of the day.
    await report(PARK);
    await postJson('/events', { events: [{ name: 'app_open' }] });
    expect((await loops(freshCell(), ghEnv())).status).toBe(200);
  });

  it('a charged /loops load and its two follow-ups: at most LOOPS_WORST_ROWS, and charged it', async () => {
    const requestId = crypto.randomUUID();
    const before = await globalCount('loops');
    const { lifetime, written } = await lifetimeWrites(async (db) => {
      let last: Response | undefined;
      for (let call = 0; call < LOOPS_CALLS_PER_REQUEST; call++) {
        last = await loops(freshCell(), ghEnv({ DB: db }), { requestId });
      }
      return last!;
    }, 200);
    expect(h.callsOf('graphhopper').length).toBeGreaterThan(0);
    expect(lifetime).toBeLessThanOrEqual(LOOPS_WORST_ROWS);
    const charged = (await globalCount('loops')) - before;
    expect(charged).toBeGreaterThanOrEqual(lifetime);
    expect(charged).toBeLessThanOrEqual(LOOPS_WORST_ROWS);
    expect(written).toBeGreaterThan(0);
  });

  it('the loops cap is charged the rows a load really writes (review M1)', async () => {
    const before = await globalCount('loops');
    const { lifetime } = await lifetimeWrites(
      (db) => loops(freshCell(), ghEnv({ DB: db }), { requestId: crypto.randomUUID() }),
      200,
    );
    const charged = (await globalCount('loops')) - before;
    // Never less than it wrote (the counter is honest), never more than the worst case.
    expect(charged).toBeGreaterThanOrEqual(lifetime);
    expect(charged).toBeLessThan(LOOPS_WORST_ROWS);
    // So the rows cap serves a launch day of real loads, and park scores last as long (S4).
    expect(LIMITS.loopsDailyRows / charged).toBeGreaterThanOrEqual(LAUNCH_LOADS);
    expect(LIMITS.parkScoresDailyRows / PARK_SCORES_MIN_ROWS).toBeGreaterThanOrEqual(
      LIMITS.loopsDailyRows / LOOPS_WORST_ROWS,
    );
  });

  it('a report: at most REPORT_WRITES rows, which is what it is charged', async () => {
    // The first report on a park is the worst case: its day counter and its totals row are new.
    expect(await rows('SELECT * FROM park_scores WHERE park_id = ?', PARK2)).toHaveLength(0);
    const before = await globalCount('reports');
    const { lifetime } = await lifetimeWrites((db) => report(PARK2, testEnv({ DB: db })), 201);
    // +1: the report row is purged after 90 days.
    expect(lifetime + 1).toBeLessThanOrEqual(REPORT_WRITES);
    expect(lifetime + 1).toBeGreaterThan(REPORT_WRITES - 3); // the charge is not far above the cost
    expect((await globalCount('reports')) - before).toBe(REPORT_WRITES);
    // A park the pipeline moved: its totals row moves with the next report (S6), within the charge.
    await workerEnv.DB.prepare('UPDATE parks SET lat = lat + 0.001 WHERE park_id = ?')
      .bind(PARK2)
      .run();
    const moved = await lifetimeWrites((db) => report(PARK2, testEnv({ DB: db })), 201);
    expect(moved.lifetime + 1).toBeLessThanOrEqual(REPORT_WRITES);
  });

  it('events with made-up labels: at most their worst case, per call and per event', async () => {
    for (const n of [1, 50]) {
      const events = Array.from({ length: n }, (_, i) => ({
        name: i % 2 ? 'loops_shown' : 'share_sent',
        dim: `zz${i}`,
      }));
      const before = await globalCount('events');
      const { lifetime, written } = await lifetimeWrites(
        (db) => postJson('/events', { events }, testEnv({ DB: db })),
        202,
      );
      expect(lifetime).toBeLessThanOrEqual(EVENTS_WRITES_PER_CALL + n * EVENTS_WRITES_PER_EVENT);
      // Charged what it wrote today, not its worst case.
      expect((await globalCount('events')) - before).toBeGreaterThanOrEqual(written);
    }
  });

  it('a returning tally’s events are charged far less than their worst case', async () => {
    const body = { events: [{ name: 'app_open' }, { name: 'walk_started' }] };
    expect((await postJson('/events', body)).status).toBe(202);
    const before = await globalCount('events');
    const { lifetime } = await lifetimeWrites(
      (db) => postJson('/events', body, testEnv({ DB: db })),
      202,
    );
    const charged = (await globalCount('events')) - before;
    expect(charged).toBeGreaterThanOrEqual(lifetime);
    expect(charged).toBeLessThan((EVENTS_WRITES_PER_CALL + 2 * EVENTS_WRITES_PER_EVENT) / 2);
  });

  it('a park-scores call', async () => {
    await get(BBOX);
    const { lifetime } = await lifetimeWrites((db) => get(BBOX, testEnv({ DB: db })), 200);
    expect(lifetime).toBeLessThanOrEqual(WRITES_PER_UNIT.parkScoresPerCall);
  });
});

describe('global daily caps: once spent, everyone waits until 00:00 UTC', () => {
  it('reports: stop at the write budget, and every refusal writes nothing', async () => {
    const e = (db?: D1Database) =>
      testEnv({ ...(db ? { DB: db } : {}), REPORTS_DAILY_WRITES: String(3 * REPORT_WRITES) });
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) statuses.push((await report(PARK, e())).status);
    expect(statuses).toEqual([201, 201, 201]);
    for (const park of [PARK, PARK2, PARK]) {
      const { db, m } = meteredDb();
      const res = await report(park, e(db));
      expect(res.status).toBe(429);
      expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0);
      expect(m.written).toBe(0);
    }
    expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(3);
  });

  it('reports: each park takes at most 20 a day; the 21st writes nothing; other parks carry on (L-11)', async () => {
    for (let i = 0; i < LIMITS.reportsPerParkPerDay; i++) {
      expect((await report(PARK)).status).toBe(201);
    }
    const { db, m } = meteredDb();
    const refused = await report(PARK, testEnv({ DB: db }));
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: string; message: string }).error).toBe('conflict');
    expect(m.written).toBe(0);
    expect((await report(PARK2)).status).toBe(201);
    const totals = await rows<{ park_id: string; yes: number }>(
      'SELECT park_id, "yes" FROM park_scores ORDER BY park_id',
    );
    expect(totals).toEqual([
      { park_id: PARK, yes: LIMITS.reportsPerParkPerDay },
      { park_id: PARK2, yes: 1 },
    ]);
    expect(h.logs.some((l) => l.includes('"refusedBy":"park"'))).toBe(true);
  });

  it('events: stop at the write budget; loops keep working', async () => {
    const e = testEnv({ EVENTS_DAILY_WRITES: '20' });
    const statuses: number[] = [];
    for (let i = 0; i < 20; i++) {
      const res = await postJson('/events', { events: [{ name: 'share_sent', dim: 'photo' }] }, e);
      statuses.push(res.status);
    }
    expect(statuses[0]).toBe(202);
    expect(statuses.at(-1)).toBe(429);
    // Charged in rows written after each call, gated on room for the worst case before it.
    expect(await globalCount('events')).toBeLessThanOrEqual(20);
    expect((await loops(CELL, e)).status).toBe(200);
  });

  it('loops: stop at the daily rows cap, before any upstream call', async () => {
    // A load with a request id writes 6 rows and needs room for 12 (its worst case):
    // the third finds 12 used, and 12 more would pass 23.
    const e = testEnv({ LOOPS_DAILY_ROWS: String(2 * LOOPS_WORST_ROWS - 1) });
    for (let i = 0; i < 2; i++) {
      expect((await loops(freshCell(), e, { requestId: crypto.randomUUID() })).status).toBe(200);
    }
    h.calls.length = 0;
    const res = await loops(freshCell(), e, { requestId: crypto.randomUUID() });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(h.calls).toHaveLength(0);
  });

  it('park-scores: charges the rows its query read, and stops when the day’s rows are spent', async () => {
    const e = testEnv({ PARK_SCORES_DAILY_ROWS: String(2 * PARK_SCORES_MIN_ROWS) });
    expect((await get(BBOX, e)).status).toBe(200);
    expect(await globalCount('park-scores')).toBeGreaterThanOrEqual(PARK_SCORES_MIN_ROWS);
    expect((await get(BBOX, e)).status).toBe(200);
    const { db, m } = meteredDb();
    expect(
      (await get(BBOX, testEnv({ DB: db, PARK_SCORES_DAILY_ROWS: e.PARK_SCORES_DAILY_ROWS })))
        .status,
    ).toBe(429);
    expect(m.written).toBe(0);
  });

  it('GraphHopper: a spent budget falls back to ORS; GraphHopper is never called past it', async () => {
    const e = ghEnv({ GRAPHHOPPER_DAILY_BUDGET: '3' });
    expect((await loops(CELL, e)).status).toBe(200);
    expect(h.callsOf('graphhopper')).toHaveLength(0); // 6 seeds do not fit in 3
    expect(h.callsOf('ors').length).toBeGreaterThan(0);
    expect(h.calls.every((c) => !c.url.startsWith(GH_URL))).toBe(true);
  });
});

describe('kill switches', () => {
  const cases = (e: Env) =>
    [
      ['routing', 'POST /loops', () => loops(CELL, e)],
      ['reports', 'POST /reports', () => report(PARK, e)],
      ['reports', 'GET /park-scores', () => get(BBOX, e)],
      ['events', 'POST /events', () => postJson('/events', { events: [{ name: 'app_open' }] }, e)],
    ] as const;

  it('are on unless set to off (any case), one variable per feature', () => {
    expect(KILL_SWITCHES).toEqual({
      routing: 'ROUTING_SERVING',
      reports: 'REPORTS_SERVING',
      events: 'EVENTS_SERVING',
    });
    expect(featureOn(testEnv(), 'routing')).toBe(true);
    expect(featureOn(testEnv({ ROUTING_SERVING: 'on' }), 'routing')).toBe(true);
    for (const off of ['off', 'OFF', ' Off ', 'false', '0', 'no']) {
      expect(featureOn(testEnv({ ROUTING_SERVING: off }), 'routing')).toBe(false);
    }
    expect(featureOn(testEnv({ ROUTING_SERVING: 'off' }), 'reports')).toBe(true);
  });

  it('answer 503 before any D1 statement or upstream call', async () => {
    const { db, m } = meteredDb();
    const e = testEnv({
      DB: db,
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
    expect(h.calls).toHaveLength(0);
    // Health is not behind a switch.
    expect((await get('/health', e)).status).toBe(200);
  });

  it('one switch leaves the other features working', async () => {
    const e = testEnv({ EVENTS_SERVING: 'off' });
    expect((await loops(CELL, e)).status).toBe(200);
    expect((await get(BBOX, e)).status).toBe(200);
  });

  it('still answer CORS preflights, so the app can read the 503', async () => {
    const res = await send(
      '/loops',
      {
        method: 'OPTIONS',
        headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST' },
      },
      testEnv({ ROUTING_SERVING: 'off' }),
    );
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
  });
});

describe('no limit counts a person (decision 67)', () => {
  const OLD_CLIENT = { 'cf-connecting-ip': '203.0.113.77' };
  const HASH = 'ab'.repeat(32);
  /** Every route that counts, once, as an old build would call it (IP header, install hash). */
  const mix = async (requestId: string, old: boolean) => {
    const headers = old ? OLD_CLIENT : {};
    const extra = old ? { installHash: HASH } : {};
    const init = { headers };
    const e = ghEnv();
    expect(
      (await postJson('/loops', { cell: CELL_B, targetMeters: 3000, requestId, ...extra }, e, init))
        .status,
    ).toBe(200);
    expect(
      (await postJson('/loops', { cell: CELL_B, targetMeters: 3000, requestId, ...extra }, e, init))
        .status,
    ).toBe(200);
    expect(
      (await postJson('/reports', { parkId: PARK, answer: 'no', ...extra }, e, init)).status,
    ).toBe(201);
    expect(
      (await postJson('/events', { events: [{ name: 'app_open' }], ...extra }, e, init)).status,
    ).toBe(202);
    expect((await get(BBOX, e, headers)).status).toBe(200);
    return (await rows<{ key: string }>('SELECT key FROM limit_counters ORDER BY key')).map(
      (r) => r.key,
    );
  };
  const clear = () =>
    workerEnv.DB.batch(
      ['limit_counters', 'offlead_reports', 'park_scores', 'events_daily'].map((t) =>
        workerEnv.DB.prepare(`DELETE FROM ${t}`),
      ),
    );

  it('every counter key is a global cap, a park’s day count, or a request id', async () => {
    const keys = await mix(crypto.randomUUID(), true);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      expect(key).toMatch(
        /^(?:(?:loops|reports|events|park-scores|data-r2|ors|graphhopper):\d+|reports-park:\d+:(?:osm|os):[a-z0-9]+|loops-req:[a-f0-9]{32})$/,
      );
      expect(key).not.toContain('203.0.113');
      expect(key).not.toContain('abab');
    }
    expect(keys.filter((k) => k.startsWith('loops-req:'))).toHaveLength(1);
    expect(keys.filter((k) => k.startsWith('reports-park:'))).toEqual([
      expect.stringMatching(new RegExp(`:${PARK}$`)),
    ]);
  });

  it('an IP header or an install hash changes nothing that is stored', async () => {
    const requestId = crypto.randomUUID();
    const plain = await mix(requestId, false);
    const tables = async () => ({
      reports: await rows('SELECT park_id, answer, created_at, day FROM offlead_reports'),
      events: await rows('SELECT * FROM events_daily'),
    });
    const plainTables = await tables();
    await clear();
    const old = await mix(requestId, true);
    // Same keys (the second run's loops come from the cache, so router counters may be missing).
    const routerFree = (keys: string[]) => keys.filter((k) => !/^(ors|graphhopper):/.test(k));
    expect(routerFree(old)).toEqual(routerFree(plain));
    expect(await tables()).toEqual(plainTables);
  });
});
