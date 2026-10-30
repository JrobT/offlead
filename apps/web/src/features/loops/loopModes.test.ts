// T39: the loop options, the notes they put on a loop, and how they rank loops.
import {
  lineLengthMeters,
  type DogData,
  type DogGreenFeature,
  type LatLng,
  type Line,
  type LoopCandidate,
  type DogPin,
} from '@offlead/core';
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { smoothLoop } from './fixtures';
import { loopStrings } from './loopStrings';
import { waterLine } from './LoopCard';
import { LOOP_MODES_KEY, normalizeLoopModes, readLoopModes, useLoopModes } from './loopModes';
import { LIVESTOCK_NOTICE_M, waterBonus, waterStops, WATER_EVERY_M } from './loopNotes';
import { HOT_WEIGHTS, rankLoops, type RankInput } from './rankLoops';
import { loopsRequestBody, sessionKey } from './useLoops';

// A start on Clapham Common, a public place; nothing here is anyone's walk.
const START: LatLng = { lat: 51.4606, lng: -0.1428 };

function candidate(seed: number, patch: Partial<LoopCandidate> = {}): LoopCandidate {
  const coordinates = smoothLoop(START, 2800, [0.1, 0.05, 0.02], seed * 120);
  const distanceMeters = lineLengthMeters(coordinates);
  return { seed, distanceMeters, durationSeconds: distanceMeters / 1.2, coordinates, ...patch };
}

const water = (id: string, [lng, lat]: [number, number]): DogPin => ({
  id,
  type: 'water',
  lat,
  lng,
});

const KY = 111_195;
const KX = KY * Math.cos((START.lat * Math.PI) / 180);
const at = (x: number, y: number): [number, number] => [START.lng + x / KX, START.lat + y / KY];
/** A park over the whole area, so every loop clears the quality bar. */
const PARK: DogGreenFeature = {
  type: 'Feature',
  geometry: {
    type: 'Polygon',
    coordinates: [
      [at(-3000, -3000), at(3000, -3000), at(3000, 3000), at(-3000, 3000), at(-3000, -3000)],
    ],
  },
  properties: { parkId: 'osm:w1', kind: 'park', source: 'osm', tile: '14/0/0' },
};
const dogWith = (pins: DogPin[]): DogData => ({ pins, green: [PARK], rules: [] });

function input(patch: Partial<RankInput> = {}): RankInput {
  return {
    candidates: [candidate(1)],
    targetMeters: 2800,
    start: START,
    area: { green: [], roads: [], places: [], coverage: 1 },
    dog: dogWith([]),
    recentTracks: [],
    favouriteIds: [],
    shown: [],
    pace: { metresPerMinute: 72, metresPerStep: 0.75 },
    now: 0,
    ...patch,
  };
}

afterEach(() => localStorage.clear());

describe('loop options (T39)', () => {
  it('keeps each known option once, in a fixed order', () => {
    expect(normalizeLoopModes(['quiet', 'lit', 'quiet', 'unlit', 3])).toEqual(['lit', 'quiet']);
  });

  it('are remembered on the phone under an offlead. key ("Delete all data" removes those)', () => {
    expect(LOOP_MODES_KEY.startsWith('offlead.')).toBe(true);
    const { result } = renderHook(() => useLoopModes());
    expect(result.current[0]).toEqual([]);
    act(() => result.current[1](['hot', 'lit']));
    expect(result.current[0]).toEqual(['lit', 'hot']);
    expect(readLoopModes()).toEqual(['lit', 'hot']);
    act(() => result.current[1]([]));
    expect(localStorage.getItem(LOOP_MODES_KEY)).toBeNull();
  });

  it('read nothing from a broken stored value', () => {
    localStorage.setItem(LOOP_MODES_KEY, '{not json');
    expect(readLoopModes()).toEqual([]);
  });

  it('go to the Worker as flags only, beside the square and the bucket (decision 67)', () => {
    const body = loopsRequestBody(START, 2800, [], 'x', 1, ['lit', 'quiet']);
    expect(Object.keys(body).sort()).toEqual(['cell', 'modes', 'requestId', 'targetMeters']);
    expect(body.modes).toEqual(['lit', 'quiet']);
    // None: no field at all, as before.
    expect(loopsRequestBody(START, 2800, [], 'x')).not.toHaveProperty('modes');
    const text = JSON.stringify(body);
    for (const needle of ['51.46', '-0.14', 'lat', 'lng']) expect(text).not.toContain(needle);
  });

  it('keep their own seeds: another option set is another session', () => {
    expect(sessionKey(START, 2800, ['lit'])).not.toBe(sessionKey(START, 2800));
    expect(sessionKey(START, 2800, [])).toBe(sessionKey(START, 2800));
  });
});

