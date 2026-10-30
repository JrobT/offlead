// Tables for docs/evidence/MORE-LOOPS/README.md: loops shown per request (the shipped bar), the
// shown loops' green and road shares, calls, pool sizes, client ranking time, and the Worker's
// wall time and subrequests per call, for several strict-live.ts runs side by side.
//   pnpm --filter @offlead/pipeline exec tsx spikes/more-loops-report.ts \
//     --run before=more-loops-before --run after=more-loops-after [--log before=path/to/wrangler.log]
// Each --run names a folder under pipeline/out/ written by strict-live.ts; each --log a
// `wrangler dev` log with the Worker's `POST /loops` lines (no coordinates in them). Prints markdown.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: {
    run: { type: 'string', multiple: true, default: [] },
    log: { type: 'string', multiple: true, default: [] },
  },
});
const pipelineDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pairs = (list: string[]) =>
  list.map((v) => {
    const i = v.indexOf('=');
    return [v.slice(0, i), v.slice(i + 1)] as const;
  });

interface Row {
  place: string;
  kind: string;
  targetMin: number;
  calls: number;
  candidates: number;
  inWindow: number;
  clearApprovedBar: number;
  firstCall: Record<string, number>;
  shown: Record<string, number>;
  callsUsed: Record<string, number>;
  failed: string;
  poolAt?: number[];
  rankMsAt?: number[];
}
interface Detail {
  setting: string;
  green: number;
  road: number | null;
  parkPath: number | null;
}
interface CallStat {
  ms: number;
  bytes: number;
  candidates: number;
  status: number;
  call: number;
}
interface Analysis {
  rows: Row[];
  details: Detail[];
  reasonTotals: Record<string, number>;
}

const S = 'r50'; // the shipped strict bar
const median = (xs: number[]) => quantile(xs, 0.5);
function quantile(xs: number[], p: number): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return s[lo]! + (s[hi]! - s[lo]!) * (i - lo);
}
const pct = (n: number, d: number) => (d === 0 ? '-' : `${Math.round((100 * n) / d)}%`);
const f = (v: number | null, d = 2) => (v === null ? '-' : v.toFixed(d));
const int = (v: number | null) => (v === null ? '-' : Math.round(v).toLocaleString('en-GB'));

const runs = pairs(args.run!).map(([label, dir]) => {
  const out = join(pipelineDir, 'out', dir);
  const a = JSON.parse(readFileSync(join(out, 'analysis.json'), 'utf8')) as Analysis;
  const callsFile = join(out, 'calls.jsonl');
  const calls: CallStat[] = existsSync(callsFile)
    ? readFileSync(callsFile, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as CallStat)
    : [];
  return { label, a, calls };
});

function dist(values: number[]) {
  const n = values.length;
  const c = (k: number) => values.filter((v) => (k === 3 ? v >= 3 : v === k)).length;
  return { n, c3: c(3), c2: c(2), c1: c(1), c0: c(0), sum: values.reduce((x, y) => x + y, 0) };
}

console.log('### Loops shown per request (shipped bar, as the app loads)\n');
console.log(
  '| Run | Requests | 3 loops | 2 | 1 | 0 | Share with 3 | Share with 0 | Loops shown | Mean |',
);
console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const { label, a } of runs) {
  const d = dist(a.rows.map((r) => r.shown[S] ?? 0));
  console.log(
    `| ${label} | ${d.n} | ${d.c3} | ${d.c2} | ${d.c1} | ${d.c0} | **${pct(d.c3, d.n)}** | **${pct(d.c0, d.n)}** | ${d.sum} | ${f(d.sum / d.n)} |`,
  );
}

console.log('\n### First call only\n');
console.log('| Run | 3 loops | 2 | 1 | 0 | Share with 3 | Share with 0 | Mean |');
console.log('| --- | --- | --- | --- | --- | --- | --- | --- |');
for (const { label, a } of runs) {
  const d = dist(a.rows.map((r) => r.firstCall[S] ?? 0));
  console.log(
    `| ${label} | ${d.c3} | ${d.c2} | ${d.c1} | ${d.c0} | ${pct(d.c3, d.n)} | ${pct(d.c0, d.n)} | ${f(d.sum / d.n)} |`,
  );
}

