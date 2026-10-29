import { describe, expect, it } from 'vitest';
import type { Line, Position } from './geo';
import { distanceMeters } from './geometry';
import { lineM, m } from './test-helpers';
import { simplifyLine, wayHome } from './wayHome';

// A 1 km × 500 m rectangle (Clapham, London), starting at the origin and going east first:
// 3 km round. Its first vertex is the loop's start.
const loop: Line = lineM([0, 0], [1000, 0], [1000, 500], [0, 500], [0, 0]);
const START = m(0, 0);

const near = (a: Position, b: Position, within = 1) =>
  expect(distanceMeters(a, b)).toBeLessThanOrEqual(within);

describe('wayHome with a loop', () => {
  it('goes back the way they came when that is shorter', () => {
    const r = wayHome({ position: m(200, 0), start: START, loop });
    expect(r.source).toBe('loop');
    near(r.coordinates[0]!, m(200, 0));
    near(r.coordinates.at(-1)!, START);
    expect(r.distanceMeters).toBeCloseTo(200, -1);
    expect(r.straightLeg).toBe(false);
    expect(r.straightMeters).toBe(0);
  });

  it('carries on round the loop when that is shorter', () => {
    // 2.3 km round: 700 m to go forwards, via the north-west corner.
    const r = wayHome({ position: m(200, 500), start: START, loop });
    expect(r.distanceMeters).toBeCloseTo(700, -1);
    expect(r.coordinates.some((p) => distanceMeters(p, m(0, 500)) < 1)).toBe(true);
    expect(r.coordinates.some((p) => distanceMeters(p, m(1000, 0)) < 1)).toBe(false);
  });

  it('starts at the walker with a short connector to the loop, not flagged', () => {
    const r = wayHome({ position: m(200, -60), start: START, loop });
    near(r.coordinates[0]!, m(200, -60));
    near(r.coordinates[1]!, m(200, 0));
    expect(r.distanceMeters).toBeCloseTo(260, -1);
    expect(r.straightLeg).toBe(false);
  });

  it('far off the loop, the straight leg to it is flagged and measured', () => {
    const r = wayHome({ position: m(500, -300), start: START, loop });
    expect(r.straightLeg).toBe(true);
    expect(r.straightMeters).toBeCloseTo(300, -1);
    near(r.coordinates[1]!, m(500, 0));
    expect(r.distanceMeters).toBeCloseTo(800, -1);
  });

  it('hops straight from the loop to a nearby walk start', () => {
    const home = m(-80, -80);
    const r = wayHome({ position: m(200, 0), start: home, loop });
    near(r.coordinates.at(-2)!, START);
    near(r.coordinates.at(-1)!, home);
    expect(r.straightLeg).toBe(false);
    expect(r.distanceMeters).toBeCloseTo(200 + Math.hypot(80, 80), -1);
  });

  it('flags a long straight hop to the walk start when there is no track to follow', () => {
    const r = wayHome({ position: m(200, 0), start: m(0, -400), loop });
    expect(r.straightLeg).toBe(true);
    expect(r.straightMeters).toBeCloseTo(400, -1);
  });

  it('follows the walker’s own way from the walk start to the loop, reversed', () => {
    // They walked 400 m south-west round a corner to reach the loop's start, then along the loop.
    const home = m(-300, -300);
    const approach = lineM([-300, -300], [-300, 0], [-150, 0], [0, 0]);
    const along = lineM([100, 0], [200, 0], [300, 0]);
    const r = wayHome({
      position: m(300, -20),
      start: home,
      loop,
      track: [...approach, ...along],
    });
    expect(r.straightLeg).toBe(false);
    // Through the corner they came by, not across the houses.
    expect(r.coordinates.some((p) => distanceMeters(p, m(-300, 0)) < 1)).toBe(true);
    near(r.coordinates.at(-1)!, home);
    expect(r.distanceMeters).toBeCloseTo(20 + 300 + 600, -1);
  });

  it('closes a loop whose ends do not meet', () => {
    const open = lineM([0, 0], [1000, 0], [1000, 500], [0, 500]);
    // 2.3 km round on the closed loop: 700 m forwards, through the closing edge.
    const r = wayHome({ position: m(200, 500), start: START, loop: open });
    expect(r.distanceMeters).toBeCloseTo(700, -1);
  });

  it('accepts { lat, lng } points', () => {
    const [lng, lat] = m(200, 0);
    const [sLng, sLat] = START;
    const r = wayHome({ position: { lat, lng }, start: { lat: sLat, lng: sLng }, loop });
    expect(r.distanceMeters).toBeCloseTo(200, -1);
  });

  it('at the start already, still a line of two points', () => {
    const r = wayHome({ position: START, start: START, loop });
    expect(r.coordinates.length).toBeGreaterThanOrEqual(2);
    expect(r.distanceMeters).toBeLessThan(1);
  });

  it('has no repeated points', () => {
    const r = wayHome({ position: m(0, 250), start: START, loop });
    for (let i = 1; i < r.coordinates.length; i++) {
      expect(r.coordinates[i]).not.toEqual(r.coordinates[i - 1]);
    }
  });
});

