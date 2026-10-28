import { describe, expect, it, vi } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';
import type { Env } from '../src/env';
import {
  CAPPED_SCOPES,
  FAIL_OPEN_PER_MINUTE,
  IP_DAILY_SHARE,
  LIMITS,
  consume,
  consumeSubjects,
  globalCap,
  ipShare,
  orsBudget,
  orsIpShare,
  pruneExpired,
  reserveGraphHopperCalls,
  reserveOrsCalls,
  resetFailOpenBudgets,
  utcDay,
  windowOf,
} from '../src/limits';
import { LIMITS_SECRET, ghEnv, rows, testEnv, useHarness } from './helpers';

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

describe('consumeSubjects', () => {
  const subjects = (ip: string, installHash?: string) => ({ ip, installHash });
  const env = (over: Partial<Env> = {}) => testEnv(over);
  const day = { limit: 2, window: 'day' } as const;
  const counts = async () =>
    (await rows<{ key: string; count: number }>('SELECT key, count FROM limit_counters')).reduce(
      (m, r) => ({ ...m, [r.key.split(':')[0]!]: r.count }),
      {} as Record<string, number>,
    );

  it('limits install hashes and IPs separately', async () => {
    // Reports: 19 rows a report, so a 1,900-row cap gives each address 95 rows: 5 reports.
    const e = env({ REPORTS_DAILY_WRITES: '1900' });
    expect(ipShare(e, 'reports')).toBe(95);
    const a = subjects('203.0.113.1', 'a'.repeat(64));
    expect((await consumeSubjects(e, 'reports', a, day)).allowed).toBe(true);
    expect((await consumeSubjects(e, 'reports', a, day)).allowed).toBe(true);
    // The install limit (2) stops it, from any address.
    expect((await consumeSubjects(e, 'reports', a, day)).allowed).toBe(false);
    const elsewhere = subjects('203.0.113.9', 'a'.repeat(64));
    expect((await consumeSubjects(e, 'reports', elsewhere, day)).allowed).toBe(false);
    // Rotating install hashes from one address: its share (5) stops it. The third request
    // above charged this address although the install counter refused it, so two more fit.
    for (const c of ['b', 'c']) {
      const fresh = subjects('203.0.113.1', c.repeat(64));
      expect((await consumeSubjects(e, 'reports', fresh, day)).allowed).toBe(true);
    }
    expect(
      await consumeSubjects(e, 'reports', subjects('203.0.113.1', 'd'.repeat(64)), day),
    ).toMatchObject({ allowed: false, refusedBy: 'ip' });
    // Another IP with a fresh install is untouched.
    const other = subjects('203.0.113.2', 'e'.repeat(64));
    expect((await consumeSubjects(e, 'reports', other, day)).allowed).toBe(true);
  });

  it('an install refusal still charges the IP; an IP refusal leaves the install counter alone', async () => {
    const e = env({ REPORTS_DAILY_WRITES: '1900' });
    const a = subjects('203.0.113.1', 'a'.repeat(64));
    for (let i = 0; i < 2; i++) await consumeSubjects(e, 'reports', a, day);
    const refused = await consumeSubjects(e, 'reports', a, day);
    expect(refused).toMatchObject({ allowed: false, refusedBy: 'install' });
    expect(refused.retryAfter).toBeGreaterThan(0);
    // The share was charged for all three (in rows), the install counter holds at its limit.
    expect(await counts()).toMatchObject({ 'reports-share': 57, 'reports-install': 2 });
    // An address over its share: refused there, and a fresh install hash costs no row.
    for (const c of ['b', 'c'])
      await consumeSubjects(e, 'reports', subjects('203.0.113.1', c.repeat(64)), day);
    const before = await counts();
    const b = subjects('203.0.113.1', 'f'.repeat(64));
    expect(await consumeSubjects(e, 'reports', b, day)).toMatchObject({
      allowed: false,
      refusedBy: 'ip',
    });
    expect(await counts()).toEqual(before);
  });

  it('takes two round trips: the IP share, then the install counter (batched with the global one)', async () => {
    let roundTrips = 0;
    const real = db();
    const counting = new Proxy(real, {
      get(target, prop) {
        if (prop === 'prepare') {
          return (sql: string) => {
            const stmt = target.prepare(sql);
            return new Proxy(stmt, {
              get(t, p) {
                if (p === 'bind') {
                  return (...args: unknown[]) => {
                    const bound = t.bind(...args);
                    const all = bound.all.bind(bound);
                    bound.all = (async () => {
                      roundTrips++;
                      return all();
                    }) as typeof bound.all;
                    return bound;
                  };
                }
                const v = Reflect.get(t, p) as unknown;
                return typeof v === 'function' ? (v as () => unknown).bind(t) : v;
              },
            });
          };
        }
        if (prop === 'batch') {
          return (stmts: D1PreparedStatement[]) => {
            roundTrips++;
            return target.batch(stmts);
          };
        }
        const value = Reflect.get(target, prop) as unknown;
        return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
      },
    });
    const e = testEnv({ DB: counting });
    expect(
      (await consumeSubjects(e, 'reports', subjects('203.0.113.1', 'a'.repeat(64)), day)).allowed,
    ).toBe(true);
    expect(roundTrips).toBe(2);
  });

  it('works without an install hash (IP only), and with an unknown IP', async () => {
    const e = env({ GEOCODE_DAILY_BUDGET: '60' }); // a share of 3
    for (let i = 0; i < 3; i++) {
      expect((await consumeSubjects(e, 'geocode', { ip: undefined }, undefined)).allowed).toBe(
        true,
      );
    }
    expect((await consumeSubjects(e, 'geocode', { ip: undefined }, undefined)).allowed).toBe(false);
  });

  it('keeps scopes apart', async () => {
    const e = env({ GEOCODE_DAILY_BUDGET: '40' }); // a share of 2
    const a = subjects('203.0.113.1');
    for (let i = 0; i < 2; i++) await consumeSubjects(e, 'geocode', a, undefined);
    expect((await consumeSubjects(e, 'geocode', a, undefined)).allowed).toBe(false);
    expect((await consumeSubjects(e, 'route-home', a, undefined)).allowed).toBe(true);
  });

  it('charges an amount, all or nothing', async () => {
    const e = env({ EVENTS_DAILY_WRITES: '2000' }); // a share of 100 rows
    const a = subjects('203.0.113.1', 'a'.repeat(64));
    const install = { limit: 5, window: 'day' } as const;
    expect((await consumeSubjects(e, 'events', a, install, 4)).allowed).toBe(true);
    expect((await consumeSubjects(e, 'events', a, install, 2)).allowed).toBe(false);
    expect((await consumeSubjects(e, 'events', a, install, 1)).allowed).toBe(true);
  });

  it('stores only HMACs of subjects; the share is per day, the install window may be an hour', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-27T12:00:00Z'));
    const a = subjects('203.0.113.1', 'a'.repeat(64));
    const hourly = { limit: 30, window: 'hour' } as const;
    await consumeSubjects(env(), 'loops', a, hourly);
    vi.setSystemTime(new Date('2026-10-27T13:00:01Z'));
    await consumeSubjects(env(), 'loops', a, hourly);
    await consumeSubjects(testEnv({ LIMITS_SECRET: 'a-different-secret' }), 'loops', a, hourly);
    const keys = (await rows<{ key: string }>('SELECT key FROM limit_counters')).map((r) => r.key);
    expect(keys).toHaveLength(5);
    for (const key of keys) {
      expect(key).not.toContain('203.0.113.1');
      expect(key).not.toContain('aaaaaaaa');
      expect(key).not.toContain(LIMITS_SECRET);
      expect(key).toMatch(/^loops-(share|install):\d+:[a-f0-9]{32}$/);
    }
    // The address's share is one row a day per secret; the install's counter is one per hour.
    expect(keys.filter((k) => k.startsWith('loops-share:'))).toHaveLength(2);
    expect(keys.filter((k) => k.startsWith('loops-install:'))).toHaveLength(3);
  });

  it('skips the per-subject counters (open) and logs it when LIMITS_SECRET is missing', async () => {
    const result = await consumeSubjects(
      testEnv({ LIMITS_SECRET: undefined }),
      'geocode',
      subjects('203.0.113.1'),
      undefined,
    );
    expect(result.allowed).toBe(true);
    // Only the global counter, which needs no secret.
    expect(Object.keys(await counts())).toEqual(['geocode']);
    expect(h.logs.some((l) => l.includes('missing_limits_secret'))).toBe(true);
  });

  describe('one address (review M1)', () => {
    it.each(CAPPED_SCOPES)(
      '%s: one address rotating install hashes gets at most IP_DAILY_SHARE of the cap; others carry on',
      async (scope) => {
        const e = env();
        const cap = globalCap(e, scope);
        const install = { limit: 1_000_000, window: 'day' } as const;
        let allowed = 0;
        for (let i = 0; i < 10_000; i++) {
          const s = subjects('203.0.113.7', i.toString(16).padStart(64, '0'));
          const r = await consumeSubjects(e, scope, s, install);
          if (!r.allowed) {
            expect(r.refusedBy).toBe('ip');
            break;
          }
          allowed++;
        }
        expect(allowed).toBeGreaterThan(0);
        // What one address may spend, at each call's worst case, is a twentieth of the cap.
        expect(allowed * cap.units(1)).toBeLessThanOrEqual(IP_DAILY_SHARE * cap.limit);
        expect(IP_DAILY_SHARE).toBeLessThanOrEqual(0.05);
        const other = subjects('198.51.100.7', 'f'.repeat(64));
        expect((await consumeSubjects(e, scope, other, install)).allowed).toBe(true);
      },
    );

    it('charges the share before the install counter, so rotating hashes costs nothing once refused', async () => {
      const e = env({ GEOCODE_DAILY_BUDGET: '20' }); // a share of 1
      expect(
        (await consumeSubjects(e, 'geocode', subjects('203.0.113.7'), undefined)).allowed,
      ).toBe(true);
      const before = await rows('SELECT * FROM limit_counters');
      for (const c of ['a', 'b', 'c']) {
        const s = subjects('203.0.113.7', c.repeat(64));
        expect((await consumeSubjects(e, 'geocode', s, undefined)).allowed).toBe(false);
      }
      expect(await rows('SELECT * FROM limit_counters')).toEqual(before);
    });

    it('reports the rows its counters wrote, for the caps charged in rows by the caller', async () => {
      const a = subjects('203.0.113.1', 'a'.repeat(64));
      const hourly = { limit: 30, window: 'hour' } as const;
      // First call of the day: two new counter rows (3 written + 1 for the cron's delete each).
      expect((await consumeSubjects(env(), 'loops', a, hourly)).rows).toBe(8);
      // Then increments: 1 row each.
      expect((await consumeSubjects(env(), 'loops', a, hourly)).rows).toBe(2);
      // Loops leave the global counter to the caller.
      expect(Object.keys(await counts()).sort()).toEqual(['loops-install', 'loops-share']);
    });
  });
});

