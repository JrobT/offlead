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
    dog: { pins: [], green: [park], rules: [] },
  };
}

describe('rankLoops hides mostly-road loops (decision 57)', () => {
  it('drops a loop that is over 50% road when three loops under it are there', () => {
    const { loops, scored } = rankLoops(
      input([
        candidate(1, 0, 0.8),
        candidate(2, 120, 0.3),
        candidate(3, 240, null),
        candidate(4, 180, 0.2),
      ]),
    );
    const road = (seed: number) => scored.find((s) => s.candidate.seed === seed)!.metrics.roadShare;
    expect(road(1)).toBeGreaterThan(0.5);
    expect(road(2)).toBeLessThan(0.5);
    expect(loops.map((l) => l.seed).sort()).toEqual([2, 3, 4]);
  });

  it('lets a mostly-street loop fill the last gap, after the others (decision 86)', () => {
    const ranked = rankLoops(
      input([candidate(1, 0, 0.8), candidate(2, 120, 0.3), candidate(3, 240, null)]),
    );
    expect(ranked.loops.map((l) => l.seed)[2]).toBe(1);
    expect(ranked.usualLoops).toBe(2);
  });
});

describe('rankLoops where the usual bars leave gaps (decision 70)', () => {
  it('fills a gap with a loop 50 to 60% on roads, after the others, and never above 60%', () => {
    const ranked = rankLoops(
      input([
        candidate(1, 0, 0.55),
        candidate(2, 120, 0.3),
        candidate(3, 240, null),
        candidate(4, 60, 0.8),
      ]),
    );
    const road = (seed: number) =>
      ranked.scored.find((s) => s.candidate.seed === seed)!.metrics.roadShare!;
    expect(road(1)).toBeGreaterThan(0.5);
    expect(road(1)).toBeLessThanOrEqual(0.6);
    expect(road(4)).toBeGreaterThan(0.6);
    // The 55% one comes last whatever its score, and only it misses the usual bars.
    expect(ranked.loops.map((l) => l.seed)[2]).toBe(1);
    expect(ranked.loops.map((l) => l.seed).sort()).toEqual([1, 2, 3]);
    expect(ranked.usualLoops).toBe(2);
  });

  it('lowers the green bar to the green round the start, never under 3%', () => {
    // One small park on the loop's way, and nothing else green: little green within 500 m.
    const loop = candidate(1, 0, null);
    const [lng, lat] = loop.coordinates[60]!;
    const dx = 75 / KX;
    const dy = 75 / KY;
    const smallPark: DogGreenFeature = {
      ...park,
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [lng - dx, lat - dy],
            [lng + dx, lat - dy],
            [lng + dx, lat + dy],
            [lng - dx, lat + dy],
            [lng - dx, lat - dy],
          ],
        ],
      },
    };
    const ranked = rankLoops({
      ...input([loop]),
      dog: { pins: [], green: [smallPark], rules: [] },
    });
    const green = ranked.scored[0]!.metrics.greenShare;
    // Under the usual 15% (and the 10% of short walks), over the floor and the ground round it.
    expect(green).toBeGreaterThan(0.03);
    expect(green).toBeLessThan(0.1);
    expect(ranked.greenAround).toBeLessThan(green);
    expect(ranked.loops.map((l) => l.seed)).toEqual([1]);
    expect(ranked.usualLoops).toBe(0);

    // With no green at all, the 3% floor still hides it.
    const bare = rankLoops({ ...input([loop]), dog: { pins: [], green: [], rules: [] } });
    expect(bare.greenAround).toBe(0);
    expect(bare.loops).toHaveLength(0);
  });
});
