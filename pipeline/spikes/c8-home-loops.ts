// C8: the loops the app would show from one start, for the founder's review.
// Replays the app over candidates saved by `gh-hook-sim.ts sample` (no router
// or network calls): a first load and two shuffles for each goal, through the
// Worker's pool and the hook's `rankLoops` with top-ups, as in C6.
//
//   pnpm --filter @offlead/pipeline exec tsx spikes/c8-home-loops.ts \
//     --dir out/c6c7/home --start s0 --minutes 20,40,60 --out out/c8/home-loops.json
//
// The output has coordinates, so it stays in the git-ignored pipeline/out.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  bboxOfLines,
  decodePolyline,
  loadAreaContext,
  type LatLng,
  type Line,
  type LoopCandidate,
} from '@offlead/core';
import { rankLoops, type ShownLoop } from '../../apps/web/src/features/loops/rankLoops';
import { cachedFetch } from './cached-fetch';

const here = dirname(fileURLToPath(import.meta.url));
const pipelineDir = resolve(here, '..');
const { values: args } = parseArgs({
  options: {
    dir: { type: 'string', default: 'out/c6c7/home' },
    start: { type: 'string', default: 's0' },
    minutes: { type: 'string', default: '20,40,60' },
    mult: { type: 'string', default: '0.75' },
    loads: { type: 'string', default: '3' },
    out: { type: 'string', default: 'out/c8/home-loops.json' },
  },
});

const M_PER_MIN = 72;
const SHORT_M = 45 * M_PER_MIN;
const dir = resolve(pipelineDir, args.dir!);
const snap = (p: LatLng): LatLng => ({
  lat: Math.round(p.lat * 1000) / 1000,
  lng: Math.round(p.lng * 1000) / 1000,
});

const { starts } = JSON.parse(readFileSync(join(dir, 'starts.json'), 'utf8')) as {
  starts: { id: string; lat: number; lng: number }[];
};
const startRow = starts.find((s) => s.id === args.start);
if (!startRow) throw new Error(`no start ${args.start}`);
const start = snap(startRow);

const minutes = args.minutes!.split(',').map(Number);
const cells = minutes.map((min) => ({
  min,
  cands: JSON.parse(
    readFileSync(join(dir, `${args.start}-${min}-${Number(args.mult).toFixed(3)}.json`), 'utf8'),
  ) as LoopCandidate[],
}));

const lines: Line[] = [[[start.lng, start.lat]]];
for (const c of cells) for (const cand of c.cands) lines.push(cand.coordinates as Line);
const tiles = cachedFetch({
  cacheDir: join(pipelineDir, 'out', 'tile-cache'),
  fixtureDirs: [resolve(pipelineDir, '..', 'packages', 'core', 'test-fixtures')],
});
const area = await loadAreaContext(bboxOfLines(lines, 100), { fetch: tiles.fetch });

const out: unknown[] = [];
for (const { min, cands } of cells) {
  const target = min * M_PER_MIN;
  const short = target <= SHORT_M;
  const perCall = short ? 12 : 8;
  const topUps = short ? 2 : 1;
  const bySeed = new Map(cands.map((c) => [c.seed, c]));
  const used = new Set<number>();
  const shown: ShownLoop[] = [];
  for (let load = 0; load < Number(args.loads); load++) {
    const received: LoopCandidate[] = [];
    let ranked: ReturnType<typeof rankLoops> | null = null;
    let calls = 0;
    for (let call = 0; call <= topUps; call++) {
      const seeds = [...bySeed.keys()].filter((s) => !used.has(s)).slice(0, perCall);
      for (const s of seeds) {
        used.add(s);
        received.push(bySeed.get(s)!);
      }
      calls++;
      ranked = rankLoops({
        candidates: received,
        targetMeters: target,
        start,
        area,
        recentTracks: [],
        favouriteIds: [],
        shown,
        pace: { metresPerMinute: M_PER_MIN, metresPerStep: 0.75 },
        now: 0,
      });
      if (ranked.loops.length >= 3) break;
    }
    const metricsBySeed = new Map(ranked!.scored.map((s) => [s.candidate.seed, s.metrics]));
    const loops = ranked!.loops.map((l) => {
      const m = metricsBySeed.get(l.seed)!;
      return {
        name: l.autoName,
        seed: l.seed,
        distanceM: Math.round(l.distanceM),
        minutes: Math.round(l.estDurationSec / 60),
        green: Math.round(m.greenShare * 100),
        retraced: Math.round(m.retraced * 100),
        selfTouches: m.selfTouches,
        spursTrimmed: m.spursTrimmed,
        detoursTrimmed: m.detoursTrimmed,
        roadShare: m.roadShare === undefined ? null : Math.round(m.roadShare * 100),
        offLead: l.offLead.score,
        line: decodePolyline(l.geometry),
      };
    });
    for (const l of loops) shown.push({ id: String(l.seed), line: l.line });
    out.push({
      min,
      load: load === 0 ? 'First load' : `Shuffle ${load}`,
      calls,
      shortfall: ranked!.shortfall?.reason ?? null,
      loops,
    });
    console.log(
      `${min} min ${load === 0 ? 'load' : `shuffle ${load}`}: ${loops.length} loops, ${calls} call(s)${ranked!.shortfall ? `, ${ranked!.shortfall.reason}` : ''}`,
    );
  }
}

const file = resolve(pipelineDir, args.out!);
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, JSON.stringify({ start, sets: out }));
console.log(`wrote ${file}`);
