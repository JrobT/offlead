import { lineLengthMeters, prepareAreas, trimSpurs, type Line, type Position } from '@offlead/core';
import type { Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import { brouterKinds } from './router-clients';
import {
  brouterWayKind,
  highwayKind,
  measureLoop,
  mergeWayKinds,
  orsWayKind,
  passes,
  roadsideShare,
  roundness,
  type WayKinds,
} from './router-metrics';
import { pickBest } from './router-select';

// Local metric frame around Clapham: x east, y north, in metres.
const LAT0 = 51.46;
const LNG0 = -0.15;
const KX = 111_320 * Math.cos((LAT0 * Math.PI) / 180);
const at = (x: number, y: number): Position => [LNG0 + x / KX, LAT0 + y / 111_320];
const path = (...xy: [number, number][]): Line => xy.map(([x, y]) => at(x, y));
const allPath = (line: Line): WayKinds => [[0, line.length - 1, 'path']];

// A 500 m square loop, anticlockwise from the origin.
const square = path([0, 0], [500, 0], [500, 500], [0, 500], [0, 0]);
// The same loop with a 100 m dead-end spur off the east side, walked in and out.
const squareWithSpur = path(
  [0, 0],
  [500, 0],
  [500, 250],
  [600, 250],
  [500, 250],
  [500, 500],
  [0, 500],
  [0, 0],
);
const circle = (r: number, n = 180): Line =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = (2 * Math.PI * i) / n;
    return at(r * Math.cos(a), r * Math.sin(a));
  });

describe('way kinds', () => {
  it('maps ORS waytypes', () => {
    expect([1, 2, 3].map(orsWayKind)).toEqual(['road', 'road', 'road']);
    expect([4, 5, 6, 7, 8].map(orsWayKind)).toEqual(['path', 'path', 'path', 'path', 'path']);
    expect([0, 9, 10].map(orsWayKind)).toEqual(['other', 'other', 'other']);
  });

  it('maps GraphHopper road classes and OSM highway tags the same way', () => {
    expect(highwayKind('FOOTWAY')).toBe('path');
    expect(highwayKind('bridleway')).toBe('path');
    expect(highwayKind('RESIDENTIAL')).toBe('road');
    expect(highwayKind('primary_link')).toBe('road');
    expect(highwayKind('OTHER')).toBe('other');
    expect(brouterWayKind('reversedirection=yes highway=track surface=gravel')).toBe('path');
    expect(brouterWayKind('highway=tertiary maxspeed=20')).toBe('road');
    expect(brouterWayKind('route=ferry')).toBe('other');
  });

  it('merges adjacent runs of one kind', () => {
    expect(
      mergeWayKinds([
        [0, 3, 'path'],
        [3, 5, 'path'],
        [5, 9, 'road'],
      ]),
    ).toEqual([
      [0, 5, 'path'],
      [5, 9, 'road'],
    ]);
  });

  it('places BRouter messages on the coordinates where each way ends', () => {
    const coords = [
      [-0.1, 51.5],
      [-0.099, 51.5],
      [-0.098, 51.5],
      [-0.097, 51.5],
    ];
    const messages = [
      ['Longitude', 'Latitude', 'WayTags'],
      ['-99000', '51500000', 'highway=footway'],
      ['-97000', '51500000', 'highway=residential'],
    ];
    expect(brouterKinds(coords, messages)).toEqual([
      [0, 1, 'path'],
      [1, 3, 'road'],
    ]);
  });
});

describe('roundness', () => {
  it('is about 1 for a circle', () => {
    expect(roundness(circle(300))).toBeCloseTo(1, 2);
  });

  it('is about π/4 for a square', () => {
    expect(roundness(square)).toBeCloseTo(Math.PI / 4, 2);
  });

  it('is about 0 for an out-and-back', () => {
    expect(roundness(path([0, 0], [1000, 0], [0, 0]))).toBeLessThan(0.001);
    // Up one path and back down a parallel one 20 m away: still a sliver.
    expect(roundness(path([0, 0], [1000, 0], [1000, 20], [0, 20], [0, 0]))).toBeLessThan(0.07);
  });

  it("doesn't depend on which way round the loop goes", () => {
    expect(roundness([...square].reverse())).toBeCloseTo(roundness(square), 6);
  });
});

