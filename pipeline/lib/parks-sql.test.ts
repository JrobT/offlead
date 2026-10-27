import { describe, expect, it } from 'vitest';
import type { Feature, Geometry } from 'geojson';
import { insertSql, parkRowFor, parseFeatureLine, sqlString } from './parks-sql';

type F = Feature<Geometry, Record<string, unknown> | null>;

/** A square park around (lng, lat), 0.002 degrees across. */
const square = (props: Record<string, unknown> | null, lng = -0.15, lat = 51.458): F => ({
  type: 'Feature',
  properties: props,
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [lng - 0.001, lat - 0.001],
        [lng + 0.001, lat - 0.001],
        [lng + 0.001, lat + 0.001],
        [lng - 0.001, lat + 0.001],
        [lng - 0.001, lat - 0.001],
      ],
    ],
  },
});

describe('sqlString', () => {
  it('quotes, doubles single quotes and drops control characters', () => {
    expect(sqlString("Myatt's Fields")).toBe("'Myatt''s Fields'");
    expect(sqlString('a\nb\tc')).toBe("'a b c'");
    expect(sqlString("x'); DROP TABLE parks; --")).toBe("'x''); DROP TABLE parks; --'");
  });
});

describe('parkRowFor', () => {
  it('gives the id, a point inside the park and the name', () => {
    const row = parkRowFor(square({ park_id: 'osm:r1290065', name: ' Clapham Common ' }));
    expect(row).toEqual({
      parkId: 'osm:r1290065',
      lat: 51.458,
      lng: -0.15,
      name: 'Clapham Common',
    });
  });

  it('accepts OS Greenspace ids, with or without a name', () => {
    const row = parkRowFor(square({ park_id: 'os:{3C8A0B1E-0000-4000-8000-ABCDEF012345}' }));
    expect(row?.parkId).toBe('os:{3C8A0B1E-0000-4000-8000-ABCDEF012345}');
    expect(row?.name).toBeNull();
  });

  it('uses a point inside a ring-shaped park, not its empty middle', () => {
    const ring: F = {
      type: 'Feature',
      properties: { park_id: 'osm:w1' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [0.03, 0],
            [0.03, 0.03],
            [0, 0.03],
            [0, 0],
          ],
          [
            [0.005, 0.005],
            [0.005, 0.025],
            [0.025, 0.025],
            [0.025, 0.005],
            [0.005, 0.005],
          ],
        ],
      },
    };
    const row = parkRowFor(ring)!;
    const insideHole = row.lng > 0.005 && row.lng < 0.025 && row.lat > 0.005 && row.lat < 0.025;
    expect(insideHole).toBe(false);
  });

  it.each([
    ['no park_id', { name: 'x' }],
    ['a pin id', { park_id: 'osm:n123' + 'x' }],
    ['an unknown scheme', { park_id: 'gb:123' }],
    ['an empty id', { park_id: '' }],
    ['a number', { park_id: 5 }],
  ])('skips a feature with %s', (_name, props) => {
    expect(parkRowFor(square(props))).toBeNull();
  });

  it('skips points and null properties', () => {
    expect(
      parkRowFor({
        type: 'Feature',
        properties: { park_id: 'osm:n1' },
        geometry: { type: 'Point', coordinates: [0, 0] },
      }),
    ).toBeNull();
    expect(parkRowFor(square(null))).toBeNull();
  });

  it('filters by bbox', () => {
    const park = square({ park_id: 'osm:w2' });
    expect(parkRowFor(park, [-0.16, 51.45, -0.14, 51.47])).not.toBeNull();
    expect(parkRowFor(park, [-0.1, 51.45, -0.05, 51.47])).toBeNull();
    expect(parkRowFor(park, [-0.16, 51.5, -0.14, 51.6])).toBeNull();
  });
});

describe('insertSql', () => {
  it('is one INSERT OR REPLACE statement per park, with NULL for a missing name', () => {
    expect(insertSql({ parkId: 'osm:w5', lat: 51.46, lng: -0.15, name: "Queen's Park" })).toBe(
      "INSERT OR REPLACE INTO parks (park_id, lat, lng, name) VALUES ('osm:w5', 51.46, -0.15, 'Queen''s Park');",
    );
    expect(insertSql({ parkId: 'osm:w6', lat: 51.4, lng: 0.1, name: null })).toContain(', NULL);');
  });
});

describe('parseFeatureLine', () => {
  it('reads a feature and ignores blank and broken lines', () => {
    expect(parseFeatureLine(JSON.stringify(square({ park_id: 'osm:w1' })))?.type).toBe('Feature');
    expect(parseFeatureLine('')).toBeNull();
    expect(parseFeatureLine('{"type":')).toBeNull();
    expect(parseFeatureLine('{"type":"FeatureCollection","features":[]}')).toBeNull();
  });
});
