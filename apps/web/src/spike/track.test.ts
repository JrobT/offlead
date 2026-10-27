import { SCHEMA_VERSION, type TrackPoint, type Walk } from '@offlead/core';
import { describe, expect, it } from 'vitest';
import { gapsOver, haversineM, maxGapMs, trackDistance, uuidv7, walkToGeoJSON } from './track';

// ~1.19 m per second at 4.3 km/h; 0.00001° of latitude is ~1.11 m.
function north(from: TrackPoint, metres: number, dtMs: number, accuracy = 5): TrackPoint {
  return { lat: from.lat + metres / 111_195, lng: from.lng, t: from.t + dtMs, accuracy };
}

const start: TrackPoint = { lat: 51.4595, lng: -0.1416, t: 1_000_000, accuracy: 5 };

describe('haversineM', () => {
  it('measures 1 km of latitude as ~1 km', () => {
    expect(haversineM(start, north(start, 1000, 0))).toBeCloseTo(1000, 0);
  });
});

describe('trackDistance', () => {
  it('counts a straight 600 m walk fully', () => {
    const track = [start];
    for (let i = 0; i < 120; i++) track.push(north(track.at(-1)!, 5, 1000));
    const { rawM, distanceM } = trackDistance(track);
    expect(rawM).toBeCloseTo(600, 0);
    expect(distanceM).toBeCloseTo(600, 0);
  });

  it('ignores jitter while standing still, but raw distance does not', () => {
    const track = [start];
    for (let i = 0; i < 60; i++) track.push(north(start, i % 2 ? 2 : -2, (i + 1) * 1000));
    const { rawM, distanceM } = trackDistance(track);
    expect(rawM).toBeGreaterThan(200);
    expect(distanceM).toBe(0);
  });

  it('leaves poor fixes out of the distance', () => {
    const track = [start, north(start, 300, 1000, 80), north(start, 10, 2000)];
    expect(trackDistance(track).distanceM).toBeCloseTo(10, 0);
  });
});

describe('gaps', () => {
  it('finds gaps over the threshold', () => {
    const track = [start, north(start, 1, 1000), north(start, 2, 41_000), north(start, 3, 42_000)];
    expect(maxGapMs(track)).toBe(40_000);
    expect(gapsOver(track, 30_000)).toEqual([
      { index: 2, fromT: start.t + 1000, toT: start.t + 41_000, ms: 40_000 },
    ]);
    expect(gapsOver(track, 40_000)).toEqual([]);
  });
});

describe('walkToGeoJSON', () => {
  it('writes [lng, lat] coordinates with times and accuracies', () => {
    const p2 = north(start, 10, 1000, 7);
    const walk: Walk = {
      id: uuidv7(1),
      startedAt: start.t,
      endedAt: p2.t,
      durationSec: 1,
      movingSec: 1,
      distanceM: 10,
      stepsEst: 14,
      goal: { kind: 'time', minutes: 40 },
      track: [start, p2],
      greenShare: 0,
      parksPassed: [],
      newParks: [],
      schemaVersion: SCHEMA_VERSION,
      syncState: 'local',
    };
    const feature = walkToGeoJSON(walk).features[0]!;
    expect(feature.geometry.coordinates[0]).toEqual([start.lng, start.lat]);
    expect(feature.properties.times).toEqual([start.t, p2.t]);
    expect(feature.properties.accuracy).toEqual([5, 7]);
    expect(feature.properties.pointCount).toBe(2);
  });
});

describe('uuidv7', () => {
  it('is a version-7 UUID that sorts by time', () => {
    const a = uuidv7(1_700_000_000_000);
    const b = uuidv7(1_700_000_000_001);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a < b).toBe(true);
  });
});
