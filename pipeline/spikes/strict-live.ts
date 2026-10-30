// STRICT-LIVE spike: what does the strict shape bar (decision 57) hide on real routes?
//
// Candidates come from the production Worker's POST /loops (our own GraphHopper), for ~30 public
// UK landmarks x 20, 40 and 60 minutes at the default pace. Each request is simulated the way the
// app loads it (apps/web useLoops): the first call, then up to `topUpsFor(target)` top-ups while
// fewer than 3 loops pass. Every call is saved under pipeline/out/strict-live/raw/ (git-ignored),
// so the analysis can be re-run without touching the Worker again.
//
// The strict bar is measured at several settings on the same candidates:
//   off        no strict bar (what main did before decision 57)
//   touches    only the self-touch half of the switch (roads allowed)
//   r50        the shipped bar: more than 2 self-touches or more than 50% road hidden
//   r60, r70   the same with the road limit at 60% and 70%
// Candidates are scored once through the app's own `rankLoops` (green, roads, places from
// OpenFreeMap tiles, as the app loads them). Each setting then re-runs `pickBest` on the same
// scored loops with its strict limits applied beforehand. `rankLoops`'s own picks (the shipped
// bar) are compared with the `r50` picks per request (`crossCheck` in the CSV).
//
// Usage (repo root):
//   pnpm --filter @offlead/pipeline exec tsx spikes/strict-live.ts [--max-requests 285]
//     [--delay-ms 1300] [--offline-worker] [--out strict-live]
// --offline-worker never calls the Worker: it analyses the saved raw files only.
// Places are public landmarks, never anyone's home.
import {
  bboxOfLines,
  cellCentre,
  cellOf,
  DEFAULT_PACE,
  GRID_LAT_DEG,
  GRID_LNG_DEG,
  loadAreaContext,
  LoopsResponseSchema,
  type LoopsResponse,
  LOOPS_CALLS_PER_REQUEST,
  minGreenShareFor,
  pickBest,
  qualityBarReason,
  STRICT_MAX_SELF_TOUCHES,
  targetBucket,
  type AreaContext,
  type LoopCandidate,
  type Line,
  type ScoredLoop,
} from '@offlead/core';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { rankLoops } from '../../apps/web/src/features/loops/rankLoops';
import { cachedFetch } from './cached-fetch';

const here = dirname(fileURLToPath(import.meta.url));
const pipelineDir = resolve(here, '..');

const { values: args } = parseArgs({
  options: {
    'max-requests': { type: 'string', default: '285' },
    'delay-ms': { type: 'string', default: '1300' },
    'offline-worker': { type: 'boolean', default: false },
    out: { type: 'string', default: 'strict-live' },
    // MORE-LOOPS: a local `wrangler dev` (e.g. http://localhost:8789) instead of production.
    worker: {
      type: 'string',
      default: 'https://offlead-worker-production.offlead-worker.workers.dev',
    },
    origin: { type: 'string', default: 'https://offlead.pages.dev' },
    // MORE-LOOPS: top-ups for every target (the app's `topUpsFor` when unset).
    'top-ups': { type: 'string' },
  },
});
if (!/^[a-z0-9-]+$/.test(args.out!)) throw new Error('--out must be a plain folder name');
const outDir = join(pipelineDir, 'out', args.out!);
const rawDir = join(outDir, 'raw');
mkdirSync(rawDir, { recursive: true });
const WORKER = args.worker!.replace(/\/+$/, '');
const ORIGIN = args.origin!;
const MAX_REQUESTS = Number(args['max-requests']);
const DELAY_MS = Math.max(1000, Number(args['delay-ms']));
const OFFLINE_WORKER = args['offline-worker'] === true;

