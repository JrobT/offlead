// GraphHopper loop-length calibration (docs/evidence/GH-CAL).
//
// Sends the Worker's own round-trip request (`graphHopperLoopBody`) straight
// to a local GraphHopper, then measures what the client would judge: the
// returned length AFTER core's spur trimming (`trimCandidate`), against the
// target and the +-10% window (`withinWindow`). London starts by default;
// --starts out/<file>.json for private ones (C6: the founder's area).
//
//   pnpm --filter @offlead/pipeline exec tsx spikes/gh-calibrate.ts grid [--gh http://localhost:8998] [--points 3,4] [--lengths 800,1000,...] [--out <csv>]
//   pnpm --filter @offlead/pipeline exec tsx spikes/gh-calibrate.ts eval --strategy <name> [--out <csv>]
//
//   pnpm --filter @offlead/pipeline exec tsx spikes/gh-calibrate.ts worker [--worker http://localhost:8794] [--out <csv>]
//
//   grid  trimmed length for a grid of request lengths x round_trip.points (3, 4):
//         the raw material for the fit.
//   eval  one strategy (how the request length and points follow from the
//         target and the seed) over every start x target x 16 seeds.
//         Names: legacy (the calibration before GH-CAL), worker (what the
//         Worker does now), fit4:<a>:<b> / fit3:<a>:<b> (points 4 / 3,
//         overshoot a + b / km), two:<a>:<b>:<f> (points 4, odd seeds ask f x
//         the length), mult:<m>:<points> (ask m x the target).
//   worker  the app's flow through a running Worker (`wrangler dev` with
//         GRAPHHOPPER_URL set): POST /loops, then the one top-up the hook makes
//         (excludeSeeds = what came back), 16 candidates a cell, each measured
//         after core's trimming. Needs --gh only for `grid` and `eval`.
// Needs GraphHopper on --gh with the foot_green_tuned profile.
import { trimCandidate, withinWindow, type LoopCandidate } from '@offlead/core';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  DEFAULT_LOOP_PROFILE,
  GRAPHHOPPER_ROUND_TRIP_POINTS,
  graphHopperLoopBody,
  graphHopperRequestLength,
} from '../../apps/worker/src/router/graphhopper';

const here = dirname(fileURLToPath(import.meta.url));
const { positionals, values: args } = parseArgs({
  allowPositionals: true,
  options: {
    gh: { type: 'string', default: 'http://localhost:8998' },
    worker: { type: 'string', default: 'http://localhost:8794' },
    strategy: { type: 'string', default: 'worker' },
    out: { type: 'string' },
    seeds: { type: 'string', default: '16' },
    concurrency: { type: 'string', default: '8' },
    points: { type: 'string', default: '3,4' },
    minutes: { type: 'string', default: '15,20,30,40,50,60' },
    lengths: { type: 'string', default: '350,500,650,800,1000,1250,1550,1900,2300,2800,3400,4100' },
    /** Starts file relative to pipeline/ (default the London starts); keep private ones in out/. */
    starts: { type: 'string' },
  },
});

const starts = (
  JSON.parse(
    readFileSync(
      args.starts ? resolve(here, '..', args.starts) : resolve(here, 'gh-cal-starts.json'),
      'utf8',
    ),
  ) as {
    starts: { id: string; lat: number; lng: number }[];
  }
).starts;
const SEEDS = Array.from({ length: Number(args.seeds) }, (_, i) => i);
const TARGET_MINUTES = args.minutes!.split(',').map(Number);
/** The app's pace for the default goal: 72 m per minute. */
const M_PER_MIN = 72;

interface Sample {
  start: string;
  points: number;
  seed: number;
  requestMeters: number;
  rawMeters: number;
  trimmedMeters: number;
  spurs: number;
}

