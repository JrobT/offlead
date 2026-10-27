import { describe, expect, it } from 'vitest';
import { DEFAULT_PACE, goalToDistance } from './goal';
import {
  calibratePace,
  kmhToMetresPerMinute,
  median,
  metresPerMinuteToKmh,
  type PaceWalk,
} from './pace';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 9, 1, 7);

/** A walk at `kmh` for `minutes` of moving time. */
function walkAt(kmh: number, minutes: number, daysAgo: number, stepsCounted?: number): PaceWalk {
  const w: PaceWalk = {
    startedAt: T0 - daysAgo * DAY,
    movingSec: minutes * 60,
    distanceM: (kmh * 1000 * minutes) / 60,
  };
  if (stepsCounted !== undefined) w.stepsCounted = stepsCounted;
  return w;
}

describe('calibratePace', () => {
  it("shifts the founder's 40-minute target from about 2.9 km to about 4.5 km", () => {
    // About 6.8 km/h, with a little day-to-day spread.
    const walks = [6.6, 6.9, 6.8, 7.0, 6.7, 6.8].map((kmh, i) => walkAt(kmh, 42, i));
    const pace = calibratePace(walks);
    expect(metresPerMinuteToKmh(pace.metresPerMinute)).toBeCloseTo(6.8, 1);
    const before = goalToDistance({ kind: 'time', minutes: 40 }).target;
    const after = goalToDistance({ kind: 'time', minutes: 40 }, pace).target;
    expect(before).toBe(2880);
    expect(after).toBeGreaterThan(4450);
    expect(after).toBeLessThan(4600);
    expect(pace.paceSamples).toBe(6);
  });

  it('uses only the 10 most recent walks, in any input order', () => {
    const old = Array.from({ length: 10 }, (_, i) => walkAt(4, 40, 30 + i));
    const recent = Array.from({ length: 10 }, (_, i) => walkAt(6, 40, i));
    const pace = calibratePace([...old, ...recent].reverse());
    expect(metresPerMinuteToKmh(pace.metresPerMinute)).toBeCloseTo(6, 5);
    expect(pace.paceSamples).toBe(10);
  });

  it('takes the median, so one odd walk does not move it', () => {
    const walks = [5, 5.2, 5.1, 25, 5.0].map((kmh, i) => walkAt(kmh, 40, i));
    expect(metresPerMinuteToKmh(calibratePace(walks).metresPerMinute)).toBeCloseTo(5.1, 5);
  });

  it('clamps to a sane range', () => {
    expect(calibratePace([walkAt(1, 60, 0)]).metresPerMinute).toBe(40);
    expect(calibratePace([walkAt(12, 60, 0)]).metresPerMinute).toBe(140);
  });

  it('ignores very short walks and falls back to the default pace', () => {
    const pace = calibratePace([
      walkAt(7, 3, 0),
      { startedAt: T0, movingSec: 600, distanceM: 200 },
    ]);
    expect(pace).toEqual({ ...DEFAULT_PACE, paceSamples: 0, strideSamples: 0 });
    expect(calibratePace([])).toEqual({ ...DEFAULT_PACE, paceSamples: 0, strideSamples: 0 });
    const manual = { metresPerMinute: 90, metresPerStep: 0.8 };
    expect(calibratePace([], { fallback: manual })).toMatchObject(manual);
  });

  it('honours minWalks', () => {
    const one = [walkAt(6.8, 40, 0)];
    expect(calibratePace(one, { minWalks: 3 }).metresPerMinute).toBe(DEFAULT_PACE.metresPerMinute);
    expect(calibratePace(one).metresPerMinute).toBeCloseTo(kmhToMetresPerMinute(6.8), 5);
  });

  it('derives metres per step from counted steps only', () => {
    // 4.5 km in 5,600 steps ≈ 0.80 m per step.
    const withSteps = [walkAt(6.8, 40, 0, 5600), walkAt(6.8, 40, 1, 5700), walkAt(6.8, 40, 2)];
    const pace = calibratePace(withSteps);
    expect(pace.metresPerStep).toBeCloseTo(4533 / 5650, 2);
    expect(pace.strideSamples).toBe(2);
    // No counted steps: keep the fallback stride.
    expect(calibratePace([walkAt(6.8, 40, 0)]).metresPerStep).toBe(DEFAULT_PACE.metresPerStep);
    // A step goal follows the stride.
    expect(goalToDistance({ kind: 'steps', steps: 5000 }, pace).target).toBeCloseTo(
      5000 * pace.metresPerStep,
      6,
    );
  });

  it('clamps an implausible stride', () => {
    expect(calibratePace([walkAt(6, 40, 0, 100)]).metresPerStep).toBe(1.1);
    expect(calibratePace([walkAt(6, 40, 0, 1_000_000)]).metresPerStep).toBe(0.4);
  });
});

describe('median and conversions', () => {
  it('works for odd, even and empty lists', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNaN();
  });

  it('converts km/h and metres per minute', () => {
    expect(kmhToMetresPerMinute(4.32)).toBeCloseTo(72, 6);
    expect(metresPerMinuteToKmh(72)).toBeCloseTo(4.32, 6);
  });
});
