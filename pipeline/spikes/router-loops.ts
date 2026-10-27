// Router spike: generates dog-walk loops with every method and scores them
// with router-metrics.ts (core's spur trimming and loop shape), for
// router-compare.html and router-summary.ts.
//
//   Methods (rows on the compare page):
//     gh-rt        GraphHopper round_trip, custom model --gh-profile
//     gh-rt-first  the same seeds, first attempt only (no length retry; not a row)
//     gh-wp        GraphHopper, park waypoints (pass_through: no U-turns at them)
//     br-wp        BRouter, park waypoints, path-preferring profile
//     br-rt        BRouter round-trip engine (engineMode=4)
//     br-rt-first  the same directions, first attempt only (not a row)
//     ors-wp       openrouteservice, park waypoints (the park-loops.ts prototype)
//     ors-rt       openrouteservice round_trip, calibrated, points 3 (today)
//
//   pnpm --filter @offlead/pipeline exec tsx spikes/router-loops.ts \
//     --ids clapham-common,hampstead-heath --targets 20m,40m,60m,5000s \
//     --gh http://localhost:8992 --roads out/tools/work/roads-greater-london.geojsonseq \
//     --out out/router-spike/london --dev-vars <path to apps/worker/.dev.vars>
//
//   --calibrate   print length ratios instead (no ORS calls)
//   --reference   a recorded walk (one LineString with properties.times and
//                 properties.accuracy): map-matched and scored the same way,
//                 drawn on the compare page; every loop gets `similarity`
//                 (share of the loop within 30 m of it) and `coverage` (share
//                 of the walk within 30 m of the loop). Target `ref` is the
//                 walk's length (or --ref-target). Keep such walks and their
//                 output in git-ignored out/ folders.
//
// Needs router-servers.sh running. Writes <out>/<start>-<target>.json and
// <out>/summary.csv.

import {
  bboxAround,
  distanceMeters,
  goalToDistance,
  greenShare,
  loadGreenPolygons,
  nearShare,
  prepareAreas,
  type Goal,
  type Line,
  type Position,
} from '@offlead/core';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { cachedFetch } from './cached-fetch';
import {
  brouterRoundTrip,
  brouterVia,
  ghMatch,
  ghRoundTrip,
  ghVia,
  orsClient,
  type RoutedLoop,
} from './router-clients';
import { measureLoop, passes, rank, type LoopMetrics, type WayKinds } from './router-metrics';
import { pickBest } from './router-select';
import { greenWaypoints, waypointCombos, type Combo } from './router-waypoints';

const here = dirname(fileURLToPath(import.meta.url));
const pipelineDir = resolve(here, '..');
const { values: args } = parseArgs({
  options: {
    starts: { type: 'string', default: join('spikes', 'starts.json') },
    ids: { type: 'string', default: '' },
    targets: { type: 'string', default: '20m,40m,60m,5000s' },
    gh: { type: 'string', default: 'http://localhost:8992' },
    'gh-profile': { type: 'string', default: 'foot_green' },
    /** GraphHopper round_trip.points (default: GraphHopper's, 2 for short loops). */
    'gh-rt-points': { type: 'string', default: '' },
    /** Spread the seeds' first headings evenly round the compass. */
    'gh-rt-headings': { type: 'boolean', default: false },
    /** Extra custom-model statements (JSON file), merged into the profile per request. */
    'gh-model': { type: 'string', default: '' },
    /** Override the round-trip length calibration: "a,b" for a + b/km. */
    'gh-rt-ratio': { type: 'string', default: '' },
    /** Label for the gh-rt row. */
    'gh-label': { type: 'string', default: '' },
    /** gh-cc: waypoints per corridor loop (start plus N - 1 points). */
    'cc-points': { type: 'string', default: '4' },
    /** gh-cc: a GraphHopper custom area file whose edges also count as corridors (e.g. water). */
    'cc-areas': { type: 'string', default: '' },
    /** Selection for the shown loops (see router-select.ts). */
    'min-roundness': { type: 'string', default: '0' },
    'roundness-weight': { type: 'string', default: '0' },
    brouter: { type: 'string', default: 'http://127.0.0.1:8994' },
    out: { type: 'string', default: join('out', 'router-spike') },
    methods: { type: 'string', default: 'gh-rt,gh-wp,br-wp,br-rt,ors-wp,ors-rt' },
    'dev-vars': {
      type: 'string',
      default: resolve(pipelineDir, '..', 'apps', 'worker', '.dev.vars'),
    },
    roads: { type: 'string', default: '' },
    calibrate: { type: 'boolean', default: false },
    reference: { type: 'string', default: '' },
    'ref-target': { type: 'string', default: '' },
  },
});

