// Prototype: "park waypoint" loops vs ORS round_trip, from the founder's
// feedback (loops followed roads, folded back, skipped park paths).
//
// Instead of ORS round_trip (random waypoints joined by shortest paths), pick
// waypoints *inside green areas* arranged around the start, and ask ORS for
// walking directions start -> A -> B (-> C) -> start. Shortest paths between
// points inside parks tend to be the park paths.
//
//   pnpm --filter @offlead/pipeline exec tsx spikes/park-loops.ts \
//     --starts out/starts-home.json --minutes 40,60 [--count 6]
//
// Writes out/park-loops/<start>-<minutes>.json and summary.csv (git-ignored).

import {
  bboxAround,
  distanceMeters,
  goalToDistance,
  greenShare,
  loadGreenPolygons,
  prepareAreas,
  type GreenFeature,
  type Line,
  type Position,
} from '@offlead/core';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const here = dirname(fileURLToPath(import.meta.url));
const pipelineDir = resolve(here, '..');
const { values: args } = parseArgs({
  options: {
    starts: { type: 'string', default: join('spikes', 'starts.json') },
    minutes: { type: 'string', default: '40' },
    count: { type: 'string', default: '6' },
  },
});

const ORS = 'https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson';
const devVars = readFileSync(resolve(pipelineDir, '..', 'apps', 'worker', '.dev.vars'), 'utf8');
const key = /^ORS_API_KEY=(.+)$/m.exec(devVars)?.[1]?.trim();
if (!key) throw new Error('ORS_API_KEY missing from apps/worker/.dev.vars');

const PATH_TYPES = new Set([4, 5, 6, 7, 8]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const M_PER_DEG_LAT = 111_320;

// ---------------------------------------------------------------- metrics

/** Resample a line every `step` metres: points plus cumulative distance. */
function resample(line: Line, step = 10): { p: Position; s: number }[] {
  const out: { p: Position; s: number }[] = [{ p: line[0]!, s: 0 }];
  let s = 0;
  let next = step;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const d = distanceMeters(a, b);
    while (next <= s + d && d > 0) {
      const t = (next - s) / d;
      out.push({ p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], s: next });
      next += step;
    }
    s += d;
  }
  return out;
}

/**
 * Retrace and self-touch, in any direction, junctions included:
 * - retraced: share of length within 8 m of a part walked ≥ 60 m earlier;
 * - touches: separate places the loop comes back onto itself (crossings,
 *   folds), ignoring the final return to the start.
 */
function selfOverlap(line: Line) {
  const pts = resample(line);
  const total = pts[pts.length - 1]!.s;
  let reused = 0;
  let touches = 0;
  let inTouch = false;
  for (let k = 0; k < pts.length; k++) {
    const { p, s } = pts[k]!;
    let near = false;
    for (let j = 0; j < k && pts[j]!.s < s - 60; j++) {
      if (distanceMeters(p, pts[j]!.p) < 8) {
        near = true;
        break;
      }
    }
    const nearHome = total - s < 120 || s < 120;
    if (near) reused++;
    if (near && !inTouch && !nearHome) touches++;
    inTouch = near;
  }
  return { retraced: pts.length ? reused / pts.length : 0, touches };
}

/** Share of length on footpaths/tracks (ORS waytype 4–8) that are inside green areas. */
function parkPathShare(
  line: Line,
  waytypes: [number, number, number][],
  inGreen: (p: Position) => boolean,
) {
  let total = 0;
  let parkPath = 0;
  let road = 0;
  for (const [from, to, type] of waytypes) {
    for (let i = from; i < to; i++) {
      const a = line[i]!;
      const b = line[i + 1]!;
      const d = distanceMeters(a, b);
      total += d;
      if (PATH_TYPES.has(type) && inGreen([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])) parkPath += d;
      if (type >= 1 && type <= 3) road += d;
    }
  }
  return total ? { parkPath: parkPath / total, road: road / total } : { parkPath: 0, road: 0 };
}

// -------------------------------------------------------------- waypoints