/** Public landmarks. Never a home. */
const PLACES: { id: string; name: string; kind: string; lat: number; lng: number }[] = [
  {
    id: 'hyde-park-corner',
    name: 'Hyde Park Corner',
    kind: 'city centre',
    lat: 51.5027,
    lng: -0.1527,
  },
  { id: 'clapham-common', name: 'Clapham Common', kind: 'suburb', lat: 51.4618, lng: -0.1385 },
  { id: 'hampstead-heath', name: 'Hampstead Heath', kind: 'park', lat: 51.5598, lng: -0.1596 },
  { id: 'greenwich', name: 'Greenwich', kind: 'suburb', lat: 51.4827, lng: -0.0096 },
  {
    id: 'bristol-harbourside',
    name: 'Bristol Harbourside',
    kind: 'city centre',
    lat: 51.4505,
    lng: -2.5977,
  },
  { id: 'bath-abbey', name: 'Bath Abbey', kind: 'city centre', lat: 51.3813, lng: -2.359 },
  { id: 'oxford-carfax', name: 'Oxford Carfax', kind: 'city centre', lat: 51.752, lng: -1.2577 },
  {
    id: 'cambridge-market',
    name: 'Cambridge Market',
    kind: 'city centre',
    lat: 52.2053,
    lng: 0.1187,
  },
  { id: 'york-minster', name: 'York Minster', kind: 'city centre', lat: 53.9621, lng: -1.0818 },
  { id: 'leeds-briggate', name: 'Leeds Briggate', kind: 'city centre', lat: 53.797, lng: -1.5413 },
  {
    id: 'manchester-piccadilly',
    name: 'Manchester Piccadilly',
    kind: 'city centre',
    lat: 53.481,
    lng: -2.2374,
  },
  {
    id: 'liverpool-pier-head',
    name: 'Liverpool Pier Head',
    kind: 'city centre',
    lat: 53.4064,
    lng: -2.9958,
  },
  {
    id: 'sheffield-peace-gardens',
    name: 'Sheffield Peace Gardens',
    kind: 'city centre',
    lat: 53.3809,
    lng: -1.4701,
  },
  {
    id: 'nottingham-old-market-square',
    name: 'Nottingham Old Market Square',
    kind: 'city centre',
    lat: 52.9535,
    lng: -1.1505,
  },
  {
    id: 'birmingham-new-street',
    name: 'Birmingham New Street',
    kind: 'city centre',
    lat: 52.4778,
    lng: -1.8985,
  },
  { id: 'norwich-market', name: 'Norwich Market', kind: 'city centre', lat: 52.6284, lng: 1.2937 },
  {
    id: 'exeter-cathedral',
    name: 'Exeter Cathedral',
    kind: 'city centre',
    lat: 50.7226,
    lng: -3.5275,
  },
  { id: 'brighton-pier', name: 'Brighton Pier', kind: 'seaside', lat: 50.8153, lng: -0.1369 },
  { id: 'cardiff-castle', name: 'Cardiff Castle', kind: 'city centre', lat: 51.4816, lng: -3.181 },
  { id: 'swansea-marina', name: 'Swansea Marina', kind: 'seaside', lat: 51.6146, lng: -3.9317 },
  {
    id: 'edinburgh-castle',
    name: 'Edinburgh Castle',
    kind: 'city centre',
    lat: 55.9486,
    lng: -3.1999,
  },
  {
    id: 'glasgow-george-square',
    name: 'Glasgow George Square',
    kind: 'city centre',
    lat: 55.8612,
    lng: -4.2501,
  },
  {
    id: 'aberdeen-union-street',
    name: 'Aberdeen Union Street',
    kind: 'city centre',
    lat: 57.1465,
    lng: -2.099,
  },
  {
    id: 'inverness-castle',
    name: 'Inverness Castle',
    kind: 'market town',
    lat: 57.4784,
    lng: -4.226,
  },
  {
    id: 'belfast-city-hall',
    name: 'Belfast City Hall',
    kind: 'city centre',
    lat: 54.5967,
    lng: -5.9301,
  },
  { id: 'keswick', name: 'Keswick', kind: 'village', lat: 54.6013, lng: -3.1347 },
  { id: 'ambleside', name: 'Ambleside', kind: 'village', lat: 54.431, lng: -2.9614 },
  { id: 'hebden-bridge', name: 'Hebden Bridge', kind: 'village', lat: 53.7417, lng: -2.013 },
  { id: 'totnes', name: 'Totnes', kind: 'market town', lat: 50.43, lng: -3.686 },
  { id: 'ludlow', name: 'Ludlow', kind: 'market town', lat: 52.3678, lng: -2.717 },
];

