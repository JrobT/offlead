// Privacy guards across every route (Task 30, decision 67: the Worker
// processes no personal data).
//
// One request to each route, sent as an old build would: from an IP address,
// with an install hash and a position alongside the grid square. Then no log
// line holds any of them, and no D1 table holds them or anything computed
// from them. The per-route tests check their own route; this file checks the
// whole surface at once, so a new route, table or log line that leaks is
// caught here too.
import { describe, expect, it } from 'vitest';
import { hmacHex } from '../src/hmac';
import { DEFAULT_RETENTION_DAYS, runDailyCleanup } from '../src/retention';
import {
  CELL,
  CELL_CENTRE,
  CELL_NEEDLES,
  COORD_NEEDLES,
  GH_TOKEN,
  LIMITS_SECRET,
  LONDON,
  PARK,
  SECRET,
  get,
  postJson,
  rows,
  send,
  testEnv,
  useHarness,
} from './helpers';

const h = useHarness();

/** Documentation range (RFC 5737): distinctive, and never a real client. */
const IP = '203.0.113.77';
/** An old build's install hash: distinctive hex. */
const HASH = '3f9a1c7e5b2d48a6c0e1f7d93b5a2c64e8d1f0a7b3c95e2d6f4a8b1c0d7e9f23';
const REQUEST_ID = '6f1c2a9e-4b7d-4e2a-9c3b-8d5e7f0a1b2c';
/** Every value that must never reach a log line or a stored row. */
const NEEDLES = [
  ...COORD_NEEDLES,
  ...CELL_NEEDLES,
  HASH,
  HASH.slice(0, 16),
  IP,
  REQUEST_ID,
  SECRET,
  GH_TOKEN,
  LIMITS_SECRET,
];
const withIp = { headers: { 'cf-connecting-ip': IP } };

/** The tables the Worker writes. `parks` is pipeline data (public park positions). */
const WRITTEN_TABLES = ['events_daily', 'limit_counters', 'offlead_reports', 'park_scores'];

