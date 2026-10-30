import { describe, expect, it } from 'vitest';
import { SEED_BLOCK, blockOf, fitGraphHopperSeeds } from '../src/cache';
import {
  D1_SUBREQUESTS,
  GRAPHHOPPER_POOL,
  GRAPHHOPPER_SUBREQUESTS,
  ORS_FALLBACK_MAX_CALLS,
  ORS_FALLBACK_SUBREQUESTS,
  OVERSAMPLE_FACTOR,
  OVERSAMPLE_UP_TO_METERS,
  SUBREQUEST_LIMIT,
  poolSize,
} from '../src/select';

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe('poolSize (an explicit count)', () => {
  it('generates (and returns) 1.5x the loops for targets up to 45 minutes, rounded up, and no more beyond', () => {
    expect(OVERSAMPLE_FACTOR).toBe(1.5);
    expect(OVERSAMPLE_UP_TO_METERS).toBe(3_240);
    expect(poolSize(8, 1_080)).toBe(12);
    expect(poolSize(8, 3_240)).toBe(12);
    expect(poolSize(8, 3_241)).toBe(8);
    expect(poolSize(8, 5_000)).toBe(8);
    expect(poolSize(1, 1_440)).toBe(2);
    expect(poolSize(3, 1_440)).toBe(5);
  });
});

describe('the GraphHopper pool and the free plan’s 50 subrequests', () => {
  it('keeps room for D1 and a full ORS fallback: 33 for GraphHopper', () => {
    expect(SUBREQUEST_LIMIT).toBe(50);
    expect(ORS_FALLBACK_MAX_CALLS).toBe(4);
    // A cache read, a call and a cache write per ORS seed.
    expect(ORS_FALLBACK_SUBREQUESTS).toBe(12);
    expect(D1_SUBREQUESTS).toBe(5);
    expect(GRAPHHOPPER_SUBREQUESTS).toBe(33);
  });

  it('a pool of 30 is one cache block: one read, 30 calls and one write fit', () => {
    expect(GRAPHHOPPER_POOL).toBe(30);
    expect(SEED_BLOCK).toBe(GRAPHHOPPER_POOL);
    expect(1 + GRAPHHOPPER_POOL + 1).toBeLessThanOrEqual(GRAPHHOPPER_SUBREQUESTS);
    expect(fitGraphHopperSeeds(range(0, 29))).toEqual(range(0, 29));
    expect(fitGraphHopperSeeds(range(30, 59))).toEqual(range(30, 59));
    expect(blockOf(29)).toBe(0);
    expect(blockOf(30)).toBe(1);
  });

  it('a pool across two blocks drops its last seeds to fit (2 reads, 2 writes, 29 calls)', () => {
    expect(fitGraphHopperSeeds(range(10, 39))).toEqual(range(10, 38));
    // Across three blocks (a scattered exclude list): fewer still.
    const scattered = [0, 31, 62, ...range(63, 89)];
    const fitted = fitGraphHopperSeeds(scattered);
    const blocks = new Set(fitted.map(blockOf)).size;
    expect(fitted.length + 2 * blocks).toBeLessThanOrEqual(GRAPHHOPPER_SUBREQUESTS);
    expect(fitted).toEqual(scattered.slice(0, fitted.length));
  });
});
