// Router spike: one set of loop metrics for every router, so GraphHopper,
// BRouter and openrouteservice loops are judged the same way.
//
// Shape metrics are core's (packages/core/src/shape.ts), as the app scores
// loops: spurs are cut with `trimSpurs` first, then `loopShape` measures
// retrace and self-touches and `wayKindShares` the path and park-path shares
// on the trimmed loop. The spike adds two things core doesn't have: a
// roadside share (pavements count as road) and roundness.

import {
  greenShare,
  lineLengthMeters,
  loopShape,
  nearShare,
  remapWayKinds,
  trimSpurs,
  wayKindShares,
  type Line,
  type Position,
  type PreparedAreas,
  type WayKind,
} from '@offlead/core';

/** [fromIndex, toIndex, kind] over a loop's coordinates (as LoopCandidate.wayKinds). */
export type WayKinds = [number, number, WayKind][];

// ------------------------------------------------------------- way kinds

/**
 * openrouteservice extra_info `waytype`: 1 state road, 2 road, 3 street,
 * 4 path, 5 track, 6 cycleway, 7 footway (and pedestrian), 8 steps,
 * 9 ferry, 10 construction, 0 unknown.
 */
export function orsWayKind(waytype: number): WayKind {
  if (waytype >= 1 && waytype <= 3) return 'road';
  if (waytype >= 4 && waytype <= 8) return 'path';
  return 'other';
}

const PATH_CLASSES = new Set([
  'footway',
  'path',
  'bridleway',
  'track',
  'steps',
  'cycleway',
  'pedestrian',
]);
const ROAD_CLASSES = new Set([
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
  'residential',
  'living_street',
  'service',
  'road',
]);

/**
 * GraphHopper `road_class` path detail, or an OSM `highway` value (lower
 * case; `_link` roads count as their road). Mirrors the ORS grouping above:
 * cycleways and pedestrian areas are paths; pavements (footway=sidewalk) are
 * paths too, because ORS can't tell them apart.
 */
export function highwayKind(highway: string): WayKind {
  const h = highway.toLowerCase().replace(/_link$/, '');
  if (PATH_CLASSES.has(h)) return 'path';
  if (ROAD_CLASSES.has(h)) return 'road';
  return 'other';
}

/** BRouter `WayTags` message, e.g. "highway=footway surface=asphalt". */
export function brouterWayKind(wayTags: string): WayKind {
  const highway = /(?:^|\s)highway=(\S+)/.exec(wayTags)?.[1];
  if (highway) return highwayKind(highway);
  return 'other';
}

/** Merges adjacent runs of the same kind. */
export function mergeWayKinds(kinds: WayKinds): WayKinds {
  const out: WayKinds = [];
  for (const [from, to, kind] of kinds) {
    if (to <= from) continue;
    const last = out[out.length - 1];
    if (last && last[2] === kind && last[1] === from) last[1] = to;
    else out.push([from, to, kind]);
  }
  return out;
}

// ------------------------------------------------------- spike-only metrics

/** A pavement beside a road is still road walking. */
export const ROADSIDE_M = 10;

/**
 * Share of the loop within 10 m of a car road's centreline (residential and
 * up, from OSM), whatever the router calls the way. Separately mapped
 * pavements count as "path" in every router's way info (ORS can't tell them
 * apart at all), so this is the honest road share.
 */
export function roadsideShare(line: Line, roads: readonly Line[]): number {
  return nearShare(line, roads, { radiusMeters: ROADSIDE_M, stepMeters: 5 });
}

/**
 * How round the loop is: 4π · enclosed area ÷ length² (1 for a circle,
 * π/4 ≈ 0.785 for a square, about 0 for an out-and-back or a "ladder" of
 * parallel legs). The closing segment back to the first point is included.
 */