interface Waypoint {
  p: Position;
  areaM2: number;
  bearing: number; // degrees from start
  dist: number; // metres from start
}

function ringArea(ring: Position[], lat0: number): number {
  const kx = M_PER_DEG_LAT * Math.cos((lat0 * Math.PI) / 180);
  let a = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    a +=
      ring[i]![0] * kx * ring[i + 1]![1] * M_PER_DEG_LAT -
      ring[i + 1]![0] * kx * ring[i]![1] * M_PER_DEG_LAT;
  }
  return Math.abs(a) / 2;
}

/** Big green areas around the start, one waypoint each (a vertex-average inside point). */
function greenWaypoints(polys: GreenFeature[], start: Position, inGreen: (p: Position) => boolean) {
  const out: Waypoint[] = [];
  for (const f of polys) {
    const rings = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const poly of rings) {
      const outer = poly[0] as Position[];
      const area = ringArea(outer, start[1]);
      if (area < 15_000) continue; // ≥ 1.5 ha
      let x = 0;
      let y = 0;
      for (const q of outer) {
        x += q[0];
        y += q[1];
      }
      let c: Position = [x / outer.length, y / outer.length];
      if (!inGreen(c)) c = outer[Math.floor(outer.length / 2)]!; // concave: use a boundary vertex
      const dx = (c[0] - start[0]) * M_PER_DEG_LAT * Math.cos((start[1] * Math.PI) / 180);
      const dy = (c[1] - start[1]) * M_PER_DEG_LAT;
      out.push({
        p: c,
        areaM2: area,
        bearing: ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360,
        dist: Math.hypot(dx, dy),
      });
    }
  }
  // Merge waypoints closer than 150 m (keep the bigger area).
  out.sort((a, b) => b.areaM2 - a.areaM2);
  const kept: Waypoint[] = [];
  for (const w of out) if (kept.every((k) => distanceMeters(k.p, w.p) > 150)) kept.push(w);
  return kept;
}

/** Ordered waypoint triples/pairs whose straight-line perimeter fits the target. */
function waypointCombos(wps: Waypoint[], start: Position, target: number) {
  const DETOUR = 1.6; // street-network length vs straight line (measured: 1.3 gave loops ~25% long)
  const combos: { wps: Waypoint[]; est: number; green: number }[] = [];
  const perim = (seq: Position[]) => {
    let d = 0;
    for (let i = 0; i < seq.length - 1; i++) d += distanceMeters(seq[i]!, seq[i + 1]!);
    return d * DETOUR;
  };
  const near = wps.filter((w) => w.dist > 150 && w.dist < target * 0.45);
  for (let i = 0; i < near.length; i++) {
    for (let j = 0; j < near.length; j++) {
      if (i === j) continue;
      const a = near[i]!;
      const b = near[j]!;
      const turn = (b.bearing - a.bearing + 360) % 360; // clockwise sweep
      if (turn < 50 || turn > 200) continue; // must go round, not out-and-back
      const est = perim([start, a.p, b.p, start]);
      if (Math.abs(est - target) / target < 0.2) {
        combos.push({ wps: [a, b], est, green: a.areaM2 + b.areaM2 });
      }
      for (let k = 0; k < near.length; k++) {
        if (k === i || k === j) continue;
        const c = near[k]!;
        const turn2 = (c.bearing - b.bearing + 360) % 360;
        if (turn2 < 30 || turn + turn2 > 300) continue;
        const est3 = perim([start, a.p, b.p, c.p, start]);
        if (Math.abs(est3 - target) / target < 0.2) {
          combos.push({ wps: [a, b, c], est: est3, green: a.areaM2 + b.areaM2 + c.areaM2 });
        }
      }
    }
  }
  // Prefer greener combos; keep them diverse by first-waypoint bearing.
  combos.sort((x, y) => y.green - x.green);
  const picked: typeof combos = [];
  for (const c of combos) {
    if (picked.every((p) => Math.abs(p.wps[0]!.bearing - c.wps[0]!.bearing) > 25)) picked.push(c);
  }
  return picked;
}

