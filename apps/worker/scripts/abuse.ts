// T33 abuse script: hammers every Worker endpoint on a LOCAL `wrangler dev`
// and shows the limits refusing past their caps.
//
//   node apps/worker/scripts/abuse.ts [--url http://127.0.0.1:8793]
//
// It starts its own `wrangler dev --local` on that port, with:
// - a throwaway state directory (local D1 and R2 only; deleted at the end);
// - stub upstreams on 127.0.0.1 (openrouteservice and postcodes.io), so no
//   request leaves the machine and no real key is used;
// - first the production caps, for bursts from one address (the per-minute
//   bindings);
// - then, on a fresh state, the global daily caps LOWERED with `--var` (the
//   Worker only lets a variable lower a cap), so each cap is reached in
//   seconds: one address rotating install hashes against its daily share of
//   each cap (review M1), then a "distributed" attacker with a fresh address
//   and install hash per request;
// - then with no LIMITS_SECRET, so the router budgets cannot be read: loops
//   must still be served, up to the per-isolate cap (review M2);
// - then with every kill switch off.
// It prints what was refused, and stops the Worker it started (by process
// group, then checks both ports are free).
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
  console.log('Usage: node apps/worker/scripts/abuse.ts [--url http://127.0.0.1:8793]');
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

// --- the lowered caps (the Worker ignores a value above its default) ------

// Each address may use 5% of a cap, and never less than one request (src/limits/budgets.ts ipShare).
const CAPS = {
  LOOPS_DAILY_ROWS: 2000, // share 100 rows: 5 loads at their 20-row worst case
  ROUTE_HOME_DAILY_ROWS: 300, // share 15 rows: 2 calls at 6
  ORS_DAILY_BUDGET: 400,
  ORS_DAILY_IP_SHARE: 10, // 3 loads of 3 calls
  REPORTS_DAILY_WRITES: 190, // 10 reports at 19 rows; share 1 report
  EVENTS_DAILY_WRITES: 600, // share 30 rows: two 1-event calls (14 rows each at worst)
  PARK_SCORES_DAILY_ROWS: 12_000, // 30 calls at the 400-row minimum; share 1 call
  GEOCODE_DAILY_BUDGET: 10, // share 1 miss
  DATA_R2_DAILY_BUDGET: 30, // share 2 R2 reads (one request)
} as const;
/** Each address's share of each cap, in the cap's units, as src/limits/budgets.ts computes it. */
const SHARES: Record<string, number> = {
  loops: 100,
  'route-home': 15,
  reports: 19,
  events: 30,
  'park-scores': 600,
  geocode: 1,
  'data-r2': 2,
};
/** Calls a minute one isolate may make to ORS while its budget cannot be read (FAIL_OPEN_PER_MINUTE). */
const ORS_FAIL_OPEN_PER_MINUTE = 20;

// --- stub upstreams --------------------------------------------------------

