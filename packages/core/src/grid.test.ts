import { describe, expect, it } from 'vitest';
import { GRID_LAT_DEG, GRID_LNG_DEG, cellCentre, cellKey, cellOf } from './grid';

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
