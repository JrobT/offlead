// Before/after table for the scoring upgrade (docs/evidence/SCORING).
//
// "Before" is a fixtures-mode spike run made with the old scorer (commit
// 50406c4): its picks are read from out/<before>/summary.csv. The fixture
// candidates are deterministic, so this regenerates them (now with way kinds)
// and measures the old picks as they were shown (stubs included) with the new
// metrics, next to the new scorer's picks (spurs cut).
//
//   git checkout 50406c4 -- packages/core pipeline/spikes   # or a worktree
//   pnpm --filter @offlead/pipeline exec tsx spikes/loop-quality.ts --fixtures --out spike-before
//   git checkout HEAD -- packages/core pipeline/spikes
//   pnpm --filter @offlead/pipeline exec tsx spikes/scoring-before-after.ts [--before spike-before] [--no-strict-shape]
//
// Prints a Markdown table per set and a summary.
import {
  bboxAround,
  bboxOfLines,
  findSpurs,
  goalToDistance,
  greenShare,
  loadGreenPolygons,
  loadTiles,
  loopShape,
  pickBest,
  prepareAreas,
  scoreCandidates,
  wayKindShares,
  type Goal,
  type Line,
  type LoopCandidate,
  type PreparedAreas,
} from '@offlead/core';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { cachedFetch } from './cached-fetch';
import { buildWalkGraph, syntheticCandidates } from './synthetic-loops';

const here = dirname(fileURLToPath(import.meta.url));
const pipelineDir = resolve(here, '..');
const { values: args } = parseArgs({
  options: {
    before: { type: 'string', default: 'spike-before' },
    starts: { type: 'string', default: join('spikes', 'starts.json') },
    'no-strict-shape': { type: 'boolean', default: false },
  },
});
if (!/^[a-z0-9-]+$/.test(args.before)) throw new Error('--before must be a plain folder name');

const TARGETS: { id: string; label: string; goal: Goal }[] = [
  { id: '20min', label: '20 min', goal: { kind: 'time', minutes: 20 } },
  { id: '40min', label: '40 min', goal: { kind: 'time', minutes: 40 } },
  { id: '60min', label: '60 min', goal: { kind: 'time', minutes: 60 } },
  { id: '5000steps', label: '5,000 steps', goal: { kind: 'steps', steps: 5000 } },
];
const starts = (
  JSON.parse(readFileSync(resolve(pipelineDir, args.starts), 'utf8')) as {
    starts: { id: string; name: string; lat: number; lng: number }[];
  }
).starts;
const tileCache = cachedFetch({
  cacheDir: join(pipelineDir, 'out', 'tile-cache'),
  fixtureDirs: [resolve(pipelineDir, '..', 'packages', 'core', 'test-fixtures')],
  offline: true,
});

/** One CSV line into cells ("5,000 steps" is quoted). */
function csvCells(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else current += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      cells.push(current);
      current = '';
    } else current += ch;
  }
  cells.push(current);
  return cells;
}

// The old run's picks by set.
const beforeCsv = readFileSync(join(pipelineDir, 'out', args.before, 'summary.csv'), 'utf8')
  .trim()
  .split('\n');
const header = csvCells(beforeCsv[0]!);
const beforeSeeds = new Map<string, number[]>();
for (const line of beforeCsv.slice(1)) {
  const cells = csvCells(line);
  const seeds = cells[header.indexOf('pickSeeds')]!;
  beforeSeeds.set(cells[0]!, seeds ? seeds.split(' ').map(Number) : []);
}

interface Shown {
  seed: number;
  green: number;
  retraced: number;
  touches: number;
  /** Spurs cut out (after only). */
  cutMeters: number;
  /** Dead ends of any length (up to 2 km in and out) left on the line as shown. */
  shownStubMeters: number;
  road: number | undefined;
  parkPath: number | undefined;
}

/** Dead ends on a line as shown, of any length up to 2 km in and out. */
const visibleStubs = (line: Line) =>
  findSpurs(line, { maxReturnTripMeters: 2000 }).reduce((sum, s) => sum + s.lengthMeters, 0);

/** A loop as the old app showed it: untrimmed, measured with the new metrics. */
function asShownBefore(c: LoopCandidate, green: PreparedAreas): Shown {
  const line = c.coordinates as Line;
  const shape = loopShape(line);
  const ways = wayKindShares(c, green);
  return {
    seed: c.seed,
    green: greenShare(line, green),
    retraced: shape.retracedShare,
    touches: shape.selfTouches,
    cutMeters: 0,
    shownStubMeters: visibleStubs(line),
    road: ways?.road,
    parkPath: ways?.parkPath,
  };
}

