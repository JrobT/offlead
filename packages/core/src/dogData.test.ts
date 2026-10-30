import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  DOG_GREEN_KINDS,
  dogGreenFromTile,
  mergeDogData,
  PIN_RADIUS_M,
  pinsFromTile,
  pinsNearLine,
} from './dogData';
import type { Position } from './geo';
import { encodeMvtTile } from './mvt';
import { greenShare } from './geometry';
import { lngLatToTile } from './tiles';
import type { Pin } from './walk';
import { lineM, m } from './test-helpers';

// Clapham, London: the origin of the test geometry, and its z14 tile.
const tile = lngLatToTile(m(0, 0)[0], m(0, 0)[1], 14);

function pinTile(pins: { id: string; type: string; at: [number, number]; name?: string }[]) {
  return encodeMvtTile(tile, {
    pins: pins.map((p) => ({
      geometry: { type: 'Point' as const, coordinates: m(...p.at) },
      properties: { id: p.id, type: p.type, source: 'osm', ...(p.name ? { name: p.name } : {}) },
    })),
  });
}

const ring = (x0: number, y0: number, x1: number, y1: number): Position[] => [
  m(x0, y0),
  m(x1, y0),
  m(x1, y1),
  m(x0, y1),
  m(x0, y0),
];

describe('pinsFromTile', () => {
  it('reads dog pins (id, type, position, name) and skips plain bins and other types', () => {
    const data = pinTile([
      { id: 'osm:n1', type: 'water', at: [10, 20] },
      { id: 'osm:n2', type: 'dog_bin', at: [30, 40] },
      { id: 'osm:n3', type: 'dog_park', at: [50, 60], name: 'The Dog Run' },
      { id: 'osm:n4', type: 'dog_pub', at: [70, 80], name: '  The Barking Mad  ' },
      { id: 'osm:n5', type: 'bin', at: [90, 100] },
      { id: 'osm:n6', type: 'bench', at: [90, 100] },
    ]);
    const pins = pinsFromTile(data, tile);
    expect(pins.map((p) => [p.id, p.type])).toEqual([
      ['osm:n1', 'water'],
      ['osm:n2', 'dog_bin'],
      ['osm:n3', 'dog_park'],
      ['osm:n4', 'dog_pub'],
    ]);
    expect(pins[2]!.name).toBe('The Dog Run');
    expect(pins[3]!.name).toBe('The Barking Mad');
    expect(pins[0]!.name).toBeUndefined();
    // Tile coordinates are integers on a 4096 grid: about 0.6 m at z14.
    const [lng, lat] = m(10, 20);
    expect(Math.abs(pins[0]!.lng - lng) * 111_000 * Math.cos((lat * Math.PI) / 180)).toBeLessThan(
      1,
    );
    expect(Math.abs(pins[0]!.lat - lat) * 111_000).toBeLessThan(1);
  });

  it('is empty for a tile with no pins layer', () => {
    expect(pinsFromTile(encodeMvtTile(tile, { green: [] }), tile)).toEqual([]);
    expect(pinsFromTile(new Uint8Array(0), tile)).toEqual([]);
  });
});

describe('dogGreenFromTile', () => {
  const data = encodeMvtTile(tile, {
    green: [
      {
        geometry: { type: 'Polygon', coordinates: [ring(0, 0, 200, 200)] },
        properties: { park_id: 'osm:w1', kind: 'park', source: 'osm', name: 'A Park', dog: 'yes' },
      },
      {
        geometry: { type: 'Polygon', coordinates: [ring(300, 0, 500, 200)] },
        properties: { park_id: 'os:{ABC}', kind: 'public_park_or_garden', source: 'os' },
      },
      {
        geometry: { type: 'Polygon', coordinates: [ring(600, 0, 800, 200)] },
        properties: { park_id: 'os:{DEF}', kind: 'cemetery', source: 'os' },
      },
      {
        geometry: { type: 'Polygon', coordinates: [ring(900, 0, 1100, 200)] },
        properties: { park_id: 'os:{GHI}', kind: 'religious_grounds', source: 'os' },
      },
    ],
  });

  it('keeps parks and OS parks and fields, and leaves cemeteries and religious grounds out', () => {
    const green = dogGreenFromTile(data, tile);
    expect(green.map((g) => g.properties.parkId)).toEqual(['osm:w1', 'os:{ABC}']);
    expect(green[0]!.properties).toMatchObject({ kind: 'park', name: 'A Park', dog: 'yes' });
    expect(DOG_GREEN_KINDS).not.toContain('cemetery');
    expect(DOG_GREEN_KINDS).toContain('public_park_or_garden');
  });

  it('draws a green share that unions overlapping polygons rather than adding them', () => {
    const overlapping = encodeMvtTile(tile, {
      green: [
        {
          geometry: { type: 'Polygon', coordinates: [ring(0, 0, 400, 200)] },
          properties: { park_id: 'osm:w1', kind: 'park', source: 'osm' },
        },
        {
          // An OSM wood and an OS site over the same ground.
          geometry: { type: 'Polygon', coordinates: [ring(0, 0, 400, 200)] },
          properties: { park_id: 'osm:w2', kind: 'wood', source: 'osm' },
        },
        {
          geometry: { type: 'Polygon', coordinates: [ring(200, 0, 600, 200)] },
          properties: { park_id: 'os:{ABC}', kind: 'public_park_or_garden', source: 'os' },
        },
      ],
    });
    const green = dogGreenFromTile(overlapping, tile);
    expect(green).toHaveLength(3);
    // The three cover x = 0 to 600 between them, 200 m of it twice over; the last
    // 20 m of the walk is outside. No stretch counts twice.
    const line = lineM([20, 100], [620, 100]);
    expect(greenShare(line, green, { edgeToleranceMeters: 0 })).toBeCloseTo(580 / 600, 2);
  });
});