/** Every table in D1 that is ours: not SQLite's, D1's or Cloudflare's internals. */
const ourTables = async () =>
  (
    await rows<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table'
         AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'
       ORDER BY name`,
    )
  ).map((r) => r.name);

async function everyRoute(): Promise<void> {
  const e = testEnv();
  const responses = await Promise.all([
    postJson(
      '/loops',
      { cell: CELL, start: LONDON, targetMeters: 3000, installHash: HASH, requestId: REQUEST_ID },
      e,
      withIp,
    ),
    postJson('/reports', { parkId: PARK, answer: 'yes', installHash: HASH }, e, withIp),
    get('/park-scores?bbox=-0.2,51.4,-0.1,51.5', e, withIp.headers),
    postJson('/events', { installHash: HASH, events: [{ name: 'app_open' }] }, e, withIp),
    get('/data/pins-gb.pmtiles', e, withIp.headers),
    // Gone (decision 67): the app looks postcodes up itself and finds the way home on the phone.
    postJson('/geocode', { q: 'SW4 0AA' }, e, withIp),
    get('/geocode?q=SW4%200AA', e, withIp.headers),
    postJson('/route-home', { from: LONDON, to: LONDON }, e, withIp),
  ]);
  // The routes really ran (a 4xx here would make the checks meaningless).
  expect(responses.map((r) => r.status)).toEqual([200, 201, 200, 202, 503, 404, 404, 404]);
  await runDailyCleanup(e);
}

describe('privacy across every route (decision 67)', () => {
  it('no log line holds a coordinate, grid square, install hash, IP address, request id or secret', async () => {
    await everyRoute();
    expect(h.logs.length).toBeGreaterThan(4);
    const all = h.logs.join('\n');
    for (const needle of NEEDLES) expect(all, `log leaks ${needle}`).not.toContain(needle);
    // Nor which park was reported on.
    expect(all).not.toContain('r1290065');
  });

  it('D1 has only the tables that hold no person: no report guards, no install buckets', async () => {
    expect(await ourTables()).toEqual([...WRITTEN_TABLES, 'parks'].sort());
    const columns = async (table: string) =>
      (await rows<{ name: string }>(`SELECT name FROM pragma_table_info('${table}')`)).map(
        (c) => c.name,
      );
    expect((await columns('offlead_reports')).sort()).toEqual([
      'answer',
      'created_at',
      'day',
      'id',
      'park_id',
    ]);
    expect((await columns('events_daily')).sort()).toEqual([
      'count',
      'day',
      'dim',
      'event',
      'value_sum',
    ]);
  });

  it('no D1 row holds a coordinate, install hash or IP address, nor an HMAC of either', async () => {
    await everyRoute();
    const tables = await ourTables();
    for (const table of tables.filter((t) => t !== 'parks')) {
      const stored = JSON.stringify(await rows(`SELECT * FROM ${table}`));
      for (const needle of NEEDLES) {
        expect(stored, `${table} stores ${needle}`).not.toContain(needle);
      }
      // No hash-like value at all, outside the request id's key checked below.
      if (table !== 'limit_counters') expect(stored, table).not.toMatch(/[0-9a-f]{32}/);
    }
    // Every counter is global, a park's day count, or the load's request id: nothing per person.
    const keys = (await rows<{ key: string }>('SELECT key FROM limit_counters')).map((r) => r.key);
    const requestKey = `loops-req:${await hmacHex(LIMITS_SECRET, `loops-req:${REQUEST_ID}`, 32)}`;
    for (const key of keys) {
      expect(
        /^(loops|reports|events|park-scores|data-r2|ors|graphhopper):\d+$/.test(key) ||
          key === `reports-park:${Math.floor(Date.now() / 86_400_000)}:${PARK}` ||
          key === requestKey,
        key,
      ).toBe(true);
    }
    expect(keys).toContain(requestKey);
    // Something was written, so the checks above looked at real rows.
    expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(1);
    expect(await rows('SELECT * FROM events_daily')).toHaveLength(1);
  });

  it('a second sender, from another address with another install hash, adds no row of its own', async () => {
    /** Which rows exist (not their counts): who sent what must make no difference. */
    const shape = async () => ({
      counters: (
        await rows<{ key: string }>(
          "SELECT key FROM limit_counters WHERE key NOT LIKE 'loops-req:%' ORDER BY key",
        )
      ).map((r) => r.key),
      tallies: await rows('SELECT day, event, dim FROM events_daily ORDER BY event, dim'),
      parks: await rows('SELECT park_id FROM park_scores'),
    });
    const send3 = async (headers: Record<string, string>, installHash: string) => {
      const e = testEnv();
      const loops = { cell: CELL, targetMeters: 3000, installHash };
      expect((await postJson('/loops', loops, e, { headers })).status).toBe(200);
      const report = { parkId: PARK, answer: 'no', installHash };
      expect((await postJson('/reports', report, e, { headers })).status).toBe(201);
      const events = { installHash, events: [{ name: 'walk_started' }] };
      expect((await postJson('/events', events, e, { headers })).status).toBe(202);
    };
    await send3({ 'cf-connecting-ip': IP }, HASH);
    const first = await shape();
    await send3({ 'cf-connecting-ip': '198.51.100.3' }, 'b'.repeat(64));
    await send3({}, 'c'.repeat(64));
    expect(await shape()).toEqual(first);
    expect(await rows('SELECT * FROM offlead_reports')).toHaveLength(3);
  });

  it('an unexpected error logs its name only, never its message', async () => {
    const message = `boom at ${LONDON.lat},${LONDON.lng} for ${HASH} from ${IP}`;
    const failingDb = {
      prepare: () => {
        throw new TypeError(message);
      },
    } as unknown as D1Database;
    const res = await get('/park-scores?bbox=-0.2,51.4,-0.1,51.5', testEnv({ DB: failingDb }));
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('boom');
    const all = h.logs.join('\n');
    expect(all).toContain('TypeError');
    for (const needle of NEEDLES) expect(all).not.toContain(needle);
  });

  it('keeps reports for the period the privacy policy states (90 days)', () => {
    // docs/audits/privacy.md and the /privacy page both say 90 days: change all three together.
    expect(DEFAULT_RETENTION_DAYS).toBe(90);
  });

  it('sends the routers the grid square’s centre only, never the walker’s position', async () => {
    await postJson('/loops', { cell: CELL, start: LONDON, targetMeters: 3000 }, testEnv());
    const bodies = JSON.stringify(h.calls.map((c) => c.body));
    expect(bodies.length).toBeGreaterThan(10);
    expect(bodies).toContain(String(CELL_CENTRE.lat));
    // The square's centre shares leading digits with the position, so look for the position's own.
    for (const needle of [String(LONDON.lat), String(Math.abs(LONDON.lng)), '51.4617', '0.1385'])
      expect(bodies).not.toContain(needle);
  });

  it('the router requests carry no install hash, client IP or request id', async () => {
    await everyRoute();
    const outbound = JSON.stringify(
      h.calls.map((c) => ({ url: c.url, body: c.body, headers: [...c.headers.entries()] })),
    );
    expect(h.calls.length).toBeGreaterThan(0);
    expect(outbound).not.toContain(HASH);
    expect(outbound).not.toContain(IP);
    expect(outbound).not.toContain(REQUEST_ID);
  });

  it('an unknown route logs nothing from its query string', async () => {
    const res = await send(`/nope?lat=${LONDON.lat}&lng=${LONDON.lng}`, {
      headers: withIp.headers,
    });
    expect(res.status).toBe(404);
    for (const needle of NEEDLES) expect(h.logs.join('\n')).not.toContain(needle);
  });
});
