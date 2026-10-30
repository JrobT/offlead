// FEWER-EMPTY spike: why do loop searches come back empty or thin, and what would fix it?
//
// Reads the Worker responses strict-live.ts saved (pipeline/out/<run>/raw/, git-ignored), scores
// each request's whole pool once with the app's own `rankLoops` (OpenFreeMap tiles, as the app),
// then replays the app's load (first call, then top-ups while fewer than 3 loops pass) under
// several quality-bar policies. Prints markdown tables; writes `fewer-empty.json` and a
// per-request CSV (place names and counts only) next to the raw files.
//
//   pnpm --filter @offlead/pipeline exec tsx spikes/fewer-empty.ts --run fewer-empty-before \
//     [--top-ups app|2] [--policy shipped,...]
//
// Places are the public landmarks of strict-live.ts, never anyone's home.
import {
  bboxOfLines,
  clearsUsualBar,
  FILL_MAX_ROAD_SHARE,
  cellCentre,
  cellOf,
  DEFAULT_PACE,
  greenAround,
  GRID_LAT_DEG,
  GRID_LNG_DEG,
  loadAreaContext,
  LoopsResponseSchema,
  minGreenShareFor,
  pickBest,
  prepareAreas,
  qualityBarReason,
  targetBucket,
  type AreaContext,
  type Line,
  type LoopCandidate,
  type PickOptions,
  type ScoredLoop,
} from '@offlead/core';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { rankLoops } from '../../apps/web/src/features/loops/rankLoops';
import { cachedFetch } from './cached-fetch';
import { PLACES } from './strict-live-places';

const here = dirname(fileURLToPath(import.meta.url));
const pipelineDir = resolve(here, '..');
const { values: args } = parseArgs({
  options: {
    run: { type: 'string' },
    'top-ups': { type: 'string', default: 'app' },
    rescore: { type: 'boolean', default: false },
    'max-calls': { type: 'string', default: '3' },
  },
});
if (!args.run || !/^[a-z0-9-]+$/.test(args.run)) throw new Error('--run <folder under out/>');
const outDir = join(pipelineDir, 'out', args.run);
const rawDir = join(outDir, 'raw');
const MAX_CALLS = Number(args['max-calls']);
const TARGET_MINUTES = [20, 40, 60];
const FAR_OFF_RATIO = 3;
const SHORT_LOOP_MAX_M = 45 * 72;
const appCalls = (targetMeters: number) =>
  args['top-ups'] === 'app'
    ? targetMeters <= SHORT_LOOP_MAX_M
      ? 3
      : 2
    : 1 + Number(args['top-ups']);

const tileCache = cachedFetch({
  cacheDir: join(pipelineDir, 'out', 'tile-cache'),
  fixtureDirs: [],
});

// ---------------------------------------------------------------------------
// Scoring (cached in scored.json: coordinates included, never committed)

interface Req {
  place: string;
  kind: string;
  targetMin: number;
  targetMeters: number;
  bucket: number;
  callsFetched: number;
  /** Seed -> the call (0-based) that first returned it. */
  callOf: Record<number, number>;
  /** Share of the ground that is green round the square's centre, by radius (m). */
  around: Record<string, number>;
  scored: ScoredLoop[];
  /** Routed length / bucket of every candidate the Worker returned (far-off ones included). */
  routedRatios: number[];
  emptySeeds: number;
  /** `rankLoops`' own picks on the whole pool, to check the replay against the app. */
  appSeeds: number[];
}

async function areaFor(
  cell: { x: number; y: number },
  pool: LoopCandidate[],
): Promise<AreaContext> {
  const lines: Line[] = [
    [
      [cell.x * GRID_LNG_DEG, cell.y * GRID_LAT_DEG],
      [(cell.x + 1) * GRID_LNG_DEG, (cell.y + 1) * GRID_LAT_DEG],
    ],
    ...pool.map((c) => c.coordinates as Line),
  ];
  return loadAreaContext(bboxOfLines(lines, 100), {
    fetch: tileCache.fetch,
    timeoutMs: 20_000,
    cache: false,
  });
}

const AROUND_RADII = [300, 500, 800];

