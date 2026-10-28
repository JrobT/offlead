import {
  lineLengthMeters,
  type DogData,
  type DogGreenFeature,
  type GreenFeature,
  type LatLng,
  type Line,
  type LoopCandidate,
  type Pin,
} from '@offlead/core';
import { describe, expect, it } from 'vitest';
import { smoothLoop } from './fixtures';
import { rankLoops, type RankInput } from './rankLoops';

// A start in Clapham; loops 2.8 km round. Nothing here is anyone's walk.
const START: LatLng = { lat: 51.4606, lng: -0.1428 };
const KY = 111_195;
const KX = KY * Math.cos((START.lat * Math.PI) / 180);
const at = (x: number, y: number): [number, number] => [START.lng + x / KX, START.lat + y / KY];

function candidate(seed: number, turn: number): LoopCandidate {
  const coordinates = smoothLoop(START, 2800, [0.1, 0.05, 0.02], turn);
  const distanceMeters = lineLengthMeters(coordinates);
  return { seed, distanceMeters, durationSeconds: distanceMeters / 1.2, coordinates };
}

/** A big green polygon over the whole area (so every loop passes the quality bar). */
function park(parkId: string, kind = 'park'): DogGreenFeature {
  const ring = [
    at(-3000, -3000),
    at(3000, -3000),
    at(3000, 3000),
    at(-3000, 3000),
    at(-3000, -3000),
  ];
  return {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [ring] },
    properties: { parkId, kind, source: 'osm', tile: '14/0/0' },
  };
}

const pin = (id: string, type: Pin['type'], [lng, lat]: [number, number]): Pin => ({
  id,
  type,
  lat,
  lng,
});

function input(patch: Partial<RankInput> = {}): RankInput {
  return {
    candidates: [candidate(1, 0)],
    targetMeters: 2800,
    start: START,
    area: { green: [], roads: [], places: [], coverage: 1 },
    recentTracks: [],
    favouriteIds: [],
    shown: [],
    pace: { metresPerMinute: 72, metresPerStep: 0.75 },
    now: 0,
    ...patch,
  };
}

describe('rankLoops with dog data (T23)', () => {
  const line = candidate(1, 0).coordinates as Line;
  // Two pins on the loop, one 30 m off it (counts), one far away (doesn't).
  const onLoop = (i: number, offsetM = 0): [number, number] => {
    const p = line[Math.floor(line.length * i)] as [number, number];
    return [p[0] + offsetM / KX, p[1]];
  };
  const pins = [
    pin('osm:n1', 'water', onLoop(0.25)),
    pin('osm:n2', 'dog_bin', onLoop(0.5, 30)),
    pin('osm:n3', 'dog_pub', at(4000, 4000)),
  ];

  it('lists the pins within 50 m of the loop on it', () => {
    const { loops } = rankLoops(input({ dog: { pins, green: [park('osm:w1')] } }));
    expect(loops).toHaveLength(1);
    expect(loops[0]!.pins.map((p) => p.id).sort()).toEqual(['osm:n1', 'osm:n2']);
    expect(loops[0]!.pins[0]).toMatchObject({ type: expect.any(String), lat: expect.any(Number) });
  });

  it('leaves pins empty without dog data, and still ranks the loop', () => {
    const basemapGreen: GreenFeature = {
      ...park('x'),
      properties: { layer: 'landcover', class: 'grass', tile: '14/0/0' },
    };
    const ranked = rankLoops(
      input({ area: { green: [basemapGreen], roads: [], places: [], coverage: 1 } }),
    );
    expect(ranked.loops).toHaveLength(1);
    expect(ranked.loops[0]!.pins).toEqual([]);
  });

  it('counts pins in the score: a loop with more spots outranks one without', () => {
    const a = candidate(1, 0);
    const b = candidate(2, 180);
    const lineA = a.coordinates as Line;
    // Five dog spots along loop A only.
    const spots = [0.1, 0.3, 0.5, 0.7, 0.9].map((f, i) =>
      pin(`osm:n${10 + i}`, 'dog_bin', lineA[Math.floor(lineA.length * f)] as [number, number]),
    );
    const base = rankLoops(
      input({ candidates: [b, a], dog: { pins: [], green: [park('osm:w1')] } }),
    );
    const withSpots = rankLoops(
      input({ candidates: [b, a], dog: { pins: spots, green: [park('osm:w1')] } }),
    );
    const scoreOf = (r: ReturnType<typeof rankLoops>, seed: number) =>
      r.scored.find((s) => s.candidate.seed === seed)!.score.total;
    expect(scoreOf(withSpots, 1)).toBeGreaterThan(scoreOf(base, 1));
    expect(scoreOf(withSpots, 2)).toBeCloseTo(scoreOf(base, 2), 6);
    expect(withSpots.loops[0]!.seed).toBe(1);
  });

  it('adds the dog-data green (OS Greenspace) to the basemap green', () => {
    const none = rankLoops(input({ area: { green: [], roads: [], places: [], coverage: 1 } }));
    expect(none.scored[0]!.metrics.greenShare).toBe(0);
    const dog: DogData = { pins: [], green: [park('os:{GUID}', 'public_park_or_garden')] };
    const withOs = rankLoops(input({ dog }));
    expect(withOs.scored[0]!.metrics.greenShare).toBeGreaterThan(0.9);
    expect(withOs.loops).toHaveLength(1);
  });

  it('lifts the off-lead estimate when a dog park is mapped in the park', () => {
    // A 3.5 ha park round the start: small, so it scores little by size alone.
    const ring = [at(-50, -50), at(300, -50), at(300, 50), at(-50, 50), at(-50, -50)];
    const small: DogGreenFeature = {
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [ring] },
      properties: { parkId: 'osm:w7', kind: 'park', source: 'osm', tile: '14/0/0' },
    };
    const loop = lineWalk();
    const plain = rankLoops(input({ candidates: [loop], dog: { pins: [], green: [small] } }));
    const withDogPark = rankLoops(
      input({
        candidates: [loop],
        dog: { pins: [pin('osm:n9', 'dog_park', at(100, 0))], green: [small] },
      }),
    );
    const o = (r: ReturnType<typeof rankLoops>) => r.scored[0]!.metrics.offLead;
    expect(o(withDogPark)).toBeGreaterThan(o(plain));
  });
});

/** A 2.8 km candidate whose first stretch walks the long side of the small park. */
function lineWalk(): LoopCandidate {
  const coordinates: Line = [
    at(0, 0),
    at(250, 0),
    at(250, 60),
    at(0, 60),
    at(0, 800),
    at(700, 800),
    at(700, 0),
    at(0, 0),
  ];
  const distanceMeters = lineLengthMeters(coordinates);
  return { seed: 5, distanceMeters, durationSeconds: distanceMeters / 1.2, coordinates };
}
