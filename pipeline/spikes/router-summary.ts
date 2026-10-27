// Router spike: Markdown tables of medians per method and target from
// router-loops.ts output, for docs/evidence/ROUTER/README.md.
//
//   pnpm --filter @offlead/pipeline exec tsx spikes/router-summary.ts out/router-spike/london
//
// Re-selects the shown loops from the stored results (router-select.ts), so
// variants need no servers: GraphHopper on seeds 0–7 only (ORS gets 8), the
// first attempt without the length retry, and the proposed roundness floor.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { LoopMetrics } from './router-metrics';
import { MIN_ROUNDNESS } from './router-metrics';
import { passing, pickBest, type Candidate, type SelectOptions } from './router-select';

interface Result extends Candidate {
  similarity?: number;
  coverage?: number;
}
interface StoredSet {
  id: string;
  targetLabel: string;
  methods: { id: string; label: string; results: Result[] }[];
  reference?: { metrics: LoopMetrics };
}

const dir = resolve(process.argv[2] ?? 'out/router-spike/london');
const sets = readdirSync(dir)
  .filter((f) => f.endsWith('.json') && !f.startsWith('calibration'))
  .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as StoredSet);

const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const pct = (x: number) => (Number.isNaN(x) ? '–' : `${Math.round(x * 100)}%`);
const num = (x: number, d = 1) => (Number.isNaN(x) ? '–' : x.toFixed(d));
const km = (label: string) =>
  label === 'ref' ? 99 : parseFloat(label) * (label.endsWith('s') ? 0.7 / 72 : 1);
const targets = [...new Set(sets.map((s) => s.targetLabel))].sort((a, b) => km(a) - km(b));

interface Variant {
  label: string;
  method: string;
  opts: SelectOptions;
}
const present = new Set(sets.flatMap((s) => s.methods.map((m) => m.id)));
const labelOf = (id: string) =>
  sets.flatMap((s) => s.methods).find((m) => m.id === id)?.label ?? id;
const variants: Variant[] = [];
for (const id of present) {
  if (id === 'gh-rt' || id === 'gh-rt-first') {
    variants.push({ label: `${labelOf(id)}, seeds 0–7`, method: id, opts: { maxN: 8 } });
    variants.push({ label: `${labelOf(id)}, 20 seeds`, method: id, opts: {} });
  } else {
    variants.push({ label: labelOf(id), method: id, opts: {} });
  }
}
const order = [
  'gh-rt',
  'gh-rt-first',
  'gh-wp',
  'br-wp',
  'br-rt',
  'br-rt-first',
  'ors-wp',
  'ors-rt',
];
variants.sort((a, b) => order.indexOf(a.method) - order.indexOf(b.method));

function resultsFor(v: Variant, t: string) {
  return sets
    .filter((s) => s.targetLabel === t)
    .map((s) => s.methods.find((m) => m.id === v.method)?.results ?? [])
    .map((rs) => rs.filter((r) => r.n < (v.opts.maxN ?? Infinity)));
}

function generatedTable() {
  console.log('\n### All generated loops (medians)\n');
  console.log(
    `| Method | Target | Loops | Pass | Within ±10% | Park paths | Green | Roads | Retraced | Self-touches | Spurs cut | Roundness | Pass with roundness ≥ ${MIN_ROUNDNESS} |`,
  );
  console.log('| --- | --- | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: |');
  for (const v of variants) {
    for (const t of targets) {
      const all = resultsFor(v, t).flat();
      if (!all.length) {
        console.log(`| ${v.label} | ${t} | 0 | – | – | – | – | – | – | – | – | – | – |`);
        continue;
      }
      const x = all.map((r) => r.metrics);
      const pass = all.filter((r) => passing(r)).length;
      const passRound = all.filter((r) => passing(r, { minRoundness: MIN_ROUNDNESS })).length;
      const within = x.filter((m) => Math.abs(m.ratio - 1) <= 0.1 + 1e-9).length;
      console.log(
        `| ${v.label} | ${t} | ${all.length} | ${pass} (${pct(pass / all.length)}) | ${pct(within / all.length)} | ${pct(median(x.map((m) => m.parkPath)))} | ${pct(median(x.map((m) => m.green)))} | ${pct(median(x.map((m) => m.road)))} | ${pct(median(x.map((m) => m.retraced)))} | ${num(median(x.map((m) => m.touches)))} | ${pct(x.filter((m) => m.spurs > 0).length / x.length)} | ${num(median(x.map((m) => m.roundness)), 2)} | ${passRound} (${pct(passRound / all.length)}) |`,
      );
    }
  }
}

