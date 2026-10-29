// T4 loop-quality spike (SPEC §5 assumption 1).
//
// For each start point × target it gets loop candidates (from the Worker's
// POST /loops, or synthetic ones with --fixtures), loads green polygons from
// OpenFreeMap tiles, scores everything with @offlead/core and picks the best
// three. Output goes to pipeline/out/spike/:
//   <start>-<target>.geojson   candidates + picks with score parts
//   <start>-green.geojson      the green polygons the scorer saw
//   summary.csv                one row per set
//   index.json                 the sets, for render.html
//
// Usage (from the repo root):
//   pnpm --filter @offlead/pipeline exec tsx spikes/loop-quality.ts [--fixtures]
//     [--starts spikes/starts.json] [--count 6] [--offline] [--delay-ms 11000]
//     [--no-strict-shape] [--no-way-kinds] [--out spike]
// The strict shape bar (messy shapes and loops over 50% road hidden, decision
// 57) is on, as in the app; --no-strict-shape turns it off to see what it
// hides. --no-way-kinds drops the candidates' way
// kinds before scoring, to compare with geometry-only scoring.
// Live mode POSTs to $WORKER_URL/loops (default http://localhost:8787), at
// most one request per 11 s (the Worker allows 6 a minute per IP), retrying
// 429 and 503 with backoff. Keep real addresses out of git: put them in
// pipeline/out/starts.json and pass --starts out/starts.json.
import {
  bboxAround,
  bboxOfLines,
  goalToDistance,
  loadGreenPolygons,
  loadTiles,
  LoopsResponseSchema,
  pickBest,
  prepareAreas,
  outAndBackRatio,
  SCORE_WEIGHTS,
  scoreCandidates,
  type BBox,
  type GreenFeature,
  type Goal,
  type LatLng,
  type LoopCandidate,
  type PickResult,
  type ScoredLoop,
  type ScoreWeights,
} from '@offlead/core';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { cachedFetch } from './cached-fetch';
import { buildWalkGraph, syntheticCandidates, type WalkGraph } from './synthetic-loops';

const here = dirname(fileURLToPath(import.meta.url));
const pipelineDir = resolve(here, '..');
const coreFixtures = resolve(pipelineDir, '..', 'packages', 'core', 'test-fixtures');

const { values: args } = parseArgs({
  options: {
    fixtures: { type: 'boolean', default: false },
    starts: { type: 'string', default: join('spikes', 'starts.json') },
    count: { type: 'string', default: '6' },
    offline: { type: 'boolean', default: false },
    'delay-ms': { type: 'string' },
    /** Weight overrides as JSON, e.g. '{"retracedExcess":0}', for tuning runs. */
    weights: { type: 'string' },
    /** Output folder name under pipeline/out (default "spike"). */
    out: { type: 'string', default: 'spike' },
    /**
     * Ask openrouteservice for a shorter loop to correct its overshoot
     * (live run 2026-10-27: median 1.21x, 1.40x at 1.4 km). The window is
     * still judged against the real target.
     */
    calibrate: { type: 'boolean', default: false },
    'no-strict-shape': { type: 'boolean', default: false },
    'no-way-kinds': { type: 'boolean', default: false },
  },
});
const strictShape = !args['no-strict-shape'];
const useWayKinds = !args['no-way-kinds'];

interface Start extends LatLng {
  id: string;
  name: string;
}

interface Target {
  id: string;
  label: string;
  goal: Goal;
}

const TARGETS: Target[] = [
  { id: '20min', label: '20 min', goal: { kind: 'time', minutes: 20 } },
  { id: '40min', label: '40 min', goal: { kind: 'time', minutes: 40 } },
  { id: '60min', label: '60 min', goal: { kind: 'time', minutes: 60 } },
  { id: '5000steps', label: '5,000 steps', goal: { kind: 'steps', steps: 5000 } },
];

const mode = args.fixtures ? 'fixtures' : 'live';
const count = Number(args.count);
const workerUrl = (process.env.WORKER_URL ?? 'http://localhost:8787').replace(/\/$/, '');
// The Worker allows 6 POST /loops per minute per IP: keep ≥ 11 s between requests.
const MIN_LIVE_DELAY_MS = 11_000;
const delayMs = args.fixtures
  ? 0
  : Math.max(MIN_LIVE_DELAY_MS, Number(args['delay-ms'] ?? MIN_LIVE_DELAY_MS));