/** Within this distance of the reference walk counts as "the same way". */
const SIMILAR_M = 30;

/**
 * A recorded walk without its GPS glitches: fixes worse than 20 m accuracy,
 * and jumps faster than 15 km/h from the last kept fix, are dropped.
 */
function loadWalk(file: string): { track: Position[]; times: number[] } {
  const fc = JSON.parse(readFileSync(file, 'utf8')) as {
    features: {
      geometry: { coordinates: Position[] };
      properties: { times: number[]; accuracy: number[] };
    }[];
  };
  const f = fc.features[0]!;
  const track: Position[] = [];
  const times: number[] = [];
  f.geometry.coordinates.forEach((p, i) => {
    if ((f.properties.accuracy[i] ?? Infinity) > 20) return;
    const t = f.properties.times[i]!;
    const last = track[track.length - 1];
    if (last) {
      const dt = (t - times[times.length - 1]!) / 1000;
      if (dt <= 0 || distanceMeters(last, p) / dt > 15 / 3.6) return;
    }
    track.push([p[0], p[1]]);
    times.push(t);
  });
  return { track, times };
}

/** Boundary vertices of polygons in a GeoJSON file (e.g. a GraphHopper custom area). */
function polygonVertices(file: string): Position[] {
  if (!file) return [];
  const fc = JSON.parse(readFileSync(file, 'utf8')) as {
    features: { geometry: { type: string; coordinates: unknown } }[];
  };
  const out: Position[] = [];
  for (const f of fc.features) {
    const polys = (
      f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates
    ) as Position[][][];
    for (const poly of polys) for (const ring of poly) out.push(...ring);
  }
  return out;
}

const M_PER_DEG = 111_320;

/**
 * gh-cc waypoints: N - 1 points on a circle through the start (so the start
 * is one corner of the tour), each moved to the nearest corridor point
 * (a green-area or water-band edge vertex) within 300 m.
 */
function corridorWaypoints(
  start: Position,
  radius: number,
  heading: number,
  n: number,
  corridor: readonly Position[],
): Position[] {
  const kx = M_PER_DEG * Math.cos((start[1] * Math.PI) / 180);
  const rad = (d: number) => (d * Math.PI) / 180;
  const cx = start[0] + (radius * Math.sin(rad(heading))) / kx;
  const cy = start[1] + (radius * Math.cos(rad(heading))) / M_PER_DEG;
  const out: Position[] = [];
  for (let k = 1; k < n; k++) {
    // The start sits at heading + 180° seen from the centre; go round from there.
    const a = rad(heading + 180 + (360 * k) / n);
    const p: Position = [cx + (radius * Math.sin(a)) / kx, cy + (radius * Math.cos(a)) / M_PER_DEG];
    let best = p;
    let bestD = 300;
    for (const q of corridor) {
      const dx = (q[0] - p[0]) * kx;
      const dy = (q[1] - p[1]) * M_PER_DEG;
      if (Math.abs(dx) > bestD || Math.abs(dy) > bestD) continue;
      const d = Math.hypot(dx, dy);
      if (d < bestD) {
        bestD = d;
        best = q;
      }
    }
    out.push(best);
  }
  return out;
}

/** Car-road centrelines from router-setup.sh's `roads` step (GeoJSON lines, one per row). */
function loadRoads(file: string) {
  const roads: { line: Line; bbox: [number, number, number, number] }[] = [];
  if (!file) return roads;
  for (const row of readFileSync(file, 'utf8').split('\n')) {
    if (!row.trim()) continue;
    const f = JSON.parse(row) as { geometry: { coordinates: Position[] } };
    const line = f.geometry.coordinates.map(([x, y]) => [x, y] as Position);
    const xs = line.map((p) => p[0]);
    const ys = line.map((p) => p[1]);
    roads.push({
      line,
      bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    });
  }
  return roads;
}