describe('water stops on a hot day (T39)', () => {
  const line = candidate(1).coordinates as Line;
  const length = lineLengthMeters(line);
  const onLoop = (share: number) => line[Math.floor((line.length - 1) * share)] as [number, number];

  it('is the whole loop with no water, and the longest gap round the loop with some', () => {
    const none = waterStops(line, []);
    expect(none.stops).toBe(0);
    expect(none.gapM).toBeCloseTo(length, -1);
    const half = waterStops(line, [water('a', onLoop(0.25)), water('b', onLoop(0.75))]);
    expect(half.stops).toBe(2);
    expect(half.gapM).toBeGreaterThan(length * 0.45);
    expect(half.gapM).toBeLessThan(length * 0.55);
    // A bin is not water, and water 500 m off the loop is not on it.
    const [lng, lat] = onLoop(0.5);
    const off: DogPin = { id: 'c', type: 'water', lat: lat + 500 / 111_195, lng };
    expect(waterStops(line, [{ ...off, type: 'dog_bin' }, off]).stops).toBe(0);
  });

  it('lifts a loop with water about every 1.5 km, and less as the gap grows', () => {
    expect(waterBonus(WATER_EVERY_M)).toBeCloseTo(0.15);
    expect(waterBonus(WATER_EVERY_M * 1.5)).toBeCloseTo(0.075);
    expect(waterBonus(WATER_EVERY_M * 2)).toBe(0);
  });

  it('ranks the loop with water first, and says how far apart it is', () => {
    const dry = candidate(1);
    const wet = candidate(2);
    const wetLine = wet.coordinates as Line;
    const at = (s: number) => wetLine[Math.floor((wetLine.length - 1) * s)] as [number, number];
    const pins = [water('a', at(0.1)), water('b', at(0.45)), water('c', at(0.8))];
    const dog = dogWith(pins);
    const plain = rankLoops(input({ candidates: [dry, wet], dog }));
    const hot = rankLoops(input({ candidates: [dry, wet], dog, modes: ['hot'] }));
    expect(hot.loops[0]!.seed).toBe(2);
    expect(hot.loops[0]!.waterStops).toBe(3);
    expect(hot.loops[0]!.waterGapM).toBeLessThan(1_500);
    // Without the option, no water note at all.
    expect(plain.loops.every((l) => l.waterGapM === undefined)).toBe(true);
  });

  it('counts green for more on a hot day', () => {
    const plain = rankLoops(input());
    const hot = rankLoops(input({ modes: ['hot'] }));
    const part = (r: typeof plain) => r.scored[0]!.score.parts.green;
    expect(part(plain)).toBeGreaterThan(0);
    expect(part(hot)).toBeCloseTo(part(plain) * HOT_WEIGHTS.green);
    expect(HOT_WEIGHTS.green).toBe(1.5);
  });

  it('words the card line by the gap', () => {
    expect(waterLine({}, 'km')).toBeNull();
    expect(waterLine({ waterGapM: 2800, waterStops: 0 }, 'km')).toBe(loopStrings.waterNone);
    expect(waterLine({ waterGapM: 1200, waterStops: 3 }, 'km')).toBe(
      loopStrings.waterEvery('1.2 km'),
    );
    expect(waterLine({ waterGapM: 2400, waterStops: 1 }, 'km')).toBe(
      loopStrings.waterSparse('2.4 km'),
    );
  });
});

describe('livestock notice (T39)', () => {
  it('shows from 100 m of farmland or pasture, and is left off below', () => {
    const { loops } = rankLoops(
      input({
        candidates: [
          candidate(1, { livestockMeters: LIVESTOCK_NOTICE_M }),
          candidate(2, { livestockMeters: LIVESTOCK_NOTICE_M - 1 }),
        ],
      }),
    );
    expect(loops.find((l) => l.seed === 1)?.livestockM).toBe(LIVESTOCK_NOTICE_M);
    expect(loops.find((l) => l.seed === 2)).not.toHaveProperty('livestockM');
  });

  it('marks loops the backup router made without the options', () => {
    const { loops } = rankLoops(input({ candidates: [candidate(1, { modesIgnored: true })] }));
    expect(loops[0]?.modesIgnored).toBe(true);
  });

  it('is advice, worded as such', () => {
    expect(loopStrings.livestock).toMatch(/may be about/);
    expect(loopStrings.modes.paved).toBe('Paved where possible');
    expect(loopStrings.modes.quiet).toBe('Fewer likely meeting points');
    expect(Object.values(loopStrings.modes).join(' ')).not.toMatch(/mud-free|\bquiet\b/i);
  });
});
