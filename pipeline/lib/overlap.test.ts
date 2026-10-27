import { describe, expect, it } from 'vitest';
import type { Polygon } from 'geojson';
import { GridIndex, coveredFraction, type Bbox } from './overlap';

const square = (x: number, y: number, size: number): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [x, y],
      [x + size, y],
      [x + size, y + size],
      [x, y + size],
      [x, y],
    ],
  ],
});

function fraction(inner: Polygon, outer: Polygon, threshold = 0) {
  const idx = new GridIndex<null>();
  idx.add(null, inner);
  const i = idx.sites[0]!;
  const o = new GridIndex<null>();
  o.add(null, outer);
  return coveredFraction(inner, i.bbox, i.planar, outer, o.sites[0]!.bbox as Bbox, threshold);
}

describe('coveredFraction', () => {
  it('is 1 when the OS site sits inside the OSM park', () => {
    expect(fraction(square(0, 51, 0.001), square(-0.01, 50.99, 0.1))).toBeCloseTo(1, 3);
  });

  it('is about 0.5 for half an overlap', () => {
    expect(fraction(square(0, 51, 0.002), square(0.001, 50.99, 0.1))).toBeCloseTo(0.5, 2);
  });

  it('is 0 for disjoint polygons', () => {
    expect(fraction(square(0, 51, 0.001), square(1, 52, 0.001))).toBe(0);
  });

  it('is measured against the inner polygon, so a big park around a tiny site counts', () => {
    expect(fraction(square(0, 51, 0.0005), square(-0.1, 50.9, 0.5), 0.8)).toBeGreaterThan(0.99);
  });
});

describe('GridIndex', () => {
  it('finds neighbours and skips far-away sites', () => {
    const idx = new GridIndex<string>();
    idx.add('near', square(0, 51, 0.01));
    idx.add('far', square(5, 55, 0.01));
    expect(idx.query([0, 51, 0.005, 51.005]).map((s) => s.item)).toEqual(['near']);
  });

  it('lets a very large query find the small sites inside it', () => {
    const idx = new GridIndex<string>();
    idx.add('small', square(0.5, 51.5, 0.001));
    idx.add('elsewhere', square(30, 60, 0.001));
    expect(idx.query([-2, 50, 2, 53]).map((s) => s.item)).toEqual(['small']);
  });

  it('always returns very large sites', () => {
    const idx = new GridIndex<string>();
    idx.add('huge', square(-2, 50, 8));
    expect(idx.query([0, 51, 0.001, 51.001]).map((s) => s.item)).toEqual(['huge']);
  });
});
