// C6: what a loops load shows, end to end, for a start and a target
// (docs/evidence/C6-C7). `gh-calibrate.ts` measures length only; this also
// runs the hook's ranking (core scoring, the quality bar, near-duplicates),
// because a load shows 3 loops only when 3 pass all of it.
//
//   sample  For each start x target x request multiplier, asks a local
//           GraphHopper for seeds 0..N-1 with the Worker's own request body
//           (`graphHopperLoopBody`) and saves the candidates to --dir.
//   sim     Replays the app's flow over the saved candidates for one or more
//           configurations: the Worker generates a pool, keeps the `count`
//           nearest the window (`selectByLength`), the hook ranks what it has
//           received (`rankLoops`) and tops up while fewer than 3 pass. Each
//           start gives many loads: one per seed offset (a load uses a run of
//           consecutive seeds, as the Worker does from seed 0). Prints
//           aggregates only.
//
//   pnpm --filter @offlead/pipeline exec tsx spikes/gh-hook-sim.ts sample \
//     --starts out/starts-home.json --jitter 16 --gh http://localhost:8995 \
//     --minutes 15,20,30,40,60 --mult 0.75 --seeds 64 --dir out/c6c7/home
//   pnpm --filter @offlead/pipeline exec tsx spikes/gh-hook-sim.ts sim --dir out/c6c7/home \
//     --configs "before:0.75:12:8:2,after:0.75:12:12:2"
//   pnpm --filter @offlead/pipeline exec tsx spikes/gh-hook-sim.ts diag --dir out/c6c7/home
//
// A config is name:mult:pool:returned:topUps[:select[:minGreen]] for targets
// up to 45 minutes (above, 8 generated and returned, one top-up). select is
// trimmed (the Worker before C6), raw or lazy; minGreen is a what-if for the
// client's green bar (core's is 0.15).
//
// --jitter N adds N starts round each listed start (half within 500 m, half
// 1 to 3 km away; a fixed pseudo-random sequence), so one home is not the
// whole sample. Starts, candidates and tiles stay in the git-ignored
// pipeline/out; nothing printed has a coordinate or a name.
import {
  bboxOfLines,
  loadAreaContext,
  pickBest,
  withinWindow,
  type AreaContext,
  type ScoredLoop,
  type LatLng,
  type Line,
  type LoopCandidate,
} from '@offlead/core';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  DEFAULT_LOOP_PROFILE,
  GRAPHHOPPER_ROUND_TRIP_POINTS,
  graphHopperLoopBody,
  mapGraphHopperWayKinds,
} from '../../apps/worker/src/router/graphhopper';
import { rankLoops } from '../../apps/web/src/features/loops/rankLoops';
import { cachedFetch } from './cached-fetch';

const here = dirname(fileURLToPath(import.meta.url));
const pipelineDir = resolve(here, '..');

const { positionals, values: args } = parseArgs({
  allowPositionals: true,
  options: {
    gh: { type: 'string', default: 'http://localhost:8995' },
    starts: { type: 'string' },
    jitter: { type: 'string', default: '0' },
    minutes: { type: 'string', default: '15,20,30,40,60' },
    mult: { type: 'string', default: '0.75' },
    seeds: { type: 'string', default: '64' },
    concurrency: { type: 'string', default: '8' },
    dir: { type: 'string', default: 'out/c6c7/samples' },
    configs: { type: 'string', default: 'base:0.75:12:8:2' },
    loads: { type: 'string', default: '0' },
    out: { type: 'string' },
    /** JSON merged into every GraphHopper request body (e.g. a custom_model delta to try). */
    extra: { type: 'string' },
  },
});

const M_PER_MIN = 72;
/** The Worker's `snapStart` (cache.ts, which needs the Workers types): 3 decimals, about 100 m. */
const snapStart = (p: LatLng): LatLng => ({
  lat: Math.round(p.lat * 1000) / 1000,
  lng: Math.round(p.lng * 1000) / 1000,
});
const dir = resolve(pipelineDir, args.dir!);

interface StartRow {
  id: string;
  lat: number;
  lng: number;
}

