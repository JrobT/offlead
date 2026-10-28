import { describe, expect, it, vi } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';
import {
  FAIL_OPEN_PER_MINUTE,
  LIMITS,
  consume,
  consumeSubjects,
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
  const limits = { ip: 3, install: 2 };
  const subjects = (ip: string, installHash?: string) => ({ ip, installHash });
  const env = () => testEnv();

  it('limits install hashes and IPs separately', async () => {
    const lim = { ip: 5, install: 2 };
    const a = subjects('203.0.113.1', 'a'.repeat(64));
    expect((await consumeSubjects(env(), 's', 'day', a, lim)).allowed).toBe(true);
    expect((await consumeSubjects(env(), 's', 'day', a, lim)).allowed).toBe(true);
    // The install limit (2) stops it, from any address.
    expect((await consumeSubjects(env(), 's', 'day', a, lim)).allowed).toBe(false);
    expect(
      (await consumeSubjects(env(), 's', 'day', subjects('203.0.113.9', 'a'.repeat(64)), lim))
        .allowed,
    ).toBe(false);
    // Rotating install hashes from one address: the IP limit (5) stops it. The third request
    // above charged this IP although the install counter refused it (both are charged),
    // so the IP has used 3: two more fit, then it is stopped.
    for (const c of ['b', 'c']) {
      expect(
        (await consumeSubjects(env(), 's', 'day', subjects('203.0.113.1', c.repeat(64)), lim))
          .allowed,
      ).toBe(true);
    }
    expect(
      (await consumeSubjects(env(), 's', 'day', subjects('203.0.113.1', 'd'.repeat(64)), lim))
        .allowed,
    ).toBe(false);
    // Another IP with a fresh install is untouched.
    expect(
      (await consumeSubjects(env(), 's', 'day', subjects('203.0.113.2', 'e'.repeat(64)), lim))
        .allowed,
    ).toBe(true);
  });

  it('an install refusal still charges the IP; an IP refusal leaves the install counter alone', async () => {
    const a = subjects('203.0.113.1', 'a'.repeat(64));
    for (let i = 0; i < 2; i++) await consumeSubjects(env(), 's', 'day', a, { ip: 10, install: 2 });
    const refused = await consumeSubjects(env(), 's', 'day', a, { ip: 10, install: 2 });
    expect(refused).toMatchObject({ allowed: false, refusedBy: 'install' });
    expect(refused.retryAfter).toBeGreaterThan(0);
    const counts = async () =>
      (await rows<{ count: number }>('SELECT count FROM limit_counters'))
        .map((c) => c.count)
        .sort();
    // The IP counter was charged for all three, the install counter holds at its limit.
    expect(await counts()).toEqual([2, 3]);
    // An address over its limit: refused at the IP, and a fresh install hash costs no row.
    const b = subjects('203.0.113.1', 'b'.repeat(64));
    expect(await consumeSubjects(env(), 's', 'day', b, { ip: 3, install: 2 })).toMatchObject({
      allowed: false,
      refusedBy: 'ip',
    });
    expect(await counts()).toEqual([2, 3]);
  });

  it('takes two round trips: the IP counter, then the install counter (batched with the global one)', async () => {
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
      (await consumeSubjects(e, 'reports', 'day', subjects('203.0.113.1', 'a'.repeat(64)), limits))
        .allowed,
    ).toBe(true);
    expect(roundTrips).toBe(2);
  });

  it('works without an install hash (IP only), and with an unknown IP', async () => {
    for (let i = 0; i < 3; i++) {
      expect((await consumeSubjects(env(), 's', 'hour', { ip: undefined }, limits)).allowed).toBe(
        true,
      );
    }
    expect((await consumeSubjects(env(), 's', 'hour', { ip: undefined }, limits)).allowed).toBe(
      false,
    );
  });

  it('keeps scopes apart', async () => {
    const a = subjects('203.0.113.1', 'a'.repeat(64));
    for (let i = 0; i < 2; i++) await consumeSubjects(env(), 'one', 'day', a, limits);
    expect((await consumeSubjects(env(), 'two', 'day', a, limits)).allowed).toBe(true);
  });

  it('charges an amount, all or nothing', async () => {
    const a = subjects('203.0.113.1', 'a'.repeat(64));
    const lim = { ip: 10, install: 5 };
    expect((await consumeSubjects(env(), 's', 'day', a, lim, 4)).allowed).toBe(true);
    expect((await consumeSubjects(env(), 's', 'day', a, lim, 2)).allowed).toBe(false);
    expect((await consumeSubjects(env(), 's', 'day', a, lim, 1)).allowed).toBe(true);
  });

  it('stores only HMACs of subjects, and the hash changes with the window and the secret', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-27T12:00:00Z'));
    const a = subjects('203.0.113.1', 'a'.repeat(64));
    await consumeSubjects(env(), 's', 'hour', a, limits);
    vi.setSystemTime(new Date('2026-10-27T13:00:01Z'));
    await consumeSubjects(env(), 's', 'hour', a, limits);
    await consumeSubjects(testEnv({ LIMITS_SECRET: 'a-different-secret' }), 's', 'hour', a, limits);
    const keys = (await rows<{ key: string }>('SELECT key FROM limit_counters')).map((r) => r.key);
    expect(keys).toHaveLength(6);
    for (const key of keys) {
      expect(key).not.toContain('203.0.113.1');
      expect(key).not.toContain('aaaaaaaa');
      expect(key).not.toContain(LIMITS_SECRET);
      expect(key).toMatch(/^s-(ip|install):\d+:[a-f0-9]{32}$/);
    }
    // Same IP: a different hash in each window, and under another secret.
    const ipHashes = keys.filter((k) => k.startsWith('s-ip:')).map((k) => k.split(':')[2]);
    expect(new Set(ipHashes).size).toBe(3);
  });

  it('skips the counters (open) and logs it when LIMITS_SECRET is missing', async () => {
    const result = await consumeSubjects(
      testEnv({ LIMITS_SECRET: undefined }),
      's',
      'day',
      subjects('203.0.113.1'),
      limits,
    );
    expect(result.allowed).toBe(true);
    expect(await rows('SELECT * FROM limit_counters')).toHaveLength(0);
    expect(h.logs.some((l) => l.includes('missing_limits_secret'))).toBe(true);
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
