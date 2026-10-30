// Worker CPU per POST /loops (docs/evidence/C6-C7): runs the Worker's own Hono
// app in Node (same V8 as workerd) against GraphHopper answers recorded from a
// local server, and measures process CPU time (user + system) per request,
// including the `waitUntil` work (cache writes), which Cloudflare also bills.
// Upstream waiting is not CPU, so the replayed answers cost only their parsing.
//
//   pnpm --filter @offlead/pipeline exec tsx ../apps/worker/bench/cpu.ts \
//     --starts out/starts-home.json --gh http://localhost:8995 [--runs 200] [--minutes 20,40,60]
// A GraphHopper behind the token proxy: put the token in GH_TOKEN (never on the command line).
//
// Not type-checked: it needs Node's types and the Worker's together, which
// clash; `tsx` runs it as is. --starts is relative to pipeline/.
//
// Cases per target: cold (nothing cached: GRAPHHOPPER_POOL GraphHopper answers
// parsed, checked and cached in one block) and warm (every loop from the cache). D1 and
// the HMACs are left out (no DB): a few native WebCrypto calls. Prints
// aggregates only; no coordinates.
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { cellCentre, cellOf } from '@offlead/core';
import { app } from '../src/index';
import {
  DEFAULT_LOOP_PROFILE,
  GRAPHHOPPER_ROUND_TRIP_POINTS,
  graphHopperLoopBody,
  graphHopperRequestLength,
} from '../src/router/graphhopper';
import * as select from '../src/select';
import { resetFailOpenBudgets } from '../src/limits';
import { targetBucket } from '../src/cache';

const pipelineDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'pipeline');
const { values: args } = parseArgs({
  options: {
    gh: { type: 'string', default: 'http://localhost:8995' },
    starts: { type: 'string', default: 'spikes/gh-cal-starts.json' },
    runs: { type: 'string', default: '200' },
    minutes: { type: 'string', default: '20,40,60' },
    /** Which start of --starts (default the first). */
    'start-index': { type: 'string', default: '0' },
  },
});
const RUNS = Number(args.runs);
const start = (
  JSON.parse(readFileSync(resolve(pipelineDir, args.starts!), 'utf8')) as {
    starts: { lat: number; lng: number }[];
  }
).starts[Number(args['start-index'])]!;
/** GRAPHHOPPER_POOL since MORE-LOOPS; before it, the 1.5x oversampled pool of 8. */
const poolFor = (target: number): number =>
  (select as { GRAPHHOPPER_POOL?: number }).GRAPHHOPPER_POOL ?? select.poolSize(8, target);

/** An in-memory stand-in for the Cache API (match / put by URL). */
class MemoryCache {
  store = new Map<string, string>();
  async match(req: Request) {
    const hit = this.store.get(req.url);
    return hit === undefined ? undefined : new Response(hit);
  }
  async put(req: Request, res: Response) {
    this.store.set(req.url, await res.text());
  }
}
const cache = new MemoryCache();
(globalThis as unknown as { caches: unknown }).caches = { default: cache };

// Record the real GraphHopper answers once, by seed and bucket.
const recorded = new Map<string, string>();
const realFetch = globalThis.fetch;
async function record(bucket: number, seeds: number) {
  const snapped = cellCentre(cellOf(start));
  await Promise.all(
    Array.from({ length: seeds }, async (_, seed) => {
      const body = graphHopperLoopBody({
        profile: DEFAULT_LOOP_PROFILE,
        start: snapped,
        requestMeters: graphHopperRequestLength(bucket),
        seed,
        points: GRAPHHOPPER_ROUND_TRIP_POINTS,
      });
      const token = process.env.GH_TOKEN?.trim();
      const res = await realFetch(`${args.gh}/route`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      });
      recorded.set(`${body['round_trip.distance'] as number}:${seed}`, await res.text());
    }),
  );
}

globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body)) as Record<string, number>;
  const hit = recorded.get(`${body['round_trip.distance']}:${body['round_trip.seed']}`);
  return hit === undefined
    ? new Response('{}', { status: 500 })
    : new Response(hit, { headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;

const env = {
  ALLOWED_ORIGINS: 'http://localhost:5173',
  GRAPHHOPPER_URL: 'http://localhost:9',
};

async function once(targetMeters: number): Promise<number> {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => pending.push(p),
    passThroughOnException: () => {},
    props: {},
  };
  // No D1 here: the GraphHopper budget fails open, at most FAIL_OPEN_PER_MINUTE a minute.
  resetFailOpenBudgets();
  const before = process.cpuUsage();
  const res = await app.fetch(
    new Request('https://worker.test/loops', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: env.ALLOWED_ORIGINS },
      body: JSON.stringify({ cell: cellOf(start), targetMeters }),
    }),
    env,
    ctx as unknown as ExecutionContext,
  );
  const text = await res.text();
  await Promise.all(pending);
  const used = process.cpuUsage(before);
  if (res.status !== 200) throw new Error(`status ${res.status}`);
  void text;
  return (used.user + used.system) / 1000;
}

const q = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
};

const quiet = console.log;
console.log = () => {};
const results: string[] = [];
for (const min of args.minutes!.split(',').map(Number)) {
  const target = min * 72;
  const bucket = targetBucket(target);
  const pool = poolFor(target);
  await record(bucket, pool);
  // Warm the JIT the way a busy isolate is warm, then measure.
  const first = await (async () => {
    cache.store.clear();
    return once(target);
  })();
  for (let i = 0; i < 30; i++) {
    cache.store.clear();
    await once(target);
  }
  const cold: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    cache.store.clear();
    cold.push(await once(target));
  }
  const warm: number[] = [];
  for (let i = 0; i < RUNS; i++) warm.push(await once(target));
  const points = [...recorded.entries()]
    .filter(([k]) => k.startsWith(`${graphHopperRequestLength(bucket)}:`))
    .map(
      ([, v]) =>
        (JSON.parse(v) as { paths: { points: { coordinates: unknown[] } }[] }).paths[0]!.points
          .coordinates.length,
    );
  results.push(
    `${String(min).padStart(3)} min  pool ${String(pool).padStart(2)}  points/loop ${Math.round(
      points.reduce((a, b) => a + b, 0) / points.length,
    )
      .toString()
      .padStart(4)}  ` +
      `first ${first.toFixed(1).padStart(5)} ms  cold p50 ${q(cold, 0.5).toFixed(2)} p90 ${q(cold, 0.9).toFixed(2)} p99 ${q(cold, 0.99).toFixed(2)} ms  ` +
      `warm p50 ${q(warm, 0.5).toFixed(2)} p90 ${q(warm, 0.9).toFixed(2)} ms`,
  );
}
console.log = quiet;
console.log(`${RUNS} runs per case, CPU = user + system`);
for (const r of results) console.log(r);
