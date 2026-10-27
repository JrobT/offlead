// Synthetic loop candidates for the spike's --fixtures mode, used until the
// founder's openrouteservice key exists.
//
// It builds a walking graph from the `transportation` layer of the same
// OpenFreeMap tiles the scorer uses, then imitates an ORS `round_trip`: a
// seeded heading, k waypoints on a circle through the start, and shortest
// paths between them. The router is deliberately blind to green space (only a
// mild preference for paths over busy roads, like ORS foot-walking), so any
// green bias in the picks comes from the scorer, not the generator. It
// reports way kinds (path for OpenMapTiles `path` and `track`, road for the
// rest) the way the Worker maps ORS's waytype extra_info.
import {
  decodeTileLayers,
  distanceMeters,
  type LatLng,
  type Line,
  type LoadedTile,
  type LoopCandidate,
  type Position,
  type TileId,
  type WayKind,
} from '@offlead/core';

/** Cost multiplier per OpenMapTiles transportation class (missing = not walkable). */
const CLASS_COST: Record<string, number> = {
  path: 0.9,
  track: 1,
  minor: 1,
  service: 1.05,
  tertiary: 1.1,
  secondary: 1.2,
  primary: 1.3,
  trunk: 1.4,
};
/** Classes that are footpaths or tracks for way kinds; every other walkable class is a road. */
const PATH_CLASSES = new Set(['path', 'track']);
/** Way kind codes in the graph: 0 = path, 1 = road. */
const KIND_PATH = 0;
const KIND_ROAD = 1;
const EXCLUDED_SUBCLASSES = new Set(['platform', 'corridor']);
const NO_ACCESS = new Set(['no', 'private']);

/** ORS foot-walking speed (5 km/h). */
const WALK_SPEED_MPS = 5000 / 3600;
/** Street networks are ~1.3× longer than the straight-line polygon. */
const CIRCUITY = 1.3;

export interface WalkGraph {
  /** Node positions as lng, lat pairs. */
  coords: Float64Array;
  nodeCount: number;
  /** CSR adjacency: neighbours of n are adj[offsets[n] .. offsets[n + 1]). */
  offsets: Uint32Array;
  adj: Uint32Array;
  cost: Float64Array;
  /** Way kind per adjacency entry: 0 = path (footpaths, tracks), 1 = road. */
  kind: Uint8Array;
  /** Nodes in the largest connected component. */
  mainComponent: Uint8Array;
  grid: Map<string, number[]>;
  gridLat: number;
  gridLng: number;
}

function tileBounds(tile: TileId): [number, number, number, number] {
  const n = 2 ** tile.z;
  const lng = (x: number) => (x / n) * 360 - 180;
  const lat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return [lng(tile.x), lat(tile.y + 1), lng(tile.x + 1), lat(tile.y)];
}

/** Liang–Barsky clip of segment a→b to a box; null when outside. */
function clipSegment(
  a: Position,
  b: Position,
  [w, s, e, n]: [number, number, number, number],
): [Position, Position] | null {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  let t0 = 0;
  let t1 = 1;
  const edges: [number, number][] = [
    [-dx, a[0] - w],
    [dx, e - a[0]],
    [-dy, a[1] - s],
    [dy, n - a[1]],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
      if (t0 > t1) return null;
    }
  }
  return [
    [a[0] + dx * t0, a[1] + dy * t0],
    [a[0] + dx * t1, a[1] + dy * t1],
  ];
}

function walkableCost(props: Record<string, unknown>): number | null {
  const cls = typeof props.class === 'string' ? props.class : '';
  const cost = CLASS_COST[cls];
  if (cost === undefined) return null;
  if (typeof props.subclass === 'string' && EXCLUDED_SUBCLASSES.has(props.subclass)) return null;
  if (typeof props.access === 'string' && NO_ACCESS.has(props.access)) return null;
  if (props.foot === 'no' || props.indoor === 1) return null;
  if (props.brunnel === 'tunnel' && cls !== 'path') return null;
  return cost;
}