async function sampleOne(
  start: (typeof starts)[number],
  points: number,
  requestMeters: number,
  seed: number,
): Promise<Sample | null> {
  const body = graphHopperLoopBody({
    profile: DEFAULT_LOOP_PROFILE,
    start,
    requestMeters,
    seed,
    points,
  });
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${args.gh}/route`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      if (res.status >= 500) continue;
      return null;
    }
    const json = (await res.json()) as {
      paths: { distance: number; time: number; points: { coordinates: [number, number][] } }[];
    };
    const path = json.paths[0];
    if (!path) return null;
    const candidate: LoopCandidate = {
      seed,
      distanceMeters: path.distance,
      durationSeconds: path.time / 1000,
      coordinates: path.points.coordinates,
    };
    const trimmed = trimCandidate(candidate);
    return {
      start: start.id,
      points,
      seed,
      requestMeters,
      rawMeters: Math.round(path.distance),
      trimmedMeters: Math.round(trimmed.candidate.distanceMeters),
      spurs: trimmed.spurs.length,
    };
  }
  return null;
}

/** Runs the jobs `concurrency` at a time, keeping the order. */
async function pool<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await run(items[i]!);
      if ((i + 1) % 200 === 0) console.error(`  ${i + 1} / ${items.length}`);
    }
  };
  await Promise.all(Array.from({ length: Number(args.concurrency) }, worker));
  return out;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};

// ---------------------------------------------------------------------------
// Strategies: target + seed -> what to ask GraphHopper.

type Ask = { requestMeters: number; points: number };
/** The calibration the Worker had before GH-CAL (fitted on 40-minute samples). */
const legacyOvershoot = (target: number) => 1.25 + 0.26 / (target / 1000);

function strategyFor(name: string): (target: number, seed: number) => Ask {
  if (name === 'legacy') {
    return (t) => ({ requestMeters: Math.round(t / legacyOvershoot(t)), points: 4 });
  }
  if (name === 'worker') {
    return (t) => ({
      requestMeters: graphHopperRequestLength(t),
      points: GRAPHHOPPER_ROUND_TRIP_POINTS,
    });
  }
  const [kind, ...rest] = name.split(':');
  const nums = rest.map(Number);
  if (kind === 'fit4' || kind === 'fit3') {
    const [a, b] = nums as [number, number];
    return (t) => ({
      requestMeters: Math.round(t / (a + b / (t / 1000))),
      points: kind === 'fit4' ? 4 : 3,
    });
  }
  if (kind === 'mult') {
    // mult:<m>:<points>: ask m x the target, whatever the length.
    const [m, points] = nums as [number, number];
    return (t) => ({ requestMeters: Math.round(t * m), points });
  }
  if (kind === 'two') {
    const [a, b, f] = nums as [number, number, number];
    return (t, seed) => ({
      requestMeters: Math.round((t / (a + b / (t / 1000))) * (seed % 2 === 1 ? f : 1)),
      points: 4,
    });
  }
  throw new Error(`unknown strategy ${name}`);
}

function csv(rows: (string | number)[][]): string {
  return rows.map((r) => r.join(',')).join('\n') + '\n';
}

if (positionals[0] === 'grid') {
  // Request lengths in metres, spaced so a 15 to 60 minute target falls inside.
  const lengths = args.lengths!.split(',').map(Number);
  const jobs = args
    .points!.split(',')
    .map(Number)
    .flatMap((points) =>
      starts.flatMap((s) =>
        lengths.flatMap((len) => SEEDS.map((seed) => ({ s, points, len, seed }))),
      ),
    );
  console.error(`grid: ${jobs.length} requests`);
  const rows = (await pool(jobs, (j) => sampleOne(j.s, j.points, j.len, j.seed))).filter(
    (r): r is Sample => r !== null,
  );
  const out = csv([
    ['start', 'points', 'request_m', 'seed', 'raw_m', 'trimmed_m', 'spurs'],
    ...rows.map((r) => [
      r.start,
      r.points,
      r.requestMeters,
      r.seed,
      r.rawMeters,
      r.trimmedMeters,
      r.spurs,
    ]),
  ]);
  writeFileSync(resolve(args.out ?? 'gh-cal-grid.csv'), out);
  console.error(`wrote ${rows.length} rows (${jobs.length - rows.length} failed)`);
} else if (positionals[0] === 'eval') {
  const ask = strategyFor(args.strategy!);
  const jobs = starts.flatMap((s) =>
    TARGET_MINUTES.flatMap((min) =>
      SEEDS.map((seed) => {
        const target = min * M_PER_MIN;
        return { s, min, target, seed, ...ask(target, seed) };
      }),
    ),
  );
  console.error(`eval ${args.strategy}: ${jobs.length} requests`);
  const rows = await pool(jobs, async (j) => {
    const r = await sampleOne(j.s, j.points, j.requestMeters, j.seed);
    return r ? { ...j, ...r } : null;
  });
  const ok = rows.filter((r) => r !== null);
  const header = [
    'strategy',
    'start',
    'minutes',
    'target_m',
    'points',
    'seed',
    'request_m',
    'raw_m',
    'trimmed_m',
    'spurs',
    'ratio',
    'in_window',
  ];
  const out = csv([
    header,
    ...ok.map((r) => [
      args.strategy!,
      r.start,
      r.min,
      r.target,
      r.points,
      r.seed,
      r.requestMeters,
      r.rawMeters,
      r.trimmedMeters,
      r.spurs,
      (r.trimmedMeters / r.target).toFixed(3),
      withinWindow(r.trimmedMeters, r.target) ? 1 : 0,
    ]),
  ]);
  writeFileSync(resolve(args.out ?? `gh-cal-${args.strategy!.replace(/:/g, '_')}.csv`), out);

  // Per target: median ratio, spread, share in the window, and start cells with >= 3 in the window.
  console.log(`strategy ${args.strategy}  (${ok.length} of ${jobs.length} requests ok)`);
  console.log('minutes  median  p10-p90      in window  cells with >=3 of 16');
  let cellsOk = 0;
  let cells = 0;
  for (const min of TARGET_MINUTES) {
    const of = ok.filter((r) => r.min === min);
    const ratios = of.map((r) => r.trimmedMeters / r.target).sort((a, b) => a - b);
    const inWin = of.filter((r) => withinWindow(r.trimmedMeters, r.target)).length;
    let good = 0;
    for (const s of starts) {
      const n = of.filter(
        (r) => r.start === s.id && withinWindow(r.trimmedMeters, r.target),
      ).length;
      if (n >= 3) good++;
    }
    cellsOk += good;
    cells += starts.length;
    const q = (p: number) => ratios[Math.min(ratios.length - 1, Math.floor(p * ratios.length))]!;
    console.log(
      `${String(min).padStart(5)}    ${median(ratios).toFixed(2)}    ${q(0.1).toFixed(2)}-${q(0.9).toFixed(2)}    ` +
        `${((100 * inWin) / of.length).toFixed(0).padStart(4)}%       ${good} of ${starts.length}`,
    );
  }
  console.log(
    `cells with >=3 in window: ${cellsOk} of ${cells} (${((100 * cellsOk) / cells).toFixed(0)}%)`,
  );
} else if (positionals[0] === 'adaptive') {
  // Prototype: learn the start's own overshoot from the first draws and ask for the rest by it.
  // Phase A: seeds 0-5 at the calibrated length. Phase B: seeds 6-11 at target / (median
  // trimmed/requested of A). The top-up call asks its 8 new seeds by the median of all 12.
  const medianRatio = (xs: Sample[]) => median(xs.map((x) => x.trimmedMeters / x.requestMeters));
  const pick = (pool: Sample[], target: number, count: number, exclude: Set<number>) => {
    const open = pool.filter((x) => !exclude.has(x.seed));
    return open
      .map((x) => ({
        x,
        inside: withinWindow(x.trimmedMeters, target),
        off: Math.abs(x.trimmedMeters - target),
      }))
      .sort((a, b) =>
        a.inside !== b.inside
          ? a.inside
            ? -1
            : 1
          : a.inside
            ? a.x.seed - b.x.seed
            : a.off - b.off,
      )
      .slice(0, count)
      .map((m) => m.x);
  };
  const clampLen = (len: number, base: number) =>
    Math.round(Math.min(2 * base, Math.max(0.4 * base, len)));
  const jobs = starts.flatMap((s) => TARGET_MINUTES.map((min) => ({ s, min })));
  const results = await pool(jobs, async ({ s, min }) => {
    const target = min * M_PER_MIN;
    const base = graphHopperRequestLength(target);
    const run = async (seeds: number[], len: number) =>
      (await Promise.all(seeds.map((seed) => sampleOne(s, 4, len, seed)))).filter(
        (x): x is Sample => x !== null,
      );
    const a = await run([0, 1, 2, 3, 4, 5], base);
    const bLen = clampLen(target / medianRatio(a), base);
    const b = await run([6, 7, 8, 9, 10, 11], bLen);
    const pool1 = [...a, ...b];
    const first = pick(pool1, target, 8, new Set());
    const got = new Set(first.map((x) => x.seed));
    const cLen = clampLen(target / medianRatio(pool1), base);
    const c = await run([12, 13, 14, 15, 16, 17, 18, 19], cLen);
    const second = pick([...pool1, ...c], target, 8, got);
    const all = [...first, ...second];
    return {
      s: s.id,
      min,
      target,
      inWindow: all.filter((x) => withinWindow(x.trimmedMeters, target)).length,
      bLen,
      cLen,
      base,
    };
  });
  console.log('adaptive prototype, 16 returned over two calls');
  console.log('minutes  cells with >=3 of 16');
  let ok = 0;
  for (const min of TARGET_MINUTES) {
    const rs = results.filter((r) => r.min === min);
    const good = rs.filter((r) => r.inWindow >= 3).length;
    ok += good;
    console.log(
      `${String(min).padStart(5)}    ${good} of ${rs.length}   in window per cell: ${rs.map((r) => r.inWindow).join(' ')}`,
    );
  }
  console.log(`all: ${ok} of ${results.length}`);
} else if (positionals[0] === 'worker') {
  const csvRows: (string | number)[][] = [
    [
      'start',
      'minutes',
      'target_m',
      'call',
      'seed',
      'returned_m',
      'trimmed_m',
      'ratio',
      'in_window',
    ],
  ];
  const perTarget = new Map<number, { n: number; ratios: number[]; cells: number[] }>();
  let ipCounter = 0;
  const call = async (target: number, startRow: (typeof starts)[number], exclude: number[]) => {
    // A fresh address per request: the per-minute limit (6 for /loops) is per address, and this is
    // a local Worker of my own.
    const ip = `198.51.100.${(++ipCounter % 250) + 1}`;
    const res = await fetch(`${args.worker}/loops`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:5173',
        'cf-connecting-ip': ip,
      },
      body: JSON.stringify({
        start: { lat: startRow.lat, lng: startRow.lng },
        targetMeters: target,
        ...(exclude.length > 0 ? { excludeSeeds: exclude } : {}),
      }),
    });
    if (!res.ok) throw new Error(`POST /loops answered ${res.status}`);
    return (await res.json()) as { candidates: LoopCandidate[] };
  };
  for (const min of TARGET_MINUTES) {
    const target = min * M_PER_MIN;
    const entry = { n: 0, ratios: [] as number[], cells: [] as number[] };
    perTarget.set(min, entry);
    for (const s of starts) {
      const first = await call(target, s, []);
      const second = await call(
        target,
        s,
        first.candidates.map((c) => c.seed),
      );
      let inWindow = 0;
      for (const [index, batch] of [first, second].entries()) {
        for (const c of batch.candidates) {
          const trimmed = Math.round(trimCandidate(c).candidate.distanceMeters);
          const inside = withinWindow(trimmed, target);
          inWindow += inside ? 1 : 0;
          entry.n++;
          entry.ratios.push(trimmed / target);
          csvRows.push([
            s.id,
            min,
            target,
            index + 1,
            c.seed,
            Math.round(c.distanceMeters),
            trimmed,
            (trimmed / target).toFixed(3),
            inside ? 1 : 0,
          ]);
        }
      }
      entry.cells.push(inWindow);
      console.error(
        `  ${min} min ${s.id}: ${inWindow} in window of ${first.candidates.length + second.candidates.length}`,
      );
    }
  }
  writeFileSync(resolve(args.out ?? 'gh-cal-worker.csv'), csv(csvRows));
  console.log('through the Worker: POST /loops + one top-up, 16 candidates a cell');
  console.log('minutes  median of returned  in window (of returned)  cells with >=3 of 16');
  let cellsOk = 0;
  let cells = 0;
  for (const [min, e] of perTarget) {
    const inWin = e.cells.reduce((a, b) => a + b, 0);
    const good = e.cells.filter((n) => n >= 3).length;
    cellsOk += good;
    cells += e.cells.length;
    console.log(
      `${String(min).padStart(5)}    ${median(e.ratios).toFixed(2)}                ${((100 * inWin) / e.n).toFixed(0).padStart(3)}%                      ${good} of ${e.cells.length}`,
    );
  }
  console.log(
    `cells with >=3 in window: ${cellsOk} of ${cells} (${((100 * cellsOk) / cells).toFixed(0)}%)`,
  );
}
