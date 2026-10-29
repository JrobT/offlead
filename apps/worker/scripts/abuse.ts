// T33 abuse script, updated for decision 67: hammers every Worker endpoint on
// a LOCAL `wrangler dev` and shows the global limits refusing past their caps.
//
//   node apps/worker/scripts/abuse.ts [--url http://127.0.0.1:8793] [--inspector-port N]
//
// No limit counts a caller any more (no IP, no install hash), so one plain
// client with no address header is the attacker's worst case. It starts its
// own `wrangler dev --local` on that port, with:
// - a throwaway state directory (local D1 and R2 only; deleted at the end);
// - a stub openrouteservice on 127.0.0.1, so no request leaves the machine
//   and no real key is used;
// - the global daily caps LOWERED with `--var` (the Worker only lets a
//   variable lower a cap), so each cap is reached in seconds: loops by grid
//   square (cached per square), the ORS budget, the loops rows cap, the
//   per-park daily report cap (L-11) and the reports write budget, the events
//   write budget, the park-scores rows budget and the R2 read budget; and
//   /geocode and /route-home answer 404;
// - then, on a fresh state, a load and its top-ups with and without
//   LIMITS_SECRET (now used only for request ids: without it every call is
//   charged, and loops are still served);
// - then with every kill switch off.
// It prints what was refused, checks that no D1 counter is keyed by a caller,
// and stops the Worker it started (by process group, then checks the ports).
//
// It refuses any URL that is not http on localhost, 127.0.0.1 or [::1]. It
// never passes --remote, never deploys, and runs Wrangler with Cloudflare
// credentials removed from its environment. Exit code 0 when every
// expectation held, 1 otherwise.
//
// Runs with Node 22.18+ (type stripping); no dependencies beyond Wrangler,
// which the worker package already has.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WORKER_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

