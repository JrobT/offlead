import { describe, expect, it } from 'vitest';
import { lineLengthMeters, trimCandidate, withinWindow, type LoopCandidate } from '@offlead/core';
import {
  OVERSAMPLE_FACTOR,
  OVERSAMPLE_UP_TO_METERS,
  poolSize,
  selectByLength,
} from '../src/select';

const M_LAT = 1 / 111_320;
const M_LNG = M_LAT / Math.cos((51.46 * Math.PI) / 180);

/** A point `east` and `north` metres from a London origin, as [lng, lat]. */
const at = (east: number, north: number): [number, number] => [
  -0.1385 + east * M_LNG,
  51.46 + north * M_LAT,
];

/** Points every `step` metres along straight legs through `corners`. */
function densify(corners: [number, number][], step = 20): [number, number][] {
  const out: [number, number][] = [corners[0]!];
  for (let i = 1; i < corners.length; i++) {
    const [x0, y0] = corners[i - 1]!;
    const [x1, y1] = corners[i]!;
    const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / step));
    for (let k = 1; k <= n; k++) out.push([x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n]);
  }
  return out.map(([x, y]) => at(x, y));
}

/** A square loop; `spur` metres of dead end (out and back along one path) hang off its east side. */
function loop(seed: number, side: number, spur = 0): LoopCandidate {
  const corners: [number, number][] = [
    [0, 0],
    [side, 0],
    [side, side / 2],
    ...(spur > 0
      ? ([
          [side + spur, side / 2],
          [side, side / 2],
        ] as [number, number][])
      : []),
    [side, side],
    [0, side],
    [0, 0],
  ];
  const coordinates = densify(corners);
  return {
    seed,
    distanceMeters: lineLengthMeters(coordinates),
    durationSeconds: 1000,
    coordinates,
  };
}

/** A loop of about `meters`: a square whose perimeter is that long. */
const loopOf = (seed: number, meters: number, spur = 0) => loop(seed, meters / 4, spur);

describe('poolSize', () => {
  it('generates 1.5x the loops for targets up to 45 minutes, rounded up, and no more beyond', () => {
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

describe('selectByLength', () => {
  it('returns everything, untouched, when there is nothing to drop', () => {
    const candidates = [loopOf(0, 1_000), loopOf(1, 3_000)];
    expect(selectByLength(candidates, 1_440, 8)).toEqual(candidates);
    expect(selectByLength(candidates, 1_440, 2)).toEqual(candidates);
  });

  it('keeps the loops inside +-10% first, then the nearest ones', () => {
    const target = 1_440;
    const candidates = [
      loopOf(0, 2_500), // far
      loopOf(1, 1_500), // in
      loopOf(2, 1_100), // out, 24% short
      loopOf(3, 1_700), // out, 18% long
      loopOf(4, 1_350), // in
      loopOf(5, 900), // far
    ];
    const kept = selectByLength(candidates, target, 4);
    expect(kept.map((c) => c.seed)).toEqual([1, 4, 3, 2]);
    const inside = kept.filter((c) => withinWindow(c.distanceMeters, target));
    expect(inside.map((c) => c.seed)).toEqual([1, 4]);
  });

  it('keeps the lowest seeds when more are inside the window than are wanted', () => {
    const candidates = [5, 4, 3, 2, 1, 0].map((seed) => loopOf(seed, 1_440 + seed * 10));
    expect(selectByLength(candidates, 1_440, 3).map((c) => c.seed)).toEqual([0, 1, 2]);
  });

  it('returns the candidates as the router sent them, not trimmed', () => {
    const candidates = [loopOf(0, 1_440, 150), loopOf(1, 3_000), loopOf(2, 3_000)];
    const kept = selectByLength(candidates, 1_440, 1);
    expect(kept[0]).toBe(candidates[0]);
  });

  it('judges the length after spur trimming, as the client will', () => {
    // A 1,440 m loop with a 150 m dead end (300 m out and back): 1,740 m raw, about 1,440 m trimmed.
    const spurred = loopOf(0, 1_440, 150);
    const plain = loopOf(1, 1_440);
    const trimmedLength = trimCandidate(spurred).candidate.distanceMeters;
    expect(trimmedLength).toBeLessThan(spurred.distanceMeters - 250);
    const target = 1_440;
    // Raw length is out of the window; trimmed length is not.
    expect(withinWindow(spurred.distanceMeters, target)).toBe(false);
    expect(withinWindow(trimmedLength, target)).toBe(true);
    const far = [loopOf(2, 2_600), loopOf(3, 2_700)];
    // Window members first even though the spurred loop's raw length looks wrong.
    expect(
      selectByLength([far[0]!, spurred, far[1]!, plain], target, 2).map((c) => c.seed),
    ).toEqual([0, 1]);
  });

  it('is deterministic and does not reorder or mutate its input', () => {
    const candidates = [loopOf(3, 1_450), loopOf(1, 2_600), loopOf(2, 1_430), loopOf(0, 900)];
    const copy = candidates.map((c) => c.seed);
    const a = selectByLength(candidates, 1_440, 2);
    const b = selectByLength(candidates, 1_440, 2);
    expect(a.map((c) => c.seed)).toEqual(b.map((c) => c.seed));
    expect(candidates.map((c) => c.seed)).toEqual(copy);
  });
});