// ----------------------------------------------------------- calibration
// Fitted with --calibrate on the five London starts in spikes/starts.json,
// which include the two evidence starts the README reports on: the fit and
// the test share starts. Requests are scaled so the median loop lands on the
// target.

/** GraphHopper round_trip (foot_green, default points): actual ÷ requested length. */
const [ghA, ghB] = args['gh-rt-ratio'] ? args['gh-rt-ratio'].split(',').map(Number) : [0.92, 0.47];
const GH_RT_RATIO = (targetKm: number) => ghA! + ghB! / targetKm;
/** BRouter round trip: actual length ÷ circle radius. */
const BR_RT_PER_RADIUS = (targetKm: number) => 6.06 + 1.5 / targetKm;
/** Network length ÷ straight-line waypoint perimeter (ORS: park-loops.ts's 1.6). */
const DETOUR = { gh: 1.51, br: 1.51, ors: 1.6 };
const CANDIDATES = { ghRt: 20, brRt: 12, wp: 16, orsWp: 6, orsRt: 8 };

export const METHODS = [
  { id: 'gh-rt', label: 'GraphHopper round trip (path-preferring model)', row: true },
  { id: 'gh-rt-first', label: 'GraphHopper round trip, first attempt only', row: false },
  {
    id: 'gh-cc',
    label: 'GraphHopper corridor loop (our own waypoints on green and water edges)',
    row: true,
  },
  { id: 'gh-wp', label: 'GraphHopper park waypoints', row: true },
  { id: 'br-wp', label: 'BRouter park waypoints', row: true },
  { id: 'br-rt', label: 'BRouter round trip', row: true },
  { id: 'br-rt-first', label: 'BRouter round trip, first attempt only', row: false },
  { id: 'ors-wp', label: 'ORS park waypoints (prototype)', row: true },
  { id: 'ors-rt', label: 'ORS round trip (today)', row: true },
] as const;

function parseTarget(t: string, refLength?: number): { label: string; target: number } {
  if (t === 'ref') {
    if (!refLength) throw new Error('target "ref" needs --reference');
    return { label: t, target: Math.round(refLength / 10) * 10 };
  }
  const goal: Goal = t.endsWith('s')
    ? { kind: 'steps', steps: Number(t.slice(0, -1)) }
    : { kind: 'time', minutes: Number(t.replace(/m$/, '')) };
  return { label: t, target: goalToDistance(goal).target };
}

export interface Result {
  n: number;
  metrics: LoopMetrics;
  pass: boolean;
  rank: number;
  /** The loop as shown: spurs cut. */
  line: Line;
  /** As the router sent it, with its way kinds, so it can be re-scored offline. */
  raw: Line;
  kinds: WayKinds;
  waypoints?: Position[];
  /** Where cut spurs turned back, for the map. */
  spurTips: Position[];
  /** With --reference: share of the loop within 30 m of the walk. */
  similarity?: number;
  /** With --reference: share of the walk within 30 m of the loop. */
  coverage?: number;
}

const round6 = (line: Line): Line =>
  line.map(([x, y]) => [Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6]);

/**
 * Local round trips are free, so a seed that misses the length window is
 * asked again once with the request scaled by target ÷ actual; the closer of
 * the two is kept. Both the first attempt and the kept one are returned, so
 * the pass rate without the retry can be reported too. (ORS round trips get
 * no retry: that's today's behaviour, and each call spends quota.)
 */
async function retryLength(
  target: number,
  request: number,
  route: (request: number) => Promise<RoutedLoop | null>,
): Promise<{ first: RoutedLoop | null; kept: RoutedLoop | null }> {
  const first = await route(request);
  if (!first || Math.abs(first.distanceM / target - 1) <= 0.08) return { first, kept: first };
  const second = await route(request * (target / first.distanceM));
  if (!second) return { first, kept: first };
  const off = (r: RoutedLoop) => Math.abs(r.distanceM / target - 1);
  return { first, kept: off(second) < off(first) ? second : first };
}

