import { describe, expect, it, vi } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';
import type { Env } from '../src/env';
import {
  CAPPED_SCOPES,
  FAIL_OPEN_PER_MINUTE,
  LIMITS,
  REPORT_WRITES,
  checkCap,
  consume,
  globalCap,
  orsBudget,
  pruneExpired,
  reserveGraphHopperCalls,
  reserveOrsCalls,
  resetFailOpenBudgets,
  utcDay,
  windowOf,
} from '../src/limits';
import { ghEnv, rows, testEnv, useHarness } from './helpers';

const h = useHarness();
const db = () => workerEnv.DB;
const broken = {
  prepare: () => {
    throw new TypeError('secret 51.4617');
  },
} as unknown as D1Database;

describe('windows', () => {
  it('an hour window ends on the hour, a day window at UTC midnight', () => {
    const now = Date.parse('2026-10-27T12:34:56Z');
    expect(windowOf('hour', now).endsAt).toBe(Date.parse('2026-10-27T13:00:00Z') / 1000);
    expect(windowOf('day', now).endsAt).toBe(Date.parse('2026-10-28T00:00:00Z') / 1000);
    expect(windowOf('hour', now).id).not.toBe(windowOf('hour', now + 3_600_000).id);
    expect(utcDay(now)).toBe('2026-10-27');
  });
});

describe('consume', () => {
  const window = () => windowOf('hour');

  it('allows up to the limit, then refuses without moving the counter', async () => {
    const results = [];
    for (let i = 0; i < 4; i++) results.push((await consume(db(), 'k', 1, 3, window())).allowed);
    expect(results).toEqual([true, true, true, false]);
    expect(await rows('SELECT count FROM limit_counters WHERE key = ?', 'k')).toEqual([
      { count: 3 },
    ]);
  });

  it('adds amounts, and refuses an amount that does not fit', async () => {
    expect((await consume(db(), 'k', 6, 10, window())).allowed).toBe(true);
    expect((await consume(db(), 'k', 6, 10, window())).allowed).toBe(false);
    expect((await consume(db(), 'k', 4, 10, window())).allowed).toBe(true);
    expect((await consume(db(), 'k', 1, 10, window())).allowed).toBe(false);
    expect(await rows('SELECT count FROM limit_counters')).toEqual([{ count: 10 }]);
  });

  it('refuses an amount larger than the limit even on a fresh key', async () => {
    expect((await consume(db(), 'k', 11, 10, window())).allowed).toBe(false);
    expect(await rows('SELECT * FROM limit_counters')).toHaveLength(0);
  });

  it('keeps keys apart', async () => {
    await consume(db(), 'a', 1, 1, window());
    expect((await consume(db(), 'b', 1, 1, window())).allowed).toBe(true);
    expect((await consume(db(), 'a', 1, 1, window())).allowed).toBe(false);
  });

  it('holds up under concurrent requests: exactly `limit` are let through', async () => {
    const outcomes = await Promise.all(
      Array.from({ length: 25 }, () => consume(db(), 'race', 1, 10, window())),
    );
    expect(outcomes.filter((o) => o.allowed)).toHaveLength(10);
    expect(await rows('SELECT count FROM limit_counters WHERE key = ?', 'race')).toEqual([
      { count: 10 },
    ]);
  });

  it('reports the seconds until the window ends', async () => {
    const result = await consume(db(), 'k', 5, 1, window());
    expect(result.allowed).toBe(false);
    expect(result.retryAfter).toBeGreaterThanOrEqual(1);
    expect(result.retryAfter).toBeLessThanOrEqual(3600);
  });

  it('sets rows to expire a day after their window ends', async () => {
    const w = window();
    await consume(db(), 'k', 1, 5, w);
    expect(await rows('SELECT expires_at FROM limit_counters')).toEqual([
      { expires_at: w.endsAt + 86_400 },
    ]);
  });

  describe('when the counter cannot be read', () => {
    it('fails open by default: no database, or a D1 error (logging only the error name)', async () => {
      const noDb = await consume(undefined, 'k', 1, 1, window());
      expect(noDb).toMatchObject({ allowed: true, unavailable: true });
      const err = await consume(broken, 'k', 1, 1, window());
      expect(err).toMatchObject({ allowed: true, unavailable: true });
      const all = h.logs.join('\n');
      expect(all).toContain('limits_unavailable');
      expect(all).toContain('TypeError');
      expect(all).not.toContain('secret');
    });

    it('fails closed when asked to: nothing is allowed', async () => {
      expect(await consume(undefined, 'k', 1, 1, window(), true)).toMatchObject({
        allowed: false,
        unavailable: true,
      });
      expect(await consume(broken, 'k', 1, 1, window(), true)).toMatchObject({
        allowed: false,
        unavailable: true,
      });
    });

    it('a real refusal is not "unavailable"', async () => {
      await consume(db(), 'k', 1, 1, window());
      const refused = await consume(db(), 'k', 1, 1, window(), true);
      expect(refused.allowed).toBe(false);
      expect(refused.unavailable).toBeUndefined();
    });
  });
});