async function scoreAll(): Promise<Req[]> {
  const cacheFile = join(outDir, 'scored.json');
  if (existsSync(cacheFile) && !args.rescore) return JSON.parse(readFileSync(cacheFile, 'utf8'));
  const reqs: Req[] = [];
  for (const place of PLACES) {
    for (const targetMin of TARGET_MINUTES) {
      const targetMeters = targetMin * DEFAULT_PACE.metresPerMinute;
      const bucket = targetBucket(targetMeters);
      const cell = cellOf(place);
      const callOf: Record<number, number> = {};
      const pool: LoopCandidate[] = [];
      const routedRatios: number[] = [];
      let emptySeeds = 0;
      let callsFetched = 0;
      for (let call = 0; call < MAX_CALLS; call++) {
        const file = join(rawDir, `${place.id}-${bucket}-${call}.json`);
        if (!existsSync(file)) break;
        callsFetched++;
        const reply = LoopsResponseSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
        emptySeeds += reply.emptySeeds?.length ?? 0;
        for (const c of reply.candidates) {
          if (callOf[c.seed] !== undefined) continue;
          routedRatios.push(c.distanceMeters / bucket);
          if (c.distanceMeters > FAR_OFF_RATIO * targetMeters) continue;
          callOf[c.seed] = call;
          pool.push(c);
        }
      }
      if (callsFetched === 0) continue;
      const area = await areaFor(cell, pool);
      const ranked = rankLoops({
        candidates: pool,
        targetMeters,
        start: cellCentre(cell),
        area,
        recentTracks: [],
        favouriteIds: [],
        shown: [],
        pace: DEFAULT_PACE,
        now: Date.UTC(2026, 9, 30),
      });
      const green = prepareAreas(area.green);
      const around: Record<string, number> = {};
      for (const r of AROUND_RADII) around[r] = greenAround(green, cellCentre(cell), r);
      reqs.push({
        place: place.name,
        kind: place.kind,
        targetMin,
        targetMeters,
        bucket,
        callsFetched,
        callOf,
        around,
        scored: ranked.scored,
        routedRatios,
        emptySeeds,
        appSeeds: ranked.loops.map((l) => l.seed),
      });
      console.error(`scored ${place.name} ${targetMin} min: ${pool.length} loops`);
    }
  }
  writeFileSync(cacheFile, JSON.stringify(reqs));
  return reqs;
}

// ---------------------------------------------------------------------------
// Policies

interface Policy {
  id: string;
  label: string;
  pick: (pool: ScoredLoop[], req: Req) => ScoredLoop[];
}

const shippedOptions = (req: Req): PickOptions => ({
  minGreenShare: minGreenShareFor(req.targetMeters),
});

/** The bars decision 70 sets (as `rankLoops`), with the green floor and road limit as parameters. */
function d70(floor: number, road: number, lowerGreen = true): Policy['pick'] {
  return (pool, req) => {
    const usual = minGreenShareFor(req.targetMeters);
    const bar = lowerGreen ? Math.min(usual, Math.max(floor, req.around['500'] ?? 1)) : usual;
    return pickBest(pool, 3, { minGreenShare: bar, maxRoadShare: road }).picks;
  };
}

const POLICIES: Policy[] = [
  {
    id: 'shipped',
    label: 'Shipped bars (main)',
    pick: (pool, req) => pickBest(pool, 3, shippedOptions(req)).picks,
  },
  {
    id: 'new',
    label: 'Decision 70: green bar from the green within 500 m (at least 3%), fill up to 60% road',
    pick: (pool, req) =>
      pickBest(pool, 3, {
        minGreenShare: minGreenShareFor(req.targetMeters, req.around['500']),
        maxRoadShare: FILL_MAX_ROAD_SHARE,
      }).picks,
  },
  { id: 'green3', label: 'Its green bar only (road limit 50%)', pick: d70(0.03, 0.5) },
  { id: 'road60', label: 'Its road fill only (usual green bar)', pick: d70(0.03, 0.6, false) },
  { id: 'new-f5', label: 'As decision 70 with a 5% floor', pick: d70(0.05, 0.6) },
  { id: 'new-f0', label: 'As decision 70 with no floor', pick: d70(0, 0.6) },
  {
    id: 'flat5',
    label: 'Green bar 5% everywhere (greener first), road limit 50%',
    pick: (pool) => pickBest(pool, 3, { minGreenShare: 0.05 }).picks,
  },
];

// ---------------------------------------------------------------------------
// Replay

interface Outcome {
  shown: number;
  calls: number;
  picks: ScoredLoop[];
  pool: ScoredLoop[];
}

function replay(req: Req, policy: Policy, maxCalls: number): Outcome {
  const calls = Math.min(maxCalls, req.callsFetched);
  let last: Outcome = { shown: 0, calls: 0, picks: [], pool: [] };
  for (let k = 1; k <= calls; k++) {
    const pool = req.scored.filter((l) => (req.callOf[l.candidate.seed] ?? 99) < k);
    const picks = policy.pick(pool, req);
    last = { shown: picks.length, calls: k, picks, pool };
    // Loops under the usual bar only fill gaps: keep topping up until 3 clear it (as useLoops).
    if (picks.filter(clearsUsualBar).length >= 3) break;
  }
  return last;
}

const pct = (n: number, d: number) => (d === 0 ? '-' : `${Math.round((100 * n) / d)}%`);
const median = (xs: number[]) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const f2 = (v: number | null) => (v === null ? '-' : v.toFixed(2));