const RETRY_STATUSES = [429, 503];
const MAX_ATTEMPTS = 5;
// A batch tool can wait longer per tile than the app's 3 s.
const TILE_TIMEOUT_MS = 20_000;
const startsFile = resolve(pipelineDir, args.starts);
const starts = (JSON.parse(readFileSync(startsFile, 'utf8')) as { starts: Start[] }).starts;
if (!/^[a-z0-9-]+$/.test(args.out)) throw new Error('--out must be a plain folder name');
const outDir = join(pipelineDir, 'out', args.out);
const weightOverrides = (args.weights ? JSON.parse(args.weights) : {}) as Record<string, unknown>;
for (const [key, value] of Object.entries(weightOverrides)) {
  if (!(key in SCORE_WEIGHTS)) {
    console.warn(
      `Warning: --weights key "${key}" is not a weight and is ignored (weights: ${Object.keys(SCORE_WEIGHTS).join(', ')})`,
    );
    delete weightOverrides[key];
  } else if (typeof value !== 'number') {
    throw new Error(`--weights ${key} must be a number`);
  }
}
const weights: ScoreWeights = { ...SCORE_WEIGHTS, ...(weightOverrides as Partial<ScoreWeights>) };
const tileCache = cachedFetch({
  cacheDir: join(pipelineDir, 'out', 'tile-cache'),
  fixtureDirs: [coreFixtures],
  offline: args.offline,
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const round = (v: number, d = 3) => Math.round(v * 10 ** d) / 10 ** d;
const roundOrNull = (v: number | undefined, d = 3) => (v === undefined ? null : round(v, d));
/** Space-separated values for one CSV cell; '-' where a value is unknown. */
const list = (values: (number | undefined)[], d = 2) =>
  values.map((v) => (v === undefined ? '-' : String(round(v, d)))).join(' ');
const fmt = (v: number | null) => (v === null ? '-' : String(round(v, 2)));
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

// ---------------------------------------------------------------------------
// Candidates

/** Start time of the last request, for pacing under the Worker's rate limit. */
let lastRequestAt = 0;

/** Waits until at least `delayMs` has passed since the previous request started. */
async function pace() {
  const wait = lastRequestAt + delayMs - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequestAt = Date.now();
}

/** Expected ORS overshoot for a target, fitted to the first live run: ratio ≈ 1.025 + 0.54 / km. */
export function orsOvershoot(targetMeters: number): number {
  return 1.025 + 0.54 / (targetMeters / 1000);
}

async function liveCandidates(start: Start, targetMeters: number): Promise<LoopCandidate[]> {
  const body = JSON.stringify({
    start: { lat: start.lat, lng: start.lng },
    targetMeters: Math.round(
      args.calibrate ? targetMeters / orsOvershoot(targetMeters) : targetMeters,
    ),
    count,
  });
  for (let attempt = 1; ; attempt++) {
    await pace();
    // Node's fetch sends no Origin header, which the Worker allows.
    const response = await fetch(`${workerUrl}/loops`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    if (RETRY_STATUSES.includes(response.status) && attempt < MAX_ATTEMPTS) {
      const retryAfter = Number(response.headers.get('Retry-After')) * 1000 || 0;
      const backoff = Math.min(120_000, Math.max(retryAfter, 15_000 * 2 ** (attempt - 1)));
      console.warn(`  ${response.status} from the Worker; retrying in ${backoff / 1000} s`);
      await sleep(backoff);
      continue;
    }
    if (!response.ok) {
      throw new Error(`POST /loops returned ${response.status}: ${await response.text()}`);
    }
    return LoopsResponseSchema.parse(await response.json()).candidates;
  }
}

/** The fixtures-mode graph per start, built once from the tiles around it. */
const graphs = new Map<string, WalkGraph>();
async function fixtureCandidates(start: Start, targetMeters: number): Promise<LoopCandidate[]> {
  let graph = graphs.get(start.id);
  if (!graph) {
    // Big enough for the longest target (a 4.3 km loop stays within ~1.5 km).
    const box = bboxAround(start, 2200);
    const { tiles, failed } = await loadTiles(box, {
      fetch: tileCache.fetch,
      timeoutMs: TILE_TIMEOUT_MS,
    });
    if (failed.length) console.warn(`  ${failed.length} transport tiles failed to load`);
    graph = buildWalkGraph(tiles);
    graphs.set(start.id, graph);
    console.log(`  walk graph: ${graph.nodeCount} nodes from ${tiles.length} tiles`);
  }
  return syntheticCandidates(graph, start, targetMeters, count);
}

// ---------------------------------------------------------------------------
// Output

function setFeatures(start: Start, result: PickResult, scored: ScoredLoop[]) {
  const status = new Map<
    number,
    { status: 'pick' | 'dropped'; rank?: number; reason?: string; detail?: string }
  >();
  result.picks.forEach((p, i) => status.set(p.candidate.seed, { status: 'pick', rank: i + 1 }));
  for (const d of result.dropped) {
    status.set(d.loop.candidate.seed, { status: 'dropped', reason: d.reason, detail: d.detail });
  }
  const loops = scored
    .map((s) => {
      const st = status.get(s.candidate.seed)!;
      const pick = st.status === 'pick';
      return {
        type: 'Feature' as const,
        geometry: { type: 'LineString' as const, coordinates: s.candidate.coordinates },
        properties: {
          kind: 'candidate',
          status: st.status,
          rank: st.rank ?? null,
          dropReason: st.reason ?? null,
          dropDetail: st.detail ?? null,
          seed: s.candidate.seed,
          distanceMeters: round(s.candidate.distanceMeters, 1),
          durationSeconds: Math.round(s.candidate.durationSeconds),
          targetMeters: s.metrics.targetMeters,
          inWindow: s.score.inWindow,
          greenShare: round(s.metrics.greenShare),
          retraced: round(s.metrics.retraced),
          stemMeters: Math.round(s.metrics.stemMeters),
          selfTouches: s.metrics.selfTouches,
          spursTrimmed: s.metrics.spursTrimmed,
          spurMeters: Math.round(s.metrics.spurMeters),
          // The T4 opposite-direction measure, for continuity (not scored).
          outAndBack: round(outAndBackRatio(s.candidate.coordinates)),
          roadShare: roundOrNull(s.metrics.roadShare),
          pathShare: roundOrNull(s.metrics.pathShare),
          parkPathShare: roundOrNull(s.metrics.parkPathShare),
          recentOverlap: round(s.metrics.recentOverlap),
          score: round(s.score.total),
          score_green: round(s.score.parts.green),
          score_parkPath: round(s.score.parts.parkPath),
          score_road: round(s.score.parts.road),
          score_retraced: round(s.score.parts.retraced),
          score_selfTouches: round(s.score.parts.selfTouches),
          score_variety: round(s.score.parts.variety),
          score_closeness: round(s.score.parts.closeness),
          score_offLead: round(s.score.parts.offLead),
          score_pins: round(s.score.parts.pins),
          // simplestyle-spec, so geojson.io shows the same colours as render.html.
          stroke: pick ? '#C2185B' : '#8A978F',
          'stroke-width': pick ? 5 : 3,
          'stroke-opacity': pick ? 1 : 0.7,
        },
      };
    })
    // Dropped first so picks draw on top; picks in rank order.
    .sort(
      (a, b) =>
        Number(a.properties.status === 'pick') - Number(b.properties.status === 'pick') ||
        (a.properties.rank ?? 0) - (b.properties.rank ?? 0),
    );
  // The router's line where spurs were cut, drawn under the trimmed loop so
  // the cut stubs show.
  const originals = scored
    .filter((s) => s.spurs.length > 0)
    .map((s) => ({
      type: 'Feature' as const,
      geometry: { type: 'LineString' as const, coordinates: s.original.coordinates },
      properties: {
        kind: 'original',
        seed: s.candidate.seed,
        status: status.get(s.candidate.seed)!.status,
        spursTrimmed: s.spurs.length,
        spurMeters: Math.round(s.metrics.spurMeters),
        stroke: '#E65100',
        'stroke-width': 3,
      },
    }));
  const startFeature = {
    type: 'Feature' as const,
    geometry: { type: 'Point' as const, coordinates: [start.lng, start.lat] },
    properties: { kind: 'start', name: start.name, 'marker-color': '#14532D' },
  };
  return [...originals, ...loops, startFeature];
}

interface SetRow {
  set: string;
  start: string;
  target: string;
  targetMeters: number;
  candidates: number;
  inWindow: number;
  medianGreenAll: number | null;
  medianGreenInWindow: number | null;
  picks: number;
  pickSeeds: string;
  pickGreen: string;
  pickOutAndBack: string;
  pickRetraced: string;
  pickTouches: string;
  pickSpurMeters: string;
  pickRoad: string;
  pickParkPath: string;
  pickDistance: string;
  medianGreenPicks: number | null;
  medianGreenDropped: number | null;
  shortfall: string;
  duplicates: number;
  outAndBackInWindow: number;
  outAndBackPicks: number;
  belowBar: number;
  trimmedOutOfWindow: number;
  messyShape: number;
  mostlyRoads: number;
  spursTrimmed: number;
  medianRetracedInWindow: number | null;
  medianTouchesInWindow: number | null;
  greenPolygons: number;
  failedTiles: number;
  tileCoverage: number;
}

function toCsv(rows: SetRow[]): string {
  const header: (keyof SetRow)[] = [
    'set',
    'start',
    'target',
    'targetMeters',
    'candidates',
    'inWindow',
    'medianGreenAll',
    'medianGreenInWindow',
    'picks',
    'pickSeeds',
    'pickGreen',
    'pickOutAndBack',
    'pickRetraced',
    'pickTouches',
    'pickSpurMeters',
    'pickRoad',
    'pickParkPath',
    'pickDistance',
    'medianGreenPicks',
    'medianGreenDropped',
    'shortfall',
    'duplicates',
    'outAndBackInWindow',
    'outAndBackPicks',
    'belowBar',
    'trimmedOutOfWindow',
    'messyShape',
    'mostlyRoads',
    'spursTrimmed',
    'medianRetracedInWindow',
    'medianTouchesInWindow',
    'greenPolygons',
    'failedTiles',
    'tileCoverage',
  ];
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return (
    [header.join(','), ...rows.map((r) => header.map((h) => cell(r[h])).join(','))].join('\n') +
    '\n'
  );
}

// ---------------------------------------------------------------------------
// Main

async function main() {
  mkdirSync(outDir, { recursive: true });
  console.log(
    `Loop-quality spike: ${mode} mode, ${starts.length} starts × ${TARGETS.length} targets, ${count} candidates each` +
      (mode === 'live' ? `, Worker ${workerUrl}` : '') +
      `, way kinds ${useWayKinds ? 'on' : 'off'}, strict shape bar ${strictShape ? 'on' : 'off'}`,
  );
  const rows: SetRow[] = [];
  const index: object[] = [];
  const t0 = Date.now();

  for (const start of starts) {
    console.log(`\n${start.name}`);
    // The green polygons this start's sets were scored against, by tile.
    const green = new Map<string, GreenFeature[]>();
    for (const target of TARGETS) {
      const { target: targetMeters } = goalToDistance(target.goal);
      const setId = `${start.id}-${target.id}`;

      let candidates: LoopCandidate[];
      try {
        candidates =
          mode === 'live'
            ? await liveCandidates(start, targetMeters)
            : await fixtureCandidates(start, targetMeters);
      } catch (error) {
        console.error(`  ${target.label}: ${error instanceof Error ? error.message : error}`);
        rows.push({
          set: setId,
          start: start.name,
          target: target.label,
          targetMeters,
          candidates: 0,
          inWindow: 0,
          medianGreenAll: null,
          medianGreenInWindow: null,
          picks: 0,
          pickSeeds: '',
          pickGreen: '',
          pickOutAndBack: '',
          pickRetraced: '',
          pickTouches: '',
          pickSpurMeters: '',
          pickRoad: '',
          pickParkPath: '',
          pickDistance: '',
          medianGreenPicks: null,
          medianGreenDropped: null,
          shortfall: 'request_failed',
          duplicates: 0,
          outAndBackInWindow: 0,
          outAndBackPicks: 0,
          belowBar: 0,
          trimmedOutOfWindow: 0,
          messyShape: 0,
          mostlyRoads: 0,
          spursTrimmed: 0,
          medianRetracedInWindow: null,
          medianTouchesInWindow: null,
          greenPolygons: 0,
          failedTiles: 0,
          tileCoverage: 0,
        });
        continue;
      }

      const box: BBox = candidates.length
        ? bboxOfLines(
            candidates.map((c) => c.coordinates),
            150,
          )
        : bboxAround(start, 500);
      const { polygons, failed, coverage } = await loadGreenPolygons(box, {
        fetch: tileCache.fetch,
        timeoutMs: TILE_TIMEOUT_MS,
      });
      const seen = new Set(green.keys());
      for (const p of polygons) {
        if (seen.has(p.properties.tile)) continue;
        const list = green.get(p.properties.tile);
        if (list) list.push(p);
        else green.set(p.properties.tile, [p]);
      }

      if (!useWayKinds) {
        candidates = candidates.map((c) => {
          const copy = { ...c };
          delete copy.wayKinds;
          return copy;
        });
      }
      const tScore = performance.now();
      const scored = scoreCandidates(candidates, {
        targetMeters,
        green: prepareAreas(polygons),
        weights,
      });
      const result = pickBest(scored, 3, { strictShape });
      const scoreMs = performance.now() - tScore;

      const picked = new Set(result.picks.map((p) => p.candidate.seed));
      const inWindow = scored.filter((s) => s.score.inWindow);
      const row: SetRow = {
        set: setId,
        start: start.name,
        target: target.label,
        targetMeters,
        candidates: scored.length,
        inWindow: inWindow.length,
        medianGreenAll: scored.length
          ? round(median(scored.map((s) => s.metrics.greenShare))!)
          : null,
        medianGreenInWindow: inWindow.length
          ? round(median(inWindow.map((s) => s.metrics.greenShare))!)
          : null,
        picks: result.picks.length,
        pickSeeds: result.picks.map((p) => p.candidate.seed).join(' '),
        pickGreen: result.picks.map((p) => round(p.metrics.greenShare, 2)).join(' '),
        pickOutAndBack: result.picks
          .map((p) => round(outAndBackRatio(p.candidate.coordinates), 2))
          .join(' '),
        pickRetraced: list(result.picks.map((p) => p.metrics.retraced)),
        pickTouches: list(result.picks.map((p) => p.metrics.selfTouches)),
        pickSpurMeters: list(
          result.picks.map((p) => p.metrics.spurMeters),
          0,
        ),
        pickRoad: list(result.picks.map((p) => p.metrics.roadShare)),
        pickParkPath: list(result.picks.map((p) => p.metrics.parkPathShare)),
        pickDistance: result.picks.map((p) => Math.round(p.candidate.distanceMeters)).join(' '),
        medianGreenPicks: result.picks.length
          ? round(median(result.picks.map((p) => p.metrics.greenShare))!)
          : null,
        medianGreenDropped: (() => {
          const d = scored.filter((s) => !picked.has(s.candidate.seed));
          return d.length ? round(median(d.map((s) => s.metrics.greenShare))!) : null;
        })(),
        shortfall: result.shortfall?.reason ?? '',
        duplicates: result.counts.duplicates,
        outAndBackInWindow: result.counts.outAndBack,
        outAndBackPicks: result.counts.outAndBackPicks,
        belowBar: result.counts.belowBar,
        trimmedOutOfWindow: result.counts.trimmedOutOfWindow,
        messyShape: result.counts.messyShape,
        mostlyRoads: result.counts.mostlyRoads,
        spursTrimmed: scored.reduce((n, s) => n + s.metrics.spursTrimmed, 0),
        medianRetracedInWindow: inWindow.length
          ? round(median(inWindow.map((s) => s.metrics.retraced))!)
          : null,
        medianTouchesInWindow: inWindow.length
          ? median(inWindow.map((s) => s.metrics.selfTouches))
          : null,
        greenPolygons: polygons.length,
        failedTiles: failed.length,
        tileCoverage: round(coverage, 2),
      };
      rows.push(row);

      writeFileSync(
        join(outDir, `${setId}.geojson`),
        JSON.stringify({
          type: 'FeatureCollection',
          offlead: {
            set: setId,
            start: start.id,
            startName: start.name,
            target: target.label,
            targetMeters,
            mode,
            weights,
            strictShape,
            wayKinds: useWayKinds,
            shortfall: result.shortfall?.reason ?? null,
            counts: result.counts,
            generatedAt: new Date().toISOString(),
          },
          features: setFeatures(start, result, scored),
        }),
      );
      index.push({
        set: setId,
        start: start.id,
        startName: start.name,
        target: target.label,
        candidates: row.candidates,
        inWindow: row.inWindow,
        picks: row.picks,
        medianGreenPicks: row.medianGreenPicks,
      });
      console.log(
        `  ${target.label.padEnd(11)} ${scored.length} candidates, ${inWindow.length} in window, picks green ${row.pickGreen || '-'}` +
          ` (others ${row.medianGreenDropped ?? '-'})${result.shortfall ? `, short: ${result.shortfall.reason}` : ''}` +
          (result.picks.length
            ? `; picks retraced ${row.pickRetraced}, touches ${row.pickTouches}, road ${row.pickRoad}, park path ${row.pickParkPath}`
            : '') +
          (row.spursTrimmed ? `; ${row.spursTrimmed} spurs cut` : '') +
          `  [scored in ${scoreMs.toFixed(0)} ms, ${polygons.length} polygons]`,
      );
    }
    writeFileSync(
      join(outDir, `${start.id}-green.geojson`),
      JSON.stringify({ type: 'FeatureCollection', features: [...green.values()].flat() }),
    );
  }

  writeFileSync(join(outDir, 'summary.csv'), toCsv(rows));
  writeFileSync(join(outDir, 'index.json'), JSON.stringify({ mode, sets: index }, null, 2));

  const withThree = rows.filter((r) => r.inWindow >= 3).length;
  const pickGreens = rows.flatMap((r) => (r.pickGreen ? r.pickGreen.split(' ').map(Number) : []));
  const allGreens = rows.map((r) => r.medianGreenAll).filter((v): v is number => v !== null);
  console.log(`\n${rows.length} sets in ${((Date.now() - t0) / 1000).toFixed(1)} s (${mode} mode)`);
  console.log(
    `  sets with ≥ 3 loops in the ±10% window: ${withThree} / ${rows.length} (criterion: ≥ 15 of 20)`,
  );
  console.log(`  median green share of picks: ${fmt(median(pickGreens))}`);
  const pickValues = (key: 'pickRetraced' | 'pickTouches' | 'pickRoad' | 'pickParkPath') =>
    rows.flatMap((r) =>
      r[key]
        ? r[key]
            .split(' ')
            .filter((v) => v !== '-')
            .map(Number)
        : [],
    );
  console.log(
    `  picks: median retraced ${fmt(median(pickValues('pickRetraced')))}, median self-touches ${fmt(median(pickValues('pickTouches')))}, ` +
      `median road ${fmt(median(pickValues('pickRoad')))}, median park path ${fmt(median(pickValues('pickParkPath')))}`,
  );
  console.log(
    `  shown: ${rows.reduce((n, r) => n + r.picks, 0)} loops; spurs cut: ${rows.reduce((n, r) => n + r.spursTrimmed, 0)}; ` +
      `in the window as sent but short once trimmed: ${rows.reduce((n, r) => n + r.trimmedOutOfWindow, 0)}`,
  );
  console.log(`  median of per-set median green share (all candidates): ${fmt(median(allGreens))}`);
  console.log(
    `  tiles: ${tileCache.stats.fixture} from fixtures, ${tileCache.stats.cache} cached, ${tileCache.stats.network} downloaded, ${tileCache.stats.missing} missing`,
  );
  console.log(`  wrote ${outDir}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