/** A small deterministic PRNG (mulberry32), so the jittered starts are the same every run. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function offset(p: LatLng, meters: number, bearingDeg: number): LatLng {
  const b = (bearingDeg * Math.PI) / 180;
  const dLat = (meters * Math.cos(b)) / 111_320;
  const dLng = (meters * Math.sin(b)) / (111_320 * Math.cos((p.lat * Math.PI) / 180));
  return { lat: p.lat + dLat, lng: p.lng + dLng };
}

function loadStarts(): StartRow[] {
  const file = resolve(pipelineDir, args.starts ?? join('spikes', 'gh-cal-starts.json'));
  const base = (JSON.parse(readFileSync(file, 'utf8')) as { starts: StartRow[] }).starts;
  const n = Number(args.jitter);
  const rand = prng(20261028);
  const out: StartRow[] = [];
  base.forEach((s, i) => {
    out.push({ id: `s${i}`, lat: s.lat, lng: s.lng });
    for (let j = 0; j < n; j++) {
      const near = j < n / 2;
      const r = near ? 100 + rand() * 400 : 1000 + rand() * 2000;
      const p = offset(s, r, rand() * 360);
      out.push({ id: `s${i}${near ? 'n' : 'f'}${j}`, ...p });
    }
  });
  return out;
}

interface Saved {
  seed: number;
  distanceMeters: number;
  durationSeconds: number;
  coordinates: [number, number][];
  wayKinds?: LoopCandidate['wayKinds'];
}

async function fetchLoop(
  start: LatLng,
  requestMeters: number,
  seed: number,
): Promise<Saved | null> {
  const body = graphHopperLoopBody({
    profile: DEFAULT_LOOP_PROFILE,
    start,
    requestMeters,
    seed,
    points: GRAPHHOPPER_ROUND_TRIP_POINTS,
  });
  if (args.extra) Object.assign(body, JSON.parse(args.extra) as Record<string, unknown>);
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
      paths: {
        distance: number;
        time: number;
        points: { coordinates: [number, number][] };
        details?: Record<string, unknown[][]>;
      }[];
    };
    const path = json.paths[0];
    if (!path || path.points.coordinates.length < 2) return null;
    const saved: Saved = {
      seed,
      distanceMeters: path.distance,
      durationSeconds: path.time / 1000,
      coordinates: path.points.coordinates.map((p) => [p[0], p[1]]),
    };
    const rc = path.details?.['road_class'];
    if (rc) {
      const kinds = mapGraphHopperWayKinds(rc);
      if (kinds.length > 0) saved.wayKinds = kinds;
    }
    return saved;
  }
  return null;
}

async function pool<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await run(items[i]!);
      if ((i + 1) % 500 === 0) console.error(`  ${i + 1} / ${items.length}`);
    }
  };
  await Promise.all(Array.from({ length: Number(args.concurrency) }, worker));
  return out;
}

const fileFor = (start: string, min: number, mult: number) =>
  join(dir, `${start}-${min}-${mult.toFixed(3)}.json`);

if (positionals[0] === 'sample') {
  mkdirSync(dir, { recursive: true });
  const starts = loadStarts();
  writeFileSync(join(dir, 'starts.json'), JSON.stringify({ starts }));
  const minutes = args.minutes!.split(',').map(Number);
  const mults = args.mult!.split(',').map(Number);
  const seeds = Array.from({ length: Number(args.seeds) }, (_, i) => i);
  const cells = starts.flatMap((s) => minutes.flatMap((min) => mults.map((m) => ({ s, min, m }))));
  const todo = cells.filter((c) => !existsSync(fileFor(c.s.id, c.min, c.m)));
  console.error(`sample: ${todo.length} cells x ${seeds.length} seeds`);
  const t0 = Date.now();
  let requests = 0;
  let ms = 0;
  for (const c of todo) {
    const snapped = snapStart(c.s);
    const req = Math.round(c.min * M_PER_MIN * c.m);
    const tc = Date.now();
    const got = await pool(seeds, (seed) => fetchLoop(snapped, req, seed));
    ms += Date.now() - tc;
    requests += seeds.length;
    writeFileSync(
      fileFor(c.s.id, c.min, c.m),
      JSON.stringify(got.filter((g): g is Saved => g !== null)),
    );
  }
  console.error(
    `done: ${requests} requests in ${((Date.now() - t0) / 1000).toFixed(0)} s` +
      (requests
        ? ` (${(ms / requests).toFixed(0)} ms per request at concurrency ${args.concurrency})`
        : ''),
  );
}

// ---------------------------------------------------------------------------

interface Config {
  name: string;
  mult: number;
  /** Loops the Worker generates per call, up to 45 minutes (8 above). */
  pool: number;
  /** Loops it returns per call, up to 45 minutes: 8 before C6 (the nearest the window), 12 after (all). */
  count: number;
  /** Hook top-ups (short targets); 1 above 45 minutes. */
  topUps: number;
  /** How the Worker judges length when it selects: after trimming (as now), or the raw length. */
  select: 'trimmed' | 'raw' | 'lazy';
  /** What-if only: the quality bar's minimum green share (core's is 0.15). */
  minGreen?: number;
}

