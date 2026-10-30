import { describe, expect, it } from 'vitest';
import type { Line } from './geo';
import {
  cleanPlaceLabel,
  isValidPlace,
  PLACE_EXPORT_RADIUS_M,
  PLACE_LABEL_MAX,
  placesNearLine,
} from './places';

describe('cleanPlaceLabel', () => {
  it('trims and collapses whitespace, line breaks included', () => {
    expect(cleanPlaceLabel('  Good\n  bin\t by the gate ')).toBe('Good bin by the gate');
  });

  it('cuts at the limit without splitting an emoji, and without a trailing space', () => {
    const long = `${'a'.repeat(PLACE_LABEL_MAX - 1)} 🐕🐕`;
    const cut = cleanPlaceLabel(long);
    expect(Array.from(cut).length).toBeLessThanOrEqual(PLACE_LABEL_MAX);
    expect(cut.endsWith(' ')).toBe(false);
    expect(cleanPlaceLabel('🐕'.repeat(PLACE_LABEL_MAX + 5))).toBe('🐕'.repeat(PLACE_LABEL_MAX));
  });

  it('is empty for nothing but space', () => {
    expect(cleanPlaceLabel(' \n\t ')).toBe('');
  });
});

describe('isValidPlace', () => {
  it('needs a finite position on the globe and a label', () => {
    expect(isValidPlace({ lat: 51.46, lng: -0.14, label: 'Gate sticks' })).toBe(true);
    expect(isValidPlace({ lat: 91, lng: 0, label: 'x' })).toBe(false);
    expect(isValidPlace({ lat: 0, lng: Number.NaN, label: 'x' })).toBe(false);
    expect(isValidPlace({ lat: 51.46, lng: -0.14, label: '   ' })).toBe(false);
  });
});

describe('placesNearLine', () => {
  // A line running east for about 1 km along Clapham Common's latitude.
  const line: Line = [
    [-0.15, 51.46],
    [-0.14, 51.46],
    [-0.135, 51.4605],
  ];
  const at = (id: string, metresNorth: number, lng: number) => ({
    id,
    lat: 51.46 + metresNorth / 111_320,
    lng,
  });

  it(`keeps places within ${PLACE_EXPORT_RADIUS_M} m of the line, in order, and drops the rest`, () => {
    const places = [
      at('on', 0, -0.145),
      at('beside', 100, -0.143),
      at('far', 400, -0.145),
      at('past-the-end', 0, -0.2),
    ];
    expect(placesNearLine(line, places).map((p) => p.id)).toEqual(['on', 'beside']);
  });

  it('measures to the segment, not just the points', () => {
    // Midway along the first segment (about 350 m from each end), 50 m off the line.
    expect(placesNearLine(line, [at('mid', 50, -0.145)])).toHaveLength(1);
    expect(placesNearLine(line, [at('mid', 50, -0.145)], 20)).toHaveLength(0);
  });

  it('handles a one-point line and an empty one', () => {
    expect(
      placesNearLine([[-0.15, 51.46]], [at('a', 10, -0.15), at('b', 500, -0.15)]),
    ).toHaveLength(1);
    expect(placesNearLine([], [at('a', 0, -0.15)])).toEqual([]);
    expect(placesNearLine(line, [])).toEqual([]);
  });
});
