import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { Feature, Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import { contextFromTile } from './areaContext';
import type { Line } from './geo';
import {
  awayFactor,
  DOG_PARK_SIZE_FACTOR,
  estimateOffLead,
  fullLength,
  OFF_LEAD_ESTIMATE_CONFIDENCE,
  OFF_LEAD_FULL_M,
  OFF_LEAD_FULL_SHARE,
  OffLeadEstimator,
  offLeadVerdict,
  sizeFactor,
} from './offLead';
import { lineM, m, rect } from './test-helpers';

// A 600 × 600 m park (36 ha) with a road along its south edge (y = -10).
const park = rect(0, 0, 600, 600);
const road = lineM([-200, -10], [800, -10]);
// 1.6 km round the middle of the park, 150 m or more from the road.
const middle = lineM([150, 150], [450, 150], [450, 450], [150, 450], [150, 150]);
// 1.2 km hugging the road, 5–15 m inside the park.
const edge = lineM([10, 5], [590, 5], [590, 15], [10, 15], [10, 5]);

describe('sizeFactor and awayFactor', () => {
  it('scales park size on a log scale from 1 ha to 20 ha', () => {
    expect(sizeFactor(5_000)).toBe(0);
    expect(sizeFactor(10_000)).toBe(0);
    expect(sizeFactor(Math.sqrt(10_000 * 200_000))).toBeCloseTo(0.5, 5);
    expect(sizeFactor(200_000)).toBe(1);
    expect(sizeFactor(800_000)).toBe(1);
  });

  it('scales distance from roads from 20 m to 80 m', () => {
    expect(awayFactor(0)).toBe(0);
    expect(awayFactor(20)).toBe(0);
    expect(awayFactor(50)).toBeCloseTo(0.5, 5);
    expect(awayFactor(80)).toBe(1);
    expect(awayFactor(Infinity)).toBe(1);
  });
});

describe('estimateOffLead', () => {
  const context = { green: [park], roads: [road] };

  it('rates a loop through the middle of a big park as likely', () => {
    const o = estimateOffLead(middle, context);
    expect(o.score).toBe(1);
    expect(o.source).toBe('estimate');
    expect(o.confidence).toBe(OFF_LEAD_ESTIMATE_CONFIDENCE);
    expect(offLeadVerdict(o)).toBe('likely');
  });

  it('rates the same park unlikely when the loop hugs the road', () => {
    const o = estimateOffLead(edge, context);
    expect(o.score).toBeLessThan(0.2);
    expect(offLeadVerdict(o)).toBe('unlikely');
  });

  it('rates a small square at 0, however far from roads', () => {
    const square = rect(0, 0, 80, 80); // 0.64 ha
    const loop = lineM([10, 10], [70, 10], [70, 70], [10, 70], [10, 10]);
    expect(estimateOffLead(loop, { green: [square], roads: [] }).score).toBe(0);
  });

  it('rates a street loop with no green at 0', () => {
    const streets = lineM([1000, 0], [1500, 0], [1500, 500], [1000, 500], [1000, 0]);
    expect(estimateOffLead(streets, context).score).toBe(0);
  });

  it('prefers the bigger park when a loop of equal length runs in each, far from roads', () => {
    const big = rect(0, 0, 600, 600);
    const small = rect(2000, 0, 2180, 180); // 3.2 ha
    const inBig = lineM([60, 60], [120, 60], [120, 120], [60, 120], [60, 60]);
    const inSmall = lineM([2060, 60], [2120, 60], [2120, 120], [2060, 120], [2060, 60]);
    const estimator = new OffLeadEstimator({ green: [big, small], roads: [] });
    expect(estimator.measure(inBig).suitableMeters).toBeGreaterThan(
      estimator.measure(inSmall).suitableMeters * 2,
    );
  });

  it('adds up pieces of one park split across tiles (same featureId)', () => {
    const piece = (x0: number, x1: number): Feature<Polygon> => ({
      type: 'Feature',
      geometry: rect(x0, 0, x1, 100),
      properties: { featureId: 42 },
    });
    // Two 1 ha halves: on their own each is too small; together 2 ha.
    const split = new OffLeadEstimator({ green: [piece(0, 100), piece(100, 200)], roads: [] });
    expect(split.measure(lineM([20, 50], [80, 50])).largestAreaM2).toBeCloseTo(20_000, -2);
    const apart = new OffLeadEstimator({
      green: [piece(0, 100), { ...piece(100, 200), properties: { featureId: 43 } }],
      roads: [],
    });
    expect(apart.measure(lineM([20, 50], [80, 50])).largestAreaM2).toBeCloseTo(10_000, -2);
  });

  it('lowers confidence with missing tiles or no road data, and says "unknown" below 0.15', () => {
    const partial = estimateOffLead(middle, { ...context, coverage: 0.5 });
    expect(partial.confidence).toBeCloseTo(OFF_LEAD_ESTIMATE_CONFIDENCE / 2, 5);
    const noRoads = estimateOffLead(middle, { green: [park], roads: [], coverage: 0.5 });
    expect(noRoads.confidence).toBeCloseTo(OFF_LEAD_ESTIMATE_CONFIDENCE / 4, 5);
    expect(offLeadVerdict(noRoads)).toBe('unknown');
  });

  it('ignores a hole in the park (a fenced pond)', () => {
    const withPond = rect(0, 0, 600, 600, [[100, 100, 500, 500]]);
    const o = new OffLeadEstimator({ green: [withPond], roads: [] }).measure(middle);
    expect(o.greenMeters).toBe(0);
  });
});

describe('dog park inside (T23)', () => {
  // A 2 ha park, far from any road: too small to count on its own (size 0.23),
  // so a 400 m walk round it scores 0.18 of a full 500 m.
  const smallPark = rect(0, 0, 200, 100);
  const walk = lineM([20, 20], [180, 20], [180, 80], [20, 80], [20, 20]);
  const inside = m(100, 50);
  const outside = m(1000, 1000);

  it('raises the estimate when a dog park is mapped inside the park', () => {
    const without = estimateOffLead(walk, { green: [smallPark], roads: [] });
    const withDogPark = estimateOffLead(walk, {
      green: [smallPark],
      roads: [],
      dogParks: [inside],
    });
    expect(without.score).toBeGreaterThan(0);
    expect(withDogPark.score).toBeGreaterThan(without.score * 2);
    // Small parks with a dog park rate as at least DOG_PARK_SIZE_FACTOR big.
    const e = new OffLeadEstimator({ green: [smallPark], roads: [], dogParks: [inside] });
    const measured = e.measure(walk);
    expect(measured.suitableMeters).toBeCloseTo(measured.greenMeters * DOG_PARK_SIZE_FACTOR, 0);
  });

  it('does nothing for a dog park somewhere else', () => {
    const without = estimateOffLead(walk, { green: [smallPark], roads: [] });
    const elsewhere = estimateOffLead(walk, {
      green: [smallPark],
      roads: [],
      dogParks: [outside],
    });
    expect(elsewhere).toEqual(without);
  });

  it('still keeps the road distance for the rest of the park', () => {
    const hugging = lineM([10, 5], [190, 5], [190, 15], [10, 15], [10, 5]);
    const roadAlong = lineM([-100, 0], [300, 0]);
    const o = estimateOffLead(hugging, {
      green: [smallPark],
      roads: [roadAlong],
      dogParks: [inside],
    });
    expect(o.score).toBeLessThan(0.1);
  });

  it('counts a dog park polygon in full, fenced off from the roads around it', () => {
    const dogPark = {
      type: 'Feature' as const,
      geometry: rect(0, 0, 200, 100),
      properties: { parkId: 'osm:w9', kind: 'dog_park' },
    };
    const roadRound = lineM([-10, -5], [210, -5]);
    const own = new OffLeadEstimator({ green: [dogPark], roads: [roadRound] });
    const m1 = own.measure(walk);
    expect(m1.dogParkMeters).toBeCloseTo(m1.greenMeters, 5);
    expect(m1.suitableMeters).toBeCloseTo(m1.greenMeters, 5);
    // The same ground as a plain small park, next to the same road, is far less.
    const plain = new OffLeadEstimator({ green: [smallPark], roads: [roadRound] }).measure(walk);
    expect(m1.suitableMeters).toBeGreaterThan(plain.suitableMeters * 3);
  });

  it('ties a park together across tiles by park id as well as feature id', () => {
    const piece = (x0: number, x1: number): Feature<Polygon> => ({
      type: 'Feature',
      geometry: rect(x0, 0, x1, 100),
      properties: { parkId: 'osm:w42' },
    });
    const split = new OffLeadEstimator({ green: [piece(0, 100), piece(100, 200)], roads: [] });
    expect(split.measure(lineM([20, 50], [80, 50])).largestAreaM2).toBeCloseTo(20_000, -2);
  });
});

describe('long loops do not all saturate at 1 (carried: "saturates for big parks")', () => {
  // A park of 100 ha with no road: every metre inside counts in full.
  const heath = rect(0, 0, 1000, 1000);
  const estimator = new OffLeadEstimator({ green: [heath], roads: [] });
  const long = (inside: number, outside: number) =>
    lineM([100, 500], [100 + inside, 500], [100 + inside + outside, 500]);

  it('keeps the 500 m full length for loops up to about 1.7 km', () => {
    expect(OFF_LEAD_FULL_M).toBe(500);
    expect(fullLength(1000)).toBe(500);
    expect(fullLength(OFF_LEAD_FULL_M / OFF_LEAD_FULL_SHARE)).toBeCloseTo(500, 5);
    expect(estimator.estimate(lineM([100, 500], [700, 500])).score).toBe(1);
  });

  it('needs a third of a longer loop to be suitable before it scores 1', () => {
    expect(fullLength(4000)).toBeCloseTo(1200, 5);
    // 4 km, of which 600 m is in the park: it used to read 1.0, as did 4 km all in it.
    const some = new OffLeadEstimator({ green: [rect(0, 0, 700, 1000)], roads: [] });
    const partial = lineM([100, 500], [700, 500], [3600, 500], [4100, 500]);
    expect(some.estimate(partial).score).toBeCloseTo(0.5, 1);
    const all = new OffLeadEstimator({ green: [rect(0, 0, 4200, 1000)], roads: [] });
    expect(all.estimate(partial).score).toBe(1);
    expect(estimator.estimate(long(500, 3500)).score).toBeLessThan(all.estimate(partial).score);
  });
});

describe('estimateOffLead on real London tiles', () => {
  const FIXTURES = new URL('../test-fixtures/', import.meta.url);
  const tile = { z: 14, x: 8185, y: 5451 };
  const data = gunzipSync(readFileSync(new URL('14-8185-5451.pbf.gz', FIXTURES)));
  const context = contextFromTile(data, tile);
  const loops = JSON.parse(readFileSync(new URL('loops.json', FIXTURES), 'utf8')) as {
    claphamCommon: { coordinates: Line };
  };

  const estimator = new OffLeadEstimator(context);

  it('rates a walk across the middle of Clapham Common as likely', () => {
    const across: Line = [
      [-0.152, 51.4588],
      [-0.144, 51.4588],
      [-0.152, 51.4588],
    ];
    const m = estimator.measure(across);
    // The Common is about 89 ha; this tile holds about 62 ha of it.
    expect(m.largestAreaM2).toBeGreaterThan(500_000);
    expect(offLeadVerdict(estimator.estimate(across))).toBe('likely');
  });

  it('rates the fixture loop, mostly streets in and out of the Common, as unlikely', () => {
    const m = estimator.measure(loops.claphamCommon.coordinates);
    expect(m.greenMeters).toBeGreaterThan(300);
    expect(m.greenMeters).toBeLessThan(500);
    expect(offLeadVerdict(estimator.estimate(loops.claphamCommon.coordinates))).toBe('unlikely');
  });

  it('rates the North Side road, beside the Common, lower than its middle', () => {
    const northSide: Line = [
      [-0.1585, 51.4628],
      [-0.1505, 51.4625],
      [-0.1585, 51.4628],
    ];
    expect(estimator.estimate(northSide).score).toBeLessThan(0.5);
  });
});