function parseConfigs(raw: string): Config[] {
  return raw.split(',').map((spec) => {
    const [name, mult, poolN, count, topUps, select, minGreen] = spec.split(':');
    return {
      name: name!,
      mult: Number(mult),
      pool: Number(poolN),
      count: Number(count),
      topUps: Number(topUps),
      select: (select || 'trimmed') as Config['select'],
      ...(minGreen ? { minGreen: Number(minGreen) } : {}),
    };
  });
}

const SHORT_M = 45 * M_PER_MIN;
const LONG_COUNT = 8;

/** One saved draw, with what the Worker and the hook would measure (computed once). */
interface Draw {
  saved: Saved;
  /** Length after core's spur trimming (what `select.ts` and the window judge). */
  trimmed: number;
  /** Core's scoring of the loop, as the hook sees it. */
  scored: ScoredLoop;
}

/**
 * The Worker's selection (`select.ts`): window first by seed, then nearest.
 * `raw` judges the router's length (no trimming); `lazy` uses the trimmed
 * length only when the raw one is not already below the window (trimming only
 * shortens, so those are out either way).
 */
function selectByLength(
  draws: Draw[],
  target: number,
  count: number,
  mode: Config['select'] = 'trimmed',
): Draw[] {
  if (draws.length <= count) return [...draws];
  const measured = draws.map((d) => {
    const raw = d.saved.distanceMeters;
    const length = mode === 'raw' || (mode === 'lazy' && raw < target * 0.9) ? raw : d.trimmed;
    return { d, inside: withinWindow(length, target), off: Math.abs(length - target) };
  });
  measured.sort((a, b) => {
    if (a.inside !== b.inside) return a.inside ? -1 : 1;
    return a.inside ? a.d.saved.seed - b.d.saved.seed : a.off - b.off;
  });
  return measured.slice(0, count).map((m) => m.d);
}

interface LoadResult {
  shown: number;
  calls: number;
  reason: string;
  inWindowReturned: number;
  returned: number;
}

/**
 * One load: the Worker's calls (pool, select `count`), the hook's ranking of
 * everything received so far (core `pickBest`, as `rankLoops` does with no
 * loop shown yet), top-ups while fewer than 3 pass.
 */