describe('pinsNearLine', () => {
  const pin = (id: string, x: number, y: number): Pin => {
    const [lng, lat] = m(x, y);
    return { id, type: 'water', lat, lng };
  };
  const loop = lineM([0, 0], [400, 0], [400, 400], [0, 400], [0, 0]);

  it('takes the pins within 50 m of the loop, and no others', () => {
    expect(PIN_RADIUS_M).toBe(50);
    const pins = [
      pin('on', 200, 0),
      pin('inside-near', 200, 40),
      pin('inside-far', 200, 120),
      pin('outside-near', 440, 200),
      pin('outside-far', 600, 200),
      pin('corner', 430, -30),
    ];
    expect(pinsNearLine(loop, pins).map((p) => p.id)).toEqual([
      'on',
      'inside-near',
      'outside-near',
      'corner',
    ]);
    expect(pinsNearLine(loop, pins, 130).map((p) => p.id)).toContain('inside-far');
  });

  it('counts a pin once however often the loop passes it', () => {
    const twice = lineM([0, 0], [400, 0], [0, 0], [400, 0]);
    expect(pinsNearLine(twice, [pin('a', 200, 10)])).toHaveLength(1);
  });

  it('is empty for no pins or no line', () => {
    expect(pinsNearLine(loop, [])).toEqual([]);
    expect(pinsNearLine([], [pin('a', 0, 0)])).toEqual([]);
  });
});

describe('mergeDogData', () => {
  it('keeps each pin once by id and joins the green', () => {
    const [lng, lat] = m(0, 0);
    const a: Pin = { id: 'osm:n1', type: 'water', lat, lng };
    const merged = mergeDogData([
      { pins: [a], green: [] },
      { pins: [a, { ...a, id: 'osm:n2' }], green: [] },
    ]);
    expect(merged.pins.map((p) => p.id)).toEqual(['osm:n1', 'osm:n2']);
  });
});

// A tile of the live pins archive (…/data/pins-gb.pmtiles on the production Worker, built
// 2026-10-30, schema version 2: one layer `pins`, z12-14, properties id, type, source, name):
// the z14 tile over the Serpentine and Knightsbridge in Hyde Park, saved as the archive serves
// it (63 features: 54 plain bins, 8 water points, 1 dog bin). If the pipeline's schema drifts
// from what the app reads, this is the test that fails.
describe('a real tile of the live pins archive (Hyde Park)', () => {
  const HYDE_PARK_SOUTH = { z: 14, x: 8184, y: 5448 };
  const real = gunzipSync(
    readFileSync(new URL('../test-fixtures/pins-gb-14-8184-5448.pbf.gz', import.meta.url)),
  );
  const pins = pinsFromTile(real, HYDE_PARK_SOUTH);
  const serpentine = pins.find((p) => p.id === 'osm:n1504407992');

  it('reads its 8 water points and 1 dog bin, and none of the 54 plain bins', () => {
    expect(pins).toHaveLength(9);
    expect(pins.filter((p) => p.type === 'water')).toHaveLength(8);
    expect(pins.filter((p) => p.type === 'dog_bin').map((p) => p.id)).toEqual(['osm:n7891079789']);
    expect(pins.every((p) => /^osm:n\d+$/.test(p.id))).toBe(true);
  });

  it('keeps the name and the position', () => {
    expect(serpentine).toMatchObject({ type: 'water', name: 'The Serpentine' });
    expect(serpentine!.lng).toBeCloseTo(-0.16643, 4);
    expect(serpentine!.lat).toBeCloseTo(51.5061, 4);
  });

  it('counts a spot for a loop that passes it, and none for one 450 m north of it', () => {
    const at = (dLng: number, dLat: number): Position => [
      serpentine!.lng + dLng,
      serpentine!.lat + dLat,
    ];
    // About 20 m south of the Serpentine's drinking fountain, 130 m long.
    const passing = [at(-0.0009, -0.00018), at(0.0009, -0.00018)];
    expect(pinsNearLine(passing, pins).map((p) => p.id)).toEqual(['osm:n1504407992']);
    // Loops from W2 2UH run north of the lake: none of this tile's spots is within 50 m.
    const north = [at(-0.0009, 0.004), at(0.0009, 0.004)];
    expect(pinsNearLine(north, pins)).toEqual([]);
  });
});