/** Builds a walking graph from the tiles' transportation layers. */
export function buildWalkGraph(tiles: readonly LoadedTile[]): WalkGraph {
  const ids = new Map<string, number>();
  const coords: number[] = [];
  const edges: number[] = []; // a, b pairs
  const costs: number[] = [];
  const kinds: number[] = [];

  const node = (p: Position): number => {
    const key = `${p[0].toFixed(6)},${p[1].toFixed(6)}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = coords.length / 2;
      ids.set(key, id);
      coords.push(p[0], p[1]);
    }
    return id;
  };

  for (const { tile, data } of tiles) {
    if (data.length === 0) continue;
    const bounds = tileBounds(tile);
    const { transportation = [] } = decodeTileLayers(data, tile, ['transportation']);
    for (const feature of transportation) {
      const props = (feature.properties ?? {}) as Record<string, unknown>;
      const cost = walkableCost(props);
      if (cost === null) continue;
      const kind = PATH_CLASSES.has(String(props.class)) ? KIND_PATH : KIND_ROAD;
      const g = feature.geometry;
      const lines =
        g.type === 'LineString'
          ? [g.coordinates]
          : g.type === 'MultiLineString'
            ? g.coordinates
            : [];
      for (const line of lines) {
        for (let i = 0; i + 1 < line.length; i++) {
          // Clip to the tile's own bounds so the buffer overlap isn't doubled.
          const clipped = clipSegment(line[i] as Position, line[i + 1] as Position, bounds);
          if (!clipped) continue;
          const a = node(clipped[0]);
          const b = node(clipped[1]);
          if (a === b) continue;
          edges.push(a, b);
          costs.push(cost);
          kinds.push(kind);
        }
      }
    }
  }

  // Join the clipped ends that meet at tile seams (and other near-touching
  // dead ends) within 2 m.
  const nodeCount0 = coords.length / 2;
  const degree = new Uint32Array(nodeCount0);
  for (const id of edges) degree[id]!++;
  const parent = Uint32Array.from({ length: nodeCount0 }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  const cellDeg = 2 / 111_195;
  const ends = new Map<string, number[]>();
  for (let i = 0; i < nodeCount0; i++) {
    if (degree[i] !== 1) continue;
    const cx = Math.floor(coords[i * 2]! / cellDeg);
    const cy = Math.floor(coords[i * 2 + 1]! / cellDeg);
    for (let gx = cx - 1; gx <= cx + 1; gx++) {
      for (let gy = cy - 1; gy <= cy + 1; gy++) {
        for (const j of ends.get(`${gx},${gy}`) ?? []) {
          const d = distanceMeters(
            [coords[i * 2]!, coords[i * 2 + 1]!],
            [coords[j * 2]!, coords[j * 2 + 1]!],
          );
          if (d <= 2) parent[find(i)] = find(j);
        }
      }
    }
    const key = `${cx},${cy}`;
    const list = ends.get(key);
    if (list) list.push(i);
    else ends.set(key, [i]);
  }

  // Re-number merged nodes and build CSR adjacency with metre costs.
  const remap = new Int32Array(nodeCount0).fill(-1);
  const finalCoords: number[] = [];
  for (let i = 0; i < nodeCount0; i++) {
    const root = find(i);
    if (remap[root] === -1) {
      remap[root] = finalCoords.length / 2;
      finalCoords.push(coords[root * 2]!, coords[root * 2 + 1]!);
    }
    remap[i] = remap[root]!;
  }
  const merged: [number, number, number, number][] = [];
  for (let e = 0; e < costs.length; e++) {
    const a = remap[edges[e * 2]!]!;
    const b = remap[edges[e * 2 + 1]!]!;
    if (a !== b) merged.push([a, b, costs[e]!, kinds[e]!]);
  }

  // Repair T-junctions: tile simplification drops junction vertices from the
  // through road, leaving the side street's end floating next to it. Join
  // each dead end to the nearest other segment within 3 m.
  const meanLat = finalCoords.length ? finalCoords[1]! : 51.5;
  const kx = 111_195 * Math.cos((meanLat * Math.PI) / 180);
  const ky = 111_195;
  const X = (i: number) => finalCoords[i * 2]! * kx;
  const Y = (i: number) => finalCoords[i * 2 + 1]! * ky;
  const mergedDegree = new Uint32Array(finalCoords.length / 2);
  for (const [a, b] of merged) {
    mergedDegree[a]!++;
    mergedDegree[b]!++;
  }
  const CELL = 10;
  const segGrid = new Map<string, number[]>();
  merged.forEach(([a, b], s) => {
    for (
      let gx = Math.floor(Math.min(X(a), X(b)) / CELL);
      gx <= Math.floor(Math.max(X(a), X(b)) / CELL);
      gx++
    ) {
      for (
        let gy = Math.floor(Math.min(Y(a), Y(b)) / CELL);
        gy <= Math.floor(Math.max(Y(a), Y(b)) / CELL);
        gy++
      ) {
        const key = `${gx},${gy}`;
        const list = segGrid.get(key);
        if (list) list.push(s);
        else segGrid.set(key, [s]);
      }
    }
  });
  const splits = new Map<number, { t: number; node: number }[]>();
  const connectors: [number, number, number, number][] = [];
  for (let d = 0; d < mergedDegree.length; d++) {
    if (mergedDegree[d] !== 1) continue;
    const px = X(d);
    const py = Y(d);
    let best: { s: number; t: number; dist: number } | null = null;
    const seen = new Set<number>();
    for (let gx = Math.floor(px / CELL) - 1; gx <= Math.floor(px / CELL) + 1; gx++) {
      for (let gy = Math.floor(py / CELL) - 1; gy <= Math.floor(py / CELL) + 1; gy++) {
        for (const s of segGrid.get(`${gx},${gy}`) ?? []) {
          if (seen.has(s)) continue;
          seen.add(s);
          const [a, b] = merged[s]!;
          if (a === d || b === d) continue;
          const dx = X(b) - X(a);
          const dy = Y(b) - Y(a);
          const len2 = dx * dx + dy * dy;
          const t = len2
            ? Math.max(0, Math.min(1, ((px - X(a)) * dx + (py - Y(a)) * dy) / len2))
            : 0;
          const dist = Math.hypot(X(a) + dx * t - px, Y(a) + dy * t - py);
          if (dist <= 3 && (!best || dist < best.dist)) best = { s, t, dist };
        }
      }
    }
    if (!best) continue;
    const [a, b, segCost, segKind] = merged[best.s]!;
    const segLen = Math.hypot(X(b) - X(a), Y(b) - Y(a));
    if (best.t * segLen < 0.5) connectors.push([d, a, segCost, segKind]);
    else if ((1 - best.t) * segLen < 0.5) connectors.push([d, b, segCost, segKind]);
    else {
      const p = finalCoords.length / 2;
      finalCoords.push(
        finalCoords[a * 2]! + (finalCoords[b * 2]! - finalCoords[a * 2]!) * best.t,
        finalCoords[a * 2 + 1]! + (finalCoords[b * 2 + 1]! - finalCoords[a * 2 + 1]!) * best.t,
      );
      const list = splits.get(best.s);
      if (list) list.push({ t: best.t, node: p });
      else splits.set(best.s, [{ t: best.t, node: p }]);
      connectors.push([d, p, segCost, segKind]);
    }
  }
  const finalEdges: [number, number, number, number][] = [...connectors];
  merged.forEach(([a, b, c, k], s) => {
    const list = splits.get(s);
    if (!list) {
      finalEdges.push([a, b, c, k]);
      return;
    }
    const chain = [a, ...list.sort((p, q) => p.t - q.t).map((p) => p.node), b];
    for (let i = 0; i + 1 < chain.length; i++) finalEdges.push([chain[i]!, chain[i + 1]!, c, k]);
  });

  const nodeCount = finalCoords.length / 2;
  const pos = (i: number): Position => [finalCoords[i * 2]!, finalCoords[i * 2 + 1]!];
  const counts = new Uint32Array(nodeCount + 1);
  const pairs: [number, number, number, number][] = [];
  for (const [a, b, c, k] of finalEdges) {
    if (a === b) continue;
    const w = Math.max(0.01, distanceMeters(pos(a), pos(b))) * c;
    pairs.push([a, b, w, k]);
    counts[a + 1]!++;
    counts[b + 1]!++;
  }
  for (let i = 0; i < nodeCount; i++) counts[i + 1]! += counts[i]!;
  const offsets = counts;
  const fill = offsets.slice(0, nodeCount);
  const adj = new Uint32Array(pairs.length * 2);
  const cost = new Float64Array(pairs.length * 2);
  const kind = new Uint8Array(pairs.length * 2);
  for (const [a, b, w, k] of pairs) {
    adj[fill[a]!] = b;
    kind[fill[a]!] = k;
    cost[fill[a]!++] = w;
    adj[fill[b]!] = a;
    kind[fill[b]!] = k;
    cost[fill[b]!++] = w;
  }

  // Largest connected component.
  const component = new Int32Array(nodeCount).fill(-1);
  let best = -1;
  let bestSize = 0;
  for (let start = 0, label = 0; start < nodeCount; start++) {
    if (component[start] !== -1) continue;
    const stack = [start];
    component[start] = label;
    let size = 0;
    while (stack.length) {
      const n = stack.pop()!;
      size++;
      for (let k = offsets[n]!; k < offsets[n + 1]!; k++) {
        const m = adj[k]!;
        if (component[m] === -1) {
          component[m] = label;
          stack.push(m);
        }
      }
    }
    if (size > bestSize) {
      bestSize = size;
      best = label;
    }
    label++;
  }
  const mainComponent = new Uint8Array(nodeCount);
  for (let i = 0; i < nodeCount; i++) mainComponent[i] = component[i] === best ? 1 : 0;

  // Grid for nearest-node lookups (~100 m cells).
  const gridLat = 100 / 111_195;
  const gridLng = gridLat / Math.cos((meanLat * Math.PI) / 180);
  const grid = new Map<string, number[]>();
  for (let i = 0; i < nodeCount; i++) {
    if (!mainComponent[i]) continue;
    const key = `${Math.floor(finalCoords[i * 2]! / gridLng)},${Math.floor(finalCoords[i * 2 + 1]! / gridLat)}`;
    const list = grid.get(key);
    if (list) list.push(i);
    else grid.set(key, [i]);
  }

  return {
    coords: Float64Array.from(finalCoords),
    nodeCount,
    offsets,
    adj,
    cost,
    kind,
    mainComponent,
    grid,
    gridLat,
    gridLng,
  };
}

function position(graph: WalkGraph, i: number): Position {
  return [graph.coords[i * 2]!, graph.coords[i * 2 + 1]!];
}

/** Nearest node in the main component, searching up to ~1 km out. */
export function nearestNode(graph: WalkGraph, p: Position): number | null {
  const cx = Math.floor(p[0] / graph.gridLng);
  const cy = Math.floor(p[1] / graph.gridLat);
  let best: number | null = null;
  let bestD = Infinity;
  for (let ring = 0; ring <= 10; ring++) {
    for (let gx = cx - ring; gx <= cx + ring; gx++) {
      for (let gy = cy - ring; gy <= cy + ring; gy++) {
        if (Math.max(Math.abs(gx - cx), Math.abs(gy - cy)) !== ring) continue;
        for (const i of graph.grid.get(`${gx},${gy}`) ?? []) {
          const d = distanceMeters(p, position(graph, i));
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        }
      }
    }
    // Anything in a further ring is at least ring × 100 m away.
    if (best !== null && bestD < ring * 100) break;
  }
  return best;
}

/** Shortest path (node ids) from a to b, or null. */
export function shortestPath(graph: WalkGraph, a: number, b: number): number[] | null {
  const dist = new Float64Array(graph.nodeCount).fill(Infinity);
  const prev = new Int32Array(graph.nodeCount).fill(-1);
  // Binary heap of [distance, node].
  const heapD: number[] = [];
  const heapN: number[] = [];
  const push = (d: number, n: number) => {
    let i = heapD.length;
    heapD.push(d);
    heapN.push(n);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapD[p]! <= d) break;
      heapD[i] = heapD[p]!;
      heapN[i] = heapN[p]!;
      i = p;
    }
    heapD[i] = d;
    heapN[i] = n;
  };
  const pop = (): [number, number] => {
    const top: [number, number] = [heapD[0]!, heapN[0]!];
    const lastD = heapD.pop()!;
    const lastN = heapN.pop()!;
    if (heapD.length > 0) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= heapD.length) break;
        const r = l + 1;
        const c = r < heapD.length && heapD[r]! < heapD[l]! ? r : l;
        if (heapD[c]! >= lastD) break;
        heapD[i] = heapD[c]!;
        heapN[i] = heapN[c]!;
        i = c;
      }
      heapD[i] = lastD;
      heapN[i] = lastN;
    }
    return top;
  };

  dist[a] = 0;
  push(0, a);
  while (heapD.length) {
    const [d, n] = pop();
    if (d > dist[n]!) continue;
    if (n === b) break;
    for (let k = graph.offsets[n]!; k < graph.offsets[n + 1]!; k++) {
      const m = graph.adj[k]!;
      const nd = d + graph.cost[k]!;
      if (nd < dist[m]!) {
        dist[m] = nd;
        prev[m] = n;
        push(nd, m);
      }
    }
  }
  if (!Number.isFinite(dist[b]!)) return null;
  const path: number[] = [];
  for (let n = b; n !== -1; n = prev[n]!) path.push(n);
  return path.reverse();
}

/** Deterministic PRNG (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function offset(p: Position, eastM: number, northM: number): Position {
  const dLat = northM / 111_195;
  const dLng = eastM / (111_195 * Math.cos((p[1] * Math.PI) / 180));
  return [p[0] + dLng, p[1] + dLat];
}

/**
 * One ORS-like round trip for a seed, or null if routing fails. If the first
 * try misses the target by more than 8% it rescales the circle once, so most
 * candidates land near the window and the scorer has a real choice to make.
 * (ORS's own hit rate is measured in the live run, not here.)
 */
export function syntheticLoop(
  graph: WalkGraph,
  start: LatLng,
  targetMeters: number,
  seed: number,
): LoopCandidate | null {
  const rand = rng(seed * 7919 + Math.round(targetMeters));
  const waypoints = 2 + Math.floor(rand() * 2); // 2 or 3, as ORS's `points` option
  const sides = waypoints + 1;
  const polygonFactor = 2 * sides * Math.sin(Math.PI / sides); // perimeter / radius
  let radius = (targetMeters / (polygonFactor * CIRCUITY)) * (0.85 + rand() * 0.3);
  const heading = rand() * 2 * Math.PI;

  const origin: Position = [start.lng, start.lat];
  const startNode = nearestNode(graph, origin);
  if (startNode === null) return null;
  let routed = routeRoundTrip(graph, origin, startNode, radius, heading, waypoints);
  if (routed && Math.abs(routed.distance - targetMeters) / targetMeters > 0.08) {
    radius *= targetMeters / routed.distance;
    routed = routeRoundTrip(graph, origin, startNode, radius, heading, waypoints) ?? routed;
  }
  if (!routed) return null;
  return {
    seed,
    distanceMeters: Math.round(routed.distance * 10) / 10,
    durationSeconds: Math.round(routed.distance / WALK_SPEED_MPS),
    coordinates: routed.coordinates,
    wayKinds: routed.wayKinds,
  };
}

/** Routes start → waypoints on a circle through the start → start. */
function routeRoundTrip(
  graph: WalkGraph,
  origin: Position,
  startNode: number,
  radius: number,
  heading: number,
  waypoints: number,
): { coordinates: Line; distance: number; wayKinds: [number, number, WayKind][] } | null {
  const sides = waypoints + 1;
  const centre = offset(origin, radius * Math.cos(heading), radius * Math.sin(heading));
  const stops = [startNode];
  for (let i = 1; i <= waypoints; i++) {
    const angle = heading + Math.PI + (i * 2 * Math.PI) / sides;
    const node = nearestNode(
      graph,
      offset(centre, radius * Math.cos(angle), radius * Math.sin(angle)),
    );
    if (node === null) return null;
    stops.push(node);
  }
  stops.push(startNode);

  const coordinates: Line = [];
  const wayKinds: [number, number, WayKind][] = [];
  let prevNode = -1;
  for (let i = 0; i + 1 < stops.length; i++) {
    const path = shortestPath(graph, stops[i]!, stops[i + 1]!);
    if (!path) return null;
    for (const n of path) {
      const p = position(graph, n);
      const last = coordinates[coordinates.length - 1];
      if (!last || last[0] !== p[0] || last[1] !== p[1]) {
        coordinates.push(p);
        if (prevNode >= 0) {
          // Way kinds like ORS's extra_info: [from, to, kind] over vertex indices.
          const kind = edgeKind(graph, prevNode, n);
          const to = coordinates.length - 1;
          const run = wayKinds[wayKinds.length - 1];
          if (run && run[2] === kind && run[1] === to - 1) run[1] = to;
          else wayKinds.push([to - 1, to, kind]);
        }
      }
      prevNode = n;
    }
  }
  if (coordinates.length < 4) return null;
  let distance = 0;
  for (let i = 0; i + 1 < coordinates.length; i++) {
    distance += distanceMeters(coordinates[i]!, coordinates[i + 1]!);
  }
  return { coordinates, distance, wayKinds };
}

/** The way kind of the cheapest edge from a to b. */
function edgeKind(graph: WalkGraph, a: number, b: number): WayKind {
  let best = Infinity;
  let kind: WayKind = 'other';
  for (let k = graph.offsets[a]!; k < graph.offsets[a + 1]!; k++) {
    if (graph.adj[k] !== b || graph.cost[k]! >= best) continue;
    best = graph.cost[k]!;
    kind = graph.kind[k] === KIND_PATH ? 'path' : 'road';
  }
  return kind;
}

/** `count` synthetic candidates with seeds 0..count-1 (failed seeds are skipped). */
export function syntheticCandidates(
  graph: WalkGraph,
  start: LatLng,
  targetMeters: number,
  count = 6,
): LoopCandidate[] {
  const out: LoopCandidate[] = [];
  for (let seed = 0; seed < count; seed++) {
    const loop = syntheticLoop(graph, start, targetMeters, seed);
    if (loop) out.push(loop);
  }
  return out;
}