describe('checkCap', () => {
  const env = (over: Partial<Env> = {}) => testEnv(over);
  const today = () => windowOf('day').id;
  const setGlobal = (scope: string, count: number) =>
    db()
      .prepare('INSERT INTO limit_counters VALUES (?1, ?2, ?3)')
      .bind(`${scope}:${today()}`, count, windowOf('day').endsAt + 86_400)
      .run();

  it('allows while the global cap has room for the worst case, and writes nothing', async () => {
    const e = env({ REPORTS_DAILY_WRITES: '30' });
    expect(globalCap(e, 'reports').units(1)).toBe(REPORT_WRITES);
    expect(await checkCap(e, 'reports')).toMatchObject({ allowed: true });
    expect(await rows('SELECT * FROM limit_counters')).toHaveLength(0);
    await setGlobal('reports', 18);
    expect((await checkCap(e, 'reports')).allowed).toBe(true); // 18 + 12 = 30
    await db().prepare('UPDATE limit_counters SET count = 19').run();
    const refused = await checkCap(e, 'reports');
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfter).toBeGreaterThan(0);
    expect(refused.retryAfter).toBeLessThanOrEqual(86_400);
  });

  it('checks room for a whole events batch', async () => {
    const e = env({ EVENTS_DAILY_WRITES: '31' });
    // 1 for the call, 3 per event.
    expect((await checkCap(e, 'events', 10)).allowed).toBe(true);
    expect((await checkCap(e, 'events', 11)).allowed).toBe(false);
  });

  it('refuses a call larger than the cap without reading D1', async () => {
    expect(await checkCap(env({ DB: broken, LOOPS_DAILY_ROWS: '5' }), 'loops')).toMatchObject({
      allowed: false,
    });
  });

  it('keeps scopes apart', async () => {
    const e = env({ LOOPS_DAILY_ROWS: '12', PARK_SCORES_DAILY_ROWS: '400' });
    await setGlobal('loops', 1);
    expect((await checkCap(e, 'loops')).allowed).toBe(false);
    expect((await checkCap(e, 'park-scores')).allowed).toBe(true);
  });

  it('fails open when D1 is missing or errors (logged)', async () => {
    for (const e of [env({ DB: undefined }), env({ DB: broken })]) {
      expect(await checkCap(e, 'events')).toMatchObject({ allowed: true, unavailable: true });
    }
    expect(h.logs.join('\n')).toContain('limits_unavailable');
  });

  it('every capped scope has a cap and a worst case per call that fits in it', () => {
    for (const scope of CAPPED_SCOPES) {
      const cap = globalCap(env(), scope);
      expect(cap.limit, scope).toBeGreaterThan(0);
      expect(cap.units(1), scope).toBeLessThanOrEqual(cap.limit);
    }
  });
});