const TARGET_MINUTES = [20, 40, 60];
const FAR_OFF_RATIO = 3;
const SHORT_LOOP_MAX_M = 45 * 72; // useLoops.ts
const topUpsFor = (targetMeters: number) =>
  args['top-ups'] !== undefined
    ? Math.min(Number(args['top-ups']), LOOPS_CALLS_PER_REQUEST - 1)
    : Math.min(targetMeters <= SHORT_LOOP_MAX_M ? 2 : 1, LOOPS_CALLS_PER_REQUEST - 1);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const round = (v: number, d = 3) => Math.round(v * 10 ** d) / 10 ** d;
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

// ---------------------------------------------------------------------------
// Worker calls (cached on disk)

let httpRequests = 0;
let lastRequestAt = 0;
const failures: string[] = [];
/** MORE-LOOPS: one line per Worker call made (wall time as the client sees it, bytes, loops). */
interface CallStat {
  place: string;
  bucket: number;
  call: number;
  ms: number;
  bytes: number;
  candidates: number;
  status: number;
}
const callStats: CallStat[] = [];
function noteCall(stat: CallStat) {
  callStats.push(stat);
  appendFileSync(join(outDir, 'calls.jsonl'), JSON.stringify(stat) + '\n');
}

async function workerCall(
  placeId: string,
  bucket: number,
  call: number,
  body: object,
): Promise<LoopsResponse | null> {
  const file = join(rawDir, `${placeId}-${bucket}-${call}.json`);
  if (existsSync(file)) return LoopsResponseSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  if (OFFLINE_WORKER) return null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (httpRequests >= MAX_REQUESTS) {
      throw new Error(`stopped: ${MAX_REQUESTS} HTTP requests reached`);
    }
    const wait = lastRequestAt + DELAY_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequestAt = Date.now();
    httpRequests++;
    const t0 = performance.now();
    let res: Response;
    try {
      res = await fetch(`${WORKER}/loops`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
        body: JSON.stringify(body),
      });
    } catch (error) {
      // A kept-alive socket closed during a long ranking: try again on a new one.
      console.warn(`  network error (${(error as Error).message}); retrying`);
      continue;
    }
    const text = await res.text();
    const ms = performance.now() - t0;
    const stat = {
      place: placeId,
      bucket,
      call,
      ms: round(ms, 1),
      bytes: text.length,
      status: res.status,
    };
    if (res.status === 429 || res.status === 503) {
      const retryAfter = Number(res.headers.get('Retry-After')) * 1000 || 0;
      const backoff = Math.min(90_000, Math.max(retryAfter, 15_000 * attempt));
      noteCall({ ...stat, candidates: 0 });
      console.warn(`  ${res.status} from the Worker; waiting ${backoff / 1000} s`);
      await sleep(backoff);
      continue;
    }
    if (!res.ok) {
      noteCall({ ...stat, candidates: 0 });
      failures.push(`${placeId} ${bucket} call ${call}: HTTP ${res.status} ${text.slice(0, 160)}`);
      return null;
    }
    const parsed = LoopsResponseSchema.parse(JSON.parse(text));
    noteCall({ ...stat, candidates: parsed.candidates.length });
    writeFileSync(file, JSON.stringify(parsed));
    return parsed;
  }
  failures.push(`${placeId} ${bucket} call ${call}: gave up after retries`);
  return null;
}

// ---------------------------------------------------------------------------
// Area and ranking

const tileCache = cachedFetch({
  cacheDir: join(pipelineDir, 'out', 'tile-cache'),
  fixtureDirs: [],
});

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

type Setting = 'off' | 'touches' | 'r50' | 'r60' | 'r70';
const SETTINGS: Setting[] = ['off', 'touches', 'r50', 'r60', 'r70'];
const ROAD_LIMIT: Record<Setting, number> = {
  off: Infinity,
  touches: Infinity,
  r50: 0.5,
  r60: 0.6,
  r70: 0.7,
};

function strictReason(loop: ScoredLoop, s: Setting): 'messy_shape' | 'mostly_roads' | null {
  if (s === 'off') return null;
  if (loop.metrics.selfTouches > STRICT_MAX_SELF_TOUCHES) return 'messy_shape';
  const road = loop.metrics.roadShare;
  if (road !== undefined && road > ROAD_LIMIT[s]) return 'mostly_roads';
  return null;
}

