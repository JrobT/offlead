import type { Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import { lineLengthMeters, prepareAreas } from './geometry';
import { DEFAULT_PACE } from './goal';
import { applyParksSeen, summariseWalk, type ParkArea } from './summary';
import { at, syntheticLoop, syntheticWalk } from './syntheticWalk';
import type { ParkSeen, TrackPoint } from './walk';

const T0 = Date.UTC(2026, 9, 27, 7, 0, 0);

function box(x0: number, y0: number, x1: number, y1: number): Polygon {
  return {
    type: 'Polygon',
    coordinates: [[at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1), at(x0, y0)]],
  };
}

/** East along y = 0 at 1.5 m/s for `seconds`, one fix a second. */
function eastTrack(seconds: number, startSec = 0, startX = 0): TrackPoint[] {
  return Array.from({ length: seconds + 1 }, (_, i) => {
    const [lng, lat] = at(startX + i * 1.5, 0);
    return { lat, lng, t: T0 + (startSec + i) * 1000, accuracy: 4 };
  });
}

const parks: ParkArea[] = [
  { id: 'park-d', area: box(800, -50, 900, 50) },
  { id: 'park-a', area: box(200, -50, 400, 50) },
  // The track only clips 10 m of this one.
  { id: 'park-b', area: { type: 'Feature', properties: {}, geometry: box(600, -50, 610, 50) } },
  { id: 'park-far', area: box(5000, 5000, 5100, 5100) },
  // A second polygon of park A (a MultiPolygon split in the data).
  { id: 'park-a', area: box(400, -50, 420, 50) },
];

describe('summariseWalk', () => {
  const track = eastTrack(667); // ~1,000 m

  it('measures time, distance, steps and green share', () => {
    const s = summariseWalk({
      track,
      pace: DEFAULT_PACE,
      greenAreas: parks.map((p) => p.area),
    });
    expect(s.startedAt).toBe(T0);
    expect(s.endedAt).toBe(T0 + 667_000);
    expect(s.durationSec).toBe(667);
    expect(s.movingSec).toBeCloseTo(667, -1);
    expect(s.distanceM).toBeCloseTo(1000, -1);
    expect(s.stepsEst).toBe(Math.round(s.distanceM / 0.7));
    // 220 m of park A, 10 m of park B, 100 m of park D: 330 m of ~1,000.
    expect(s.greenShare).toBeGreaterThan(0.31);
    expect(s.greenShare).toBeLessThan(0.35);
    expect(s.cleanTrack.length).toBeGreaterThan(100);
  });

  it('lists parks passed in the order reached, ignoring a 10 m clip', () => {
    const s = summariseWalk({ track, pace: DEFAULT_PACE, parks });
    expect(s.parksPassed).toEqual(['park-a', 'park-d']);
    expect(s.newParks).toEqual(['park-a', 'park-d']);
    const again = summariseWalk({ track, pace: DEFAULT_PACE, parks, seenParkIds: ['park-a'] });
    expect(again.newParks).toEqual(['park-d']);
    const anyTouch = summariseWalk({ track, pace: DEFAULT_PACE, parks, minParkLengthM: 0 });
    expect(anyTouch.parksPassed).toEqual(['park-a', 'park-b', 'park-d']);
  });

  it('accepts prepared green areas', () => {
    const a = summariseWalk({ track, pace: DEFAULT_PACE, greenAreas: parks.map((p) => p.area) });
    const b = summariseWalk({
      track,
      pace: DEFAULT_PACE,
      greenAreas: prepareAreas(parks.map((p) => p.area)),
    });
    expect(b.greenShare).toBeCloseTo(a.greenShare, 6);
  });

  it('takes pauses out of the duration and adds no distance across them', () => {
    // 300 s walking, paused 100 s (walker moves 150 m meanwhile), 300 s walking.
    const before = eastTrack(300);
    const after = eastTrack(300, 400, 600);
    const s = summariseWalk({
      track: [...before, ...after],
      pace: DEFAULT_PACE,
      pauses: [{ from: T0 + 300_500, to: T0 + 399_500 }],
    });
    expect(s.durationSec).toBeCloseTo(700 - 99, 0);
    expect(s.distanceM).toBeCloseTo(900, -1);
    expect(s.breaks).toHaveLength(1);
  });

  it('cleans a faulty GPS track (spikes and 59 km/h jumps) to within 2%', () => {
    const loop = syntheticLoop();
    const truth = lineLengthMeters(loop);
    const w = syntheticWalk(loop, { seed: 11 });
    const s = summariseWalk({
      track: w.fixes,
      pace: { metresPerMinute: 113, metresPerStep: 0.75 },
    });
    expect(Math.abs(s.distanceM / truth - 1)).toBeLessThan(0.02);
    expect(s.filterCounts.droppedAccuracy + s.filterCounts.droppedSpeed).toBeGreaterThan(0);
  });

  it('copes with an empty track', () => {
    const s = summariseWalk({ track: [], pace: DEFAULT_PACE, parks, greenAreas: [] });
    expect(s.distanceM).toBe(0);
    expect(s.durationSec).toBe(0);
    expect(s.stepsEst).toBe(0);
    expect(s.greenShare).toBe(0);
    expect(s.parksPassed).toEqual([]);
  });
});

describe('applyParksSeen', () => {
  it('reports each park as new exactly once across walks', () => {
    let seen: ParkSeen[] = [];
    const allNew: string[] = [];
    const walks = [['a', 'b'], ['b', 'c', 'c'], ['a'], ['d', 'a']];
    walks.forEach((passed, i) => {
      const { updated, newParks } = applyParksSeen(seen, passed, T0 + i * 86_400_000);
      allNew.push(...newParks);
      const byId = new Map(seen.map((p) => [p.parkId, p]));
      for (const u of updated) byId.set(u.parkId, u);
      seen = [...byId.values()];
    });
    expect(allNew).toEqual(['a', 'b', 'c', 'd']);
    const visits = Object.fromEntries(seen.map((p) => [p.parkId, p.visits]));
    expect(visits).toEqual({ a: 3, b: 2, c: 1, d: 1 });
    expect(seen.find((p) => p.parkId === 'c')!.firstSeenAt).toBe(T0 + 86_400_000);
  });
});
