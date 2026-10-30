import { describe, expect, it } from 'vitest';
import { LoopsRequestSchema } from './api';
import {
  GRID_LAT_DEG,
  GRID_LNG_DEG,
  LENGTH_SCALE,
  cellCentre,
  cellKey,
  cellOf,
  loopsLengthScale,
  targetBucket,
} from './grid';

describe('grid squares', () => {
  it('puts nearby points in the same square and gives its centre', () => {
    const a = cellOf({ lat: 51.50001, lng: -0.12001 });
    const b = cellOf({ lat: 51.50002, lng: -0.12002 });
    expect(a).toEqual(b);
    const centre = cellCentre(a);
    expect(cellOf(centre)).toEqual(a);
    expect(Math.abs(centre.lat - 51.50001)).toBeLessThanOrEqual(GRID_LAT_DEG / 2);
    expect(Math.abs(centre.lng - -0.12001)).toBeLessThanOrEqual(GRID_LNG_DEG / 2);
  });

  it('handles negative longitudes and keys', () => {
    const cell = cellOf({ lat: 55, lng: -3 });
    expect(cell.x).toBeLessThan(0);
    expect(cellKey(cell)).toBe(`${cell.x},${cell.y}`);
  });
});

describe('targetBucket', () => {
  it('is its own bucket, so the Worker plans the same bucket the app sent (decision 67)', () => {
    for (let t = 500; t <= 20_000; t += 7) {
      const b = targetBucket(t);
      expect(targetBucket(b), `${t} -> ${b}`).toBe(b);
    }
  });

  it('stays inside the request schema bounds (500 to 20,000 m, whole metres)', () => {
    const cell = cellOf({ lat: 51.5, lng: -0.12 });
    for (const t of [500, 510, 1440, 19_990, 20_000]) {
      const targetMeters = targetBucket(t);
      expect(LoopsRequestSchema.safeParse({ cell, targetMeters }).success, `${t}`).toBe(true);
    }
  });

  it('puts nearby targets in one bucket: 1,440 and 1,460 m both send 1,450 m', () => {
    expect(targetBucket(1440)).toBe(1450);
    expect(targetBucket(1460)).toBe(1450);
    expect(targetBucket(1512)).toBe(1500);
  });
});

describe('loopsLengthScale (decision 70)', () => {
  const at = (ratio: number, n = 12, scale = 1) =>
    Array.from({ length: n }, (_, i) => ({ ratio: ratio * scale + (i % 3) * 0.01 - 0.01, scale }));

  it('asks for nothing different when the loops are centred, or too few', () => {
    expect(loopsLengthScale(at(1))).toBe(1);
    expect(loopsLengthScale(at(1.07))).toBe(1);
    expect(loopsLengthScale(at(0.93))).toBe(1);
    expect(loopsLengthScale(at(1.5, 7))).toBe(1);
    expect(loopsLengthScale([])).toBe(1);
  });

  it('asks for 1 / median when they run long or short, in steps of 0.05', () => {
    // Ambleside, 40 minutes: 1.6 times the target.
    expect(loopsLengthScale(at(1.62))).toBe(0.6);
    expect(loopsLengthScale(at(1.45))).toBe(0.7);
    expect(loopsLengthScale(at(1.31))).toBe(0.75);
    // Brighton Pier, 20 minutes: 0.86.
    expect(loopsLengthScale(at(0.86))).toBe(1.15);
  });

  it('stays within 0.6 and 1.4', () => {
    expect(LENGTH_SCALE).toEqual({ min: 0.6, max: 1.4, step: 0.05 });
    expect(loopsLengthScale(at(3))).toBe(0.6);
    expect(loopsLengthScale(at(0.4))).toBe(1.4);
  });

  it('undoes the scale each loop was asked at', () => {
    // A top-up at 0.75 that still came back at 1.2: unscaled, 1.6, so 0.6 next.
    expect(loopsLengthScale(at(1.62, 12, 0.75))).toBe(0.6);
    // Mixed calls: half at 1, half at 0.8, all 1.25 unscaled.
    expect(loopsLengthScale([...at(1.25, 6), ...at(1.25, 6, 0.8)])).toBe(0.8);
  });

  it('ignores lengths that are not positive numbers', () => {
    expect(
      loopsLengthScale([...at(1.3, 4), { ratio: Number.NaN, scale: 1 }, { ratio: 0, scale: 1 }]),
    ).toBe(1);
  });
});