function simulateLoad(
  bySeed: Map<number, Draw>,
  seedOrder: number[],
  target: number,
  cfg: Config,
): LoadResult {
  // Above 45 minutes the Worker generates and returns the default 8, and the hook tops up once.
  const short = target <= SHORT_M;
  const poolN = short ? cfg.pool : LONG_COUNT;
  const returned = short ? cfg.count : LONG_COUNT;
  const topUps = short ? cfg.topUps : 1;
  const received = new Set<number>();
  const have: Draw[] = [];
  let calls = 0;
  let picked: ReturnType<typeof pickBest> | null = null;
  for (let call = 0; call <= topUps; call++) {
    // pickSeeds(pool, exclude = received), over this load's seed order.
    const seeds = seedOrder.filter((s) => !received.has(s)).slice(0, poolN);
    const found = seeds.flatMap((s) => (bySeed.has(s) ? [bySeed.get(s)!] : []));
    const back = selectByLength(found, target, returned, cfg.select);
    calls++;
    for (const d of back) {
      if (!received.has(d.saved.seed)) have.push(d);
      received.add(d.saved.seed);
    }
    const scored = have.map((d) => d.scored);
    picked =
      cfg.minGreen === undefined
        ? pickBest(scored, 3)
        : pickBest(
            scored.filter(
              (l) =>
                !l.score.inWindow ||
                (l.metrics.retraced < 0.25 && l.metrics.greenShare >= cfg.minGreen!),
            ),
            3,
            { qualityBar: false },
          );
    if (picked.picks.length >= 3) break;
  }
  return {
    shown: picked!.picks.length,
    calls,
    reason: picked!.shortfall?.reason ?? 'ok',
    inWindowReturned: have.filter((d) => withinWindow(d.trimmed, target)).length,
    returned: have.length,
  };
}