describe('the global ORS budget', () => {
  it('defaults to 1,800 a day, and can be lowered', () => {
    expect(orsBudget(testEnv())).toBe(1800);
    expect(orsBudget(testEnv({ ORS_DAILY_BUDGET: '50' }))).toBe(50);
    expect(orsBudget(testEnv({ ORS_DAILY_BUDGET: '0' }))).toBe(0);
    expect(orsBudget(testEnv({ ORS_DAILY_BUDGET: 'lots' }))).toBe(LIMITS.orsDailyBudget);
    expect(orsBudget(testEnv({ ORS_DAILY_BUDGET: '-5' }))).toBe(LIMITS.orsDailyBudget);
  });

  it('reserves calls until the budget is spent, all or nothing, from everyone alike', async () => {
    const e = testEnv({ ORS_DAILY_BUDGET: '10' });
    expect((await reserveOrsCalls(e, 8)).allowed).toBe(true);
    expect(await reserveOrsCalls(e, 3)).toMatchObject({ allowed: false, refusedBy: 'global' });
    expect((await reserveOrsCalls(e, 2)).allowed).toBe(true);
    expect((await reserveOrsCalls(e, 1)).allowed).toBe(false);
    // One global row, no per-caller counter.
    expect(
      await rows<{ key: string; count: number }>('SELECT key, count FROM limit_counters'),
    ).toEqual([{ key: `ors:${windowOf('day').id}`, count: 10 }]);
  });

  it('needs no LIMITS_SECRET', async () => {
    expect(await reserveOrsCalls(testEnv({ LIMITS_SECRET: undefined }), 2)).toMatchObject({
      allowed: true,
    });
    expect(
      (await reserveOrsCalls(testEnv({ LIMITS_SECRET: undefined }), 2)).unavailable,
    ).toBeUndefined();
  });

  it('fails open (M2): no database or a D1 error still allows calls, since ORS cannot bill', async () => {
    for (const e of [testEnv({ DB: undefined }), testEnv({ DB: broken })]) {
      resetFailOpenBudgets();
      expect(await reserveOrsCalls(e, 4)).toMatchObject({ allowed: true, unavailable: true });
    }
    // Logged with the budget's name and the error's name only: no message, no coordinates.
    const all = h.logs.join('\n');
    expect(all).toContain('"cause":"limits_unavailable","budget":"ors","failOpen":true');
    expect(all).not.toContain('secret 51');
    expect(all).not.toContain('51.4617');
  });

  it('while it fails open, a per-isolate cap of calls a minute still applies (503, not 429)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-28T12:00:05Z'));
    const e = testEnv({ DB: broken });
    expect((await reserveOrsCalls(e, FAIL_OPEN_PER_MINUTE.ors)).allowed).toBe(true);
    expect(await reserveOrsCalls(e, 1)).toMatchObject({ allowed: false, refusedBy: 'global' });
    vi.setSystemTime(new Date('2026-10-28T12:01:00Z'));
    expect((await reserveOrsCalls(e, 1)).allowed).toBe(true);
  });
});

describe('the GraphHopper budget when D1 is unavailable (M2)', () => {
  it('fails open by default: the host is fixed-price or not chosen, so it cannot bill', async () => {
    for (const e of [ghEnv({ DB: undefined }), ghEnv({ DB: broken })]) {
      resetFailOpenBudgets();
      expect(await reserveGraphHopperCalls(e, 12)).toMatchObject({
        allowed: true,
        unavailable: true,
      });
    }
    expect(h.logs.join('\n')).toContain(
      '"cause":"limits_unavailable","budget":"graphhopper","failOpen":true',
    );
  });

  it('fails closed when GRAPHHOPPER_METERED is true (a host that bills per request)', async () => {
    const e = ghEnv({ DB: broken, GRAPHHOPPER_METERED: 'true' });
    expect(await reserveGraphHopperCalls(e, 1)).toMatchObject({
      allowed: false,
      refusedBy: 'global',
      unavailable: true,
    });
    expect(h.logs.join('\n')).toContain(
      '"cause":"limits_unavailable","budget":"graphhopper","failOpen":false',
    );
  });

  it('caps calls per isolate while open, and still enforces the budget when D1 works', async () => {
    const e = ghEnv({ DB: broken });
    expect((await reserveGraphHopperCalls(e, FAIL_OPEN_PER_MINUTE.graphhopper)).allowed).toBe(true);
    expect((await reserveGraphHopperCalls(e, 1)).allowed).toBe(false);
    const working = ghEnv({ GRAPHHOPPER_DAILY_BUDGET: '5' });
    expect((await reserveGraphHopperCalls(working, 5)).allowed).toBe(true);
    expect((await reserveGraphHopperCalls(working, 1)).allowed).toBe(false);
  });
});

describe('pruneExpired', () => {
  it('deletes counters whose window ended more than a day ago, and keeps the rest', async () => {
    const now = Math.floor(Date.now() / 1000);
    await db().batch([
      db()
        .prepare('INSERT INTO limit_counters VALUES (?, 1, ?)')
        .bind('old', now - 10),
      db()
        .prepare('INSERT INTO limit_counters VALUES (?, 1, ?)')
        .bind('live', now + 3600),
    ]);
    await pruneExpired(db());
    expect(
      (await rows<{ key: string }>('SELECT key FROM limit_counters')).map((r) => r.key),
    ).toEqual(['live']);
    await pruneExpired(undefined); // no database: nothing happens
  });
});