function shownTable(minRoundness: number) {
  const rule = minRoundness ? `, roundness ≥ ${minRoundness}` : '';
  console.log(`\n### Loops a page would show (best 3 passing per start${rule}; medians)\n`);
  console.log(
    '| Method | Target | Shown | Park paths | Green | Roads | Retraced | Self-touches | Roundness |',
  );
  console.log('| --- | --- | --: | --: | --: | --: | --: | --: | --: |');
  for (const v of variants) {
    if (v.method.endsWith('-first') && !v.opts.maxN) continue;
    for (const t of targets) {
      const shown = resultsFor(v, t).flatMap((rs) =>
        pickBest(rs, { ...v.opts, minRoundness }).map((i) => rs[i]!),
      );
      const x = shown.map((r) => r.metrics);
      console.log(
        `| ${v.label} | ${t} | ${shown.length} | ${pct(median(x.map((m) => m.parkPath)))} | ${pct(median(x.map((m) => m.green)))} | ${pct(median(x.map((m) => m.road)))} | ${pct(median(x.map((m) => m.retraced)))} | ${num(median(x.map((m) => m.touches)))} | ${num(median(x.map((m) => m.roundness)), 2)} |`,
      );
    }
  }
}

/** With --reference: how close each method gets to the recorded walk. */
function referenceTable() {
  const withRef = sets.filter((s) => s.reference);
  const ref = withRef[0]?.reference?.metrics;
  if (!ref) return;
  console.log('\n### Reference walk\n');
  console.log(
    `Reference: ${(ref.distanceM / 1000).toFixed(2)} km · park paths ${pct(ref.parkPath)} · green ${pct(ref.green)} · roads ${pct(ref.road)} · retraced ${pct(ref.retraced)} · self-touches ${ref.touches} · roundness ${ref.roundness} · spurs cut ${ref.spurs}\n`,
  );
  console.log(
    '| Method | Target | Closest loop: on the walk | Best coverage | Shown: on the walk | Shown: covers | Park paths | Green | Roads | Retraced | Touches | Roundness |',
  );
  console.log('| --- | --- | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: |');
  for (const v of variants) {
    if (v.method.endsWith('-first')) continue;
    for (const t of targets) {
      const rs = withRef
        .find((s) => s.targetLabel === t)
        ?.methods.find((m) => m.id === v.method)?.results;
      if (!rs) continue;
      const pool = rs.filter((r) => r.n < (v.opts.maxN ?? Infinity));
      const shown = pickBest(pool, v.opts).map((i) => pool[i]!);
      const x = shown.map((r) => r.metrics);
      console.log(
        `| ${v.label} | ${t} | ${pool.length ? pct(Math.max(...pool.map((r) => r.similarity ?? 0))) : '–'} | ${pool.length ? pct(Math.max(...pool.map((r) => r.coverage ?? 0))) : '–'} | ${pct(median(shown.map((r) => r.similarity ?? 0)))} | ${pct(median(shown.map((r) => r.coverage ?? 0)))} | ${pct(median(x.map((m) => m.parkPath)))} | ${pct(median(x.map((m) => m.green)))} | ${pct(median(x.map((m) => m.road)))} | ${pct(median(x.map((m) => m.retraced)))} | ${num(median(x.map((m) => m.touches)))} | ${num(median(x.map((m) => m.roundness)), 2)} |`,
      );
    }
  }
}

console.log(`Sets: ${sets.map((s) => `${s.id}-${s.targetLabel}`).join(', ')}`);
generatedTable();
shownTable(0);
shownTable(MIN_ROUNDNESS);
referenceTable();