// --- arguments and the localhost guard ------------------------------------

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** The target, or exit 2: only plain http to this machine is ever attacked. */
export function localTarget(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Not a URL: ${raw}`);
  }
  if (url.protocol !== 'http:' || !LOCAL_HOSTS.has(url.hostname) || !url.port) {
    throw new Error(
      `Refusing ${url.origin}: this script only runs against a local wrangler dev ` +
        '(http://localhost, 127.0.0.1 or [::1], with a port).',
    );
  }
  return url;
}

if (process.argv.includes('--help')) {
  console.log(
    'Usage: node apps/worker/scripts/abuse.ts [--url http://127.0.0.1:8793] [--inspector-port N]',
  );
  process.exit(0);
}

let target: URL;
try {
  target = localTarget(argValue('--url') ?? 'http://127.0.0.1:8793');
} catch (err) {
  console.error((err as Error).message);
  process.exit(2);
}
const BASE = target.origin;
const ORIGIN = 'http://localhost:5173'; // on the dev allowlist in wrangler.toml
const INSPECTOR_PORT = argValue('--inspector-port');

// --- the lowered caps (the Worker ignores a value above its default) ------

// Costs from src/limits/budgets.ts: a charged load writes 6 rows and needs room for
// LOOPS_WORST_ROWS (12); a report is charged REPORT_WRITES (12) up front; a park-scores
// call counts at least 400 rows read.
const CAPS = {
  LOOPS_DAILY_ROWS: 120, // 19 charged loads (each needs room for 12, writes 6)
  ORS_DAILY_BUDGET: 15, // 5 fresh loads of 3 calls
  REPORTS_DAILY_WRITES: 300, // 25 reports at 12 rows
  EVENTS_DAILY_WRITES: 60, // a 1-event call needs room for 4 rows
  PARK_SCORES_DAILY_ROWS: 12_000, // 30 calls at the 400-row minimum
  DATA_R2_DAILY_BUDGET: 30, // R2 reads
} as const;
/** Reports one park may take a UTC day, from everyone (LIMITS.reportsPerParkPerDay, L-11). */
const REPORTS_PER_PARK = 20;

// --- stub upstreams --------------------------------------------------------

const upstream = { ors: 0, other: 0 };
const fixtures = Array.from({ length: 14 }, (_, seed) =>
  readFileSync(join(WORKER_DIR, 'test', 'fixtures', `ors-loop-seed-${seed}.json`), 'utf8'),
);

function startStub(): Promise<{ server: Server; port: number }> {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString()));
    req.on('end', () => {
      const path = req.url ?? '';
      if (path.startsWith('/ors')) {
        upstream.ors++;
        let seed = 0;
        try {
          seed = Number(JSON.parse(body)?.options?.round_trip?.seed ?? 0);
        } catch {
          // no seed: the first fixture
        }
        res.writeHead(200, { 'Content-Type': 'application/geo+json' });
        res.end(fixtures[seed % fixtures.length]);
      } else {
        upstream.other++;
        res.writeHead(404);
        res.end();
      }
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({ server, port: typeof address === 'object' && address ? address.port : 0 });
    }),
  );
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createNetServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const address = s.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      s.close(() => resolve(port));
    });
  });
}

// --- wrangler (local only) -------------------------------------------------

/** Wrangler's environment: no Cloudflare credentials, no telemetry. */
function wranglerEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' };
  for (const key of Object.keys(env)) {
    if (key.startsWith('CLOUDFLARE_') || key.startsWith('CF_')) delete env[key];
  }
  return env;
}

function wrangler(args: string[]): string {
  if (args.includes('--remote') || !args.includes('--local')) {
    throw new Error('wrangler must run with --local, never --remote');
  }
  return execFileSync('pnpm', ['exec', 'wrangler', ...args], {
    cwd: WORKER_DIR,
    env: wranglerEnv(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

interface Dev {
  child: ChildProcess;
  inspectorPort: number;
  log: string[];
}

async function startDev(state: string, vars: Record<string, string | number>): Promise<Dev> {
  const inspectorPort = INSPECTOR_PORT ? Number(INSPECTOR_PORT) : await freePort();
  const args = [
    'exec',
    'wrangler',
    'dev',
    '--local',
    '--ip',
    target.hostname.replace(/^\[|\]$/g, ''),
    '--port',
    target.port,
    '--inspector-port',
    String(inspectorPort),
    '--persist-to',
    state,
    '--show-interactive-dev-session=false',
    '--log-level',
    'warn',
  ];
  for (const [k, v] of Object.entries(vars)) args.push('--var', `${k}:${v}`);
  const child = spawn('pnpm', args, {
    cwd: WORKER_DIR,
    env: wranglerEnv(),
    detached: true, // its own process group: stopping it also stops workerd
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const log: string[] = [];
  child.stdout?.on('data', (d: Buffer) => log.push(d.toString()));
  child.stderr?.on('data', (d: Buffer) => log.push(d.toString()));
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) return { child, inspectorPort, log };
    } catch {
      // not up yet
    }
    if (child.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  await stopDev({ child, inspectorPort, log });
  throw new Error(`wrangler dev did not start:\n${log.join('').slice(-2000)}`);
}

function listening(port: number | string): boolean {
  try {
    return (
      execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], {
        encoding: 'utf8',
      }).trim().length > 0
    );
  } catch {
    return false; // lsof exits 1 when nothing listens
  }
}

async function stopDev(dev: Dev): Promise<void> {
  const pid = dev.child.pid;
  if (pid !== undefined) {
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      // already gone
    }
  }
  for (let i = 0; i < 50 && (listening(target.port) || listening(dev.inspectorPort)); i++) {
    await new Promise((r) => setTimeout(r, 100));
  }
  if (pid !== undefined && (listening(target.port) || listening(dev.inspectorPort))) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
}

// --- requests ----------------------------------------------------------------

interface Outcome {
  status: number;
  retryAfter: number | null;
}

/**
 * One plain client: no address header, no install hash. The Worker keys no
 * limit on the caller (decision 67), so one client is the worst case.
 */
async function call(
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<Outcome> {
  const headers: Record<string, string> = { Origin: ORIGIN, ...init.headers };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE}${path}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  await res.arrayBuffer();
  const ra = res.headers.get('Retry-After');
  return { status: res.status, retryAfter: ra === null ? null : Number(ra) };
}

/**
 * A ~500 m grid square in central London (src: packages/core/src/grid.ts,
 * 0.0075° of longitude by 0.0045° of latitude) that changes with `i`, so no
 * two loads share a cache entry. The app sends only this, never a position.
 */
const cell = (i: number) => ({ x: -27 + (i % 15), y: 11_430 + Math.floor(i / 15) });
let cellCounter = 0;
const loopsBody = (extra: Record<string, unknown> = {}) => ({
  cell: cell(cellCounter++),
  targetMeters: 3000,
  count: 3,
  requestId: randomUUID(),
  ...extra,
});
/** Made-up parks, loaded into the throwaway D1 below. */
const PARKS = ['osm:w1', 'osm:w2', 'osm:w3', 'osm:w4', 'osm:w5'];
let rangeCounter = 0;

// --- reporting -------------------------------------------------------------

interface Row {
  scenario: string;
  sent: number;
  ok: number;
  s404: number;
  s429: number;
  s503: number;
  other: number;
  firstRefusal: number | null;
  expectation: string;
  pass: boolean;
}
const table: Row[] = [];

function summarise(
  scenario: string,
  outcomes: Outcome[],
  expectation: string,
  pass: (r: Row) => boolean,
) {
  const row: Row = {
    scenario,
    sent: outcomes.length,
    ok: outcomes.filter((o) => o.status < 400).length,
    s404: outcomes.filter((o) => o.status === 404).length,
    s429: outcomes.filter((o) => o.status === 429).length,
    s503: outcomes.filter((o) => o.status === 503).length,
    other: outcomes.filter((o) => o.status >= 400 && ![404, 429, 503].includes(o.status)).length,
    firstRefusal: (() => {
      const i = outcomes.findIndex((o) => o.status === 429 || o.status === 503);
      return i < 0 ? null : i + 1;
    })(),
    expectation,
    pass: false,
  };
  row.pass = pass(row);
  table.push(row);
}

/** True when, after the first `status`, every later request got it too. */
const staysShut = (outcomes: Outcome[], status = 429) => {
  const i = outcomes.findIndex((o) => o.status === status);
  return i >= 0 && outcomes.slice(i).every((o) => o.status === status);
};

async function times(n: number, f: (i: number) => Promise<Outcome>): Promise<Outcome[]> {
  const out: Outcome[] = [];
  for (let i = 0; i < n; i++) out.push(await f(i));
  return out;
}

// --- the attack ------------------------------------------------------------

async function phaseRemoved(): Promise<void> {
  const o = [
    await call('/geocode', { body: { q: 'SW1A 1AA' } }),
    await call('/geocode?q=SW1A%201AA'),
    await call('/route-home', {
      body: { from: { lat: 51.5, lng: -0.12 }, to: { lat: 51.51, lng: -0.12 } },
    }),
  ];
  summarise(
    'Removed endpoints: POST and GET /geocode, POST /route-home',
    o,
    'all 404 (decision 67)',
    (r) => r.s404 === 3,
  );
}

async function phaseLimits(): Promise<void> {
  // 1. Loops are cached per square: a second load of the same square calls no router.
  {
    const before = upstream.ors;
    const body = loopsBody();
    const first = await call('/loops', { body });
    const afterFirst = upstream.ors;
    const second = await call('/loops', { body: { ...body, requestId: randomUUID() } });
    const calls = [afterFirst - before, upstream.ors - afterFirst];
    summarise(
      'POST /loops, the same square twice (two walkers)',
      [first, second],
      'both served; the second from the cache, no ORS call',
      (r) => r.ok === 2 && calls[0] === 3 && calls[1] === 0,
    );
  }

  // 2. One client, fresh squares: the ORS budget, then the loops rows cap.
  {
    const o = await times(30, () => call('/loops', { body: loopsBody() }));
    summarise(
      `POST /loops, 1 client, fresh squares (ORS ${CAPS.ORS_DAILY_BUDGET} calls, ${CAPS.LOOPS_DAILY_ROWS} rows)`,
      o,
      '4 served (ORS budget), then 503 "busy", then 429 until 00:00 UTC (rows cap)',
      (r) => r.ok === 4 && r.s503 > 0 && r.s429 > 0 && staysShut(o) && r.other === 0,
    );
  }

  // 3. Reports: one park takes 20 a day from everyone (L-11); another park still takes one.
  {
    const o = await times(REPORTS_PER_PARK + 1, () =>
      call('/reports', { body: { parkId: PARKS[0], answer: 'yes' } }),
    );
    const other = await call('/reports', { body: { parkId: PARKS[1], answer: 'yes' } });
    summarise(
      `POST /reports, 1 client, ${REPORTS_PER_PARK + 1} on one park`,
      o,
      `${REPORTS_PER_PARK} served, then 429 (per-park daily cap); another park served`,
      (r) => r.ok === REPORTS_PER_PARK && r.s429 === 1 && other.status === 201,
    );
  }
  // 4. Reports: the global write budget, spread over the other parks.
  {
    const o = await times(10, (i) =>
      call('/reports', { body: { parkId: PARKS[1 + (i % 4)], answer: 'no' } }),
    );
    summarise(
      `POST /reports, other parks (write budget ${CAPS.REPORTS_DAILY_WRITES} rows)`,
      o,
      '4 more reports (25 in all, 12 rows each), then 429',
      (r) => r.ok === 4 && r.s429 === 6 && staysShut(o),
    );
  }
  // 5. Events: made-up labels, the write budget.
  {
    const o = await times(40, (i) =>
      call('/events', { body: { events: [{ name: 'loops_shown', dim: `made-up-${i}` }] } }),
    );
    summarise(
      `POST /events, made-up labels (write budget ${CAPS.EVENTS_DAILY_WRITES} rows)`,
      o,
      'served until the rows written fill the budget, then 429',
      (r) => r.ok > 0 && r.s429 > 0 && staysShut(o),
    );
  }
  // 6. Park scores: one client, no per-minute limit; the rows-read budget.
  {
    const o = await times(35, () => call('/park-scores?bbox=-0.2,51.45,-0.1,51.55'));
    summarise(
      `GET /park-scores, 1 client (row budget ${CAPS.PARK_SCORES_DAILY_ROWS})`,
      o,
      '30 served (400 rows each), then 429',
      (r) => r.ok === 30 && r.s429 === 5,
    );
  }
  // 7. Dog data: cached ranges are free; misses stop at the R2 budget (fails closed).
  {
    const cached = await times(50, () =>
      call('/data/pins-gb.pmtiles', { headers: { Range: 'bytes=0-1023' } }),
    );
    summarise(
      'GET /data, 1 client, 50 reads of one range',
      cached,
      'all served (cached after the first: 2 R2 reads)',
      (r) => r.ok === 50,
    );
    const o = await times(40, () => {
      const from = 4096 + 1024 * rangeCounter++;
      return call('/data/pins-gb.pmtiles', {
        headers: { Range: `bytes=${from}-${from + 1023}` },
      });
    });
    summarise(
      `GET /data cache misses (R2 budget ${CAPS.DATA_R2_DAILY_BUDGET})`,
      o,
      'served until 30 R2 reads, then 503 ("resting") every time',
      (r) => r.ok === 28 && r.s503 === 12 && staysShut(o, 503),
    );
  }
}

/**
 * A load and its two top-ups (one request id). With LIMITS_SECRET the
 * top-ups are free of the cap check and cost 3 rows each (6 + 3 + 3 = 12);
 * without it the id cannot be recorded, so each call is checked and charged
 * as a load (2 rows: its counter and router reservation, no id row). Loops
 * are served either way: the router budgets no longer need the secret.
 */
async function loadWithTopUps(): Promise<Outcome[]> {
  const requestId = randomUUID();
  const square = cell(200);
  return times(3, (i) =>
    call('/loops', {
      body: {
        cell: square,
        targetMeters: 3000,
        count: 3,
        requestId,
        ...(i > 0 ? { excludeSeeds: [0, 1, 2].slice(0, i) } : {}),
      },
    }),
  );
}

async function phaseNoSecret(): Promise<void> {
  const before = upstream.ors;
  const o = await times(8, () => call('/loops', { body: loopsBody({ count: 1 }) }));
  summarise(
    'POST /loops, no LIMITS_SECRET',
    o,
    'every load served (the router budgets need no secret)',
    (r) => r.ok === 8 && upstream.ors - before === 8,
  );
}

async function phaseKillSwitches(): Promise<void> {
  const before = { ...upstream };
  const o: Outcome[] = [
    await call('/loops', { body: loopsBody() }),
    await call('/reports', { body: { parkId: PARKS[0], answer: 'no' } }),
    await call('/park-scores?bbox=-0.2,51.45,-0.1,51.55'),
    await call('/events', { body: { events: [{ name: 'app_open' }] } }),
    await call('/data/pins-gb.pmtiles', { headers: { Range: 'bytes=0-1023' } }),
  ];
  const noUpstream = upstream.ors === before.ors && upstream.other === before.other;
  summarise(
    'Kill switches: ROUTING, REPORTS, EVENTS off, DATA_SERVING off',
    o,
    'every route 503 (Retry-After 3600), no upstream call',
    (r) => r.s503 === 5 && o.every((x) => x.retryAfter === 3600) && noUpstream,
  );
}

// --- main ------------------------------------------------------------------

async function main(): Promise<number> {
  if (listening(target.port) || (INSPECTOR_PORT && listening(INSPECTOR_PORT))) {
    console.error(
      `Port ${target.port} (or the inspector port) is in use: stop that server first (this script starts its own).`,
    );
    return 2;
  }
  const states: string[] = [];
  const stub = await startStub();
  const stubBase = `http://127.0.0.1:${stub.port}`;
  const baseVars = {
    LIMITS_SECRET: randomBytes(16).toString('hex'),
    ORS_API_KEY: 'stub-key-not-a-real-key',
    ORS_URL: `${stubBase}/ors/v2/directions/foot-walking/geojson`,
    DATA_SERVING: 'on',
  };
  /** A throwaway local D1 and R2 with the migrations, a few parks and a fake pins file. */
  const freshState = (): string => {
    const state = mkdtempSync(join(tmpdir(), 'offlead-abuse-'));
    states.push(state);
    wrangler(['d1', 'migrations', 'apply', 'offlead', '--local', '--persist-to', state]);
    wrangler([
      'd1',
      'execute',
      'offlead',
      '--local',
      '--persist-to',
      state,
      '--command',
      `INSERT INTO parks (park_id, lat, lng) VALUES ${PARKS.map((p, i) => `('${p}', ${51.5 + i / 100}, -0.15)`).join(', ')}`,
    ]);
    const pins = join(state, 'pins.bin');
    writeFileSync(pins, randomBytes(256 * 1024));
    wrangler([
      'r2',
      'object',
      'put',
      'offlead-data/pins-gb.pmtiles',
      '--file',
      pins,
      '--local',
      '--persist-to',
      state,
    ]);
    return state;
  };
  const query = (state: string, sql: string) =>
    (
      JSON.parse(
        wrangler([
          'd1',
          'execute',
          'offlead',
          '--local',
          '--persist-to',
          state,
          '--json',
          '--command',
          sql,
        ]),
      ) as { results: { key: string; count: number }[] }[]
    )[0]?.results ?? [];
  const loopsRows = (state: string) =>
    query(state, "SELECT key, count FROM limit_counters WHERE key GLOB 'loops:[0-9]*'")[0]?.count ??
    0;
  let dev: Dev | null = null;
  let counters: { key: string; count: number }[] = [];
  let phase2Ors = 0;
  const topUps = { withSecret: -1, withoutSecret: -1 };
  try {
    console.log(`Stub upstream: ${stubBase}\nWorker: ${BASE}\n`);
    // The daily caps, lowered.
    const state = freshState();
    const before = upstream.ors;
    dev = await startDev(state, { ...baseVars, ...CAPS });
    await phaseRemoved();
    await phaseLimits();
    await stopDev(dev);
    phase2Ors = upstream.ors - before;
    counters = query(state, 'SELECT key, count FROM limit_counters ORDER BY key');

    // Request ids, with and without LIMITS_SECRET, at the default caps.
    const ids = freshState();
    dev = await startDev(ids, baseVars);
    const withSecret = await loadWithTopUps();
    await stopDev(dev);
    topUps.withSecret = loopsRows(ids);
    const noSecret: Record<string, string> = { ...baseVars };
    delete noSecret.LIMITS_SECRET;
    dev = await startDev(ids, noSecret);
    const withoutSecret = await loadWithTopUps();
    await phaseNoSecret();
    await stopDev(dev);
    topUps.withoutSecret = loopsRows(ids) - topUps.withSecret;
    summarise(
      'POST /loops, a load and 2 top-ups (one request id), with and without LIMITS_SECRET',
      [...withSecret, ...withoutSecret],
      `all served; rows charged 12 with the secret (got ${topUps.withSecret})`,
      (r) => r.ok === 6 && topUps.withSecret === 12,
    );

    dev = await startDev(state, {
      ...baseVars,
      ROUTING_SERVING: 'off',
      REPORTS_SERVING: 'OFF',
      EVENTS_SERVING: 'off',
      DATA_SERVING: 'off',
    });
    await phaseKillSwitches();
    await stopDev(dev);
    dev = null;
  } finally {
    if (dev) await stopDev(dev);
    stub.server.close();
    for (const state of states) rmSync(state, { recursive: true, force: true });
  }

  console.log(
    [
      'Scenario',
      'Sent',
      'OK',
      '404',
      '429',
      '503',
      'Other',
      '1st refusal',
      'Pass',
      'Expected',
    ].join(' | '),
  );
  for (const r of table) {
    console.log(
      [
        r.scenario,
        r.sent,
        r.ok,
        r.s404,
        r.s429,
        r.s503,
        r.other,
        r.firstRefusal ?? '-',
        r.pass ? 'yes' : 'NO',
        r.expectation,
      ].join(' | '),
    );
  }
  const global = (scope: string) =>
    counters.find((r) => r.key.split(':')[0] === scope && /^[a-z0-9-]+:\d+$/.test(r.key))?.count ??
    0;
  const parkCounters = counters.filter((r) => r.key.startsWith('reports-park:'));
  /** Every counter key the Worker may write: a global `<scope>:<day>`, a park's day, a request id. */
  const allowedKey = (key: string) =>
    /^[a-z0-9-]+:\d+$/.test(key) ||
    /^reports-park:\d+:(osm|os):/.test(key) ||
    /^loops-req:[0-9a-f]{32}$/.test(key);
  const checks: [string, boolean][] = [
    [
      `ORS upstream calls ${phase2Ors} <= ORS budget ${CAPS.ORS_DAILY_BUDGET}`,
      phase2Ors <= CAPS.ORS_DAILY_BUDGET,
    ],
    [`ORS counter ${global('ors')} = calls made ${phase2Ors}`, global('ors') === phase2Ors],
    [
      `loops rows charged ${global('loops')} <= ${CAPS.LOOPS_DAILY_ROWS}`,
      global('loops') <= CAPS.LOOPS_DAILY_ROWS,
    ],
    [
      `report rows charged ${global('reports')} <= ${CAPS.REPORTS_DAILY_WRITES}`,
      global('reports') <= CAPS.REPORTS_DAILY_WRITES,
    ],
    [
      `largest per-park report count ${Math.max(0, ...parkCounters.map((r) => r.count))} = ${REPORTS_PER_PARK}`,
      Math.max(0, ...parkCounters.map((r) => r.count)) === REPORTS_PER_PARK,
    ],
    [
      `event rows charged ${global('events')} <= ${CAPS.EVENTS_DAILY_WRITES}`,
      global('events') <= CAPS.EVENTS_DAILY_WRITES,
    ],
    [
      `park-score rows ${global('park-scores')} <= ${CAPS.PARK_SCORES_DAILY_ROWS}`,
      global('park-scores') <= CAPS.PARK_SCORES_DAILY_ROWS,
    ],
    [
      `R2 reads ${global('data-r2')} <= ${CAPS.DATA_R2_DAILY_BUDGET}`,
      global('data-r2') <= CAPS.DATA_R2_DAILY_BUDGET,
    ],
    [
      `no counter keyed by a caller (${counters.length} keys: globals, parks' days, request ids only)`,
      counters.length > 0 && counters.every((r) => allowedKey(r.key)),
    ],
    [
      `without LIMITS_SECRET every call is charged as a load (${topUps.withoutSecret} rows = 11 calls x 2)`,
      topUps.withoutSecret === 11 * 2,
    ],
    ['no other upstream was called', upstream.other === 0],
  ];
  console.log('\nCounters in the local D1 after the attack (key prefixes, counts):');
  const byPrefix = new Map<string, number>();
  for (const r of counters) {
    const prefix = r.key.split(':')[0]!;
    byPrefix.set(prefix, (byPrefix.get(prefix) ?? 0) + 1);
  }
  for (const [prefix, n] of byPrefix) {
    const g = global(prefix);
    console.log(`  ${prefix}: ${n} row(s)${g ? `, today's global count ${g}` : ''}`);
  }
  console.log('\nUpstream and budget checks:');
  for (const [label, ok] of checks) console.log(`  ${ok ? 'ok ' : 'NO '} ${label}`);
  const pass = table.every((r) => r.pass) && checks.every(([, ok]) => ok);
  console.log(
    `\n${pass ? 'PASS' : 'FAIL'}: every endpoint ${pass ? 'refused' : 'did not refuse'} past its cap.`,
  );
  const inspectorFree = INSPECTOR_PORT ? !listening(INSPECTOR_PORT) : true;
  console.log(
    `Stopped wrangler dev; port ${target.port} free: ${!listening(target.port)}; inspector port free: ${inspectorFree}.`,
  );
  return pass ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