interface Outcome {
  picks: ScoredLoop[];
  hidden: { messy: number; roads: number };
}

/** One setting on a scored pool: the strict test applied before `pickBest`, which then runs with the bar off. */
function pickFor(scored: ScoredLoop[], targetMeters: number, s: Setting): Outcome {
  const minGreenShare = minGreenShareFor(targetMeters);
  let messy = 0;
  let roads = 0;
  const kept = scored.filter((loop) => {
    if (!loop.score.inWindow) return true; // pickBest drops it as out_of_window
    if (qualityBarReason(loop, { minGreenShare, strictShape: false })) return true; // the approved bar drops it
    const r = strictReason(loop, s);
    if (r === 'messy_shape') messy++;
    if (r === 'mostly_roads') roads++;
    return r === null;
  });
  const result = pickBest(kept, 3, { minGreenShare, strictShape: false });
  return { picks: result.picks, hidden: { messy, roads } };
}

interface Ranked {
  scored: ScoredLoop[];
  rankLoopsSeeds: number[];
  /** MORE-LOOPS: Node CPU of `rankLoops` alone (tiles already loaded), ms. */
  rankMs: number;
}

async function rankPool(
  cell: { x: number; y: number },
  pool: LoopCandidate[],
  targetMeters: number,
): Promise<Ranked> {
  const area = await areaFor(cell, pool);
  const t0 = performance.now();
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
  return {
    scored: ranked.scored,
    rankLoopsSeeds: ranked.loops.map((l) => l.seed),
    rankMs: performance.now() - t0,
  };
}

// ---------------------------------------------------------------------------
// Per request

interface Row {
  place: string;
  kind: string;
  targetMin: number;
  targetMeters: number;
  bucket: number;
  calls: number;
  candidates: number;
  inWindow: number;
  clearApprovedBar: number;
  firstCall: Record<Setting, number>;
  shown: Record<Setting, number>;
  callsUsed: Record<Setting, number>;
  hiddenRoads: Record<Setting, number>;
  hiddenMessy: Record<Setting, number>;
  mismatch: boolean;
  medGreenShown: Record<Setting, number | null>;
  medRoadShown: Record<Setting, number | null>;
  failed: string;
  /** MORE-LOOPS: loops returned over FAR_OFF_RATIO x the target, left out of the ranking. */
  farOff: number;
  /** MORE-LOOPS: loops in the pool and `rankLoops` time at each call the app made (r50). */
  poolAt: number[];
  rankMsAt: number[];
}

interface Detail {
  place: string;
  targetMin: number;
  setting: Setting;
  green: number;
  road: number | null;
  parkPath: number | null;
  retraced: number;
  touches: number;
}
const details: Detail[] = [];
/** Every in-window loop that cleared the approved bar, in the pool the shipped bar stopped at. */
interface PoolLoop {
  place: string;
  targetMin: number;
  green: number;
  road: number | null;
  parkPath: number | null;
  retraced: number;
  touches: number;
  /** What the shipped (50%) bar did with it. */
  r50: 'shown' | 'mostly_roads' | 'messy_shape' | 'duplicate_or_outranked';
}
const poolLoops: PoolLoop[] = [];
/** Reasons, over every candidate in each request's final pool, at the shipped bar. */
const reasonTotals: Record<string, number> = {};

