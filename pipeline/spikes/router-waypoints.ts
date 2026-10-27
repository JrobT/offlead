// Router spike: "park waypoint" selection from park-loops.ts, shared by every
// router so they all get the same kind of waypoints. Waypoints sit inside big
// green areas around the start; ordered pairs and triples that go round the
// start (not out and back) and whose straight-line perimeter, times a
// router-specific detour factor, fits the target become loop candidates.

import { distanceMeters, type GreenFeature, type Position } from '@offlead/core';

const M_PER_DEG_LAT = 111_320;

export interface Waypoint {
  p: Position;
  areaM2: number;
  /** Degrees clockwise from north, seen from the start. */
  bearing: number;
  /** Straight-line metres from the start. */
  dist: number;
}

export interface Combo {
  wps: Waypoint[];
  /** Straight-line perimeter start → waypoints → start (m). */
  perimeter: number;
  green: number;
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

/** Big green areas (≥ 1.5 ha) around the start, one inside point each. */
export function greenWaypoints(
  polys: GreenFeature[],
  start: Position,
  inGreen: (p: Position) => boolean,
): Waypoint[] {
  const out: Waypoint[] = [];
  for (const f of polys) {
    const rings = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const poly of rings) {
      const outer = poly[0] as Position[];
      const area = ringArea(outer, start[1]);
      if (area < 15_000) continue;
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

function bearingGap(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return Math.min(d, 360 - d);
}

function perimeter(seq: Position[]): number {
  let d = 0;
  for (let i = 0; i < seq.length - 1; i++) d += distanceMeters(seq[i]!, seq[i + 1]!);
  return d;
}

/**
 * Ordered waypoint pairs and triples whose estimated network length
 * (perimeter × detour) is within `window` of the target, greener first and
 * spread out by first-waypoint bearing (more than `minGap` degrees apart).
 *
 * With detour 1.6, window 0.2 and gap 25° this is park-loops.ts's selection
 * (plus wrap-around at north when comparing bearings).
 */
export function waypointCombos(
  wps: Waypoint[],
  start: Position,
  target: number,
  detour: number,
  window = 0.2,
  minGap = 25,
): Combo[] {
  const combos: Combo[] = [];
  const fits = (p: number) => Math.abs(p * detour - target) / target < window;
  const near = wps.filter((w) => w.dist > 150 && w.dist < target * 0.45);
  for (let i = 0; i < near.length; i++) {
    for (let j = 0; j < near.length; j++) {
      if (i === j) continue;
      const a = near[i]!;
      const b = near[j]!;
      const turn = (b.bearing - a.bearing + 360) % 360; // clockwise sweep
      if (turn < 50 || turn > 200) continue; // must go round, not out-and-back
      const p2 = perimeter([start, a.p, b.p, start]);
      if (fits(p2)) combos.push({ wps: [a, b], perimeter: p2, green: a.areaM2 + b.areaM2 });
      for (let k = 0; k < near.length; k++) {
        if (k === i || k === j) continue;
        const c = near[k]!;
        const turn2 = (c.bearing - b.bearing + 360) % 360;
        if (turn2 < 30 || turn + turn2 > 300) continue;
        const p3 = perimeter([start, a.p, b.p, c.p, start]);
        if (fits(p3)) {
          combos.push({ wps: [a, b, c], perimeter: p3, green: a.areaM2 + b.areaM2 + c.areaM2 });
        }
      }
    }
  }
  combos.sort((x, y) => y.green - x.green);
  const picked: Combo[] = [];
  for (const c of combos) {
    if (picked.every((p) => bearingGap(p.wps[0]!.bearing, c.wps[0]!.bearing) > minGap))
      picked.push(c);
  }
  return picked;
}