async function simulate() {
  const configs = parseConfigs(args.configs!);
  const { starts } = JSON.parse(readFileSync(join(dir, 'starts.json'), 'utf8')) as {
    starts: StartRow[];
  };
  const files = readdirSync(dir);
  const minutes = args.minutes!.split(',').map(Number);
  const tileCache = cachedFetch({
    cacheDir: join(pipelineDir, 'out', 'tile-cache'),
    fixtureDirs: [resolve(pipelineDir, '..', 'packages', 'core', 'test-fixtures')],
  });
  const maxLoads = Number(args.loads);

  type Agg = {
    loads: number;
    three: number;
    shown: number;
    calls: number;
    reasons: Map<string, number>;
    cellsAllThree: number;
    cells: number;
    inWin: number;
    returned: number;
  };
  const agg = new Map<string, Agg>();
  const key = (cfg: string, min: number) => `${cfg}|${min}`;
  /** Share of loads with 3 shown, by group of starts: the home itself, near it (< 500 m), 1 to 3 km away. */
  const groups = new Map<string, { loads: number; three: number }>();
  const groupOf = (id: string) => (/^s\d+$/.test(id) ? 'home' : id.includes('n') ? 'near' : 'far');

  for (const s of starts) {
    const snapped = snapStart(s);
    const cellFiles = new Map<string, Saved[]>();
    for (const cfg of configs) {
      for (const min of minutes) {
        const f = `${s.id}-${min}-${cfg.mult.toFixed(3)}.json`;
        if (!files.includes(f)) continue;
        if (!cellFiles.has(f)) cellFiles.set(f, JSON.parse(readFileSync(join(dir, f), 'utf8')));
      }
    }
    if (cellFiles.size === 0) continue;
    const lines: Line[] = [[[snapped.lng, snapped.lat]]];
    for (const cands of cellFiles.values()) for (const c of cands) lines.push(c.coordinates);
    let area: AreaContext;
    try {
      area = await loadAreaContext(bboxOfLines(lines, 100), { fetch: tileCache.fetch });
    } catch (e) {
      console.error(`  ${s.id}: tiles failed (${(e as Error).name})`);
      continue;
    }
    const drawsByCell = new Map<string, Map<number, Draw>>();
    for (const cfg of configs) {
      for (const min of minutes) {
        const cands = cellFiles.get(`${s.id}-${min}-${cfg.mult.toFixed(3)}.json`);
        if (!cands) continue;
        const target = min * M_PER_MIN;
        const cellKey = `${min}|${cfg.mult}`;
        let bySeed = drawsByCell.get(cellKey);
        if (!bySeed) {
          const ranked = rankLoops({
            candidates: cands,
            targetMeters: target,
            start: snapped,
            area,
            recentTracks: [],
            favouriteIds: [],
            shown: [],
            pace: { metresPerMinute: M_PER_MIN, metresPerStep: 0.75 },
            now: 0,
          });
          bySeed = new Map(
            cands.map((c, i) => [
              c.seed,
              {
                saved: c,
                trimmed: ranked.scored[i]!.candidate.distanceMeters,
                scored: ranked.scored[i]!,
              },
            ]),
          );
          drawsByCell.set(cellKey, bySeed);
        }
        const maxSeed = Math.max(...cands.map((c) => c.seed), 0) + 1;
        const short = target <= SHORT_M;
        const need = short ? cfg.pool + cfg.topUps * cfg.count : LONG_COUNT * 2;
        const offsets = Math.max(1, maxSeed - need + 1);
        const step = maxLoads > 0 ? Math.max(1, Math.floor(offsets / maxLoads)) : 1;
        const a: Agg = agg.get(key(cfg.name, min)) ?? {
          loads: 0,
          three: 0,
          shown: 0,
          calls: 0,
          reasons: new Map(),
          cellsAllThree: 0,
          cells: 0,
          inWin: 0,
          returned: 0,
        };
        let allThree = true;
        for (let k = 0; k < offsets; k += step) {
          const order = Array.from({ length: maxSeed - k }, (_, i) => k + i);
          const r = simulateLoad(bySeed, order, target, cfg);
          a.loads++;
          a.shown += r.shown;
          a.calls += r.calls;
          a.inWin += r.inWindowReturned;
          a.returned += r.returned;
          if (r.shown >= 3) a.three++;
          else allThree = false;
          const gk = `${cfg.name}|${min}|${groupOf(s.id)}`;
          const g = groups.get(gk) ?? { loads: 0, three: 0 };
          g.loads++;
          if (r.shown >= 3) g.three++;
          groups.set(gk, g);
          a.reasons.set(r.reason, (a.reasons.get(r.reason) ?? 0) + 1);
          // The deterministic load (seed 0 first) is what a user at this start gets.
          if (k === 0) {
            a.cells++;
            if (r.shown >= 3) a.cellsAllThree++;
          }
        }
        void allThree;
        agg.set(key(cfg.name, min), a);
      }
    }
    console.error(`  ${s.id} done`);
  }

  const rows: string[] = [
    'config,minutes,loads,share_3,mean_shown,mean_calls,first_load_3_of_starts,in_window_of_returned,reasons',
  ];
  console.log(
    'config            min  loads  3 shown  mean shown  calls  first load 3 (starts)  in window (returned)  shortfall reasons',
  );
  for (const cfg of configs) {
    for (const min of minutes) {
      const a = agg.get(key(cfg.name, min));
      if (!a) continue;
      const reasons = [...a.reasons.entries()]
        .filter(([r]) => r !== 'ok')
        .map(([r, n]) => `${r} ${n}`)
        .join('; ');
      console.log(
        `${cfg.name.padEnd(16)} ${String(min).padStart(4)}  ${String(a.loads).padStart(5)}  ${((100 * a.three) / a.loads).toFixed(0).padStart(6)}%  ` +
          `${(a.shown / a.loads).toFixed(2).padStart(10)}  ${(a.calls / a.loads).toFixed(2).padStart(5)}  ` +
          `${`${a.cellsAllThree} of ${a.cells}`.padStart(21)}  ${((100 * a.inWin) / a.returned).toFixed(0).padStart(19)}%  ${reasons}`,
      );
      rows.push(
        [
          cfg.name,
          min,
          a.loads,
          (a.three / a.loads).toFixed(3),
          (a.shown / a.loads).toFixed(2),
          (a.calls / a.loads).toFixed(2),
          `${a.cellsAllThree}/${a.cells}`,
          (a.inWin / a.returned).toFixed(3),
          `"${reasons}"`,
        ].join(','),
      );
    }
  }
  console.log('\n3 shown by start group (home / near, < 500 m / far, 1-3 km):');
  for (const cfg of configs) {
    for (const min of minutes) {
      const parts = ['home', 'near', 'far'].map((g) => {
        const v = groups.get(`${cfg.name}|${min}|${g}`);
        return v ? `${g} ${((100 * v.three) / v.loads).toFixed(0)}% (${v.loads})` : `${g} -`;
      });
      if (agg.has(key(cfg.name, min)))
        console.log(`${cfg.name.padEnd(16)} ${String(min).padStart(4)}  ${parts.join('  ')}`);
    }
  }
  if (args.out) writeFileSync(resolve(pipelineDir, args.out), rows.join('\n') + '\n');
}