const pct = (v: number | undefined) => (v === undefined ? '–' : `${Math.round(v * 100)}`);
const cell = (loops: Shown[], f: (s: Shown) => string) => loops.map(f).join(' ') || '–';
const median = (values: number[]) => {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

async function main() {
  const all = { before: [] as Shown[], after: [] as Shown[] };
  let changedSets = 0;
  let trimmedOut = 0;
  const rows: string[] = [
    '| Set | Before: picks (seed) | green % | retraced % | touches | stubs shown m | road % | park path % | After: picks (seed) | green % | retraced % | touches | spurs cut m | stubs still shown m | road % | park path % |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const start of starts) {
    const { tiles } = await loadTiles(bboxAround(start, 2200), {
      fetch: tileCache.fetch,
      timeoutMs: 20_000,
    });
    const graph = buildWalkGraph(tiles);
    for (const target of TARGETS) {
      const set = `${start.id}-${target.id}`;
      const { target: targetMeters } = goalToDistance(target.goal);
      const candidates = syntheticCandidates(graph, start, targetMeters, 6);
      const { polygons } = await loadGreenPolygons(
        bboxOfLines(
          candidates.map((c) => c.coordinates),
          150,
        ),
        { fetch: tileCache.fetch, timeoutMs: 20_000 },
      );
      const green = prepareAreas(polygons);
      const scored = scoreCandidates(candidates, { targetMeters, green });
      const { picks, counts } = pickBest(scored, 3, { strictShape: !args['no-strict-shape'] });
      trimmedOut += counts.trimmedOutOfWindow;

      const before = (beforeSeeds.get(set) ?? []).map((seed) =>
        asShownBefore(
          candidates.find((c) => c.seed === seed)!,
          green,
        ),
      );
      const after: Shown[] = picks.map((p) => ({
        seed: p.candidate.seed,
        green: p.metrics.greenShare,
        retraced: p.metrics.retraced,
        touches: p.metrics.selfTouches,
        cutMeters: p.metrics.spurMeters,
        shownStubMeters: visibleStubs(p.candidate.coordinates as Line),
        road: p.metrics.roadShare,
        parkPath: p.metrics.parkPathShare,
      }));
      all.before.push(...before);
      all.after.push(...after);
      const changed = before.map((b) => b.seed).join(' ') !== after.map((a) => a.seed).join(' ');
      if (changed) changedSets++;
      const half = (loops: Shown[], withCut: boolean) =>
        [
          cell(loops, (s) => String(s.seed)),
          cell(loops, (s) => pct(s.green)),
          cell(loops, (s) => pct(s.retraced)),
          cell(loops, (s) => String(s.touches)),
          ...(withCut ? [cell(loops, (s) => String(Math.round(s.cutMeters)))] : []),
          cell(loops, (s) => String(Math.round(s.shownStubMeters))),
          cell(loops, (s) => pct(s.road)),
          cell(loops, (s) => pct(s.parkPath)),
        ].join(' | ');
      rows.push(`| ${set}${changed ? ' *' : ''} | ${half(before, false)} | ${half(after, true)} |`);
    }
  }
  console.log(rows.join('\n'));
  const summary = (loops: Shown[]) =>
    [
      `${loops.length} loops`,
      `median green ${pct(median(loops.map((l) => l.green)))}%`,
      `median park path ${pct(median(loops.map((l) => l.parkPath ?? 0)))}%`,
      `median road ${pct(median(loops.map((l) => l.road ?? 0)))}%`,
      `median retraced ${pct(median(loops.map((l) => l.retraced)))}%`,
      `${loops.filter((l) => l.retraced >= 0.15).length} retraced ≥ 15%`,
      `${loops.filter((l) => l.touches > 1).length} with > 1 self-touch`,
      `${loops.filter((l) => l.touches > 2).length} with > 2`,
      `${loops.filter((l) => l.cutMeters > 0).length} had spurs cut (${Math.round(loops.reduce((s, l) => s + l.cutMeters, 0))} m)`,
      `${loops.filter((l) => l.shownStubMeters > 0).length} still show a dead end (${Math.round(loops.reduce((s, l) => s + l.shownStubMeters, 0))} m)`,
      `${loops.filter((l) => (l.road ?? 0) > 0.6).length} over 60% road`,
    ].join(', ');
  console.log(`\nBefore: ${summary(all.before)}`);
  console.log(`After:  ${summary(all.after)}`);
  console.log(`Sets whose picks changed: ${changedSets} of ${starts.length * TARGETS.length}`);
  console.log(`Candidates in the window as sent but short once trimmed: ${trimmedOut}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