async function main() {
  const starts = (
    JSON.parse(readFileSync(resolve(pipelineDir, args.starts), 'utf8')) as {
      starts: { id: string; name: string; lat: number; lng: number }[];
    }
  ).starts.filter((s) => !args.ids || args.ids.split(',').includes(s.id));
  const outDir = resolve(pipelineDir, args.out);
  mkdirSync(outDir, { recursive: true });
  const methods = new Set(args.methods.split(','));
  if (methods.has('gh-rt')) methods.add('gh-rt-first');
  if (methods.has('br-rt')) methods.add('br-rt-first');
  const allRoads = loadRoads(args.roads);
  const ccAreaVertices = polygonVertices(args['cc-areas']);
  if (!args.calibrate && !allRoads.length) {
    throw new Error('--roads is required (router-setup.sh roads <region>)');
  }
  const ors = orsClient(args['dev-vars'], resolve(pipelineDir, 'out', 'router-spike', 'ors-cache'));
  const { fetch: tileFetch } = cachedFetch({
    cacheDir: resolve(pipelineDir, 'out', 'tile-cache'),
    fixtureDirs: [resolve(pipelineDir, '..', 'packages', 'core', 'test-fixtures')],
  });
  const rows: string[] = [];
  const calib: string[] = ['start,target,method,n,requested,actualM,ratio'];
  const customModel = args['gh-model']
    ? (JSON.parse(readFileSync(resolve(args['gh-model']), 'utf8')) as object)
    : undefined;
  const ghOpts = (seed: number) => ({
    profile: args['gh-profile'],
    points: Number(args['gh-rt-points']) || undefined,
    // Golden-angle steps: any run of seeds covers the compass evenly.
    heading: args['gh-rt-headings'] ? (seed * 137.5) % 360 : undefined,
    customModel,
  });
  const select = {
    minRoundness: Number(args['min-roundness']),
    roundnessWeight: Number(args['roundness-weight']),
  };

  let walk: { track: Position[]; matched: RoutedLoop; gpsM: number } | undefined;
  if (args.reference) {
    const { track, times } = loadWalk(args.reference);
    // gps_accuracy 40 m (GraphHopper's default): tighter values chase GPS
    // wobble into side streets and add spurs the walker never made.
    const matched = await ghMatch(args.gh, track, times, 40);
    if (!matched) throw new Error('map-matching the reference walk failed');
    let gpsM = 0;
    for (let i = 0; i + 1 < track.length; i++) gpsM += distanceMeters(track[i]!, track[i + 1]!);
    walk = { track, matched, gpsM };
    console.log(
      `reference: ${track.length} clean fixes, ${(gpsM / 1000).toFixed(2)} km GPS, ` +
        `${(matched.distanceM / 1000).toFixed(2)} km matched`,
    );
  }

  for (const s of starts) {
    const start: Position = [s.lng, s.lat];
    for (const t of args.targets.split(',')) {
      const { label, target } = parseTarget(
        t,
        Number(args['ref-target']) || walk?.matched.distanceM,
      );
      // With a reference walk, cover it too, whatever the target.
      const reach = Math.max(target, walk ? walk.matched.distanceM : 0);
      const { polygons } = await loadGreenPolygons(
        bboxAround({ lat: s.lat, lng: s.lng }, reach * 0.6),
        { fetch: tileFetch },
      );
      const areas = prepareAreas(polygons);
      const [w, so, e, n] = bboxAround({ lat: s.lat, lng: s.lng }, reach * 0.7);
      const roads = allRoads
        .filter((r) => r.bbox[0] <= e && r.bbox[2] >= w && r.bbox[1] <= n && r.bbox[3] >= so)
        .map((r) => r.line);
      const inGreen = (p: Position) =>
        greenShare([p, [p[0] + 1e-7, p[1]]], areas, { edgeToleranceMeters: 0 }) > 0.5;
      const wps = greenWaypoints(polygons, start, inGreen);
      const byMethod = new Map<string, Result[]>();
      const add = (method: string, n: number, r: RoutedLoop | null, waypoints?: Position[]) => {
        if (!r || r.line.length < 2) return;
        const m = measureLoop(r.line, r.kinds, target, areas, roads, r.distanceM);
        const list = byMethod.get(method) ?? [];
        list.push({
          n,
          metrics: m.metrics,
          pass: passes(m.metrics),
          rank: Math.round(rank(m.metrics) * 1000) / 1000,
          line: round6(m.line),
          raw: round6(r.line),
          kinds: r.kinds,
          ...(waypoints ? { waypoints } : {}),
          spurTips: round6(m.spurTips),
          ...(walk
            ? {
                similarity: r2(nearShare(m.line, [walk.track], { radiusMeters: SIMILAR_M })),
                coverage: r2(nearShare(walk.track, [m.line], { radiusMeters: SIMILAR_M })),
              }
            : {}),
        });
        byMethod.set(method, list);
      };
      const via = (c: Combo) => [start, ...c.wps.map((w) => w.p), start];

      if (args.calibrate) {
        const line = (method: string, n: number, req: number, r: RoutedLoop | null) => {
          if (r) {
            const ratio = (r.distanceM / req).toFixed(3);
            calib.push(
              `${s.id},${label},${method},${n},${Math.round(req)},${r.distanceM},${ratio}`,
            );
          }
        };
        for (let seed = 0; seed < 8; seed++) {
          line(
            'gh-rt',
            seed,
            target,
            await ghRoundTrip(args.gh, start, target, seed, ghOpts(seed)),
          );
        }
        for (let n = 0; n < 8; n++) {
          const radius = target / 4;
          line('br-rt', n, radius, await brouterRoundTrip(args.brouter, start, radius, n * 45));
        }
        const combos = waypointCombos(wps, start, target, 1.8, 0.5, 25).slice(0, 8);
        for (const [n, c] of combos.entries()) {
          line('gh-wp', n, c.perimeter, await ghVia(args.gh, via(c), { passThrough: true }));
          line('br-wp', n, c.perimeter, await brouterVia(args.brouter, via(c)));
        }
        console.log(`${s.id} ${label}: calibrated`);
        continue;
      }

      if (methods.has('gh-rt')) {
        const req = target / GH_RT_RATIO(target / 1000);
        for (let seed = 0; seed < CANDIDATES.ghRt; seed++) {
          const { first, kept } = await retryLength(target, req, (d) =>
            ghRoundTrip(args.gh, start, d, seed, ghOpts(seed)),
          );
          add('gh-rt-first', seed, first);
          add('gh-rt', seed, kept);
        }
      }
      if (methods.has('gh-cc')) {
        // Corridor points near the start: green-area edges plus the extra areas' edges.
        const [cw, cs, ce, cn] = bboxAround({ lat: s.lat, lng: s.lng }, target * 0.5);
        const inBox = (q: Position) => q[0] >= cw && q[0] <= ce && q[1] >= cs && q[1] <= cn;
        const corridor = [
          ...polygons.flatMap((f) =>
            (f.geometry.type === 'Polygon'
              ? [f.geometry.coordinates]
              : f.geometry.coordinates
            ).flatMap((poly) => poly.flat() as Position[]),
          ),
          ...ccAreaVertices,
        ].filter(inBox);
        const n = Number(args['cc-points']);
        // A circle through the start: perimeter 2πR ≈ target ÷ detour (1.3 to start).
        const radius = target / (2 * Math.PI * 1.3);
        for (let seed = 0; seed < CANDIDATES.ghRt; seed++) {
          const heading = (seed * 137.5) % 360;
          const route = (r: number) =>
            ghVia(args.gh, [start, ...corridorWaypoints(start, r, heading, n, corridor), start], {
              passThrough: true,
              profile: args['gh-profile'],
              customModel,
            });
          const { kept } = await retryLength(target, radius, route);
          add(
            'gh-cc',
            seed,
            kept,
            kept ? corridorWaypoints(start, radius, heading, n, corridor) : undefined,
          );
        }
      }
      if (methods.has('gh-wp')) {
        const combos = waypointCombos(wps, start, target, DETOUR.gh, 0.3, 6);
        for (const [n, c] of combos.slice(0, CANDIDATES.wp).entries()) {
          add(
            'gh-wp',
            n,
            await ghVia(args.gh, via(c), { passThrough: true, profile: args['gh-profile'] }),
            c.wps.map((w) => w.p),
          );
        }
      }
      if (methods.has('br-wp')) {
        const combos = waypointCombos(wps, start, target, DETOUR.br, 0.3, 6);
        for (const [n, c] of combos.slice(0, CANDIDATES.wp).entries()) {
          add(
            'br-wp',
            n,
            await brouterVia(args.brouter, via(c)),
            c.wps.map((w) => w.p),
          );
        }
      }
      if (methods.has('br-rt')) {
        const radius = target / BR_RT_PER_RADIUS(target / 1000);
        for (let n = 0; n < CANDIDATES.brRt; n++) {
          const { first, kept } = await retryLength(target, radius, (r) =>
            brouterRoundTrip(args.brouter, start, r, n * 30),
          );
          add('br-rt-first', n, first);
          add('br-rt', n, kept);
        }
      }
      if (methods.has('ors-wp')) {
        const combos = waypointCombos(wps, start, target, DETOUR.ors, 0.2, 25);
        for (const [n, c] of combos.slice(0, CANDIDATES.orsWp).entries()) {
          add(
            'ors-wp',
            n,
            await ors.route({ coordinates: via(c) }),
            c.wps.map((w) => w.p),
          );
        }
      }
      if (methods.has('ors-rt')) {
        // Checkpoint A calibration (the Worker's): target ÷ (1.025 + 0.54/km).
        const req = Math.round(target / (1.025 + 0.54 / (target / 1000)));
        for (let seed = 0; seed < CANDIDATES.orsRt; seed++) {
          add(
            'ors-rt',
            seed,
            await ors.route({
              coordinates: [start],
              options: { round_trip: { length: req, points: 3, seed } },
            }),
          );
        }
      }

      const ref = walk
        ? measureLoop(
            walk.matched.line,
            walk.matched.kinds,
            target,
            areas,
            roads,
            walk.matched.distanceM,
          )
        : undefined;
      const out = {
        id: s.id,
        name: s.name,
        target,
        targetLabel: label,
        start,
        waypointsFound: wps.length,
        ghProfile: args['gh-profile'],
        ...(walk && ref
          ? {
              reference: {
                line: round6(ref.line),
                gpsM: Math.round(walk.gpsM),
                metrics: ref.metrics,
                spurTips: round6(ref.spurTips),
              },
            }
          : {}),
        methods: METHODS.filter((m) => methods.has(m.id)).map((m) => {
          const results = byMethod.get(m.id) ?? [];
          for (const r of results) {
            if (!rows.length) {
              rows.push(
                ['start', 'target', 'method', 'n', ...Object.keys(r.metrics), 'pass', 'rank'].join(
                  ',',
                ),
              );
            }
            rows.push(
              [s.id, label, m.id, r.n, ...Object.values(r.metrics), r.pass ? 1 : 0, r.rank].join(
                ',',
              ),
            );
          }
          return {
            id: m.id,
            label: m.id === 'gh-rt' && args['gh-label'] ? args['gh-label'] : m.label,
            row: m.row,
            generated: results.length,
            passing: results.filter((r) => passes(r.metrics, select)).length,
            picks: pickBest(results, select),
            results,
          };
        }),
      };
      writeFileSync(join(outDir, `${s.id}-${label}.json`), JSON.stringify(out));
      console.log(
        `${s.id} ${label}: ` +
          out.methods.map((m) => `${m.id} ${m.passing}/${m.generated}`).join(' · '),
      );
    }
  }
  if (args.calibrate) {
    writeFileSync(join(outDir, 'calibration.csv'), calib.join('\n') + '\n');
  } else {
    writeFileSync(join(outDir, 'summary.csv'), rows.join('\n') + '\n');
  }
  console.log(
    `ORS: ${ors.stats.network} network, ${ors.stats.cached} cached, ${ors.stats.failed} failed`,
  );
}

const r2 = (x: number) => Math.round(x * 100) / 100;

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
