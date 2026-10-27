import { describe, expect, it, vi } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';
import {
  LIMITS,
  consume,
  consumeSubjects,
  orsBudget,
  pruneExpired,
  reserveOrsCalls,
  utcDay,
  windowOf,
} from '../src/limits';
import { rows, testEnv, useHarness } from './helpers';

const h = useHarness();
const db = () => workerEnv.DB;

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

  it('allows everything, quietly, without a database; and when D1 errors (logging only the error name)', async () => {
    expect((await consume(undefined, 'k', 1, 1, window())).allowed).toBe(true);
    const broken = {
      prepare: () => {
        throw new TypeError('secret 51.4617');
      },
    } as unknown as D1Database;
    expect((await consume(broken, 'k', 1, 1, window())).allowed).toBe(true);
    const all = h.logs.join('\n');
    expect(all).toContain('limits_unavailable');
    expect(all).toContain('TypeError');
    expect(all).not.toContain('secret');
  });
});

describe('consumeSubjects', () => {
  const limits = { ip: 3, install: 2 };
  const subjects = (ip: string, installHash?: string) => ({ ip, installHash });

  it('limits install hashes and IPs separately', async () => {
    const lim = { ip: 5, install: 2 };
    const a = subjects('203.0.113.1', 'a'.repeat(64));
    expect((await consumeSubjects(db(), 's', 'day', a, lim)).allowed).toBe(true);
    expect((await consumeSubjects(db(), 's', 'day', a, lim)).allowed).toBe(true);
    // The install limit (2) stops it, from any address.
    expect((await consumeSubjects(db(), 's', 'day', a, lim)).allowed).toBe(false);
    expect(
      (await consumeSubjects(db(), 's', 'day', subjects('203.0.113.9', 'a'.repeat(64)), lim))
        .allowed,
    ).toBe(false);
    // Rotating install hashes from one address: the IP limit (5) stops it. The refusal above
    // already charged this IP once (the IP counter is checked first), so 2 + 1 + 2 more fit.
    expect(
      (await consumeSubjects(db(), 's', 'day', subjects('203.0.113.1', 'b'.repeat(64)), lim))
        .allowed,
    ).toBe(true);
    expect(
      (await consumeSubjects(db(), 's', 'day', subjects('203.0.113.1', 'c'.repeat(64)), lim))
        .allowed,
    ).toBe(true);
    expect(
      (await consumeSubjects(db(), 's', 'day', subjects('203.0.113.1', 'd'.repeat(64)), lim))
        .allowed,
    ).toBe(false);
    // Another IP with a fresh install is untouched.
    expect(
      (await consumeSubjects(db(), 's', 'day', subjects('203.0.113.2', 'e'.repeat(64)), lim))
        .allowed,
    ).toBe(true);
  });

  it('works without an install hash (IP only), and with an unknown IP', async () => {
    for (let i = 0; i < 3; i++) {
      expect((await consumeSubjects(db(), 's', 'hour', { ip: undefined }, limits)).allowed).toBe(
        true,
      );
    }
    expect((await consumeSubjects(db(), 's', 'hour', { ip: undefined }, limits)).allowed).toBe(
      false,
    );
  });

  it('keeps scopes apart', async () => {
    const a = subjects('203.0.113.1', 'a'.repeat(64));
    for (let i = 0; i < 2; i++) await consumeSubjects(db(), 'one', 'day', a, limits);
    expect((await consumeSubjects(db(), 'two', 'day', a, limits)).allowed).toBe(true);
  });

  it('charges an amount, all or nothing', async () => {
    const a = subjects('203.0.113.1', 'a'.repeat(64));
    expect((await consumeSubjects(db(), 's', 'day', a, { ip: 10, install: 5 }, 4)).allowed).toBe(
      true,
    );
    expect((await consumeSubjects(db(), 's', 'day', a, { ip: 10, install: 5 }, 2)).allowed).toBe(
      false,
    );
    expect((await consumeSubjects(db(), 's', 'day', a, { ip: 10, install: 5 }, 1)).allowed).toBe(
      true,
    );
  });

  it('stores only salted hashes of subjects, and the hash changes with the window', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-27T12:00:00Z'));
    const a = subjects('203.0.113.1', 'a'.repeat(64));
    await consumeSubjects(db(), 's', 'hour', a, limits);
    vi.setSystemTime(new Date('2026-10-27T13:00:01Z'));
    await consumeSubjects(db(), 's', 'hour', a, limits);
    const keys = (await rows<{ key: string }>('SELECT key FROM limit_counters')).map((r) => r.key);
    expect(keys).toHaveLength(4);
    for (const key of keys) {
      expect(key).not.toContain('203.0.113.1');
      expect(key).not.toContain('aaaaaaaa');
    }
    const ipHashes = keys.filter((k) => k.startsWith('s-ip:')).map((k) => k.split(':')[2]);
    expect(new Set(ipHashes).size).toBe(2);
  });
});

describe('the global ORS budget', () => {
  it('defaults to 1,800 a day and can be set with ORS_DAILY_BUDGET', () => {
    expect(orsBudget(testEnv())).toBe(1800);
    expect(orsBudget(testEnv({ ORS_DAILY_BUDGET: '50' }))).toBe(50);
    expect(orsBudget(testEnv({ ORS_DAILY_BUDGET: '0' }))).toBe(0);
    expect(orsBudget(testEnv({ ORS_DAILY_BUDGET: 'lots' }))).toBe(LIMITS.orsDailyBudget);
    expect(orsBudget(testEnv({ ORS_DAILY_BUDGET: '-5' }))).toBe(LIMITS.orsDailyBudget);
  });

  it('reserves calls until the budget is spent, all or nothing', async () => {
    const e = testEnv({ ORS_DAILY_BUDGET: '10' });
    expect((await reserveOrsCalls(e, 8)).allowed).toBe(true);
    expect((await reserveOrsCalls(e, 3)).allowed).toBe(false);
    expect((await reserveOrsCalls(e, 2)).allowed).toBe(true);
    expect((await reserveOrsCalls(e, 1)).allowed).toBe(false);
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