// ------------------------------------------------------------------ ORS

async function ors(body: Record<string, unknown>) {
  const res = await fetch(ORS, {
    method: 'POST',
    headers: { Authorization: key!, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      instructions: false,
      elevation: false,
      extra_info: ['waytype'],
      ...body,
    }),
  });
  await sleep(1700);
  if (!res.ok) return null;
  const json = (await res.json()) as {
    features: {
      geometry: { coordinates: Line };
      properties: {
        summary: { distance: number };
        extras?: { waytype?: { values: [number, number, number][] } };
      };
    }[];
  };
  const f = json.features[0]!;
  return {
    line: f.geometry.coordinates.map(([x, y]) => [x, y] as Position),
    distance: f.properties.summary.distance,
    waytypes: f.properties.extras?.waytype?.values ?? [],
  };
}

// ----------------------------------------------------------------- main

const starts = JSON.parse(readFileSync(resolve(pipelineDir, args.starts), 'utf8')).starts as {
  id: string;
  lat: number;
  lng: number;
}[];
const outDir = resolve(pipelineDir, 'out', 'park-loops');
mkdirSync(outDir, { recursive: true });
const rows = [
  'start,minutes,method,n,distanceM,ratio,green,parkPath,road,retraced,touches,waypoints',
];

for (const s of starts) {
  const start: Position = [s.lng, s.lat];
  for (const minutes of args.minutes.split(',').map(Number)) {
    const target = goalToDistance({ kind: 'time', minutes }).target;
    const { polygons } = await loadGreenPolygons(
      bboxAround({ lat: s.lat, lng: s.lng }, target * 0.6),
    );
    const areas = prepareAreas(polygons);
    const inGreen = (p: Position | undefined) =>
      !!p && greenShare([p, [p[0] + 1e-7, p[1]]], areas, { edgeToleranceMeters: 0 }) > 0.5;
    const wps = greenWaypoints(polygons, start, inGreen);
    const combos = waypointCombos(wps, start, target).slice(0, Number(args.count));
    const results: unknown[] = [];

    const record = (
      method: string,
      n: number,
      r: NonNullable<Awaited<ReturnType<typeof ors>>>,
      wp: Position[],
    ) => {
      const pp = parkPathShare(r.line, r.waytypes, inGreen);
      const ov = selfOverlap(r.line);
      const g = greenShare(r.line, areas);
      const m = {
        distanceM: Math.round(r.distance),
        ratio: +(r.distance / target).toFixed(2),
        green: +g.toFixed(2),
        parkPath: +pp.parkPath.toFixed(2),
        road: +pp.road.toFixed(2),
        retraced: +ov.retraced.toFixed(2),
        touches: ov.touches,
      };
      rows.push(`${s.id},${minutes},${method},${n},${Object.values(m).join(',')},${wp.length}`);
      results.push({ method, n, ...m, line: r.line, waypoints: wp });
    };

    // A. Park waypoint loops.
    for (const [n, c] of combos.entries()) {
      const coords = [start, ...c.wps.map((w) => w.p), start];
      const r = await ors({ coordinates: coords });
      if (r)
        record(
          'park',
          n,
          r,
          c.wps.map((w) => w.p),
        );
    }
    // B. Current method for comparison: ORS round_trip, calibrated, points 3.
    const req = Math.round(target / (1.025 + 0.54 / (target / 1000)));
    for (let seed = 0; seed < Number(args.count); seed++) {
      const r = await ors({
        coordinates: [start],
        options: { round_trip: { length: req, points: 3, seed } },
      });
      if (r) record('round_trip', seed, r, []);
    }
    writeFileSync(
      join(outDir, `${s.id}-${minutes}.json`),
      JSON.stringify({ start, target, waypointsFound: wps.length, results }),
    );
    console.log(
      `${s.id} ${minutes} min: ${wps.length} green waypoints, ${combos.length} park combos`,
    );
  }
}
writeFileSync(join(outDir, 'summary.csv'), rows.join('\n') + '\n');
console.log(rows.join('\n'));
