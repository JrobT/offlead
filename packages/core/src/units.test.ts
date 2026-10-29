import { describe, expect, it } from 'vitest';
import {
  formatDistance,
  formatPace,
  formatSpeed,
  metresTo,
  METRES_PER_INCH,
  METRES_PER_MILE,
  NO_VALUE,
  parseDistance,
  parsePace,
  parseSpeed,
  toMetres,
} from './units';

describe('formatDistance', () => {
  it('uses UK conventions in km', () => {
    expect(formatDistance(2880, 'km')).toBe('2.9 km');
    expect(formatDistance(4533, 'km')).toBe('4.5 km');
    expect(formatDistance(1000, 'km')).toBe('1.0 km');
    expect(formatDistance(850, 'km')).toBe('850 m');
    expect(formatDistance(994, 'km')).toBe('990 m');
    expect(formatDistance(996, 'km')).toBe('1.0 km');
    expect(formatDistance(0, 'km')).toBe('0 m');
    expect(formatDistance(99_960, 'km')).toBe('100 km');
    expect(formatDistance(1_204_400, 'km')).toBe('1,204 km');
  });

  it('uses miles throughout in mi', () => {
    expect(formatDistance(2880, 'mi')).toBe('1.8 mi');
    expect(formatDistance(805, 'mi')).toBe('0.5 mi');
    expect(formatDistance(0, 'mi')).toBe('0.0 mi');
    expect(formatDistance(1609.344 * 250.4, 'mi')).toBe('250 mi');
  });

  it('can keep the unit on the same line', () => {
    expect(formatDistance(2880, 'km', { nbsp: true })).toBe('2.9\u00a0km');
  });

  it('handles bad input', () => {
    expect(formatDistance(Number.NaN, 'km')).toBe(NO_VALUE);
    expect(formatDistance(Infinity, 'mi')).toBe(NO_VALUE);
    expect(formatDistance(-5, 'km')).toBe('0 m');
  });
});

describe('formatSpeed and formatPace', () => {
  it('formats speeds', () => {
    expect(formatSpeed(6.8 / 3.6, 'km')).toBe('6.8 km/h');
    expect(formatSpeed(6.8 / 3.6, 'mi')).toBe('4.2 mph');
    expect(formatSpeed(Number.NaN, 'km')).toBe(NO_VALUE);
  });

  it('formats paces as minutes per unit', () => {
    // 6.8 km/h = 113.3 m/min = 8:49 per km, 14:12 per mile.
    expect(formatPace(6800 / 60, 'km')).toBe('8:49 /km');
    expect(formatPace(6800 / 60, 'mi')).toBe('14:12 /mi');
    expect(formatPace(72, 'km')).toBe('13:53 /km');
    expect(formatPace(0, 'km')).toBe(NO_VALUE);
  });
});

describe('parsing', () => {
  it('parses distances with or without units', () => {
    expect(parseDistance('2.9 km', 'mi')).toBe(2900);
    expect(parseDistance('2.9km', 'mi')).toBe(2900);
    expect(parseDistance(' 500 m ', 'mi')).toBe(500);
    expect(parseDistance('1.8 mi', 'km')).toBeCloseTo(1.8 * METRES_PER_MILE, 6);
    expect(parseDistance('2 miles', 'km')).toBeCloseTo(2 * METRES_PER_MILE, 6);
    expect(parseDistance('3', 'km')).toBe(3000);
    expect(parseDistance('3', 'mi')).toBeCloseTo(3 * METRES_PER_MILE, 6);
    expect(parseDistance('2,5 km', 'km')).toBe(2500);
    expect(parseDistance('.5 km', 'km')).toBe(500);
    expect(parseDistance('2.9\u00a0KM', 'mi')).toBe(2900);
  });

  it('rejects nonsense', () => {
    for (const bad of ['', 'km', '-2 km', '2 furlongs', '2.9.1 km', 'two km']) {
      expect(parseDistance(bad, 'km')).toBeNull();
    }
  });

  it('parses speeds', () => {
    expect(parseSpeed('6.8 km/h', 'mi')).toBeCloseTo(6.8 / 3.6, 6);
    expect(parseSpeed('6.8kph', 'mi')).toBeCloseTo(6.8 / 3.6, 6);
    expect(parseSpeed('4 mph', 'km')).toBeCloseTo((4 * METRES_PER_MILE) / 3600, 6);
    expect(parseSpeed('4', 'mi')).toBeCloseTo((4 * METRES_PER_MILE) / 3600, 6);
    expect(parseSpeed('fast', 'km')).toBeNull();
  });

  it('parses paces and round-trips with formatPace', () => {
    expect(parsePace('8:49 /km', 'mi')).toBeCloseTo(1000 / (529 / 60), 6);
    expect(parsePace('8:49/km', 'mi')).toBeCloseTo(1000 / (529 / 60), 6);
    expect(parsePace('8:49 min/km', 'mi')).toBeCloseTo(1000 / (529 / 60), 6);
    expect(parsePace('14:12', 'mi')).toBeCloseTo(METRES_PER_MILE / (852 / 60), 6);
    expect(parsePace('0:00', 'km')).toBeNull();
    expect(parsePace('8:75', 'km')).toBeNull();
    const mpm = parsePace(formatPace(100, 'km'), 'km')!;
    expect(Math.abs(mpm - 100)).toBeLessThan(0.2);
  });

  it('converts between metres and units', () => {
    expect(metresTo('mi', METRES_PER_MILE)).toBe(1);
    expect(toMetres('km', 2.5)).toBe(2500);
  });

  it('knows an inch is 0.0254 m', () => {
    expect(METRES_PER_INCH).toBeCloseTo(0.0254, 12);
    expect(METRES_PER_MILE / METRES_PER_INCH).toBeCloseTo(63360, 6);
  });
});
