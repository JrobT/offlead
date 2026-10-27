import { describe, expect, it } from 'vitest';
import type { Line } from './geo';
import { decodePolyline, encodePolyline, loopId } from './polyline';

describe('encodePolyline', () => {
  it("matches Google's reference example", () => {
    // https://developers.google.com/maps/documentation/utilities/polylinealgorithm
    const line: Line = [
      [-120.2, 38.5],
      [-120.95, 40.7],
      [-126.453, 43.252],
    ];
    expect(encodePolyline(line)).toBe('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
  });

  it('round-trips to about a metre', () => {
    const line: Line = [
      [-0.1489, 51.4583],
      [-0.14512, 51.46011],
      [-0.1489, 51.4583],
    ];
    const back = decodePolyline(encodePolyline(line));
    back.forEach((p, i) => {
      expect(p[0]).toBeCloseTo(line[i]![0], 5);
      expect(p[1]).toBeCloseTo(line[i]![1], 5);
    });
  });

  it('rejects a truncated string', () => {
    expect(() => decodePolyline('_p~iF~ps|U_')).toThrow(RangeError);
  });
});

describe('loopId', () => {
  it('is stable and differs for different routes', () => {
    const a = encodePolyline([
      [-0.1489, 51.4583],
      [-0.145, 51.46],
    ]);
    const b = encodePolyline([
      [-0.1489, 51.4583],
      [-0.146, 51.46],
    ]);
    expect(loopId(a)).toBe(loopId(a));
    expect(loopId(a)).not.toBe(loopId(b));
    expect(loopId(a)).toMatch(/^l_[0-9a-z]+$/);
  });
});
