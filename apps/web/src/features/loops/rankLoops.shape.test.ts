import {
  lineLengthMeters,
  type DogGreenFeature,
  type LatLng,
  type LoopCandidate,
} from '@offlead/core';
import { describe, expect, it } from 'vitest';
import { smoothLoop } from './fixtures';
import { rankLoops, type RankInput } from './rankLoops';

// Decision 57: loops more than 50% on roads are hidden, with no option passed.
// A start in Clapham; loops 2.8 km round. Nothing here is anyone's walk.
const START: LatLng = { lat: 51.4606, lng: -0.1428 };
const KY = 111_195;
const KX = KY * Math.cos((START.lat * Math.PI) / 180);
const at = (x: number, y: number): [number, number] => [START.lng + x / KX, START.lat + y / KY];

/** A candidate whose first `roadShare` of vertices are road and the rest path. */
function candidate(seed: number, turn: number, roadShare: number | null): LoopCandidate {
  const coordinates = smoothLoop(START, 2800, [0.1, 0.05, 0.02], turn);
  const distanceMeters = lineLengthMeters(coordinates);
  const c: LoopCandidate = {
    seed,
    distanceMeters,
    durationSeconds: distanceMeters / 1.2,
    coordinates,
  };
  if (roadShare !== null) {
    const segments = coordinates.length - 1;
    const split = Math.round(segments * roadShare);
    c.wayKinds = [
      [0, split, 'road'],
      [split, segments, 'path'],
    ];
  }
  return c;
}

/** A green polygon over the whole area, so every loop passes the green bar. */
const park: DogGreenFeature = {
  type: 'Feature',
  geometry: {
    type: 'Polygon',
    coordinates: [
      [at(-3000, -3000), at(3000, -3000), at(3000, 3000), at(-3000, 3000), at(-3000, -3000)],
    ],
  },
  properties: { parkId: 'osm:w1', kind: 'park', source: 'osm', tile: '14/0/0' },
};

function input(candidates: LoopCandidate[]): RankInput {
  return {
    candidates,
    targetMeters: 2800,
    start: START,
    area: { green: [], roads: [], places: [], coverage: 1 },
    recentTracks: [],
    favouriteIds: [],
    shown: [],
    pace: { metresPerMinute: 72, metresPerStep: 0.75 },
    now: 0,
    dog: { pins: [], green: [park] },
  };
}

describe('rankLoops hides mostly-road loops (decision 57)', () => {
  it('drops a loop that is over 50% road and keeps one under it', () => {
    const { loops, scored } = rankLoops(
      input([candidate(1, 0, 0.8), candidate(2, 120, 0.3), candidate(3, 240, null)]),
    );
    const road = (seed: number) => scored.find((s) => s.candidate.seed === seed)!.metrics.roadShare;
    expect(road(1)).toBeGreaterThan(0.5);
    expect(road(2)).toBeLessThan(0.5);
    expect(loops.map((l) => l.seed).sort()).toEqual([2, 3]);
  });
});
