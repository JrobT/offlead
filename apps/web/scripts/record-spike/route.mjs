// T5: builds the fed test route, a ~2.9 km loop round Clapham Common walked at
// 4.3 km/h (SPEC's dog-walk pace), sampled every STEP_SECONDS of walking.
//
//   node apps/web/scripts/record-spike/route.mjs [out.geojson]
//
// The outline is the main Clapham Common polygon from OpenStreetMap
// (Nominatim, simplified), with one simplification spike removed, scaled
// about its centre to TARGET_M and started at the east tip near Holy Trinity.
import { writeFileSync } from 'node:fs';

const TARGET_M = 2900;
const SPEED_KMH = 4.3;
const STEP_SECONDS = 3;

/** [lng, lat] */
const OUTLINE = [
  [-0.14163, 51.45953],
  [-0.14341, 51.46115],
  [-0.14791, 51.46125],
  [-0.15618, 51.46121],
  [-0.15643, 51.45975],
  [-0.15422, 51.45716],
  [-0.15113, 51.45573],
  [-0.14814, 51.45645],
  [-0.14521, 51.45699],
  [-0.14552, 51.45759],
  [-0.14274, 51.45815],
];

const R = 6_371_008.8;
const rad = Math.PI / 180;

export function haversineM([lng1, lat1], [lng2, lat2]) {
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function lineLengthM(coords) {
  let total = 0;
  for (let i = 1; i < coords.length; i++) total += haversineM(coords[i - 1], coords[i]);
  return total;
}

function closed(ring) {
  return [...ring, ring[0]];
}

function scaleAbout(ring, factor) {
  const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length;
  const cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  return ring.map(([x, y]) => [cx + (x - cx) * factor, cy + (y - cy) * factor]);
}

/** Points every `stepM` metres along a polyline, keeping the end point. */
function densify(line, stepM) {
  const out = [line[0]];
  let carry = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const seg = haversineM(a, b);
    let d = stepM - carry;
    while (d <= seg) {
      const f = d / seg;
      out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
      d += stepM;
    }
    carry = seg - (d - stepM);
  }
  const last = line.at(-1);
  if (haversineM(out.at(-1), last) > 0.5) out.push(last);
  return out;
}

export function buildRoute() {
  // Two passes: scale is close to linear in length, the second fixes the rest.
  let ring = OUTLINE;
  for (let pass = 0; pass < 2; pass++)
    ring = scaleAbout(ring, TARGET_M / lineLengthM(closed(ring)));
  const stepM = (SPEED_KMH * 1000 * STEP_SECONDS) / 3600;
  const coords = densify(closed(ring), stepM).map(([x, y]) => [+x.toFixed(7), +y.toFixed(7)]);
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          name: 'Clapham Common test loop (fed)',
          lengthM: Math.round(lineLengthM(coords) * 10) / 10,
          speedKmh: SPEED_KMH,
          stepSeconds: STEP_SECONDS,
          stepM: Math.round(stepM * 100) / 100,
          points: coords.length,
          walkMinutes: Math.round(((coords.length - 1) * STEP_SECONDS) / 6) / 10,
        },
        geometry: { type: 'LineString', coordinates: coords },
      },
    ],
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = process.argv[2] ?? 'fed-route.geojson';
  const route = buildRoute();
  writeFileSync(out, JSON.stringify(route, null, 1) + '\n');
  console.log(JSON.stringify(route.features[0].properties));
}
