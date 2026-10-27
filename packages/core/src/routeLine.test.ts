import { describe, expect, it } from 'vitest';
import { lineLengthMeters } from './geometry';
import { bearingDegrees, prepareRoute, toPosition } from './routeLine';
import { at, toXY } from './syntheticWalk';

const square = [at(0, 0), at(100, 0), at(100, 100), at(0, 100), at(0, 0)];

describe('PreparedRoute', () => {
  const route = prepareRoute(square);

  it('measures length like turf, within 0.1%', () => {
    expect(route.lengthM / lineLengthMeters(square)).toBeCloseTo(1, 3);
    expect(route.vertexCount).toBe(5);
  });

  it('finds the nearest point on the whole line or a window', () => {
    const p = at(50, -10);
    const hit = route.nearestTo(p)!;
    expect(hit.alongM).toBeCloseTo(50, 0);
    expect(hit.distanceM).toBeCloseTo(10, 0);
    // Restricted to the last side, the nearest is its end at the start corner.
    const late = route.nearestTo(p, 300, 400)!;
    expect(late.alongM).toBeCloseTo(400, 0);
    expect(route.nearestTo(p, 10, 5)).toBeUndefined();
  });

  it('prefers the pass nearer the hint when two are similar', () => {
    // A point between the first side (y=0) and the third side (y=100) but
    // slightly nearer the third.
    const x = route.x(at(50, 52)[0]);
    const y = route.y(at(50, 52)[1]);
    expect(route.nearest(x, y)!.alongM).toBeCloseTo(250, 0);
    expect(route.nearestToHint(x, y, 50, 0, 400, 0.1)!.alongM).toBeCloseTo(50, 0);
  });

  it('returns points and slices along the line', () => {
    const [px, py] = toXY(route.pointAt(150)!);
    expect(px).toBeCloseTo(100, 1);
    expect(py).toBeCloseTo(50, 1);
    expect(route.pointAt(-5)).toEqual(square[0]);
    expect(route.pointAt(1e6)).toEqual(square[4]);
    const part = route.slice(50, 250);
    expect(lineLengthMeters(part)).toBeCloseTo(200, 0);
    expect(part).toHaveLength(4);
    expect(route.slice(200, 100)).toEqual([]);
  });

  it('drops duplicate and invalid vertices', () => {
    const r = prepareRoute([at(0, 0), at(0, 0), [Number.NaN, 0], at(10, 0)]);
    expect(r.vertexCount).toBe(2);
    expect(r.lengthM).toBeCloseTo(10, 1);
    expect(prepareRoute([]).pointAt(0)).toBeUndefined();
  });

  it('computes bearings and accepts lat/lng objects', () => {
    expect(bearingDegrees(at(0, 0), at(0, 100))).toBeCloseTo(0, 3);
    expect(bearingDegrees(at(0, 0), at(100, 0))).toBeCloseTo(90, 1);
    expect(bearingDegrees(at(0, 0), at(0, -100))).toBeCloseTo(180, 3);
    expect(bearingDegrees(at(0, 0), at(-100, 0))).toBeCloseTo(270, 1);
    expect(toPosition({ lat: 51, lng: -0.1 })).toEqual([-0.1, 51]);
  });
});
