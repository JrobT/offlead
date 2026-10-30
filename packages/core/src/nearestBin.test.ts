import { describe, expect, it } from 'vitest';
import { binsFromTile, compassPoint, nearestBin, osmEditUrl } from './nearestBin';
import { encodeMvtTile } from './mvt';
import { lngLatToTile } from './tiles';
import type { Pin } from './walk';
import { m } from './test-helpers';

const here = m(0, 0);
const tile = lngLatToTile(here[0], here[1], 14);

function pin(id: string, type: Pin['type'], x: number, y: number): Pin {
  const [lng, lat] = m(x, y);
  return { id, type, lat, lng };
}

describe('binsFromTile', () => {
  it('reads dog bins and plain bins, and skips the other pin types', () => {
    const specs: [string, string, number][] = [
      ['osm:n1', 'dog_bin', 10],
      ['osm:n2', 'bin', 20],
      ['osm:n3', 'water', 30],
      ['osm:n4', 'dog_park', 40],
    ];
    const data = encodeMvtTile(tile, {
      pins: specs.map(([id, type, x]) => ({
        geometry: { type: 'Point' as const, coordinates: m(x, 0) },
        properties: { id, type, source: 'osm' },
      })),
    });
    expect(binsFromTile(data, tile).map((p) => [p.id, p.type])).toEqual([
      ['osm:n1', 'dog_bin'],
      ['osm:n2', 'bin'],
    ]);
  });
});

describe('nearestBin', () => {
  it('prefers the nearest dog bin over a nearer plain bin', () => {
    const found = nearestBin(here, [
      pin('plain', 'bin', 30, 0),
      pin('far-dog', 'dog_bin', 400, 0),
      pin('near-dog', 'dog_bin', 0, 150),
    ]);
    expect(found?.pin.id).toBe('near-dog');
    expect(found?.dogBin).toBe(true);
    expect(found?.distanceM).toBeGreaterThan(145);
    expect(found?.distanceM).toBeLessThan(155);
    expect(found?.bearing).toBeCloseTo(0, 0);
  });

  it('falls back to the nearest plain bin when there is no dog bin', () => {
    const found = nearestBin(here, [pin('a', 'bin', 300, 0), pin('b', 'bin', 0, -100)]);
    expect(found?.pin.id).toBe('b');
    expect(found?.dogBin).toBe(false);
    expect(found?.bearing).toBeCloseTo(180, 0);
  });

  it('is null with no bins, however many other pins there are', () => {
    expect(nearestBin(here, [])).toBeNull();
    expect(nearestBin(here, [pin('w', 'water', 5, 5)])).toBeNull();
  });
});

describe('compassPoint', () => {
  it('names the eight points and wraps at north', () => {
    expect([0, 44, 90, 135, 180, 225, 270, 315, 359, 360, -45].map(compassPoint)).toEqual([
      'north',
      'north-east',
      'east',
      'south-east',
      'south',
      'south-west',
      'west',
      'north-west',
      'north',
      'north',
      'north-west',
    ]);
  });
});

describe('osmEditUrl', () => {
  it("opens OpenStreetMap's editor at zoom 19, with the place rounded to about 11 m", () => {
    expect(osmEditUrl(51.458812345, -0.147512345)).toBe(
      'https://www.openstreetmap.org/edit?editor=id#map=19/51.4588/-0.1475',
    );
  });
});
