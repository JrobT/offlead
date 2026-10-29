import { lineLengthMeters, type LatLng, type Line, type LoopCandidate } from '@offlead/core';
import { describe, expect, it } from 'vitest';
import { STARTS_AWAY_M, startNearest } from './startNearest';

// Positions in metres from a London origin (Clapham Common; never a personal location).
const ORIGIN: [number, number] = [-0.1475, 51.4588];
const KY = 6_371_008.8 * (Math.PI / 180);
const KX = KY * Math.cos((ORIGIN[1] * Math.PI) / 180);
const m = (x: number, y: number): [number, number] => [ORIGIN[0] + x / KX, ORIGIN[1] + y / KY];
const at = (x: number, y: number): LatLng => {
  const [lng, lat] = m(x, y);
  return { lng, lat };
};
/** Back to metres, rounded to 0.1 m. */
const xy = ([lng, lat]: readonly number[]) => [
  Math.round((lng! - ORIGIN[0]) * KX * 10) / 10,
  Math.round((lat! - ORIGIN[1]) * KY * 10) / 10,
];

/** A 400 m square from (0, 0), anticlockwise: path, road, path, other. */
const SQUARE: LoopCandidate = {
  seed: 7,
  distanceMeters: 1600,
  durationSeconds: 1200,
  coordinates: [m(0, 0), m(400, 0), m(400, 400), m(0, 400), m(0, 0)],
  wayKinds: [
    [0, 1, 'path'],
    [1, 2, 'road'],
    [2, 3, 'path'],
    [3, 4, 'other'],
  ],
};

describe('startNearest', () => {
  it('leaves a loop that already starts nearest the walker as it is', () => {
    const out = startNearest(SQUARE, at(-30, -40));
    expect(out.candidate).toBe(SQUARE);
    expect(out.awayM).toBeCloseTo(50, 0);
  });

  it('starts at the nearest vertex, keeping the loop closed and its way kinds with their stretches', () => {
    const out = startNearest(SQUARE, at(450, 420));
    expect(out.candidate.coordinates.map(xy)).toEqual([
      [400, 400],
      [0, 400],
      [0, 0],
      [400, 0],
      [400, 400],
    ]);
    expect(out.candidate.wayKinds).toEqual([
      [0, 1, 'path'],
      [1, 2, 'other'],
      [2, 3, 'path'],
      [3, 4, 'road'],
    ]);
    expect(out.awayM).toBeCloseTo(Math.hypot(50, 20), 0);
  });

  it('adds a point on the nearest segment when no vertex is there, splitting its way kind', () => {
    const walker = at(220, 650);
    const out = startNearest(SQUARE, walker);
    const coords = out.candidate.coordinates;
    expect(coords.map(xy)).toEqual([
      [220, 400],
      [0, 400],
      [0, 0],
      [400, 0],
      [400, 400],
      [220, 400],
    ]);
    // Segment 2 (path, 400,400 → 0,400) is split: its second half first, its first half last.
    expect(out.candidate.wayKinds).toEqual([
      [0, 1, 'path'],
      [1, 2, 'other'],
      [2, 3, 'path'],
      [3, 4, 'road'],
      [4, 5, 'path'],
    ]);
    expect(out.awayM).toBeCloseTo(250, 0);
    // The loop is the same: same length, same seed, distance and duration.
    expect(lineLengthMeters(coords as Line)).toBeCloseTo(lineLengthMeters(SQUARE.coordinates), 3);
    expect(out.candidate).toMatchObject({ seed: 7, distanceMeters: 1600, durationSeconds: 1200 });
    // The original is untouched.
    expect(SQUARE.coordinates).toHaveLength(5);
  });

  it('merges way kinds that meet where the loop used to start', () => {
    const loop: LoopCandidate = {
      ...SQUARE,
      wayKinds: [
        [0, 1, 'path'],
        [1, 3, 'road'],
        [3, 4, 'path'],
      ],
    };
    const out = startNearest(loop, at(450, 420));
    // From (400,400): road, path, path, road.
    expect(out.candidate.wayKinds).toEqual([
      [0, 1, 'road'],
      [1, 3, 'path'],
      [3, 4, 'road'],
    ]);
  });

  it('works without way kinds and on a loop whose ends only nearly meet', () => {
    const open: LoopCandidate = {
      seed: 1,
      distanceMeters: 1600,
      durationSeconds: 1200,
      coordinates: [m(0, 0), m(400, 0), m(400, 400), m(0, 400), m(0, 1)],
    };
    const out = startNearest(open, at(450, 0));
    const coords = out.candidate.coordinates.map(xy);
    expect(coords[0]).toEqual([400, 0]);
    expect(coords[coords.length - 1]).toEqual([400, 0]);
    // Every vertex is still on it, the near-gap closed by one short segment.
    expect(coords).toHaveLength(6);
    expect(out.candidate.wayKinds).toBeUndefined();
  });

  it('says how far beyond which the card mentions it', () => {
    expect(STARTS_AWAY_M).toBe(150);
  });
});
