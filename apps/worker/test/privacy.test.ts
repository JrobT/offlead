// Privacy guards across every route (Task 30, docs/audits/privacy.md).
//
// One request to each route with distinctive personal values (a start point,
// an install hash, an IP address, a postcode), then: no log line and no D1 row
// holds any of them. The per-route tests check their own route; this file
// checks the whole surface at once, so a new route or a new log line that
// leaks is caught here too.
//
// Tests marked `it.skip` describe a gap from the audit (its id is in the
// name). They fail today; the fix turns them on.
import { describe, expect, it } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';
import { DEFAULT_RETENTION_DAYS, runDailyCleanup } from '../src/retention';
import { loopBySeed } from './fixtures';
import {
  COORD_NEEDLES,
  GH_TOKEN,
  HASH,
  LIMITS_SECRET,
  LONDON,
  PARK,
  REPORTS_SECRET,
  SECRET,
  get,
  postJson,
  rows,
  seedOf,
  send,
  testEnv,
  useHarness,
} from './helpers';

const h = useHarness();

/** Documentation range (RFC 5737): distinctive, and never a real client. */
const IP = '203.0.113.77';
const POSTCODE = 'SW4 0AA';
const POSTCODE_NEEDLES = ['SW4', 'SW40AA', '0AA'];
/** Every value that must never reach a log line or a stored row. */
const NEEDLES = [
  ...COORD_NEEDLES,
  HASH,
  HASH.slice(0, 16),
  IP,
  ...POSTCODE_NEEDLES,
  SECRET,
  GH_TOKEN,
  REPORTS_SECRET,
  LIMITS_SECRET,
];
const withIp = { headers: { 'cf-connecting-ip': IP } };

/** The tables the Worker writes. `parks` is pipeline data (public park positions) and is left out. */
const WRITTEN_TABLES = [
  'offlead_reports',
  'park_scores',
  'events_daily',
  'events_seen',
  'limit_counters',
];

/** ORS answers loops by seed, and a route home (no seed) with seed 0's line. */
const ors = (call: Parameters<typeof seedOf>[0]) => Response.json(loopBySeed[seedOf(call) ?? 0]);
const postcodes = () =>
  Response.json({ result: { postcode: POSTCODE, latitude: LONDON.lat, longitude: LONDON.lng } });

async function everyRoute(): Promise<void> {
  h.mock({ ors, postcodes });
  const e = testEnv();
  const responses = await Promise.all([
    postJson('/loops', { start: LONDON, targetMeters: 3000, installHash: HASH }, e, withIp),
    postJson(
      '/route-home',
      { from: LONDON, to: { lat: LONDON.lat + 0.004, lng: LONDON.lng + 0.003 } },
      e,
      withIp,
    ),
    get(`/geocode?q=${encodeURIComponent(POSTCODE)}`, e, withIp.headers),
    postJson('/reports', { parkId: PARK, answer: 'yes', installHash: HASH }, e, withIp),
    get(
      `/park-scores?bbox=${LONDON.lng - 0.01},${LONDON.lat - 0.01},${LONDON.lng + 0.01},${LONDON.lat + 0.01}`,
      e,
      withIp.headers,
    ),
    postJson('/events', { installHash: HASH, events: [{ name: 'app_open' }] }, e, withIp),
    get('/data/pins-gb.pmtiles', e, withIp.headers),
  ]);
  // The routes really ran (a 4xx here would make the log check meaningless).
  expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 201, 200, 202, 503]);
  await runDailyCleanup(e);
}

