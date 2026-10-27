// Router spike tuning: one row per run, pooled over targets, for the README's
// Tuning table. Seeds 0–7 only (as ORS gets), selection as stored.
//
//   pnpm --filter @offlead/pipeline exec tsx spikes/router-tuning-table.ts \
//     out/router-spike/tune-base-london:"Baseline" out/router-spike/tune-p4-london:"points 4"
//
// With --targets 40m,60m,5000s only those sets count. Columns about the
// reference walk appear when the runs had one.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { passing, pickBest, type Candidate, type SelectOptions } from './router-select';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    targets: { type: 'string', default: '' },
    'min-roundness': { type: 'string', default: '' },
    'roundness-weight': { type: 'string', default: '' },
  },
});

/** "<dir>:<label>[:<method id>]" (method defaults to gh-rt). */
function parseInput(p: string) {
  const [dir, label, method] = p.split(':');
  return { dir: resolve(dir!), label: label ?? dir!, method: method ?? 'gh-rt' };
}

interface Result extends Candidate {
  similarity?: number;
  coverage?: number;
}
interface StoredSet {
  targetLabel: string;
  methods: { id: string; results: Result[]; picks: number[] }[];
  reference?: unknown;
}

const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const pct = (x: number) => (Number.isNaN(x) ? '–' : `${Math.round(x * 100)}%`);
const targets = values.targets ? new Set(values.targets.split(',')) : undefined;

let header = false;
for (const p of positionals) {
  const { dir, label, method } = parseInput(p);
  const sets = readdirSync(dir)
    .filter((f) => f.endsWith('.json') && f.includes('-'))
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as StoredSet)
    .filter((s) => !targets || targets.has(s.targetLabel));
  const ref = sets.some((s) => s.reference);
  const opts: SelectOptions = { maxN: 8 };
  if (values['min-roundness']) opts.minRoundness = Number(values['min-roundness']);
  if (values['roundness-weight']) opts.roundnessWeight = Number(values['roundness-weight']);
  let gen = 0;
  let pass = 0;
  const shown: Result[] = [];
  const all: Result[] = [];
  for (const s of sets) {
    const rs = (s.methods.find((m) => m.id === method)?.results ?? []).filter((r) => r.n < 8);
    gen += rs.length;
    pass += rs.filter((r) => passing(r, opts)).length;
    all.push(...rs);
    shown.push(...pickBest(rs, opts).map((k) => rs[k]!));
  }
  const x = shown.map((r) => r.metrics);
  if (!header) {
    console.log(
      `| Run | Pass (seeds 0–7) | Shown | Park paths | Green | Roads | Retraced | Touches | Roundness |${ref ? ' On the walk | Covers the walk | Best cover (any loop) |' : ''}`,
    );
    console.log(
      `| --- | --: | --: | --: | --: | --: | --: | --: | --: |${ref ? ' --: | --: | --: |' : ''}`,
    );
    header = true;
  }
  console.log(
    `| ${label} | ${pass}/${gen} (${pct(pass / Math.max(1, gen))}) | ${shown.length} | ${pct(median(x.map((m) => m.parkPath)))} | ${pct(median(x.map((m) => m.green)))} | ${pct(median(x.map((m) => m.road)))} | ${pct(median(x.map((m) => m.retraced)))} | ${median(x.map((m) => m.touches)).toFixed(1)} | ${median(x.map((m) => m.roundness)).toFixed(2)} |` +
      (ref
        ? ` ${pct(median(shown.map((r) => r.similarity ?? 0)))} | ${pct(median(shown.map((r) => r.coverage ?? 0)))} | ${pct(Math.max(0, ...all.map((r) => r.coverage ?? 0)))} |`
        : ''),
  );
}