describe('measureLoop (core spur trimming and loop shape)', () => {
  const park: Polygon = {
    type: 'Polygon',
    coordinates: [[at(-50, -50), at(250, -50), at(250, 550), at(-50, 550), at(-50, -50)]],
  };
  const areas = prepareAreas([park]);

  it('scores park paths, green, roads and the pass rule', () => {
    const kinds: WayKinds = [
      [0, 1, 'path'],
      [1, 3, 'road'],
      [3, 4, 'path'],
    ];
    const road = path([500, -20], [500, 520]);
    const { metrics: m } = measureLoop(square, kinds, 2000, areas, [road]);
    expect(Math.abs(m.distanceM - 2000)).toBeLessThan(5); // haversine vs the flat test frame
    expect(m.ratio).toBe(1);
    // The west side and half of each east-west side are inside the park.
    expect(m.green).toBeCloseTo(0.5, 1);
    expect(m.parkPath).toBeCloseTo(0.375, 1);
    expect(m.road).toBeCloseTo(0.5, 1);
    expect(m.onRoad).toBeCloseTo(0.5, 1);
    expect(m.retraced).toBe(0);
    expect(m.touches).toBe(0);
    expect(m.spurs).toBe(0);
    expect(m.roundness).toBeCloseTo(0.79, 2);
    expect(passes(m)).toBe(true);
    expect(passes({ ...m, ratio: 1.12 })).toBe(false);
    expect(passes({ ...m, touches: 3 })).toBe(false);
    expect(passes(m, { minRoundness: 0.8 })).toBe(false);
  });

  it('cuts a dead-end spur out before measuring, as the app does', () => {
    const raw = 2200;
    const {
      metrics: m,
      line,
      spurTips,
    } = measureLoop(squareWithSpur, allPath(squareWithSpur), 2000, areas, [], raw);
    expect(m.spurs).toBe(1);
    expect(m.spurM).toBeGreaterThan(180);
    expect(m.rawDistanceM).toBe(raw);
    expect(Math.abs(m.distanceM - 2000)).toBeLessThan(20);
    expect(m.retraced).toBeLessThan(0.02);
    expect(lineLengthMeters(line)).toBeLessThan(lineLengthMeters(squareWithSpur) - 150);
    expect(spurTips).toHaveLength(1);
  });

  it('counts a pavement beside a road as road, whatever the router says', () => {
    const pavement = path([0, 0], [500, 0]);
    const road = path([0, 6], [500, 6]);
    expect(roadsideShare(pavement, [road])).toBeCloseTo(1, 1);
    const { metrics: m } = measureLoop(pavement, allPath(pavement), 500, areas, [road]);
    expect(m.onRoad).toBe(0);
    expect(m.road).toBeCloseTo(1, 1);
  });
});

describe('pickBest', () => {
  const park: Polygon = {
    type: 'Polygon',
    coordinates: [[at(-50, -50), at(550, -50), at(550, 550), at(-50, 550), at(-50, -50)]],
  };
  const areas = prepareAreas([park]);
  const measured = (n: number, line: Line, target: number) => ({
    n,
    line,
    metrics: measureLoop(line, allPath(line), target, areas, []).metrics,
  });

  it('applies the roundness floor and the seed limit', () => {
    const results = [
      measured(0, square, 2000),
      measured(1, path([0, 0], [990, 0], [990, 10], [0, 10], [0, 0]), 2000),
      measured(9, path([0, 0], [400, 0], [600, 300], [300, 600], [0, 400], [0, 0]), 2000),
    ];
    expect(pickBest(results).sort()).toEqual([0, 1, 2]);
    expect(pickBest(results, { minRoundness: 0.25 }).sort()).toEqual([0, 2]);
    expect(pickBest(results, { minRoundness: 0.25, maxN: 8 })).toEqual([0]);
  });
});

// Proposal for core (not changed here): opposite-pavement tails. A loop goes
// 100 m down a street on one pavement and back on the other, 13 m away. Core's
// default 8 m spur radius keeps the tail; 14 m cuts it, and still leaves two
// genuinely different paths 20 m apart alone.
describe('opposite-pavement tails (proposed core spur radius)', () => {
  const tail = path(
    [0, 0],
    [500, 0],
    [500, 250],
    [600, 250],
    [600, 263],
    [500, 263],
    [500, 500],
    [0, 500],
    [0, 0],
  );
  const parallel = path(
    [0, 0],
    [500, 0],
    [500, 250],
    [700, 250],
    [700, 270],
    [500, 270],
    [500, 500],
    [0, 500],
    [0, 0],
  );

  it("core's 8 m default keeps the tail", () => {
    expect(trimSpurs(tail).spurs).toHaveLength(0);
  });

  it('a 14 m radius cuts it', () => {
    const t = trimSpurs(tail, { radiusMeters: 14 });
    expect(t.spurs).toHaveLength(1);
    expect(t.trimmedMeters).toBeGreaterThan(150); // ~200 m walked, net of the 13 m join
  });

  it('a 14 m radius leaves paths 20 m apart alone', () => {
    expect(trimSpurs(parallel, { radiusMeters: 14 }).spurs).toHaveLength(0);
  });
});