async function processRequest(
  place: (typeof PLACES)[number],
  targetMin: number,
  index: number,
  total: number,
): Promise<Row> {
  const targetMeters = targetMin * DEFAULT_PACE.metresPerMinute;
  const bucket = targetBucket(targetMeters);
  const cell = cellOf(place);
  const requestId = crypto.randomUUID();
  const maxCalls = 1 + topUpsFor(targetMeters);
  const seeds = new Set<number>();
  let failed = '';

  let pool: LoopCandidate[] = [];
  let farOff = 0;
  const rankedAt: Ranked[] = [];
  for (let call = 0; call < maxCalls; call++) {
    const body: Record<string, unknown> = { cell, targetMeters: bucket, requestId };
    if (call > 0) body.excludeSeeds = [...seeds].sort((a, b) => a - b);
    const reply = await workerCall(place.id, bucket, call, body);
    if (!reply) {
      failed = call === 0 ? 'request_failed' : `topup_${call}_failed`;
      break;
    }
    const got = reply.candidates;
    for (const c of got) seeds.add(c.seed);
    // As the app does (MORE-LOOPS): seeds the Worker tried without a usable loop are excluded too.
    for (const seed of reply.emptySeeds ?? []) seeds.add(seed);
    const have = new Set(pool.map((c) => c.seed));
    // MORE-LOOPS: the production Worker returned an 849 km round trip (a ferry) for a 2.9 km walk
    // at Liverpool Pier Head; its box is ~18,000 tiles. It can never be in the +-10% window, so it
    // is left out of the ranking here (shown counts unchanged) and counted.
    const sane = got.filter((c) => c.distanceMeters <= FAR_OFF_RATIO * targetMeters);
    farOff += got.length - sane.length;
    pool = [...pool, ...sane.filter((c) => !have.has(c.seed))];
    const ranked = await rankPool(cell, pool, targetMeters);
    rankedAt.push(ranked);
    // The shipped bar decides whether the app asks again.
    if (pickFor(ranked.scored, targetMeters, 'r50').picks.length >= 3) break;
  }

  const fill = <T>(v: T) => Object.fromEntries(SETTINGS.map((s) => [s, v])) as Record<Setting, T>;
  const row: Row = {
    place: place.name,
    kind: place.kind,
    targetMin,
    targetMeters,
    bucket,
    calls: rankedAt.length,
    candidates: 0,
    inWindow: 0,
    clearApprovedBar: 0,
    firstCall: fill(0),
    shown: fill(0),
    callsUsed: fill(0),
    hiddenRoads: fill(0),
    hiddenMessy: fill(0),
    mismatch: false,
    medGreenShown: fill(null),
    medRoadShown: fill(null),
    failed,
    farOff,
    poolAt: rankedAt.map((r) => r.scored.length),
    rankMsAt: rankedAt.map((r) => round(r.rankMs, 1)),
  };
  if (rankedAt.length === 0) return row;

  const minGreenShare = minGreenShareFor(targetMeters);
  for (const s of SETTINGS) {
    // Faithful to the app: stop at the first call count where this setting shows 3.
    let used = rankedAt.length;
    let outcome: Outcome | null = null;
    let ranked: Ranked = rankedAt[rankedAt.length - 1]!;
    for (let i = 0; i < rankedAt.length; i++) {
      const o = pickFor(rankedAt[i]!.scored, targetMeters, s);
      if (o.picks.length >= 3 || i === rankedAt.length - 1) {
        outcome = o;
        used = i + 1;
        ranked = rankedAt[i]!;
        break;
      }
    }
    const o = outcome!;
    row.shown[s] = o.picks.length;
    row.callsUsed[s] = used;
    row.hiddenRoads[s] = o.hidden.roads;
    row.hiddenMessy[s] = o.hidden.messy;
    row.firstCall[s] = pickFor(rankedAt[0]!.scored, targetMeters, s).picks.length;
    row.medGreenShown[s] = median(o.picks.map((p) => p.metrics.greenShare));
    row.medRoadShown[s] = median(
      o.picks.flatMap((p) => (p.metrics.roadShare === undefined ? [] : [p.metrics.roadShare])),
    );
    for (const p of o.picks) {
      details.push({
        place: place.name,
        targetMin,
        setting: s,
        green: p.metrics.greenShare,
        road: p.metrics.roadShare ?? null,
        parkPath: p.metrics.parkPathShare ?? null,
        retraced: p.metrics.retraced,
        touches: p.metrics.selfTouches,
      });
    }
    if (s !== 'r50') continue;

    // The cross-check: the app's own rankLoops picks the same loops as r50.
    const a = [...ranked.rankLoopsSeeds].sort((x, y) => x - y).join(',');
    const b = o.picks
      .map((p) => p.candidate.seed)
      .sort((x, y) => x - y)
      .join(',');
    row.mismatch = a !== b;
    const shownSeeds = new Set(o.picks.map((p) => p.candidate.seed));
    const bump = (k: string) => (reasonTotals[k] = (reasonTotals[k] ?? 0) + 1);
    for (const loop of ranked.scored) {
      bump('candidates');
      if (!loop.score.inWindow) {
        bump('out_of_window');
        continue;
      }
      bump('in_window');
      const base = qualityBarReason(loop, { minGreenShare, strictShape: false });
      if (base) {
        bump(base);
        continue;
      }
      const r = strictReason(loop, 'r50');
      const status: PoolLoop['r50'] = shownSeeds.has(loop.candidate.seed)
        ? 'shown'
        : (r ?? 'duplicate_or_outranked');
      bump(status);
      poolLoops.push({
        place: place.name,
        targetMin,
        green: loop.metrics.greenShare,
        road: loop.metrics.roadShare ?? null,
        parkPath: loop.metrics.parkPathShare ?? null,
        retraced: loop.metrics.retraced,
        touches: loop.metrics.selfTouches,
        r50: status,
      });
    }
    row.candidates = ranked.scored.length;
    row.inWindow = ranked.scored.filter((l) => l.score.inWindow).length;
    row.clearApprovedBar = ranked.scored.filter(
      (l) => l.score.inWindow && !qualityBarReason(l, { minGreenShare, strictShape: false }),
    ).length;
  }
  console.log(
    `[${index}/${total}] ${place.name} ${targetMin} min: calls ${row.calls}, shown off/touches/50/60/70 = ${SETTINGS.map((s) => row.shown[s]).join('/')}` +
      (row.mismatch ? ' MISMATCH' : '') +
      (failed ? ` ${failed}` : ''),
  );
  return row;
}

