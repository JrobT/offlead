import { describe, expect, it, vi } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';
import { ApiErrorSchema, EventName, isAllowedDim } from '@offlead/core';
import { EVENT_DIMS, OTHER_DIM, storedDim } from '../src/events';
import { EVENTS_WRITES_PER_CALL, EVENTS_WRITES_PER_EVENT } from '../src/limits';
import { COORD_NEEDLES, ORIGIN, PARK, postJson, rows, send, testEnv, useHarness } from './helpers';

const h = useHarness();

/** What an old build still sends alongside its events: stripped by the schema (decision 67). */
const OLD_HASH = 'a'.repeat(64);

const ev = (name: string, extra: Record<string, unknown> = {}) => ({ name, ...extra });
const batch = (events: unknown[]) => ({ events });
const post = (payload: unknown, e = testEnv(), init: RequestInit = {}) =>
  postJson('/events', payload, e, init);

type Row = {
  day: string;
  event: string;
  dim: string;
  count: number;
  value_sum: number;
};
const daily = () => rows<Row>('SELECT * FROM events_daily ORDER BY event, dim');

describe('POST /events', () => {
  it('accepts a batch with 202 and counts it per event and dimension', async () => {
    const res = await post(
      batch([
        ev('app_open'),
        ev('app_open'),
        ev('loops_shown', { dim: '3_<2s', value: 1200 }),
        ev('loops_shown', { dim: '3_<2s', value: 800 }),
        ev('loops_shown', { dim: '2_<2s', value: 500 }),
        ev('walk_completed', { dim: '40-60min' }),
      ]),
    );
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ accepted: 6 });

    const out = await daily();
    expect(out.map((r) => [r.event, r.dim, r.count, r.value_sum])).toEqual([
      ['app_open', '', 2, 0],
      ['loops_shown', '2_<2s', 1, 500],
      ['loops_shown', '3_<2s', 2, 2000],
      ['walk_completed', '40-60min', 1, 0],
    ]);
    expect(out.every((r) => r.day === new Date().toISOString().slice(0, 10))).toBe(true);
  });

  it('records every F15 event as the client sends it, and stores no coordinates, hashes or raw ids', async () => {
    const hash = '3f9a1c7e5b2d48a6c0e1f7d93b5a2c64e8d1f0a7b3c95e2d6f4a8b1c0d7e9f23';
    // One call per event name, shaped exactly as apps/web/src/lib/telemetry sends them,
    // plus the junk a buggy client might add: it must not reach the tables.
    const sent = [
      ev('app_open'),
      ev('loops_shown', { dim: '3_2-5s', value: 3400, lat: 51.461734, lng: -0.138529 }),
      ev('loop_selected', { dim: '1', loopId: 'l_1abc9xyz2k' }),
      ev('walk_started'),
      ev('walk_completed', {
        dim: '40-60min',
        value: 96,
        walkId: '3b0c6f0e-2f7a-4c1d-8e9b-5a6d7c8e9f01',
      }),
      ev('share_sent', { dim: 'graphic' }),
      ev('offlead_report', { parkId: PARK }),
    ];
    expect(sent.map((e) => e.name).sort()).toEqual([...EventName.options].sort());

    // An old build also sends its install hash, from an address: neither is kept.
    const res = await post({ installHash: hash, events: sent }, testEnv(), {
      headers: { 'cf-connecting-ip': '203.0.113.9' },
    });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ accepted: 7 });

    const out = await daily();
    expect(out.map((r) => [r.event, r.dim, r.count, r.value_sum])).toEqual([
      ['app_open', '', 1, 0],
      ['loop_selected', '1', 1, 0],
      ['loops_shown', '3_2-5s', 1, 3400],
      ['offlead_report', '', 1, 0],
      ['share_sent', 'graphic', 1, 0],
      ['walk_completed', '40-60min', 1, 96],
      ['walk_started', '', 1, 0],
    ]);

    // Everything the Worker keeps: the tallies and the limit counters.
    const stored = JSON.stringify([...out, ...(await rows('SELECT * FROM limit_counters'))]);
    for (const needle of [
      ...COORD_NEEDLES,
      hash,
      hash.slice(0, 16),
      '203.0.113.9',
      PARK,
      'osm:',
      'l_1abc9xyz2k',
      '3b0c6f0e',
    ]) {
      expect(stored).not.toContain(needle);
    }
    // And no column could hold a position, an id or an install count: plain tallies (decision 67).
    const columns = (
      await rows<{ name: string }>("SELECT name FROM pragma_table_info('events_daily')")
    ).map((c) => c.name);
    expect(columns.sort()).toEqual(['count', 'day', 'dim', 'event', 'value_sum']);
    expect(await rows("SELECT name FROM sqlite_master WHERE name = 'events_seen'")).toEqual([]);
  });

  it('adds to the same day`s row across batches', async () => {
    await post(batch([ev('app_open')]));
    await post(batch([ev('app_open'), ev('app_open')]));
    expect((await daily())[0]).toMatchObject({ event: 'app_open', count: 3 });
  });

  it('starts new rows on a new UTC day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-27T23:59:00Z'));
    await post(batch([ev('app_open')]));
    vi.setSystemTime(new Date('2026-10-28T00:01:00Z'));
    await post(batch([ev('app_open')]));
    const days = (await daily()).map((r) => r.day);
    expect(days.sort()).toEqual(['2026-10-27', '2026-10-28']);
  });

  it('accepts up to 50 events and rejects 51 or none', async () => {
    const fifty = Array.from({ length: 50 }, () => ev('app_open'));
    expect((await post(batch(fifty))).status).toBe(202);
    expect((await daily())[0]!.count).toBe(50);
    expect((await post(batch([...fifty, ev('app_open')]))).status).toBe(400);
    expect((await post(batch([]))).status).toBe(400);
  });

  it.each(Object.values(EventName.enum))('accepts the event name %s', async (name) => {
    expect((await post(batch([ev(name)]))).status).toBe(202);
  });

  it.each([
    ['not JSON', 'nope{'],
    ['unknown event name', batch([ev('page_view')])],
    ['missing events', {}],
    ['negative value', batch([ev('loops_shown', { value: -1 })])],
    ['absurd value', batch([ev('loops_shown', { value: 1e300 })])],
    ['non-numeric value', batch([ev('loops_shown', { value: 'fast' })])],
    ['dim over 32 characters', batch([ev('app_open', { dim: 'x'.repeat(33) })])],
    ['events not an array', { events: 'app_open' }],
  ])('rejects %s with 400 invalid_request and stores nothing', async (_name, payload) => {
    const res = await post(payload);
    expect(res.status).toBe(400);
    expect(ApiErrorSchema.parse(await res.json()).error).toBe('invalid_request');
    expect(await daily()).toHaveLength(0);
    expect(await rows('SELECT * FROM limit_counters')).toHaveLength(0);
  });

  describe('dimensions are bucket labels, never coordinates', () => {
    it.each(['40-60min', '2', 'graphic', '<1km', '5000steps', 'a_b+c', '10-20'])(
      'allows %j',
      async (dim) => {
        expect(isAllowedDim(dim)).toBe(true);
        expect((await post(batch([ev('walk_completed', { dim })]))).status).toBe(202);
      },
    );

    it.each([
      '51.4617',
      '-0.1385',
      '51.4617,-0.1385',
      '51.4617 -0.1385',
      '123456',
      '510000000',
      'SW4 0AA',
      'a/b',
      '',
      '😀',
    ])('rejects %j', async (dim) => {
      expect(isAllowedDim(dim)).toBe(false);
      const res = await post(batch([ev('walk_completed', { dim })]));
      expect(res.status).toBe(400);
      const err = ApiErrorSchema.parse(await res.json());
      expect(err.message).toContain('events.0.dim');
      expect(err.message).not.toContain(dim === '' ? '\u0000' : dim); // the value is never echoed
      expect(await daily()).toHaveLength(0);
    });

    it('drops unknown fields such as lat and lng instead of storing them', async () => {
      const res = await post(
        batch([ev('app_open', { lat: 51.461734, lng: -0.138529, deviceId: 'abc' })]),
      );
      expect(res.status).toBe(202);
      const [row] = await daily();
      expect(Object.keys(row!).sort()).toEqual(['count', 'day', 'dim', 'event', 'value_sum']);
      expect(JSON.stringify(row)).not.toContain('51.46');
    });
  });

  describe('few statements, however many groups', () => {
    it('writes a batch of 50 different (event, dim) groups with one statement, using json_each', async () => {
      const seen: string[] = [];
      const real = workerEnv.DB;
      const counting = new Proxy(real, {
        get(target, prop) {
          const value = Reflect.get(target, prop, target) as unknown;
          if (prop === 'prepare') {
            return (sql: string) => {
              seen.push(sql);
              return target.prepare(sql);
            };
          }
          return typeof value === 'function'
            ? (value as (...a: unknown[]) => unknown).bind(target)
            : value;
        },
      });
      const labels = [...EVENT_DIMS.loops_shown].slice(0, 48);
      const events = [
        ...labels.map((dim, i) => ev('loops_shown', { dim, value: i })),
        ev('loop_selected', { dim: '0', value: 48 }),
        ev('loop_selected', { dim: '1', value: 49 }),
      ];
      const res = await post(batch(events), testEnv({ DB: counting }));
      expect(res.status).toBe(202);
      const eventStatements = seen.filter((sql) => /events_/.test(sql));
      expect(eventStatements).toHaveLength(1);
      for (const sql of eventStatements) expect(sql).toContain('json_each');
      const out = await daily();
      expect(out).toHaveLength(50);
      expect(out.every((r) => r.count === 1)).toBe(true);
      expect(out.reduce((sum, r) => sum + r.value_sum, 0)).toBe((49 * 50) / 2);
    });

    it('aggregates repeated groups in one batch before writing', async () => {
      await post(
        batch(Array.from({ length: 30 }, () => ev('loops_shown', { dim: '3', value: 10 }))),
      );
      expect((await daily())[0]).toMatchObject({ count: 30, value_sum: 300 });
    });
  });

  describe('dimension allow-list (T31 S-3)', () => {
    it('lists every label the app sends, and nothing that could carry a position or an id', () => {
      expect(Object.keys(EVENT_DIMS).sort()).toEqual([...EventName.options].sort());
      for (const labels of Object.values(EVENT_DIMS)) {
        for (const label of labels) expect(isAllowedDim(label)).toBe(true);
      }
      // The app's buckets (apps/web/src/lib/telemetry/buckets.ts).
      expect(storedDim('loops_shown', '3_2-5s')).toBe('3_2-5s');
      expect(storedDim('loops_shown', '12_10s+')).toBe('12_10s+');
      expect(storedDim('walk_completed', '90+min')).toBe('90+min');
      expect(storedDim('share_sent', 'photo')).toBe('photo');
      expect(storedDim('loop_selected', '11')).toBe('11');
      expect(storedDim('app_open', undefined)).toBe('');
    });

    it('stores a made-up label as "other": the event counts, but adds no row of its own', async () => {
      const made = Array.from({ length: 50 }, (_, i) => ev('loops_shown', { dim: `x${i}` }));
      expect((await post(batch(made))).status).toBe(202);
      await post(batch([ev('app_open', { dim: 'abc' }), ev('loop_selected', { dim: '99' })]));
      const out = await daily();
      expect(out.map((r) => [r.event, r.dim, r.count])).toEqual([
        ['app_open', OTHER_DIM, 1],
        ['loop_selected', OTHER_DIM, 1],
        ['loops_shown', OTHER_DIM, 50],
      ]);
    });
  });

  describe('plain tallies: nothing tells two senders apart (decision 67)', () => {
    it('strips the install hash an old build still sends, and counts its events like anyone else’s', async () => {
      await post({ installHash: OLD_HASH, events: [ev('app_open')] });
      await post({ installHash: 'b'.repeat(64), events: [ev('app_open')] });
      await post(batch([ev('app_open')]));
      expect(await daily()).toMatchObject([{ event: 'app_open', dim: '', count: 3 }]);
      const stored = JSON.stringify([
        ...(await daily()),
        ...(await rows('SELECT * FROM limit_counters')),
      ]);
      expect(stored).not.toContain('aaaaaaaa');
      expect(stored).not.toContain('bbbbbbbb');
    });

    it('keeps only the global events counter in limit_counters', async () => {
      await post({ installHash: OLD_HASH, events: [ev('app_open')] }, testEnv(), {
        headers: { 'cf-connecting-ip': '203.0.113.5' },
      });
      const keys = (await rows<{ key: string }>('SELECT key FROM limit_counters')).map(
        (r) => r.key,
      );
      expect(keys).toHaveLength(1);
      expect(keys[0]).toMatch(/^events:\d+$/);
    });
  });

  describe('the global daily write budget (the only limit)', () => {
    const globalCount = async () =>
      (
        await rows<{ count: number }>(
          "SELECT count FROM limit_counters WHERE key GLOB 'events:[0-9]*'",
        )
      )[0]?.count ?? 0;

    it('stops at the cap with 429 and Retry-After; a new address or install hash does not help', async () => {
      const e = testEnv({ EVENTS_DAILY_WRITES: '20' });
      const statuses: number[] = [];
      for (let i = 0; i < 10; i++) {
        const res = await post(batch([ev('share_sent', { dim: 'graphic' })]), e);
        statuses.push(res.status);
      }
      expect(statuses[0]).toBe(202);
      expect(statuses.at(-1)).toBe(429);
      expect(await globalCount()).toBeLessThanOrEqual(20);
      const before = (await daily())[0]!.count;
      const res = await post({ installHash: OLD_HASH, events: [ev('app_open')] }, e, {
        headers: { 'cf-connecting-ip': '198.51.100.77' },
      });
      expect(res.status).toBe(429);
      expect(ApiErrorSchema.parse(await res.json()).error).toBe('rate_limited');
      const retry = Number(res.headers.get('Retry-After'));
      expect(retry).toBeGreaterThan(0);
      expect(retry).toBeLessThanOrEqual(86_400);
      expect((await daily())[0]!.count).toBe(before);
      expect(await daily()).toHaveLength(1);
    });

    it('refuses a whole batch whose worst case would pass the cap, and counts none of it', async () => {
      const worst = (n: number) => EVENTS_WRITES_PER_CALL + n * EVENTS_WRITES_PER_EVENT;
      const e = testEnv({ EVENTS_DAILY_WRITES: String(worst(3)) });
      const four = batch(Array.from({ length: 4 }, () => ev('app_open')));
      expect((await post(four, e)).status).toBe(429);
      expect(await daily()).toHaveLength(0);
      expect(await globalCount()).toBe(0);
      const three = batch(Array.from({ length: 3 }, () => ev('app_open')));
      expect((await post(three, e)).status).toBe(202);
      expect((await daily())[0]!.count).toBe(3);
    });

    it('charges the rows a call really wrote: a new tally row costs more than an update', async () => {
      await post(batch([ev('app_open')]));
      const first = await globalCount();
      await post(batch([ev('app_open')]));
      const second = (await globalCount()) - first;
      expect(first).toBeLessThanOrEqual(EVENTS_WRITES_PER_CALL + EVENTS_WRITES_PER_EVENT);
      expect(second).toBeGreaterThan(0);
      expect(second).toBeLessThan(first);
    });
  });

  describe('guards', () => {
    it.each(['text/plain', 'text/plain;charset=UTF-8', 'application/x-www-form-urlencoded', ''])(
      'rejects Content-Type %j with 415 before any work',
      async (contentType) => {
        const res = await post(JSON.stringify(batch([ev('app_open')])), testEnv(), {
          headers: { 'Content-Type': contentType },
        });
        expect(res.status).toBe(415);
        expect(ApiErrorSchema.parse(await res.json()).error).toBe('invalid_request');
        expect(await daily()).toHaveLength(0);
        expect(await rows('SELECT * FROM limit_counters')).toHaveLength(0);
      },
    );

    it('rejects a foreign Origin with 403 and stores nothing; allows no Origin', async () => {
      const bad = await post(batch([ev('app_open')]), testEnv(), {
        headers: { Origin: 'https://evil.example' },
      });
      expect(bad.status).toBe(403);
      expect(ApiErrorSchema.parse(await bad.json()).error).toBe('forbidden');
      expect(bad.headers.get('access-control-allow-origin')).toBeNull();
      expect(await daily()).toHaveLength(0);
      const none = await send(
        '/events',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(batch([ev('app_open')])),
        },
        testEnv(),
      );
      expect(none.status).toBe(202);
    });

    it('rejects a body over 16 KB with 413', async () => {
      const res = await post({ ...batch([ev('app_open')]), padding: 'x'.repeat(17_000) });
      expect(res.status).toBe(413);
      expect(ApiErrorSchema.parse(await res.json()).error).toBe('invalid_request');
    });

    it('accepts a full 50-event batch within the body limit', async () => {
      const events = Array.from({ length: 50 }, () =>
        ev('walk_completed', { dim: '40-60min', value: 123456.789 }),
      );
      expect(JSON.stringify(batch(events)).length).toBeLessThan(16_384);
      expect((await post(batch(events))).status).toBe(202);
    });

    it('answers the CORS preflight and tags responses for allowed origins', async () => {
      const pre = await send(
        '/events',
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
      const res = await post(batch([ev('app_open')]));
      expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
      // The app reads Retry-After to say how long "Busy morning" lasts.
      expect(res.headers.get('access-control-expose-headers')).toContain('Retry-After');
    });

    it('answers a generic 500 without a database, and for a database error', async () => {
      const res = await post(batch([ev('app_open')]), testEnv({ DB: undefined }));
      expect(res.status).toBe(500);
      expect(ApiErrorSchema.parse(await res.json()).error).toBe('internal');
      expect(h.logs.some((l) => l.includes('missing_db'))).toBe(true);

      const real = workerEnv.DB;
      const flaky = new Proxy(real, {
        get(target, prop) {
          if (prop === 'prepare') {
            return (sql: string) =>
              sql.includes('events_daily')
                ? {
                    bind: () => ({
                      run: async () => {
                        throw new Error('D1_ERROR: boom 51.4617');
                      },
                    }),
                  }
                : target.prepare(sql);
          }
          const value = Reflect.get(target, prop, target) as unknown;
          return typeof value === 'function'
            ? (value as (...a: unknown[]) => unknown).bind(target)
            : value;
        },
      });
      const failed = await post(batch([ev('app_open')]), testEnv({ DB: flaky }));
      expect(failed.status).toBe(500);
      expect(await failed.text()).not.toContain('boom');
      expect(h.logs.join('\n')).not.toContain('boom');
    });
  });

  it('logs only the status, the number of events and the latency', async () => {
    await post(batch([ev('app_open', { dim: '2' })]));
    await post(batch([ev('app_open', { dim: '51.4617' })])); // rejected
    await post({ installHash: OLD_HASH, events: [ev('app_open')] });
    const all = h.logs.join('\n');
    expect(all).not.toContain(OLD_HASH);
    for (const needle of COORD_NEEDLES) expect(all).not.toContain(needle);
    const line = JSON.parse(h.logs.find((l) => l.includes('POST /events'))!);
    expect(Object.keys(line).sort()).toEqual(['events', 'latencyMs', 'route', 'status']);
  });
});