if (positionals[0] === 'sim') await simulate();
if (positionals[0] === 'diag') await diagnose();

/**
 * Per target: every saved draw scored once (no pool, no top-ups), to see why
 * loops fail: outside the window, out-and-back, or under 15% green.
 */
async function diagnose() {
  const { starts } = JSON.parse(readFileSync(join(dir, 'starts.json'), 'utf8')) as {
    starts: StartRow[];
  };
  const minutes = args.minutes!.split(',').map(Number);
  const mults = args.mult!.split(',').map(Number);
  const tileCache = cachedFetch({
    cacheDir: join(pipelineDir, 'out', 'tile-cache'),
    fixtureDirs: [resolve(pipelineDir, '..', 'packages', 'core', 'test-fixtures')],
  });
  type D = {
    n: number;
    inWin: number;
    oab: number;
    grey: number;
    pass: number;
    ratios: number[];
    /** Starts whose draws hold at least 3 distinct loops that pass (the most any number of loads could show). */
    startsWith3: number;
    starts: number;
  };
  const out = new Map<string, D>();
  for (const s of starts) {
    const snapped = snapStart(s);
    const cells: { min: number; m: number; cands: Saved[] }[] = [];
    for (const min of minutes) {
      for (const m of mults) {
        const f = fileFor(s.id, min, m);
        if (existsSync(f)) cells.push({ min, m, cands: JSON.parse(readFileSync(f, 'utf8')) });
      }
    }
    if (cells.length === 0) continue;
    const lines: Line[] = [[[snapped.lng, snapped.lat]]];
    for (const c of cells) for (const cand of c.cands) lines.push(cand.coordinates);
    const area = await loadAreaContext(bboxOfLines(lines, 100), { fetch: tileCache.fetch });
    for (const c of cells) {
      const target = c.min * M_PER_MIN;
      const ranked = rankLoops({
        candidates: c.cands,
        targetMeters: target,
        start: snapped,
        area,
        recentTracks: [],
        favouriteIds: [],
        shown: [],
        pace: { metresPerMinute: M_PER_MIN, metresPerStep: 0.75 },
        now: 0,
      });
      const k = `${c.min}|${c.m}`;
      const d = out.get(k) ?? {
        n: 0,
        inWin: 0,
        oab: 0,
        grey: 0,
        pass: 0,
        ratios: [],
        startsWith3: 0,
        starts: 0,
      };
      d.starts++;
      if (pickBest(ranked.scored, 3).picks.length >= 3) d.startsWith3++;
      for (const sc of ranked.scored) {
        d.n++;
        d.ratios.push(sc.metrics.distanceMeters / target);
        if (!sc.score.inWindow) continue;
        d.inWin++;
        const oab = sc.metrics.retraced >= 0.25;
        const grey = sc.metrics.greenShare < 0.15;
        if (oab) d.oab++;
        if (grey) d.grey++;
        if (!oab && !grey) d.pass++;
      }
      out.set(k, d);
    }
  }
  console.log(
    'min  mult   draws  median  p10-p90     in window  of those: out-and-back  <15% green  pass   pass per draw',
  );
  for (const [k, d] of out) {
    const [min, m] = k.split('|');
    const r = [...d.ratios].sort((a, b) => a - b);
    const q = (p: number) => r[Math.min(r.length - 1, Math.floor(p * r.length))]!;
    const pc = (a: number, b: number) => `${((100 * a) / Math.max(1, b)).toFixed(0)}%`;
    console.log(
      `${min!.padStart(3)}  ${m}  ${String(d.n).padStart(6)}  ${q(0.5).toFixed(2)}    ${q(0.1).toFixed(2)}-${q(0.9).toFixed(2)}   ${pc(d.inWin, d.n).padStart(8)}  ${pc(d.oab, d.inWin).padStart(22)}  ${pc(d.grey, d.inWin).padStart(10)}  ${pc(d.pass, d.inWin).padStart(4)}   ${pc(d.pass, d.n).padStart(12)}  ${d.startsWith3} of ${d.starts}`,
    );
  }
}