// ---------------------------------------------------------------------------
// Output

function toCsv(rows: Row[]): string {
  const cols = [
    'place',
    'kind',
    'targetMin',
    'targetMeters',
    'bucket',
    'calls',
    'candidates',
    'inWindow',
    'clearApprovedBar',
    ...SETTINGS.map((s) => `shown_${s}`),
    ...SETTINGS.map((s) => `firstCall_${s}`),
    ...SETTINGS.map((s) => `calls_${s}`),
    'hiddenRoads_r50',
    'hiddenMessy_r50',
    'hiddenRoads_r60',
    'hiddenRoads_r70',
    'medGreenShown_off',
    'medGreenShown_r50',
    'medRoadShown_off',
    'medRoadShown_r50',
    'crossCheck',
    'failed',
  ];
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const m = (v: number | null) => (v === null ? null : round(v, 2));
  const lines = rows.map((r) =>
    [
      r.place,
      r.kind,
      r.targetMin,
      r.targetMeters,
      r.bucket,
      r.calls,
      r.candidates,
      r.inWindow,
      r.clearApprovedBar,
      ...SETTINGS.map((s) => r.shown[s]),
      ...SETTINGS.map((s) => r.firstCall[s]),
      ...SETTINGS.map((s) => r.callsUsed[s]),
      r.hiddenRoads.r50,
      r.hiddenMessy.r50,
      r.hiddenRoads.r60,
      r.hiddenRoads.r70,
      m(r.medGreenShown.off),
      m(r.medGreenShown.r50),
      m(r.medRoadShown.off),
      m(r.medRoadShown.r50),
      r.mismatch ? 'MISMATCH' : 'ok',
      r.failed,
    ]
      .map(cell)
      .join(','),
  );
  return [cols.join(','), ...lines].join('\n') + '\n';
}

function writeOutputs(rows: Row[]) {
  writeFileSync(join(outDir, 'summary.csv'), toCsv(rows));
  writeFileSync(
    join(outDir, 'analysis.json'),
    JSON.stringify({ rows, details, poolLoops, reasonTotals, httpRequests, failures, callStats }),
  );
}

async function main() {
  const rows: Row[] = [];
  const total = PLACES.length * TARGET_MINUTES.length;
  let i = 0;
  for (const place of PLACES) {
    for (const targetMin of TARGET_MINUTES) {
      i++;
      try {
        rows.push(await processRequest(place, targetMin, i, total));
      } catch (error) {
        console.error(error instanceof Error ? error.message : error);
        writeOutputs(rows);
        process.exit(1);
      }
    }
  }
  writeOutputs(rows);
  console.log(`HTTP requests to the Worker: ${httpRequests}`);
  if (failures.length) console.log('Failures:\n' + failures.join('\n'));
}

await main();
