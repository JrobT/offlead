import seed0 from './fixtures/ors-loop-seed-0.json';
import seed1 from './fixtures/ors-loop-seed-1.json';
import seed2 from './fixtures/ors-loop-seed-2.json';
import seed3 from './fixtures/ors-loop-seed-3.json';
import seed4 from './fixtures/ors-loop-seed-4.json';
import seed5 from './fixtures/ors-loop-seed-5.json';
import seed6 from './fixtures/ors-loop-seed-6.json';
import seed7 from './fixtures/ors-loop-seed-7.json';
import seed8 from './fixtures/ors-loop-seed-8.json';
import seed9 from './fixtures/ors-loop-seed-9.json';
import seed10 from './fixtures/ors-loop-seed-10.json';
import seed11 from './fixtures/ors-loop-seed-11.json';
import seed12 from './fixtures/ors-loop-seed-12.json';
import seed13 from './fixtures/ors-loop-seed-13.json';
import empty from './fixtures/ors-empty-route.json';
import rateLimited from './fixtures/ors-429.json';

/** Recorded-style ORS GeoJSON responses, one per seed (London start, ~3 km loops). */
export const loopBySeed: Record<number, unknown> = {
  0: seed0,
  1: seed1,
  2: seed2,
  3: seed3,
  4: seed4,
  5: seed5,
  6: seed6,
  7: seed7,
  8: seed8,
  9: seed9,
  10: seed10,
  11: seed11,
  12: seed12,
  13: seed13,
};
export const emptyRoute: unknown = empty;
export const rateLimitedBody: unknown = rateLimited;
