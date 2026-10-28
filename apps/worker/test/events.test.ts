import { describe, expect, it, vi } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';
import { ApiErrorSchema, EventName, isAllowedDim } from '@offlead/core';
import { EVENT_DIMS, INSTALL_BUCKETS, OTHER_DIM, installBucket, storedDim } from '../src/events';
import {
  EVENTS_WRITES_PER_CALL,
  EVENTS_WRITES_PER_EVENT,
  IP_DAILY_SHARE,
  LIMITS,
  ipShare,
} from '../src/limits';
import {
  COORD_NEEDLES,
  HASH,
  HASH_B,
  ORIGIN,
  PARK,
  fakeLimiter,
  postJson,
  rows,
  send,
  testEnv,
  useHarness,
} from './helpers';

const h = useHarness();

const ev = (name: string, extra: Record<string, unknown> = {}) => ({ name, ...extra });
const batch = (events: unknown[], installHash = HASH) => ({ installHash, events });
const post = (payload: unknown, e = testEnv(), init: RequestInit = {}) =>
  postJson('/events', payload, e, init);

type Row = {
  day: string;
  event: string;
  dim: string;
  count: number;
  value_sum: number;
  installs_buckets: number;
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

    const res = await post(batch(sent, hash));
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

    // Everything the Worker keeps: both counter tables and the limit counters.
    const stored = JSON.stringify([
      ...out,
      ...(await rows('SELECT * FROM events_seen')),
      ...(await rows('SELECT * FROM limit_counters')),
    ]);
    for (const needle of [
      ...COORD_NEEDLES,
      hash,
      hash.slice(0, 16),
      PARK,
      'osm:',
      'l_1abc9xyz2k',
      '3b0c6f0e',
    ]) {
      expect(stored).not.toContain(needle);
    }
    // And no column could hold a position or an id.
    const columns = [
      ...(await rows<{ name: string }>("SELECT name FROM pragma_table_info('events_daily')")),
      ...(await rows<{ name: string }>("SELECT name FROM pragma_table_info('events_seen')")),
    ].map((c) => c.name);
    expect(columns.sort()).toEqual(
      [
        'bucket',
        'count',
        'day',
        'day',
        'dim',
        'dim',
        'event',
        'event',
        'installs_buckets',
        'value_sum',
      ].sort(),
    );
  });

  it('adds to the same day`s row across batches', async () => {
    await post(batch([ev('app_open')]));
    await post(batch([ev('app_open'), ev('app_open')], HASH_B));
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
    expect((await post(batch([...fifty, ev('app_open')], HASH_B))).status).toBe(400);
    expect((await post(batch([], HASH_B))).status).toBe(400);
  });

  it.each(Object.values(EventName.enum))('accepts the event name %s', async (name) => {
    expect((await post(batch([ev(name)]))).status).toBe(202);
  });

  it.each([
    ['not JSON', 'nope{'],
    ['unknown event name', batch([ev('page_view')])],
    ['missing installHash', { events: [ev('app_open')] }],
    ['malformed installHash', batch([ev('app_open')], 'abc')],
    ['negative value', batch([ev('loops_shown', { value: -1 })])],
    ['absurd value', batch([ev('loops_shown', { value: 1e300 })])],
    ['non-numeric value', batch([ev('loops_shown', { value: 'fast' })])],
    ['dim over 32 characters', batch([ev('app_open', { dim: 'x'.repeat(33) })])],
    ['events not an array', { installHash: HASH, events: 'app_open' }],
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
      expect(Object.keys(row!).sort()).toEqual([
        'count',
        'day',
        'dim',
        'event',
        'installs_buckets',
        'value_sum',
      ]);
      expect(JSON.stringify(row)).not.toContain('51.46');
    });
  });

  describe('few statements, however many groups', () => {
    it('writes a batch of 50 different (event, dim) groups with exactly 3 statements, using json_each', async () => {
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
      const eventStatements = seen.filter((sql) => /events_(daily|seen)/.test(sql));
      expect(eventStatements).toHaveLength(3);
      for (const sql of eventStatements) expect(sql).toContain('json_each');
      const out = await daily();
      expect(out).toHaveLength(50);
      expect(out.every((r) => r.count === 1 && r.installs_buckets === 1)).toBe(true);
      expect(out.reduce((sum, r) => sum + r.value_sum, 0)).toBe((49 * 50) / 2);
    });

    it('aggregates repeated groups in one batch before writing', async () => {
      await post(
        batch(Array.from({ length: 30 }, () => ev('loops_shown', { dim: '3', value: 10 }))),
      );
      expect((await daily())[0]).toMatchObject({ count: 30, value_sum: 300, installs_buckets: 1 });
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

  describe('distinct installs (linear counting, see migration 0002)', () => {
    it('counts one install once, however many events it sends', async () => {
      await post(batch([ev('app_open')]));
      await post(batch([ev('app_open'), ev('app_open')]));
      expect((await daily())[0]).toMatchObject({ count: 3, installs_buckets: 1 });
      expect(await rows('SELECT * FROM events_seen')).toHaveLength(1);
    });

    it('counts different installs separately, per event and dimension', async () => {
      await post(batch([ev('app_open'), ev('loops_shown', { dim: '3' })], HASH));
      await post(batch([ev('app_open')], HASH_B));
      const out = await daily();
      expect(out.find((r) => r.event === 'app_open')!.installs_buckets).toBe(2);
      expect(out.find((r) => r.event === 'loops_shown')!.installs_buckets).toBe(1);
    });

    it('stores buckets, not install hashes', async () => {
      await post(batch([ev('app_open')]));
      const text = JSON.stringify([
        ...(await rows('SELECT * FROM events_seen')),
        ...(await daily()),
      ]);
      expect(text).not.toContain(HASH);
    });

    it('maps a hash to 0..4095 from its first 12 bits', () => {
      expect(installBucket('000' + 'f'.repeat(61))).toBe(0);
      expect(installBucket('fff' + '0'.repeat(61))).toBe(INSTALL_BUCKETS - 1);
      expect(installBucket('abc' + '0'.repeat(61))).toBe(0xabc);
    });

    it(
      'estimates 300 distinct installs within 5% with -m ln(1 - occupied / m)',
      { timeout: 60_000 },
      async () => {
        const installs = 300;
        for (let i = 0; i < installs; i++) {
          const hash = [...crypto.getRandomValues(new Uint8Array(32))]
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('');
          // Each install sends from its own address, so the per-IP limit stays out of the way.
          const res = await post(batch([ev('app_open')], hash), testEnv(), {
            headers: { 'cf-connecting-ip': `10.0.${Math.floor(i / 250)}.${i % 250}` },
          });
          expect(res.status).toBe(202);
        }
        const [row] = await daily();
        expect(row!.count).toBe(installs);
        // Without the correction collisions under-count a little; with it we are close.
        expect(row!.installs_buckets).toBeLessThanOrEqual(installs);
        const estimate = -INSTALL_BUCKETS * Math.log(1 - row!.installs_buckets / INSTALL_BUCKETS);
        expect(Math.abs(estimate - installs) / installs).toBeLessThan(0.05);
      },
    );
  });

  describe('limits', () => {
    // One address per call, so each address's share of the write budget stays out of the way.
    let n = 0;
    const from = () => ({ headers: { 'cf-connecting-ip': `10.1.0.${++n}` } });

    it('allows 200 events a day per install hash (batches of 50), then 429 with Retry-After', async () => {
      expect(LIMITS.eventsPerDayInstall).toBe(200);
      const fifty = batch(Array.from({ length: 50 }, () => ev('app_open')));
      for (let i = 0; i < 4; i++) {
        expect((await post(fifty, testEnv(), from())).status, `batch ${i + 1}`).toBe(202);
      }
      const res = await post(batch([ev('app_open')]), testEnv(), from());
      expect(res.status).toBe(429);
      expect(ApiErrorSchema.parse(await res.json()).error).toBe('rate_limited');
      expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0);
      expect((await daily())[0]!.count).toBe(200);
      // Another install is fine.
      expect((await post(batch([ev('app_open')], HASH_B), testEnv(), from())).status).toBe(202);
    });

    it('refuses a whole batch that would pass the limit, and does not count any of it', async () => {
      const fifty = batch(Array.from({ length: 50 }, () => ev('app_open')));
      for (let i = 0; i < 3; i++) await post(fifty, testEnv(), from()); // 150
      const fortyNine = batch(Array.from({ length: 49 }, () => ev('app_open')));
      expect((await post(fortyNine, testEnv(), from())).status).toBe(202); // 199
      const two = batch([ev('app_open'), ev('app_open')]);
      expect((await post(two, testEnv(), from())).status).toBe(429);
      expect((await daily())[0]!.count).toBe(199);
      // One event still fits.
      expect((await post(batch([ev('app_open')]), testEnv(), from())).status).toBe(202);
      expect((await daily())[0]!.count).toBe(200);
    });

    it('limits an IP separately from install hashes: its daily share of the write budget (M1)', async () => {
      const share = ipShare(testEnv(), 'events');
      expect(share).toBe(IP_DAILY_SHARE * LIMITS.eventsDailyWrites);
      const day = Math.floor(Date.now() / 1000 / 86_400);
      // Fill the share to just under one 1-event call; the key is hashed, so go through it once.
      await post(batch([ev('app_open')]));
      const [ipRow] = await rows<{ key: string }>(
        "SELECT key FROM limit_counters WHERE key LIKE 'events-share:%'",
      );
      const oneEvent = EVENTS_WRITES_PER_CALL + EVENTS_WRITES_PER_EVENT;
      await workerEnv.DB.prepare('UPDATE limit_counters SET count = ? WHERE key = ?')
        .bind(share - oneEvent, ipRow!.key)
        .run();
      expect(ipRow!.key.startsWith(`events-share:${day}:`)).toBe(true);
      // A new install from the same IP: one more event fits, two do not.
      expect((await post(batch([ev('app_open'), ev('app_open')], HASH_B))).status).toBe(429);
      expect((await post(batch([ev('app_open')], HASH_B))).status).toBe(202);
      expect((await post(batch([ev('app_open')], 'c'.repeat(64)))).status).toBe(429);
    });

    it('429s on the per-minute binding without writing', async () => {
      const l = fakeLimiter(() => true);
      const res = await post(batch([ev('app_open')]), testEnv({ API_LIMITER: l.binding }), {
        headers: { 'cf-connecting-ip': '203.0.113.5' },
      });
      expect(res.status).toBe(429);
      expect(res.headers.get('Retry-After')).toBe('60');
      expect(l.keys).toEqual(['ip:203.0.113.5', `install:${HASH}`]);
      expect(await daily()).toHaveLength(0);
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
          if (prop === 'batch') {
            return async () => {
              throw new Error('D1_ERROR: boom 51.4617');
            };
          }
          const value = Reflect.get(target, prop, target) as unknown;
          return typeof value === 'function'
            ? (value as (...a: unknown[]) => unknown).bind(target)
            : value;
        },
      });
      const failed = await post(batch([ev('app_open')], HASH_B), testEnv({ DB: flaky }));
      expect(failed.status).toBe(500);
      expect(await failed.text()).not.toContain('boom');
      expect(h.logs.join('\n')).not.toContain('boom');
    });
  });

  it('logs only the status, the number of events and the latency', async () => {
    await post(batch([ev('app_open', { dim: '2' })]));
    await post(batch([ev('app_open', { dim: '51.4617' })])); // rejected
    const all = h.logs.join('\n');
    expect(all).not.toContain(HASH);
    for (const needle of COORD_NEEDLES) expect(all).not.toContain(needle);
    const line = JSON.parse(h.logs.find((l) => l.includes('POST /events'))!);
    expect(Object.keys(line).sort()).toEqual(['events', 'latencyMs', 'route', 'status']);
  });
});
