import { describe, expect, it } from 'vitest';
import { LoopsRequestSchema } from './api';
import { GRID_LAT_DEG, GRID_LNG_DEG, cellCentre, cellKey, cellOf, targetBucket } from './grid';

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
