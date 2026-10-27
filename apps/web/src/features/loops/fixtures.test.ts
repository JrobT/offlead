import { distanceMeters, goalToDistance } from '@offlead/core';
import { describe, expect, it } from 'vitest';
import { LONDON_QUERY, LONDON_START, makeLoops } from './fixtures';
import { decodeLoopLine, decodePolyline, encodePolyline } from './polyline';

describe('polyline', () => {
  it('decodes the documented example', () => {
    // From Google's polyline documentation.
    const line = decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(line).toEqual([
      [-120.2, 38.5],
      [-120.95, 40.7],
      [-126.453, 43.252],
    ]);
  });

  it('round-trips', () => {
    const line: [number, number][] = [
      [-0.1428, 51.4606],
      [-0.1391, 51.4633],
      [-0.1428, 51.4606],
    ];
    expect(decodePolyline(encodePolyline(line))).toEqual(line);
  });

  it('hands the same array back for the same geometry', () => {
    const geometry = encodePolyline([
      [0, 0],
      [0.001, 0.001],
    ]);
    expect(decodeLoopLine(geometry)).toBe(decodeLoopLine(geometry));
  });
});

describe('fake loops', () => {
  const loops = makeLoops(LONDON_QUERY);

  it('makes three loops for a goal, near the target and within the +-10% window', () => {
    const { min, max } = goalToDistance(LONDON_QUERY.goal);
    expect(loops).toHaveLength(3);
    for (const l of loops) {
      expect(l.distanceM).toBeGreaterThan(min * 0.95);
      expect(l.distanceM).toBeLessThan(max * 1.05);
      expect(l.estDurationSec).toBeGreaterThan(0);
    }
  });

  it('starts and ends every loop at the start point', () => {
    for (const l of loops) {
      const line = decodePolyline(l.geometry);
      const start: [number, number] = [LONDON_START.lng, LONDON_START.lat];
      expect(distanceMeters(line[0]!, start)).toBeLessThan(2);
      expect(distanceMeters(line[line.length - 1]!, start)).toBeLessThan(2);
    }
  });

  it('gives each loop its own id, and new ones after a shuffle', () => {
    const ids = loops.map((l) => l.id);
    expect(new Set(ids).size).toBe(3);
    const shuffled = makeLoops(LONDON_QUERY, 1).map((l) => l.id);
    expect(shuffled.some((id) => ids.includes(id))).toBe(false);
  });

  it('scales with the goal', () => {
    const short = makeLoops({ ...LONDON_QUERY, goal: { kind: 'time', minutes: 20 } })[0]!;
    expect(short.distanceM).toBeLessThan(loops[0]!.distanceM);
  });
});