console.log('\n### By target (share with 3 / share with 0 / mean)\n');
const targets = [...new Set(runs.flatMap((r) => r.a.rows.map((x) => x.targetMin)))].sort(
  (x, y) => x - y,
);
console.log(`| Run | ${targets.map((t) => `${t} min`).join(' | ')} |`);
console.log(`| --- | ${targets.map(() => '---').join(' | ')} |`);
for (const { label, a } of runs) {
  const cells = targets.map((t) => {
    const d = dist(a.rows.filter((r) => r.targetMin === t).map((r) => r.shown[S] ?? 0));
    return `${pct(d.c3, d.n)} / ${pct(d.c0, d.n)} / ${f(d.sum / d.n)}`;
  });
  console.log(`| ${label} | ${cells.join(' | ')} |`);
}

console.log('\n### By kind of place (mean loops / requests with 0)\n');
const kinds = [...new Set(runs.flatMap((r) => r.a.rows.map((x) => x.kind)))];
console.log(`| Run | ${kinds.join(' | ')} |`);
console.log(`| --- | ${kinds.map(() => '---').join(' | ')} |`);
for (const { label, a } of runs) {
  const cells = kinds.map((k) => {
    const d = dist(a.rows.filter((r) => r.kind === k).map((r) => r.shown[S] ?? 0));
    return `${f(d.sum / d.n)} / ${d.c0} of ${d.n}`;
  });
  console.log(`| ${label} | ${cells.join(' | ')} |`);
}

console.log('\n### Shown loops: quality\n');
console.log('| Run | Loops | Median green | Median road | Median park path |');
console.log('| --- | --- | --- | --- | --- |');
for (const { label, a } of runs) {
  const d = a.details.filter((x) => x.setting === S);
  const nums = (k: 'green' | 'road' | 'parkPath') =>
    d.flatMap((x) => (x[k] === null || x[k] === undefined ? [] : [x[k] as number]));
  console.log(
    `| ${label} | ${d.length} | ${f(median(nums('green')))} | ${f(median(nums('road')))} | ${f(median(nums('parkPath')))} |`,
  );
}

console.log('\n### Calls and pools per request (as the app loads)\n');
console.log(
  '| Run | Worker calls | Mean calls per request | Requests needing a top-up | Mean pool judged | Median pool | Max pool | In window (all requests) | Cleared green bar |',
);
console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const { label, a } of runs) {
  const used = a.rows.map((r) => r.callsUsed[S] ?? r.calls);
  const pools = a.rows.map((r) => r.candidates);
  console.log(
    `| ${label} | ${used.reduce((x, y) => x + y, 0)} | ${f(used.reduce((x, y) => x + y, 0) / used.length)} | ${used.filter((u) => u > 1).length} | ${f(pools.reduce((x, y) => x + y, 0) / pools.length, 1)} | ${int(median(pools))} | ${Math.max(...pools)} | ${a.rows.reduce((x, r) => x + r.inWindow, 0)} | ${a.rows.reduce((x, r) => x + r.clearApprovedBar, 0)} |`,
  );
}

console.log('\n### Funnel (every candidate in each request’s final pool, shipped bar)\n');
const stages = [
  'candidates',
  'out_of_window',
  'in_window',
  'below_quality_bar',
  'shown',
  'mostly_roads',
  'messy_shape',
  'duplicate_or_outranked',
];
console.log(`| Run | ${stages.join(' | ')} |`);
console.log(`| --- | ${stages.map(() => '---').join(' | ')} |`);
for (const { label, a } of runs) {
  console.log(
    `| ${label} | ${stages.map((s) => (a.reasonTotals[s] ?? 0).toLocaleString('en-GB')).join(' | ')} |`,
  );
}