export function roundness(line: Line): number {
  if (line.length < 3) return 0;
  const k = 111_320 * Math.cos((line[0]![1] * Math.PI) / 180);
  let twice = 0;
  for (let i = 0; i < line.length; i++) {
    const a = line[i]!;
    const b = line[(i + 1) % line.length]!;
    twice += a[0] * k * b[1] * 111_320 - b[0] * k * a[1] * 111_320;
  }
  const len = lineLengthMeters([...line, line[0]!]);
  return len ? (4 * Math.PI * Math.abs(twice / 2)) / (len * len) : 0;
}

// --------------------------------------------------------- whole loop

export interface LoopMetrics {
  /** After spurs are cut (what the app would show). */
  distanceM: number;
  /** As the router sent it. */
  rawDistanceM: number;
  ratio: number;
  green: number;
  parkPath: number;
  path: number;
  /** Beside a car road (roadsideShare), or on one by the router's own way kinds. */
  road: number;
  /** On a way the router itself classes as road (core's wayKindShares). */
  onRoad: number;
  /** core loopShape: any-direction retrace, 120 m of stem allowed. */
  retraced: number;
  /** core loopShape: separate places the loop comes back onto itself. */
  touches: number;
  /** Dead-end spurs cut by core's trimSpurs (≤ 600 m in and out). */
  spurs: number;
  /** Length cut out with them (m). */
  spurM: number;
  /** The longest one cut, in and out (m). */
  maxSpurM: number;
  roundness: number;
}

export interface MeasuredLoop {
  metrics: LoopMetrics;
  /** The loop with its spurs cut out. */
  line: Line;
  /** Where each cut spur turned back, for the map. */
  spurTips: Position[];
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/** Cuts spurs as the app does, then measures the loop that would be shown. */
export function measureLoop(
  line: Line,
  kinds: WayKinds,
  target: number,
  areas: PreparedAreas,
  roads: readonly Line[],
  distanceM = lineLengthMeters(line),
): MeasuredLoop {
  const trimmed = trimSpurs(line);
  const shown = trimmed.line;
  const shownKinds = trimmed.spurs.length ? remapWayKinds(kinds, trimmed.sourceIndex) : kinds;
  const distance = Math.max(0, distanceM - trimmed.trimmedMeters);
  const shape = loopShape(shown);
  const ways = wayKindShares({ coordinates: shown, wayKinds: shownKinds }, areas);
  return {
    metrics: {
      distanceM: Math.round(distance),
      rawDistanceM: Math.round(distanceM),
      ratio: r2(distance / target),
      green: r2(greenShare(shown, areas)),
      parkPath: r2(ways?.parkPath ?? 0),
      path: r2(ways?.path ?? 0),
      road: r2(Math.max(ways?.road ?? 0, roadsideShare(shown, roads))),
      onRoad: r2(ways?.road ?? 0),
      retraced: r2(shape.retracedShare),
      touches: shape.selfTouches,
      spurs: trimmed.spurs.length,
      spurM: Math.round(trimmed.trimmedMeters),
      maxSpurM: Math.round(Math.max(0, ...trimmed.spurs.map((s) => s.lengthMeters))),
      roundness: r2(roundness(shown)),
    },
    line: shown,
    spurTips: trimmed.spurs.map((s) => s.tip),
  };
}

/**
 * The spike's bar, on the loop after spurs are cut: ±10% length, ≤ 15%
 * retraced, ≤ 2 self-touches. Spurs up to 600 m in and out are cut, so none
 * is left to show; longer dead ends count as retrace.
 */
export const PASS = { ratioTolerance: 0.1, maxRetraced: 0.15, maxTouches: 2 };

/** The proposed shape rule: loops less round than this are rejected. */
export const MIN_ROUNDNESS = 0.25;

export function passes(m: LoopMetrics, opts: { minRoundness?: number } = {}): boolean {
  return (
    Math.abs(m.ratio - 1) <= PASS.ratioTolerance + 1e-9 &&
    m.retraced <= PASS.maxRetraced &&
    m.touches <= PASS.maxTouches &&
    m.roundness >= (opts.minRoundness ?? 0)
  );
}

/** Rank passing loops: park paths, plus half the green share, minus roadside share. */
export function rank(m: LoopMetrics): number {
  return m.parkPath + 0.5 * m.green - m.road;
}