describe('the global ORS budget and per-IP share', () => {
  it('defaults to 1,800 a day, 100 per IP, and can be set', () => {
    expect(orsBudget(testEnv())).toBe(1800);
    expect(orsBudget(testEnv({ ORS_DAILY_BUDGET: '50' }))).toBe(50);
    expect(orsBudget(testEnv({ ORS_DAILY_BUDGET: '0' }))).toBe(0);
    expect(orsBudget(testEnv({ ORS_DAILY_BUDGET: 'lots' }))).toBe(LIMITS.orsDailyBudget);
    expect(orsBudget(testEnv({ ORS_DAILY_BUDGET: '-5' }))).toBe(LIMITS.orsDailyBudget);
    expect(orsIpShare(testEnv())).toBe(100);
    expect(orsIpShare(testEnv({ ORS_DAILY_IP_SHARE: '12' }))).toBe(12);
    expect(orsIpShare(testEnv({ ORS_DAILY_IP_SHARE: 'x' }))).toBe(100);
  });

  it('reserves calls until the budget is spent, all or nothing, naming the limit that refused', async () => {
    const e = testEnv({ ORS_DAILY_BUDGET: '10' });
    expect((await reserveOrsCalls(e, 8, '203.0.113.1')).allowed).toBe(true);
    expect(await reserveOrsCalls(e, 3, '203.0.113.2')).toMatchObject({
      allowed: false,
      refusedBy: 'global',
    });
    expect((await reserveOrsCalls(e, 2, '203.0.113.3')).allowed).toBe(true);
    expect((await reserveOrsCalls(e, 1, '203.0.113.4')).allowed).toBe(false);
  });

  it('refuses an address that has used its share, before touching the global budget', async () => {
    const e = testEnv({ ORS_DAILY_IP_SHARE: '10' });
    expect((await reserveOrsCalls(e, 8, '203.0.113.1')).allowed).toBe(true);
    expect(await reserveOrsCalls(e, 3, '203.0.113.1')).toMatchObject({
      allowed: false,
      refusedBy: 'ip',
    });
    const [budget] = await rows<{ count: number }>(
      "SELECT count FROM limit_counters WHERE key LIKE 'ors:%'",
    );
    expect(budget!.count).toBe(8);
    // Another address has its own share.
    expect((await reserveOrsCalls(e, 3, '203.0.113.2')).allowed).toBe(true);
  });

  it('fails open (M2): no database, a D1 error or no LIMITS_SECRET still allows calls, since ORS cannot bill', async () => {
    for (const e of [
      testEnv({ DB: undefined }),
      testEnv({ DB: broken }),
      testEnv({ LIMITS_SECRET: undefined }),
    ]) {
      resetFailOpenBudgets();
      expect(await reserveOrsCalls(e, 4, '203.0.113.1')).toMatchObject({
        allowed: true,
        unavailable: true,
      });
    }
    // Logged with the budget's name and the error's name only: no message, no coordinates.
    const all = h.logs.join('\n');
    expect(all).toContain('"cause":"limits_unavailable","budget":"ors","failOpen":true');
    expect(all).toContain('missing_limits_secret');
    expect(all).not.toContain('secret 51');
    expect(all).not.toContain('51.4617');
  });

  it('while it fails open, a per-isolate cap of calls a minute still applies (503, not 429)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-28T12:00:05Z'));
    const e = testEnv({ DB: broken });
    expect((await reserveOrsCalls(e, FAIL_OPEN_PER_MINUTE.ors, '203.0.113.1')).allowed).toBe(true);
    expect(await reserveOrsCalls(e, 1, '203.0.113.2')).toMatchObject({
      allowed: false,
      refusedBy: 'global',
    });
    vi.setSystemTime(new Date('2026-10-28T12:01:00Z'));
    expect((await reserveOrsCalls(e, 1, '203.0.113.2')).allowed).toBe(true);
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
