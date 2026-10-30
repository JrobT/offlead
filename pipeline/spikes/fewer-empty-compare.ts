// FEWER-EMPTY: before against after, per request, and what the length-scaled top-ups did.
//   pnpm --filter @offlead/pipeline exec tsx spikes/fewer-empty-compare.ts \
//     [--before fewer-empty-before] [--after fewer-empty-after] [--csv ../docs/evidence/FEWER-EMPTY/per-request.csv]
// Needs fewer-empty.ts run on both folders first (scored.json, fewer-empty.csv). Prints markdown;
// the CSV holds place names and counts only.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const pipelineDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values: args } = parseArgs({
  options: {
    before: { type: 'string', default: 'fewer-empty-before' },
    after: { type: 'string', default: 'fewer-empty-after' },
    csv: { type: 'string' },
  },
});

interface Loop {
  candidate: { seed: number };
  metrics: { distanceMeters: number; targetMeters: number; greenShare: number; retraced: number };
  score: { inWindow: boolean };
}
interface Req {
  place: string;
  kind: string;
  targetMin: number;
  bucket: number;
  callsFetched: number;
  callOf: Record<string, number>;
  scored: Loop[];
}
interface CallMeta {
  call: number;
  scale: number;
  effective: number;
  reused: boolean;
}

const load = (dir: string) =>
  JSON.parse(readFileSync(join(pipelineDir, 'out', dir, 'scored.json'), 'utf8')) as Req[];
const csv = (dir: string) => {
  const [head, ...rows] = readFileSync(join(pipelineDir, 'out', dir, 'fewer-empty.csv'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => l.split(','));
  return rows.map((r) => Object.fromEntries(head!.map((h, i) => [h, r[i]!])));
};
const before = load(args.before!);
const after = load(args.after!);
const beforeCsv = csv(args.before!);
const afterCsv = csv(args.after!);
const scales = JSON.parse(
  readFileSync(join(pipelineDir, 'out', args.after!, 'scales.json'), 'utf8'),
) as Record<string, CallMeta[]>;
const slug = (place: string) => place.toLowerCase().replace(/[^a-z0-9]+/g, '-');

const median = (xs: number[]) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const f2 = (v: number | null) => (v === null ? '-' : v.toFixed(2));
const pct = (n: number, d: number) => (d === 0 ? '-' : `${Math.round((100 * n) / d)}%`);
const inCall = (r: Req, call: number) =>
  r.scored.filter((l) => r.callOf[l.candidate.seed] === call);
const usable = (l: Loop) =>
  l.score.inWindow && l.metrics.greenShare >= 0.03 && l.metrics.retraced < 0.25;

// Scaled top-ups against the same top-up at the usual length (the "before" run fetched 2 top-ups).
const rows: string[] = [];
const tot = { n0: 0, in0: 0, ok0: 0, n1: 0, in1: 0, ok1: 0, centred0: 0, centred1: 0, calls: 0 };
for (const a of after) {
  const metas = scales[`${slug(a.place)}-${a.bucket}`] ?? [];
  const b = before.find((x) => x.place === a.place && x.targetMin === a.targetMin)!;
  for (const m of metas) {
    if (m.reused || m.call === 0) continue;
    const scaled = inCall(a, m.call);
    const usual = inCall(b, m.call);
    const ratio = (ls: Loop[]) =>
      median(ls.map((l) => l.metrics.distanceMeters / l.metrics.targetMeters));
    const r0 = ratio(usual);
    const r1 = ratio(scaled);
    tot.calls++;
    tot.n0 += usual.length;
    tot.in0 += usual.filter((l) => l.score.inWindow).length;
    tot.ok0 += usual.filter(usable).length;
    tot.n1 += scaled.length;
    tot.in1 += scaled.filter((l) => l.score.inWindow).length;
    tot.ok1 += scaled.filter(usable).length;
    if (r0 !== null && r0 >= 0.92 && r0 <= 1.08) tot.centred0++;
    if (r1 !== null && r1 >= 0.92 && r1 <= 1.08) tot.centred1++;
    rows.push(
      `| ${a.place} | ${a.targetMin} | ${m.call} | ${m.effective.toFixed(2)} | ${f2(r0)} | ${usual.filter((l) => l.score.inWindow).length} of ${usual.length} | ${f2(r1)} | ${scaled.filter((l) => l.score.inWindow).length} of ${scaled.length} | ${usual.filter(usable).length} | ${scaled.filter(usable).length} |`,
    );
  }
}
console.log('## Length-scaled top-ups against the same top-up at the usual length');
console.log();
console.log(
  '| Place | Min | Call | Scale | Median length / target, usual | In window, usual | Median, scaled | In window, scaled | Usable, usual | Usable, scaled |',
);
console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
console.log(rows.join('\n'));
console.log(
  `| **All ${tot.calls} scaled calls** | | | | ${tot.centred0} centred | **${tot.in0} of ${tot.n0} (${pct(tot.in0, tot.n0)})** | ${tot.centred1} centred | **${tot.in1} of ${tot.n1} (${pct(tot.in1, tot.n1)})** | **${tot.ok0}** | **${tot.ok1}** |`,
);
console.log();
console.log(
  '"Usable": in the window, at least 3% green and not mostly out-and-back. "Centred": the median within 0.92 to 1.08.',
);
console.log();

// Per-request CSV: place names and counts only.
const out = [
  [
    'place',
    'kind',
    'targetMin',
    'before_calls',
    'before_candidates',
    'before_inWindow',
    'before_shown',
    'after_calls',
    'after_scaledCalls',
    'after_candidates',
    'after_inWindow',
    'after_shown',
    'after_shown_noScaling',
  ].join(','),
];
let moved = 0;
for (const b of before) {
  const a = after.find((x) => x.place === b.place && x.targetMin === b.targetMin)!;
  const bc = beforeCsv.find((r) => r.place === b.place && Number(r.targetMin) === b.targetMin)!;
  const ac = afterCsv.find((r) => r.place === a.place && Number(r.targetMin) === a.targetMin)!;
  const metas = scales[`${slug(a.place)}-${a.bucket}`] ?? [];
  const appCalls = b.targetMin <= 45 ? 3 : 2;
  const bPool = b.scored.filter(
    (l) =>
      (b.callOf[l.candidate.seed] ?? 9) < Math.min(appCalls, Number(bc.calls_shipped ?? appCalls)),
  );
  if (bc.shown_shipped !== ac.shown_new) moved++;
  out.push(
    [
      b.place,
      b.kind,
      b.targetMin,
      bc.calls_shipped,
      bPool.length,
      bPool.filter((l) => l.score.inWindow).length,
      bc.shown_shipped,
      ac.calls_new,
      metas.filter((m) => !m.reused && m.call > 0).length,
      a.scored.length,
      a.scored.filter((l) => l.score.inWindow).length,
      ac.shown_new,
      bc.shown_new,
    ].join(','),
  );
}
if (args.csv) writeFileSync(resolve(process.cwd(), args.csv), out.join('\n') + '\n');
console.log(`Requests whose loops shown changed: ${moved} of ${before.length}.`);
