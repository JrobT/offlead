// Scoring benchmark (docs/evidence/SCORING): time to trim, measure and score
// 8 long loops, as the phone does after POST /loops. Budget: < 300 ms for 8
// loops on an A15-class phone.
//
//   pnpm --filter @offlead/pipeline exec tsx spikes/scoring-bench.ts [--runs 30] [--target 10000]
//
// Loops come from the fixtures-mode generator on real London streets around
// Clapham Common (tiles from core's fixtures and pipeline/out/tile-cache,
// offline), with way kinds, scored against the area's real green polygons.
import {
  bboxAround,
  bboxOfLines,
  greenShare,
  loadGreenPolygons,
  loadTiles,
  loopShape,
  outAndBackRatio,
  pickBest,
  prepareAreas,
  scoreCandidates,
  trimSpurs,
  wayKindShares,
  type Line,
  type LoopCandidate,
} from '@offlead/core';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { cachedFetch } from './cached-fetch';
import { buildWalkGraph, syntheticCandidates } from './synthetic-loops';

const here = dirname(fileURLToPath(import.meta.url));
const pipelineDir = resolve(here, '..');
const { values: args } = parseArgs({
  options: {
    runs: { type: 'string', default: '30' },
    target: { type: 'string', default: '10000' },
  },
});
const runs = Number(args.runs);
const target = Number(args.target);
const start = { lat: 51.4638, lng: -0.1502 }; // Clapham Common (spikes/starts.json)
const tileCache = cachedFetch({
  cacheDir: join(pipelineDir, 'out', 'tile-cache'),
  fixtureDirs: [resolve(pipelineDir, '..', 'packages', 'core', 'test-fixtures')],
  offline: true,
});

/** Thins a line to about `count` vertices (keeps the shape; ORS-like density). */
function thin(line: Line, count: number): Line {
  if (line.length <= count) return line;
  const step = (line.length - 1) / (count - 1);
  return Array.from({ length: count }, (_, i) => line[Math.round(i * step)]!);
}

function stats(ms: number[]) {
  const s = [...ms].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
  return `median ${at(0.5).toFixed(1)} ms, p95 ${at(0.95).toFixed(1)} ms, max ${s[s.length - 1]!.toFixed(1)} ms`;
}

async function main() {
  const { tiles } = await loadTiles(bboxAround(start, 2200), {
    fetch: tileCache.fetch,
    timeoutMs: 20_000,
  });
  const graph = buildWalkGraph(tiles);
  // Twelve seeds, keep the 8 longest; thin each to ~600 vertices (ORS density).
  const raw = syntheticCandidates(graph, start, target, 12)
    .sort((a, b) => b.distanceMeters - a.distanceMeters)
    .slice(0, 8);
  const candidates: LoopCandidate[] = raw.map((c) => {
    const coordinates = thin(c.coordinates, 600);
    // Way kinds are re-sampled with the line: each thinned segment takes the
    // kind of the original vertex it starts from.
    const kindAt = (i: number) =>
      c.wayKinds?.find(([from, to]) => i >= from && i < to)?.[2] ?? 'other';
    const step = (c.coordinates.length - 1) / (coordinates.length - 1);
    const wayKinds: NonNullable<LoopCandidate['wayKinds']> = [];
    for (let j = 0; j + 1 < coordinates.length; j++) {
      const kind = kindAt(Math.round(j * step));
      const last = wayKinds[wayKinds.length - 1];
      if (last && last[2] === kind && last[1] === j) last[1] = j + 1;
      else wayKinds.push([j, j + 1, kind]);
    }
    return { ...c, coordinates, wayKinds };
  });
  const { polygons } = await loadGreenPolygons(
    bboxOfLines(
      candidates.map((c) => c.coordinates),
      150,
    ),
    { fetch: tileCache.fetch, timeoutMs: 20_000 },
  );
  console.log(
    `8 loops: ${candidates.map((c) => `${(c.distanceMeters / 1000).toFixed(1)} km/${c.coordinates.length} v`).join(', ')}; ${polygons.length} green polygons`,
  );

  const total: number[] = [];
  const parts = {
    prepare: [] as number[],
    trim: [] as number[],
    shape: [] as number[],
    wayKinds: [] as number[],
    green: [] as number[],
    'outAndBack (spike output only, not in the total)': [] as number[],
    pick: [] as number[],
  };
  for (let run = 0; run < runs + 3; run++) {
    const t0 = performance.now();
    const green = prepareAreas(polygons);
    const t1 = performance.now();
    const scored = scoreCandidates(candidates, { targetMeters: target, green });
    pickBest(scored, 3);
    const t2 = performance.now();
    if (run < 3) continue; // warm-up (JIT)
    total.push(t2 - t0);
    parts.prepare.push(t1 - t0);
    // The same work again, piece by piece, for the breakdown.
    let t = performance.now();
    const trimmed = candidates.map((c) => trimSpurs(c.coordinates as Line).line);
    parts.trim.push(performance.now() - t);
    t = performance.now();
    for (const line of trimmed) loopShape(line);
    parts.shape.push(performance.now() - t);
    t = performance.now();
    for (const c of candidates) wayKindShares(c, green);
    parts.wayKinds.push(performance.now() - t);
    t = performance.now();
    for (const line of trimmed) greenShare(line, green);
    parts.green.push(performance.now() - t);
    t = performance.now();
    for (const line of trimmed) outAndBackRatio(line);
    parts['outAndBack (spike output only, not in the total)'].push(performance.now() - t);
    t = performance.now();
    pickBest(scored, 3);
    parts.pick.push(performance.now() - t);
  }
  console.log(`prepare + scoreCandidates + pickBest, ${runs} runs: ${stats(total)}`);
  for (const [name, ms] of Object.entries(parts)) console.log(`  ${name}: ${stats(ms)}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