console.log('\n### Client: `rankLoops` time in Node (tiles loaded), per ranking\n');
console.log(
  '| Run | Rankings | Pool p50 | Pool max | Time p50 | Time p90 | Time max | ms per loop (median) |',
);
console.log('| --- | --- | --- | --- | --- | --- | --- | --- |');
for (const { label, a } of runs) {
  const pools = a.rows.flatMap((r) => r.poolAt ?? []);
  const ms = a.rows.flatMap((r) => r.rankMsAt ?? []);
  const per = a.rows.flatMap((r) =>
    (r.rankMsAt ?? []).map((m, i) => m / Math.max(1, r.poolAt?.[i] ?? 1)),
  );
  console.log(
    `| ${label} | ${ms.length} | ${int(median(pools))} | ${pools.length ? Math.max(...pools) : '-'} | ${f(median(ms), 0)} ms | ${f(quantile(ms, 0.9), 0)} ms | ${ms.length ? Math.max(...ms).toFixed(0) : '-'} ms | ${f(median(per), 1)} |`,
  );
}

console.log('\n### Worker calls as the client saw them (local `wrangler dev`)\n');
console.log(
  '| Run | Calls | Loops per call p50 | Wall p50 | Wall p90 | Wall max | Body p50 | Body max | Non-200 |',
);
console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const { label, calls } of runs) {
  if (calls.length === 0) continue;
  const ok = calls.filter((c) => c.status === 200);
  const ms = ok.map((c) => c.ms);
  const kb = ok.map((c) => c.bytes / 1024);
  console.log(
    `| ${label} | ${calls.length} | ${int(median(ok.map((c) => c.candidates)))} | ${int(median(ms))} ms | ${int(quantile(ms, 0.9))} ms | ${int(Math.max(...ms))} ms | ${int(median(kb))} KB | ${int(Math.max(...kb))} KB | ${calls.length - ok.length} |`,
  );
}

interface LogLine {
  route: string;
  router: string;
  pool: number;
  candidates: number;
  cached: boolean;
  upstreamStatuses: number[];
  latencyMs: number;
  charged: boolean;
  cacheReads?: number;
  cacheWrites?: number;
  status: number;
}
const logs = pairs(args.log!);
if (logs.length) {
  console.log('\n### Worker side (its `POST /loops` log line, per call)\n');
  console.log(
    '| Run | Calls | Upstream calls p50 / max | Cache operations p50 / max | Subrequests p50 / max (with D1) | Worker latency p50 / p90 / max |',
  );
  console.log('| --- | --- | --- | --- | --- | --- |');
  for (const [label, path] of logs) {
    const lines = readFileSync(path, 'utf8')
      .split('\n')
      .filter((l) => l.startsWith('{"route":"POST /loops"'))
      .map((l) => JSON.parse(l) as LogLine)
      .filter((l) => l.status === 200);
    const up = lines.map((l) => l.upstreamStatuses.length);
    // The old Worker did not log its cache operations: one read per seed asked for (the
    // pool), one write per fresh loop.
    const cache = lines.map((l) =>
      l.cacheReads !== undefined
        ? l.cacheReads + (l.cacheWrites ?? 0)
        : l.pool + l.upstreamStatuses.filter((s) => s === 200).length,
    );
    // D1 round trips (loops.test.ts): 4 on a charged call, 3 on a follow-up.
    const sub = lines.map((l, i) => up[i]! + cache[i]! + (l.charged ? 4 : 3));
    const lat = lines.map((l) => l.latencyMs);
    console.log(
      `| ${label} | ${lines.length} | ${int(median(up))} / ${Math.max(...up)} | ${int(median(cache))} / ${Math.max(...cache)} | ${int(median(sub))} / ${Math.max(...sub)} | ${int(median(lat))} / ${int(quantile(lat, 0.9))} / ${int(Math.max(...lat))} ms |`,
    );
  }
}
