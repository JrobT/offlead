// Loops are planned around the centre of the walker's ~500 m grid square, never their position
// (decision 67), so a loop can pass some way from where the walker stands. This starts each loop
// at its point nearest the walker: the closed line is turned round so that point comes first (a
// point is added on the nearest segment when no vertex is there), and the way kinds move with it.
// The loop itself, and so its distance and duration, stay the same. Pure; runs on the phone only.
import type { LatLng, LoopCandidate, Position, WayKind } from '@offlead/core';

const RAD = Math.PI / 180;
const METRES_PER_DEGREE = 6_371_008.8 * RAD;
/** A vertex this close to the nearest point is used as the start instead of adding one (m). */
const VERTEX_SNAP_M = 1;
/** Beyond this, the loop card says how far away the loop starts (m). */
export const STARTS_AWAY_M = 150;

export interface StartedLoop {
  /** The same loop, starting (and ending) at its point nearest the walker. */
  candidate: LoopCandidate;
  /** How far that point is from the walker (m). */
  awayM: number;
}

type WayKinds = NonNullable<LoopCandidate['wayKinds']>;

/** The kind of segment `j` (vertex j to j + 1), as `[from, to, kind]` ranges give it. */
function kindOf(wayKinds: WayKinds, j: number): WayKind | undefined {
  for (const [from, to, kind] of wayKinds) if (j >= from && j < to) return kind;
  return undefined;
}

/** Per-segment kinds back to `[from, to, kind]` ranges; segments without a kind get none. */
function toRanges(kinds: readonly (WayKind | undefined)[]): WayKinds {
  const out: WayKinds = [];
  let j = 0;
  while (j < kinds.length) {
    const kind = kinds[j];
    let end = j + 1;
    while (end < kinds.length && kinds[end] === kind) end++;
    if (kind) out.push([j, end, kind]);
    j = end;
  }
  return out;
}

export function startNearest(candidate: LoopCandidate, walker: LatLng): StartedLoop {
  const coords = candidate.coordinates as Position[];
  const kx = METRES_PER_DEGREE * Math.cos(walker.lat * RAD);
  const x = (p: Position) => (p[0] - walker.lng) * kx;
  const y = (p: Position) => (p[1] - walker.lat) * METRES_PER_DEGREE;
  if (coords.length < 3) {
    const p = coords[0];
    return { candidate, awayM: p ? Math.hypot(x(p), y(p)) : 0 };
  }

  // The ring of distinct vertices; segment j runs from ring[j] to ring[(j + 1) % m]. A line whose
  // ends only nearly meet keeps its last vertex, and the ring closes it with one short segment.
  const first = coords[0]!;
  const last = coords[coords.length - 1]!;
  const closed = first[0] === last[0] && first[1] === last[1];
  const ring = closed ? coords.slice(0, -1) : coords.slice();
  const m = ring.length;
  const wayKinds = candidate.wayKinds;
  const kinds = wayKinds ? ring.map((_, j) => kindOf(wayKinds, j)) : undefined;

  // The nearest point of the loop to the walker (the origin of the local metres).
  let best = { segment: 0, t: 0, d: Infinity, length: 0 };
  for (let j = 0; j < m; j++) {
    const a = ring[j]!;
    const b = ring[(j + 1) % m]!;
    const ax = x(a);
    const ay = y(a);
    const dx = x(b) - ax;
    const dy = y(b) - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2)) : 0;
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < best.d) best = { segment: j, t, d, length: Math.sqrt(len2) };
  }

  let points = ring;
  let segmentKinds = kinds;
  let start: number;
  if (best.t * best.length <= VERTEX_SNAP_M) start = best.segment;
  else if ((1 - best.t) * best.length <= VERTEX_SNAP_M) start = (best.segment + 1) % m;
  else {
    // Add the nearest point to its segment; both halves keep the segment's kind.
    const a = ring[best.segment]!;
    const b = ring[(best.segment + 1) % m]!;
    const at: Position = [a[0] + best.t * (b[0] - a[0]), a[1] + best.t * (b[1] - a[1])];
    start = best.segment + 1;
    points = [...ring.slice(0, start), at, ...ring.slice(start)];
    if (kinds)
      segmentKinds = [...kinds.slice(0, start), kinds[best.segment], ...kinds.slice(start)];
  }
  if (closed && start === 0) return { candidate, awayM: best.d };

  const coordinates: Position[] = [
    ...points.slice(start),
    ...points.slice(0, start),
    points[start]!,
  ];
  const rotated: LoopCandidate = { ...candidate, coordinates };
  if (segmentKinds) {
    rotated.wayKinds = toRanges([...segmentKinds.slice(start), ...segmentKinds.slice(0, start)]);
  }
  return { candidate: rotated, awayM: best.d };
}
