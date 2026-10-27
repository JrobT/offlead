// Compares openrouteservice round-trip settings for loop quality: path vs
// road share (extra_info waytype), self-crossings, retracing and length.
//
//   pnpm --filter @offlead/pipeline exec tsx spikes/ors-options.ts \
//     --starts out/starts-home.json --target 2880 [--seeds 4]
//
// Calls ORS directly with the key in apps/worker/.dev.vars (never printed).
// Writes out/ors-options/<variant>.geojson and summary.csv (git-ignored).

import { distanceMeters, outAndBackRatio, type Line, type Position } from '@offlead/core';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const here = dirname(fileURLToPath(import.meta.url));
const pipelineDir = resolve(here, '..');
const { values: args } = parseArgs({
  options: {
    starts: { type: 'string', default: join('spikes', 'starts.json') },
    target: { type: 'string', default: '2880' },
    seeds: { type: 'string', default: '4' },
  },
});

const ORS_URL = 'https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson';
const devVars = readFileSync(resolve(pipelineDir, '..', 'apps', 'worker', '.dev.vars'), 'utf8');
const key = /^ORS_API_KEY=(.+)$/m.exec(devVars)?.[1]?.trim();
if (!key) throw new Error('ORS_API_KEY missing from apps/worker/.dev.vars');

/** Way types (ORS extra_info waytype): 4 path, 5 track, 6 cycleway, 7 footway, 8 steps. */
const PATH_TYPES = new Set([4, 5, 6, 7, 8]);
const ROAD_TYPES = new Set([1, 2, 3]);

interface Variant {
  id: string;
  label: string;
  options: Record<string, unknown>;
}

const VARIANTS: Variant[] = [
  { id: 'v0-baseline', label: 'points 5 (current)', options: {} },
  { id: 'v1-points3', label: 'points 3', options: {} },
  {
    id: 'v2-green-quiet',
    label: 'points 5 + green/quiet 1',
    options: { profile_params: { weightings: { green: 1, quiet: 1 } } },
  },
  {
    id: 'v3-points3-green-quiet',
    label: 'points 3 + green/quiet 1',
    options: { profile_params: { weightings: { green: 1, quiet: 1 } } },
  },
  {
    id: 'v4-points3-factor',
    label: 'points 3 + green/quiet {factor: 1}',
    options: { profile_params: { weightings: { green: { factor: 1 }, quiet: { factor: 1 } } } },
  },
];

function roundTripPoints(variant: Variant): number {
  return variant.id.includes('points3') ? 3 : 5;
}

/** Same overshoot calibration as the live spike. */
function requestLength(target: number): number {
  return Math.round(target / (1.025 + 0.54 / (target / 1000)));
}

/** Non-adjacent segment crossings (O(n²); loops are a few hundred points). */
function selfCrossings(line: Line): number {
  const cross = (a: Position, b: Position, c: Position, d: Position) => {
    const o = (p: Position, q: Position, r: Position) =>
      Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
    return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
  };
  let n = 0;
  for (let i = 0; i < line.length - 1; i++) {
    for (let j = i + 2; j < line.length - 1; j++) {
      if (i === 0 && j === line.length - 2) continue; // closing segment touches the first
      if (cross(line[i]!, line[i + 1]!, line[j]!, line[j + 1]!)) n++;
    }
  }
  return n;
}

/** Share of length by way-type group, from ORS extra_info waytype segments. */
function wayShares(line: Line, values: [number, number, number][]) {
  let path = 0;
  let road = 0;
  let total = 0;
  for (const [from, to, type] of values) {
    let len = 0;
    for (let i = from; i < to; i++) len += distanceMeters(line[i]!, line[i + 1]!);
    total += len;
    if (PATH_TYPES.has(type)) path += len;
    if (ROAD_TYPES.has(type)) road += len;
  }
  return total > 0 ? { path: path / total, road: road / total } : { path: 0, road: 0 };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const starts = JSON.parse(readFileSync(resolve(pipelineDir, args.starts), 'utf8')).starts as {
  id: string;
  lat: number;
  lng: number;
}[];
const target = Number(args.target);
const outDir = resolve(pipelineDir, 'out', 'ors-options');
mkdirSync(outDir, { recursive: true });
const rows: string[] = [
  'start,variant,seed,distanceM,ratio,pathShare,roadShare,crossings,outAndBack,avgGreen,status',
];

for (const start of starts) {
  for (const variant of VARIANTS) {
    const features: unknown[] = [];
    for (let seed = 0; seed < Number(args.seeds); seed++) {
      const body = {
        coordinates: [[start.lng, start.lat]],
        instructions: false,
        elevation: false,
        extra_info: ['waytype', 'green'],
        options: {
          ...variant.options,
          round_trip: { length: requestLength(target), points: roundTripPoints(variant), seed },
        },
      };
      const res = await fetch(ORS_URL, {
        method: 'POST',
        headers: { Authorization: key, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      await sleep(1700); // stay under 40 requests per minute
      if (!res.ok) {
        const msg = (await res.text()).slice(0, 160).replace(/[\n,]/g, ' ');
        rows.push(`${start.id},${variant.id},${seed},,,,,,,,HTTP ${res.status} ${msg}`);
        continue;
      }
      const json = (await res.json()) as {
        features: {
          geometry: { coordinates: Line };
          properties: {
            summary: { distance: number };
            extras?: Record<string, { values: [number, number, number][] }>;
          };
        }[];
      };
      const f = json.features[0]!;
      const line = f.geometry.coordinates.map(([lng, lat]) => [lng, lat] as Position);
      const shares = wayShares(line, f.properties.extras?.waytype?.values ?? []);
      const greenVals = f.properties.extras?.green?.values ?? [];
      let gSum = 0;
      let gLen = 0;
      for (const [from, to, v] of greenVals) {
        let len = 0;
        for (let i = from; i < to; i++) len += distanceMeters(line[i]!, line[i + 1]!);
        gSum += v * len;
        gLen += len;
      }
      const m = {
        distanceM: Math.round(f.properties.summary.distance),
        ratio: +(f.properties.summary.distance / target).toFixed(2),
        pathShare: +shares.path.toFixed(2),
        roadShare: +shares.road.toFixed(2),
        crossings: selfCrossings(line),
        outAndBack: +outAndBackRatio(line).toFixed(2),
        avgGreen: gLen ? +(gSum / gLen).toFixed(1) : '',
      };
      rows.push(
        `${start.id},${variant.id},${seed},${m.distanceM},${m.ratio},${m.pathShare},${m.roadShare},${m.crossings},${m.outAndBack},${m.avgGreen},ok`,
      );
      features.push({
        type: 'Feature',
        properties: { variant: variant.id, label: variant.label, seed, ...m },
        geometry: { type: 'LineString', coordinates: line },
      });
    }
    writeFileSync(
      join(outDir, `${start.id}-${variant.id}.geojson`),
      JSON.stringify({ type: 'FeatureCollection', features }),
    );
  }
}
writeFileSync(join(outDir, 'summary.csv'), rows.join('\n') + '\n');
console.log(rows.join('\n'));
