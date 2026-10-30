import { describe, expect, it } from 'vitest';
import {
  ACCESS_LAND_MIN_M,
  accessLandFromTile,
  accessLandMetres,
  accessLandSeason,
  crossesAccessLand,
  type AccessLandFeature,
} from './accessLand';
import { encodeMvtTile } from './mvt';
import { lngLatToTile } from './tiles';
import { lineM, m, multi, rect, rectRing } from './test-helpers';

const tile = lngLatToTile(m(0, 0)[0], m(0, 0)[1], 11);
const land = (geometry: AccessLandFeature['geometry']): AccessLandFeature => ({
  type: 'Feature',
  geometry,
  properties: { tile: '11/0/0' },
});

describe('accessLandFromTile', () => {
  it('reads the polygons of the access layer and nothing else', () => {
    const data = encodeMvtTile(tile, {
      access: [
        {
          geometry: { type: 'Polygon', coordinates: [rectRing(-500, -500, 500, 500)] },
          properties: {},
        },
        { geometry: { type: 'Point', coordinates: m(0, 0) }, properties: {} },
      ],
      pins: [
        { geometry: { type: 'Polygon', coordinates: [rectRing(0, 0, 10, 10)] }, properties: {} },
      ],
    });
    const found = accessLandFromTile(data, tile);
    expect(found).toHaveLength(1);
    expect(found[0]!.geometry.type).toBe('Polygon');
    expect(found[0]!.properties.tile).toBe(`${tile.z}/${tile.x}/${tile.y}`);
  });

  it('is empty for a tile with no access layer', () => {
    expect(accessLandFromTile(encodeMvtTile(tile, {}), tile)).toEqual([]);
  });
});

describe('accessLandMetres', () => {
  const square = land(rect(0, -200, 400, 200));

  it('counts the metres of a line inside a polygon', () => {
    // 600 m east along y = 0: 400 m of it (x 0 to 400) is inside.
    const metres = accessLandMetres(lineM([-100, 0], [500, 0]), [square]);
    expect(metres).toBeGreaterThan(390);
    expect(metres).toBeLessThan(410);
  });

  it('is zero for a line that does not touch it, and for no land or no line', () => {
    expect(accessLandMetres(lineM([-500, 0], [-100, 0]), [square])).toBe(0);
    expect(accessLandMetres(lineM([0, 0], [100, 0]), [])).toBe(0);
    expect(accessLandMetres(lineM([0, 0]), [square])).toBe(0);
    expect(accessLandMetres([], [square])).toBe(0);
  });

  it('does not count a hole', () => {
    const donut = land(rect(0, -200, 400, 200, [[100, -50, 300, 50]]));
    const metres = accessLandMetres(lineM([-100, 0], [500, 0]), [donut]);
    // 400 m inside the outer ring, less the 200 m hole.
    expect(metres).toBeGreaterThan(190);
    expect(metres).toBeLessThan(210);
  });

  it('counts a stretch under overlapping polygons once', () => {
    const a = land(rect(0, -200, 300, 200));
    const b = land(rect(200, -200, 400, 200));
    const metres = accessLandMetres(lineM([-100, 0], [500, 0]), [a, b]);
    expect(metres).toBeGreaterThan(390);
    expect(metres).toBeLessThan(410);
  });

  it('works through a multipolygon and a line with a bend', () => {
    const two = land(multi(rect(0, 0, 100, 100), rect(200, 0, 300, 100)));
    // Along y = 50 from x = -50 to 350: 200 m inside; then back along y = 150: none.
    const metres = accessLandMetres(lineM([-50, 50], [350, 50], [350, 150], [-50, 150]), [two]);
    expect(metres).toBeGreaterThan(190);
    expect(metres).toBeLessThan(210);
  });

  it('closes a loop: a ring that goes round the edge of the land counts its inside part only', () => {
    const park = land(rect(0, -100, 1000, 1100));
    // A 1 km square loop (x 500 to 1500, y 0 to 1000) whose west half lies inside the polygon
    // (x 0 to 1000).
    const loop = lineM([500, 0], [1500, 0], [1500, 1000], [500, 1000], [500, 0]);
    const metres = accessLandMetres(loop, [park]);
    // Inside: bottom edge x 500..1000 (500) + top edge (500) + west edge (1000) = 2000 m.
    expect(metres).toBeGreaterThan(1960);
    expect(metres).toBeLessThan(2040);
  });
});

describe('crossesAccessLand', () => {
  it('needs about 100 m inside, so a boundary graze does not warn', () => {
    expect(ACCESS_LAND_MIN_M).toBe(100);
    expect(crossesAccessLand(99.9)).toBe(false);
    expect(crossesAccessLand(100)).toBe(true);
    expect(crossesAccessLand(0)).toBe(false);
  });
});

describe('accessLandSeason', () => {
  it('is the lead season from 1 March to 31 July, on the phone`s own date', () => {
    expect(accessLandSeason(new Date(2026, 1, 28, 23, 59))).toBe('livestock');
    expect(accessLandSeason(new Date(2026, 2, 1, 0, 0))).toBe('lead');
    expect(accessLandSeason(new Date(2026, 6, 31, 23, 59))).toBe('lead');
    expect(accessLandSeason(new Date(2026, 7, 1, 0, 0))).toBe('livestock');
    expect(accessLandSeason(new Date(2026, 11, 25))).toBe('livestock');
    expect(accessLandSeason(new Date(2027, 0, 1))).toBe('livestock');
  });
});