function table(head: string[], rows: (string | number)[][]): string {
  return [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.join(' | ')} |`),
  ].join('\n');
}

/** Why each loop in a request's final pool did not show, at the shipped bar. */
function funnel(req: Req, pool: ScoredLoop[], picks: ScoredLoop[]) {
  const minGreenShare = minGreenShareFor(req.targetMeters);
  const c = {
    candidates: pool.length,
    short: 0,
    long: 0,
    inWindow: 0,
    outAndBack: 0,
    green: 0,
    messy: 0,
    roads: 0,
    passed: 0,
    shown: picks.length,
  };
  for (const l of pool) {
    if (!l.score.inWindow) {
      if (l.metrics.distanceMeters < l.metrics.targetMeters) c.short++;
      else c.long++;
      continue;
    }
    c.inWindow++;
    const r = qualityBarReason(l, { minGreenShare });
    if (r === 'below_quality_bar') {
      if (l.metrics.retraced >= 0.25) c.outAndBack++;
      else c.green++;
    } else if (r === 'messy_shape') c.messy++;
    else if (r === 'mostly_roads') c.roads++;
    else c.passed++;
  }
  return c;
}

async function main() {
  const reqs = await scoreAll();
  const lines: string[] = [];
  const say = (s = '') => lines.push(s);

  // Loops shown per request, per policy.
  const outcomes = new Map<string, Outcome[]>();
  for (const p of POLICIES)
    outcomes.set(
      p.id,
      reqs.map((r) => replay(r, p, appCalls(r.targetMeters))),
    );
  say(`## Loops shown per request (${reqs.length} requests, top-ups: ${args['top-ups']})`);
  say();
  say(
    table(
      ['Policy', '3', '2', '1', '0', 'Share with 3', 'Share with 0', 'Loops shown', 'Calls'],
      POLICIES.map((p) => {
        const o = outcomes.get(p.id)!;
        const n = (k: number) => o.filter((x) => Math.min(3, x.shown) === k).length;
        return [
          p.label,
          n(3),
          n(2),
          n(1),
          n(0),
          pct(n(3), o.length),
          pct(n(0), o.length),
          o.reduce((s, x) => s + x.shown, 0),
          o.reduce((s, x) => s + x.calls, 0),
        ];
      }),
    ),
  );
  say();

  // The replay's 'new' policy against rankLoops' own picks, each on the whole pool.
  let mismatches = 0;
  const newPolicy = POLICIES.find((p) => p.id === 'new')!;
  for (const r of reqs) {
    const mine = newPolicy
      .pick(r.scored, r)
      .map((l) => l.candidate.seed)
      .sort((x, y) => x - y);
    const app = [...(r.appSeeds ?? [])].sort((x, y) => x - y);
    if (mine.join() !== app.join()) mismatches++;
  }
  say(
    `Cross-check: the 'new' policy and rankLoops pick different loops in ${mismatches} of ${reqs.length} pools.`,
  );
  say();

  // What each policy adds over the shipped bar.
  const base = outcomes.get('shipped')!;
  say('## Loops each policy shows that the shipped bar does not');
  say();
  say(
    table(
      [
        'Policy',
        'Requests that gain',
        'Requests that lose',
        'Loops added',
        'Median green',
        'Min green',
        'Median road',
        'Median path',
        'Median park path',
        'Median retraced',
        'Under 5% green',
      ],
      POLICIES.filter((p) => p.id !== 'shipped').map((p) => {
        const o = outcomes.get(p.id)!;
        const added: ScoredLoop[] = [];
        let gain = 0;
        let lose = 0;
        o.forEach((x, i) => {
          const was = new Set(base[i]!.picks.map((l) => l.candidate.seed));
          if (Math.min(3, x.shown) > Math.min(3, base[i]!.shown)) gain++;
          if (Math.min(3, x.shown) < Math.min(3, base[i]!.shown)) lose++;
          for (const l of x.picks) if (!was.has(l.candidate.seed)) added.push(l);
        });
        const med = (g: (l: ScoredLoop) => number | undefined) =>
          f2(median(added.flatMap((l) => (g(l) === undefined ? [] : [g(l)!]))));
        return [
          p.label,
          gain,
          lose,
          added.length,
          med((l) => l.metrics.greenShare),
          f2(added.length ? Math.min(...added.map((l) => l.metrics.greenShare)) : null),
          med((l) => l.metrics.roadShare),
          med((l) => l.metrics.pathShare),
          med((l) => l.metrics.parkPathShare),
          med((l) => l.metrics.retraced),
          added.filter((l) => l.metrics.greenShare < 0.05).length,
        ];
      }),
    ),
  );
  say();

  // By target and kind, shipped against decision 70.
  const share = (o: Outcome[], idx: number[]) => {
    const n3 = idx.filter((i) => o[i]!.shown >= 3).length;
    const n0 = idx.filter((i) => o[i]!.shown === 0).length;
    return `${pct(n3, idx.length)} / ${pct(n0, idx.length)}`;
  };
  const groups = (key: (r: Req) => string) => {
    const m = new Map<string, number[]>();
    reqs.forEach((r, i) => m.set(key(r), [...(m.get(key(r)) ?? []), i]));
    return [...m];
  };
  say('## Share with 3 / share with 0, by target and by kind of place');
  say();
  say(
    table(
      ['Group', 'Requests', 'Shipped bars', 'Decision 70'],
      [...groups((r) => `${r.targetMin} min`), ...groups((r) => r.kind)].map(([g, idx]) => [
        g,
        idx.length,
        share(base, idx),
        share(outcomes.get('new')!, idx),
      ]),
    ),
  );
  say();
  say('## Loops decision 70 shows under 5% green, or over 50% road');
  say();
  const odd: (string | number)[][] = [];
  outcomes.get('new')!.forEach((o, i) => {
    for (const l of o.picks) {
      const m = l.metrics;
      if (m.greenShare >= 0.05 && (m.roadShare ?? 0) <= 0.5) continue;
      odd.push([
        reqs[i]!.place,
        reqs[i]!.targetMin,
        f2(reqs[i]!.around['500'] ?? null),
        f2(m.greenShare),
        f2(m.roadShare ?? null),
        f2(m.pathShare ?? null),
        f2(m.parkPathShare ?? null),
        f2(m.retraced),
        m.selfTouches,
      ]);
    }
  });
  say(
    table(
      [
        'Place',
        'Min',
        'Green within 500 m',
        'Green',
        'Road',
        'Path',
        'Park path',
        'Retraced',
        'Self-touches',
      ],
      odd,
    ),
  );
  say();

  // Diagnosis at the shipped bar: every request under 3.
  say('## Requests under 3 at the shipped bar: where their candidates went');
  say();
  const diagRows: (string | number)[][] = [];
  reqs.forEach((req, i) => {
    const o = base[i]!;
    if (o.shown >= 3) return;
    const c = funnel(req, o.pool, o.picks);
    const ratios = o.pool.map((l) => l.metrics.distanceMeters / l.metrics.targetMeters);
    const near = ratios.filter((r) => (r >= 0.8 && r < 0.9) || (r > 1.1 && r <= 1.2)).length;
    const inWin = o.pool.filter((l) => l.score.inWindow);
    diagRows.push([
      req.place,
      req.targetMin,
      o.shown,
      c.candidates,
      `${c.short} / ${c.long}`,
      near,
      f2(median(ratios)),
      c.inWindow,
      c.outAndBack,
      c.green,
      c.messy,
      c.roads,
      c.passed,
      f2(median(inWin.map((l) => l.metrics.greenShare))),
      f2(Math.max(0, ...inWin.map((l) => l.metrics.greenShare))),
      f2(req.around['500'] ?? null),
    ]);
  });
  say(
    table(
      [
        'Place',
        'Min',
        'Shown',
        'Loops',
        'Short / long',
        'Within 10-20% off',
        'Median length / target',
        'In window',
        'Out-and-back',
        'Under green bar',
        'Messy',
        'Roads',
        'Passed all',
        'Median green (in window)',
        'Best green (in window)',
        'Green within 500 m',
      ],
      diagRows,
    ),
  );
  say();
  for (const id of (process.env.ZEROS ?? 'new').split(',')) {
    const o = outcomes.get(id);
    if (!o) continue;
    say(`### Under 3 with ${id}`);
    say();
    say(
      reqs
        .map((r, i) => [r, o[i]!] as const)
        .filter(([, x]) => x.shown < 3)
        .map(
          ([r, x]) =>
            `${r.place} ${r.targetMin}: ${x.shown} (around ${f2(r.around['500'] ?? null)})`,
        )
        .join('; '),
    );
    say();
  }
  console.log(lines.join('\n'));

  // Per-request CSV: place names and counts only.
  const csv = [
    [
      'place',
      'kind',
      'targetMin',
      'callsFetched',
      'candidates',
      ...POLICIES.flatMap((p) => [`shown_${p.id}`, `calls_${p.id}`]),
    ].join(','),
    ...reqs.map((r, i) =>
      [
        r.place,
        r.kind,
        r.targetMin,
        r.callsFetched,
        r.scored.length,
        ...POLICIES.flatMap((p) => {
          const o = outcomes.get(p.id)![i]!;
          return [o.shown, o.calls];
        }),
      ].join(','),
    ),
  ].join('\n');
  writeFileSync(join(outDir, 'fewer-empty.csv'), csv + '\n');
}

await main();