describe('wayHome on a free walk', () => {
  // Out east 600 m along a wobbly street, then north 300 m.
  const track: Line = [
    ...Array.from({ length: 61 }, (_, i) => m(i * 10, i % 2 ? 2 : -2)),
    ...Array.from({ length: 30 }, (_, i) => m(600, (i + 1) * 10)),
  ];

  it('retraces the track, simplified, from the walker to the start', () => {
    const r = wayHome({ position: m(600, 305), start: START, track });
    expect(r.source).toBe('track');
    near(r.coordinates[0]!, m(600, 305));
    near(r.coordinates.at(-1)!, START, 3);
    // The wobble is gone; the corner is kept.
    expect(r.coordinates.length).toBeLessThanOrEqual(5);
    expect(r.coordinates.some((p) => distanceMeters(p, m(600, 0)) < 5)).toBe(true);
    expect(r.distanceMeters).toBeCloseTo(910, -1);
    expect(r.straightLeg).toBe(false);
  });

  it('without a track, a straight line, flagged when long', () => {
    const r = wayHome({ position: m(0, 400), start: START });
    expect(r.source).toBe('straight');
    expect(r.coordinates).toHaveLength(2);
    expect(r.straightLeg).toBe(true);
    expect(r.straightMeters).toBeCloseTo(400, -1);
    expect(wayHome({ position: m(0, 100), start: START }).straightLeg).toBe(false);
  });

  it('joins the track where it first passed the walker, not after the wander since', () => {
    // Out 600 m east, a 900 m wander round to the north and back down to 300 m east.
    const wander: Line = [
      ...track.slice(0, 61),
      ...Array.from({ length: 30 }, (_, i) => m(600, (i + 1) * 10)),
      ...Array.from({ length: 30 }, (_, i) => m(600 - (i + 1) * 10, 300)),
      ...Array.from({ length: 29 }, (_, i) => m(300, 300 - (i + 1) * 10)),
    ];
    const r = wayHome({ position: m(300, 10), start: START, track: wander });
    expect(r.source).toBe('track');
    near(r.coordinates[0]!, m(300, 10));
    near(r.coordinates.at(-1)!, START, 3);
    // About 310 m home, not the 1.5 km back round the wander.
    expect(r.distanceMeters).toBeLessThan(360);
    expect(r.coordinates.some((p) => distanceMeters(p, m(600, 300)) < 50)).toBe(false);
  });

  it('a loop too short to follow falls back to the track', () => {
    const r = wayHome({ position: m(600, 300), start: START, loop: [m(0, 0)], track });
    expect(r.source).toBe('track');
  });
});

describe('duration', () => {
  it('uses the default pace of 72 m a minute', () => {
    const r = wayHome({ position: m(720, 0), start: START, loop });
    // 720 m back the short way: 10 minutes.
    expect(r.durationSeconds).toBeCloseTo(600, -1);
  });

  it('uses the walker’s own pace when given', () => {
    const r = wayHome({ position: m(720, 0), start: START, loop }, { metresPerMinute: 120 });
    expect(r.durationSeconds).toBeCloseTo(360, -1);
  });
});

describe('simplifyLine', () => {
  it('keeps the ends and the corner, drops the near-straight points', () => {
    const out = simplifyLine(lineM([0, 0], [50, 3], [100, 0], [100, 50], [100, 100]), 10);
    expect(out).toEqual(lineM([0, 0], [100, 0], [100, 100]));
  });

  it('leaves short lines alone', () => {
    const two = lineM([0, 0], [1, 1]);
    expect(simplifyLine(two, 10)).toEqual(two);
  });

  it('handles a long track without recursion', () => {
    const long = Array.from({ length: 50_000 }, (_, i) => m(i / 10, 50 * Math.sin(i / 2000)));
    expect(simplifyLine(long, 5).length).toBeGreaterThan(2);
  });
});