describe('privacy across every route (Task 30)', () => {
  it('no log line holds a coordinate, postcode, install hash, IP address or secret', async () => {
    await everyRoute();
    expect(h.logs.length).toBeGreaterThan(5);
    const all = h.logs.join('\n');
    for (const needle of NEEDLES) expect(all, `log leaks ${needle}`).not.toContain(needle);
  });

  it('no D1 row the Worker writes holds a coordinate, install hash or IP address', async () => {
    await everyRoute();
    for (const table of WRITTEN_TABLES) {
      const stored = JSON.stringify(await rows(`SELECT * FROM ${table}`));
      for (const needle of NEEDLES) {
        expect(stored, `${table} stores ${needle}`).not.toContain(needle);
      }
    }
    // Something was written, so the check above looked at real rows.
    expect((await rows('SELECT * FROM offlead_reports')).length).toBe(1);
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

  // PRIV-02: the HMACs are only needed for "one report per park per install
  // (and per IP) per day". Once the day is over they only make the row
  // pseudonymous instead of anonymous. The daily cron should blank them.
  it.skip('PRIV-02: reports from earlier days keep no install or IP HMAC', async () => {
    // Fix either way: blank the HMACs, or move them to a guard table pruned at day end.
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await workerEnv.DB.prepare(
      `INSERT INTO offlead_reports (park_id, answer, created_at, install_hmac, ip_hmac, day)
       VALUES (?1, 'yes', ?2, 'install-hmac-x', 'ip-hmac-x', ?3)`,
    )
      .bind(PARK, Date.parse(`${yesterday}T00:00:00Z`), yesterday)
      .run();
    await runDailyCleanup(testEnv());
    for (const table of WRITTEN_TABLES) {
      const stored = JSON.stringify(await rows(`SELECT * FROM ${table}`));
      expect(stored, table).not.toContain('install-hmac-x');
      expect(stored, table).not.toContain('ip-hmac-x');
    }
  });

  // PRIV-11: events_seen exists only to count distinct installs while a day is
  // open; installs_buckets in events_daily already holds the result.
  it.skip('PRIV-11: the daily cron deletes events_seen rows of closed days', async () => {
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await workerEnv.DB.prepare(
      `INSERT INTO events_seen (day, event, dim, bucket) VALUES (?1, 'app_open', '', 7)`,
    )
      .bind(yesterday)
      .run();
    await runDailyCleanup(testEnv());
    expect(await rows('SELECT * FROM events_seen WHERE day = ?', yesterday)).toEqual([]);
  });

  // PRIV-03: a postcode is close to a home address. In a query string it shows
  // in `wrangler tail`, in Workers Logs invocation logs (if they are ever
  // switched on) and in error-tracker breadcrumbs. A POST body shows nowhere.
  it.skip('PRIV-03: the postcode lookup takes the postcode in a POST body', async () => {
    h.mock({ postcodes });
    const res = await postJson('/geocode', { q: POSTCODE });
    expect(res.status).toBe(200);
  });

  // PRIV-12: the geocode cache key is a plain SHA-256 of the postcode. There
  // are about 1.8 million UK postcodes, so it reverses by enumeration; an HMAC
  // under a Worker secret does not.
  it.todo('PRIV-12: the geocode cache key is an HMAC under a secret, not a plain hash');

  it('sends nothing to the routers but a snapped start for loops', async () => {
    await postJson('/loops', { start: LONDON, targetMeters: 3000, installHash: HASH }, testEnv());
    const bodies = JSON.stringify(h.calls.map((c) => c.body));
    expect(bodies.length).toBeGreaterThan(10);
    for (const needle of [String(LONDON.lat), String(Math.abs(LONDON.lng)), HASH])
      expect(bodies).not.toContain(needle);
  });

  // PRIV-07: /route-home forwards the exact current position and the exact
  // start (often home) to the router, and to openrouteservice (HeiGIT, a third
  // party) when GraphHopper is absent or down.
  it.skip('PRIV-07: route-home never sends the exact start point to openrouteservice', async () => {
    h.mock({ ors });
    const to = { lat: LONDON.lat + 0.005432, lng: LONDON.lng - 0.004189 };
    await postJson('/route-home', { from: LONDON, to }, testEnv());
    const sent = JSON.stringify(h.callsOf('ors').map((c) => c.body));
    expect(sent.length).toBeGreaterThan(10);
    expect(sent).not.toContain(String(to.lat));
    expect(sent).not.toContain(String(Math.abs(to.lng)));
  });

  it('the router requests carry no install hash or client IP', async () => {
    await everyRoute();
    const outbound = JSON.stringify(
      h.calls.map((c) => ({ url: c.url, body: c.body, headers: [...c.headers.entries()] })),
    );
    expect(outbound).not.toContain(HASH);
    expect(outbound).not.toContain(IP);
  });

  it('an unknown route logs nothing from its query string', async () => {
    const res = await send(`/nope?lat=${LONDON.lat}&lng=${LONDON.lng}`, {
      headers: withIp.headers,
    });
    expect(res.status).toBe(404);
    for (const needle of NEEDLES) expect(h.logs.join('\n')).not.toContain(needle);
  });
});