const upstream = { ors: 0, postcodes: 0, other: 0 };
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
          // route-home sends no seed
        }
        res.writeHead(200, { 'Content-Type': 'application/geo+json' });
        res.end(fixtures[seed % fixtures.length]);
      } else if (path.startsWith('/postcodes')) {
        upstream.postcodes++;
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end('{"status":404,"error":"Postcode not found"}');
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
  const inspectorPort = await freePort();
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

let addressCounter = 0;
/** A made-up address (TEST-NET-2/3 and documentation IPv6), sent as cf-connecting-ip. */
function freshIp(): string {
  addressCounter++;
  return addressCounter % 3 === 0
    ? `2001:db8:${(addressCounter >> 16).toString(16)}:${(addressCounter & 0xffff).toString(16)}::1`
    : `198.51.${Math.floor(addressCounter / 250) % 250}.${addressCounter % 250}`;
}
const freshHash = () => randomBytes(32).toString('hex');

async function call(
  path: string,
  init: { method?: string; body?: unknown; ip: string; headers?: Record<string, string> },
): Promise<Outcome> {
  const headers: Record<string, string> = {
    Origin: ORIGIN,
    'cf-connecting-ip': init.ip,
    ...init.headers,
  };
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

/** A start point in central London that changes with `i`, so no two loads share a cache entry. */
const start = (i: number) => ({
  lat: 51.45 + (i % 40) * 0.003,
  lng: -0.2 + Math.floor(i / 40) * 0.004,
});
let startCounter = 0;
const loopsBody = (extra: Record<string, unknown> = {}) => ({
  start: start(startCounter++),
  targetMeters: 3000,
  count: 3,
  requestId: randomUUID(),
  installHash: freshHash(),
  ...extra,
});
const PARK_ID = 'osm:w1'; // a made-up park, loaded into the throwaway D1 below
let rangeCounter = 0;

// --- reporting -------------------------------------------------------------

interface Row {
  scenario: string;
  sent: number;
  ok: number;
  minute429: number;
  daily429: number;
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
    // A per-minute binding refusal says Retry-After: 60; a D1 cap says "until the hour or 00:00 UTC".
    minute429: outcomes.filter((o) => o.status === 429 && o.retryAfter === 60).length,
    daily429: outcomes.filter((o) => o.status === 429 && o.retryAfter !== 60).length,
    s503: outcomes.filter((o) => o.status === 503).length,
    other: outcomes.filter((o) => o.status >= 400 && o.status !== 429 && o.status !== 503).length,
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

/** True when, after the first refusal, every later request was refused too. */
const staysShut = (outcomes: Outcome[]) => {
  const i = outcomes.findIndex((o) => o.status === 429 || o.status === 503);
  return i >= 0 && outcomes.slice(i).every((o) => o.status === 429 || o.status === 503);
};

async function times(n: number, f: (i: number) => Promise<Outcome>): Promise<Outcome[]> {
  const out: Outcome[] = [];
  for (let i = 0; i < n; i++) out.push(await f(i));
  return out;
}

// --- the attack ------------------------------------------------------------

async function phaseBursts(): Promise<void> {
  // Bursts from one address, at the production caps: the per-minute Rate Limiting bindings.
  {
    const ip = freshIp();
    const hash = freshHash();
    const o = await times(12, () =>
      call('/loops', { ip, body: loopsBody({ installHash: hash, count: 1 }) }),
    );
    summarise(
      'POST /loops, 1 address, 12 loads in a minute',
      o,
      '9 served, then 429 (binding, 9/min)',
      (r) => r.ok === 9 && r.minute429 === 3,
    );
  }
  {
    const ip = freshIp();
    const o = await times(25, () => call('/geocode', { ip, body: { q: 'SW1A 1AA' } }));
    // 404 is "no such postcode" from the stub: served, and cached after the first.
    const served = o.filter((x) => x.status === 404).length;
    summarise(
      'POST /geocode, 1 address, 25 in a minute',
      o,
      '20 answered, then 429 (API binding, 20/min)',
      (r) => served === 20 && r.minute429 === 5,
    );
  }
  {
    // The deprecated GET (older app builds) keeps the same limits.
    const ip = freshIp();
    const o = await times(25, () => call('/geocode?q=SW1A%201AA', { ip }));
    const served = o.filter((x) => x.status === 404).length;
    summarise(
      'GET /geocode (deprecated), 1 address, 25 in a minute',
      o,
      '20 answered, then 429 (API binding, 20/min)',
      (r) => served === 20 && r.minute429 === 5,
    );
  }
  {
    const ip = freshIp();
    const o = await times(25, () => call('/park-scores?bbox=-0.2,51.45,-0.1,51.55', { ip }));
    summarise(
      'GET /park-scores, 1 address, 25 in a minute',
      o,
      '20 served, then 429 (own key, 20/min)',
      (r) => r.ok === 20 && r.minute429 === 5,
    );
  }
  {
    const ip = freshIp();
    const o = await times(620, () =>
      call('/data/pins-gb.pmtiles', { ip, headers: { Range: 'bytes=0-1023' } }),
    );
    summarise(
      'GET /data, 1 address, 620 cached ranges in a minute',
      o,
      '600 served, then 429 (data binding)',
      (r) => r.ok === 600 && r.minute429 === 20,
    );
  }
}

/**
 * One address rotating install hashes, `n` calls, then one call from another
 * address: refused at the address's daily share (429 until 00:00 UTC), while
 * the other address is still served (review M1).
 */
async function oneAddress(
  scenario: string,
  n: number,
  expectedOk: number,
  send: (ip: string, i: number) => Promise<Outcome>,
  served = (o: Outcome) => o.status < 400,
): Promise<void> {
  const ip = freshIp();
  const o = await times(n, (i) => send(ip, i));
  const other = await send(freshIp(), n);
  const ok = o.filter(served).length;
  summarise(
    `${scenario}, 1 address rotating install hashes`,
    o,
    `${expectedOk} served, then 429 (its share); another address served`,
    (r) => ok === expectedOk && r.daily429 === n - expectedOk && served(other) && staysShut(o),
  );
}

async function phaseLimits(): Promise<void> {
  // 1. One address over its ORS share (D1).
  {
    const ip = freshIp();
    const o = await times(8, () =>
      call('/loops', { ip, body: loopsBody({ installHash: freshHash() }) }),
    );
    summarise(
      `POST /loops, 1 address, ORS share ${CAPS.ORS_DAILY_IP_SHARE} calls (3 a load)`,
      o,
      '3 loads, then 429 until 00:00 UTC (ORS share, then the loops share)',
      (r) => r.ok === 3 && r.daily429 === 5,
    );
  }

  // 2. One address against its daily share of every global cap (review M1).
  await oneAddress('POST /loops', 8, 5, (ip) =>
    call('/loops', { ip, body: loopsBody({ installHash: freshHash(), count: 1 }) }),
  );
  await oneAddress('POST /route-home', 5, 2, (ip, i) =>
    call('/route-home', { ip, body: { from: start(100 + i), to: start(101 + i) } }),
  );
  await oneAddress('POST /reports', 3, 1, (ip) =>
    call('/reports', { ip, body: { parkId: PARK_ID, answer: 'yes', installHash: freshHash() } }),
  );
  await oneAddress('POST /events (1 event a call)', 5, 2, (ip) =>
    call('/events', { ip, body: { installHash: freshHash(), events: [{ name: 'app_open' }] } }),
  );
  await oneAddress('GET /park-scores', 3, 1, (ip, i) =>
    call(`/park-scores?bbox=-0.2,51.4${i},-0.1,51.5${i}`, { ip }),
  );
  await oneAddress(
    'POST /geocode misses',
    3,
    1,
    (ip, i) => call('/geocode', { ip, body: { q: `E1 ${i}${'ABD'[i % 3]}A` } }),
    (o) => o.status === 404,
  );
  await oneAddress('GET /data cache misses', 3, 1, (ip) => {
    const from = 4096 + 1024 * rangeCounter++;
    return call('/data/pins-gb.pmtiles', {
      ip,
      headers: { Range: `bytes=${from}-${from + 1023}` },
    });
  });

  // 3. A distributed attacker: a fresh address and install hash every time (global caps).
  {
    const o = await times(200, () =>
      call('/loops', { ip: freshIp(), body: loopsBody({ installHash: freshHash(), count: 1 }) }),
    );
    summarise(
      `POST /loops, distributed (cap ${CAPS.LOOPS_DAILY_ROWS} rows incl. the above)`,
      o,
      'served until the daily rows cap, then 429 every time',
      (r) => r.ok > 0 && staysShut(o) && r.daily429 > 0,
    );
  }
  {
    const o = await times(60, (i) =>
      call('/route-home', {
        ip: freshIp(),
        body: { from: start(i), to: start(i + 1) },
      }),
    );
    summarise(
      `POST /route-home, distributed (cap ${CAPS.ROUTE_HOME_DAILY_ROWS} rows)`,
      o,
      'served until the cap, then refused every time',
      (r) => r.ok > 0 && staysShut(o),
    );
  }
  {
    const o = await times(15, () =>
      call('/reports', {
        ip: freshIp(),
        body: { parkId: PARK_ID, answer: 'yes', installHash: freshHash() },
      }),
    );
    summarise(
      `POST /reports, distributed (write budget ${CAPS.REPORTS_DAILY_WRITES} rows)`,
      o,
      '8 more reports (10 in all, 19 rows each), then 429',
      (r) => r.ok === 8 && r.daily429 === 7,
    );
  }
  {
    const o = await times(80, (i) =>
      call('/events', {
        ip: freshIp(),
        body: { installHash: freshHash(), events: [{ name: 'loops_shown', dim: `made-up-${i}` }] },
      }),
    );
    summarise(
      `POST /events, distributed, made-up labels (write budget ${CAPS.EVENTS_DAILY_WRITES} rows)`,
      o,
      'served until the rows written fill the budget, then 429',
      (r) => r.ok > 0 && staysShut(o) && r.daily429 > 0,
    );
  }
  {
    const o = await times(35, () =>
      call('/park-scores?bbox=-0.2,51.45,-0.1,51.55', { ip: freshIp() }),
    );
    summarise(
      `GET /park-scores, distributed (row budget ${CAPS.PARK_SCORES_DAILY_ROWS})`,
      o,
      '28 more calls (30 in all at 400 rows), then 429',
      (r) => r.ok === 28 && r.daily429 === 7,
    );
  }
  {
    const o = await times(15, (i) =>
      call('/geocode', {
        ip: freshIp(),
        body: { q: `W1A ${i % 10}${'ABDEFGHJLN'[Math.floor(i / 10)]}X` },
      }),
    );
    summarise(
      `POST /geocode misses, distributed (cap ${CAPS.GEOCODE_DAILY_BUDGET})`,
      o,
      '8 more misses (10 in all), then 429 without calling postcodes.io',
      (r) => r.daily429 === 7 && staysShut(o),
    );
  }
  {
    const o = await times(40, () => {
      const from = 4096 + 1024 * rangeCounter++;
      return call('/data/pins-gb.pmtiles', {
        ip: freshIp(),
        headers: { Range: `bytes=${from}-${from + 1023}` },
      });
    });
    summarise(
      `GET /data cache misses, distributed (R2 budget ${CAPS.DATA_R2_DAILY_BUDGET})`,
      o,
      'served until 30 R2 reads, then 503 ("resting") every time',
      (r) => r.ok > 0 && r.s503 > 0 && staysShut(o),
    );
  }
}

/** No LIMITS_SECRET: the ORS budget cannot be read, so it fails open, capped per isolate (M2). */
async function phaseFailOpen(): Promise<void> {
  // The cap is per minute: start early in a minute so the burst does not straddle two.
  const second = new Date().getSeconds();
  if (second > 45) await new Promise((r) => setTimeout(r, (61 - second) * 1000));
  const before = upstream.ors;
  const n = ORS_FAIL_OPEN_PER_MINUTE + 2;
  const o = await times(n, () => call('/loops', { ip: freshIp(), body: loopsBody({ count: 1 }) }));
  const calls = upstream.ors - before;
  summarise(
    'POST /loops, ORS budget unreadable (no LIMITS_SECRET)',
    o,
    `${ORS_FAIL_OPEN_PER_MINUTE} served (fail open), then 503 (per-isolate cap)`,
    (r) => r.ok === ORS_FAIL_OPEN_PER_MINUTE && r.s503 === 2 && calls === ORS_FAIL_OPEN_PER_MINUTE,
  );
}

async function phaseKillSwitches(): Promise<void> {
  const before = { ...upstream };
  const ip = freshIp();
  const o: Outcome[] = [
    await call('/loops', { ip, body: loopsBody() }),
    await call('/route-home', { ip, body: { from: start(1), to: start(2) } }),
    await call('/reports', {
      ip,
      body: { parkId: PARK_ID, answer: 'no', installHash: freshHash() },
    }),
    await call('/park-scores?bbox=-0.2,51.45,-0.1,51.55', { ip }),
    await call('/events', {
      ip,
      body: { installHash: freshHash(), events: [{ name: 'app_open' }] },
    }),
    await call('/data/pins-gb.pmtiles', { ip, headers: { Range: 'bytes=0-1023' } }),
  ];
  const noUpstream = upstream.ors === before.ors && upstream.postcodes === before.postcodes;
  summarise(
    'Kill switches: ROUTING, REPORTS, EVENTS off, DATA_SERVING off',
    o,
    'every route 503 (Retry-After 3600), no upstream call',
    (r) => r.s503 === 6 && o.every((x) => x.retryAfter === 3600) && noUpstream,
  );
}

// --- main ------------------------------------------------------------------

async function main(): Promise<number> {
  if (listening(target.port)) {
    console.error(
      `Port ${target.port} is in use: stop that server first (this script starts its own).`,
    );
    return 2;
  }
  const states: string[] = [];
  const stub = await startStub();
  const stubBase = `http://127.0.0.1:${stub.port}`;
  const baseVars = {
    LIMITS_SECRET: randomBytes(16).toString('hex'),
    REPORTS_SECRET: randomBytes(16).toString('hex'),
    ORS_API_KEY: 'stub-key-not-a-real-key',
    ORS_URL: `${stubBase}/ors/v2/directions/foot-walking/geojson`,
    POSTCODES_URL: `${stubBase}/postcodes`,
    DATA_SERVING: 'on',
  };
  /** A throwaway local D1 and R2 with the migrations, one park and a fake pins file. */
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
      `INSERT INTO parks (park_id, lat, lng) VALUES ('${PARK_ID}', 51.5, -0.15)`,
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
  let dev: Dev | null = null;
  let d1: { key: string; count: number }[] = [];
  let shares: { key: string; count: number }[] = [];
  const phase2 = { ors: 0, postcodes: 0 };
  try {
    console.log(`Stub upstreams: ${stubBase}\nWorker: ${BASE}\n`);
    // Bursts at the production caps.
    dev = await startDev(freshState(), baseVars);
    await phaseBursts();
    await stopDev(dev);

    // The daily caps, lowered, on a fresh state.
    const state = freshState();
    const before = { ...upstream };
    dev = await startDev(state, { ...baseVars, ...CAPS });
    await phaseLimits();
    await stopDev(dev);
    phase2.ors = upstream.ors - before.ors;
    phase2.postcodes = upstream.postcodes - before.postcodes;
    d1 = query(
      state,
      "SELECT key, count FROM limit_counters WHERE key NOT LIKE '%:%:%' AND key NOT LIKE '%-req:%' ORDER BY key",
    );
    shares = query(state, "SELECT key, count FROM limit_counters WHERE key LIKE '%-share:%'");

    // The router budgets unreadable (no LIMITS_SECRET): routing fails open.
    const noSecret: Record<string, string> = { ...baseVars };
    delete noSecret.LIMITS_SECRET;
    dev = await startDev(state, noSecret);
    await phaseFailOpen();
    await stopDev(dev);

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
      '429/min',
      '429/day',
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
        r.minute429,
        r.daily429,
        r.s503,
        r.other,
        r.firstRefusal ?? '-',
        r.pass ? 'yes' : 'NO',
        r.expectation,
      ].join(' | '),
    );
  }
  const global = (scope: string) => d1.find((r) => r.key.split(':')[0] === scope)?.count ?? 0;
  const maxShare = (scope: string) =>
    Math.max(0, ...shares.filter((r) => r.key.startsWith(`${scope}-share:`)).map((r) => r.count));
  const checks: [string, boolean][] = [
    [
      `ORS upstream calls ${phase2.ors} <= ORS budget ${CAPS.ORS_DAILY_BUDGET}`,
      phase2.ors <= CAPS.ORS_DAILY_BUDGET,
    ],
    [`ORS counter ${global('ors')} = calls made ${phase2.ors}`, global('ors') === phase2.ors],
    [
      `postcodes.io calls ${phase2.postcodes} <= geocode cap ${CAPS.GEOCODE_DAILY_BUDGET}`,
      phase2.postcodes <= CAPS.GEOCODE_DAILY_BUDGET,
    ],
    [
      `loops rows charged ${global('loops')} <= ${CAPS.LOOPS_DAILY_ROWS}`,
      global('loops') <= CAPS.LOOPS_DAILY_ROWS,
    ],
    [
      `route-home rows charged ${global('route-home')} <= ${CAPS.ROUTE_HOME_DAILY_ROWS}`,
      global('route-home') <= CAPS.ROUTE_HOME_DAILY_ROWS,
    ],
    ...Object.entries(SHARES).map(([scope, share]): [string, boolean] => [
      `largest ${scope} share used by one address ${maxShare(scope)} <= ${share}`,
      maxShare(scope) > 0 && maxShare(scope) <= share,
    ]),
    [
      `report rows charged ${global('reports')} <= ${CAPS.REPORTS_DAILY_WRITES}`,
      global('reports') <= CAPS.REPORTS_DAILY_WRITES,
    ],
    [
      `event rows charged ${global('events')} <= ${CAPS.EVENTS_DAILY_WRITES}`,
      global('events') <= CAPS.EVENTS_DAILY_WRITES,
    ],
    [
      `park-score rows ${global('park-scores')} <= ${CAPS.PARK_SCORES_DAILY_ROWS} + one query`,
      global('park-scores') <= CAPS.PARK_SCORES_DAILY_ROWS + 1000,
    ],
    [
      `R2 reads ${global('data-r2')} <= ${CAPS.DATA_R2_DAILY_BUDGET}`,
      global('data-r2') <= CAPS.DATA_R2_DAILY_BUDGET,
    ],
    ['no other upstream was called', upstream.other === 0],
  ];
  console.log('\nGlobal counters in the local D1 after the attack:');
  for (const r of d1) console.log(`  ${r.key.split(':')[0]}: ${r.count}`);
  console.log('\nUpstream and budget checks:');
  for (const [label, ok] of checks) console.log(`  ${ok ? 'ok ' : 'NO '} ${label}`);
  const pass = table.every((r) => r.pass) && checks.every(([, ok]) => ok);
  console.log(
    `\n${pass ? 'PASS' : 'FAIL'}: every endpoint ${pass ? 'refused' : 'did not refuse'} past its cap.`,
  );
  console.log(`Stopped wrangler dev; port ${target.port} free: ${!listening(target.port)}.`);
  return pass ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
