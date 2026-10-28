import { describe, expect, it } from 'vitest';
import { OVERSAMPLE_FACTOR, OVERSAMPLE_UP_TO_METERS, poolSize } from '../src/select';

describe('poolSize', () => {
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

  it('keeps a full pool inside the free plan’s 50 subrequests (3 per loop, plus about 5 for D1)', () => {
    // A cache read, a GraphHopper call and a cache write per loop. `count` is at most 8.
    expect(3 * poolSize(8, 1_000) + 5).toBeLessThanOrEqual(50);
  });
});
