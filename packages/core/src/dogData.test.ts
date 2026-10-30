import type { LineString, Polygon } from 'geojson';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  crossesDogNo,
  DOG_GREEN_KINDS,
  DOG_NO_MIN_M,
  dogGreenFromTile,
  isLoopPin,
  mergeDogData,
  PIN_RADIUS_M,
  pinsArchiveFromTile,
  pinsFromTile,
  pinsNearLine,
  ruleExposure,
  ruleNote,
  rulesFromTile,
  type DogPin,
  type DogRuleFeature,
} from './dogData';
import type { Line, Position } from './geo';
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
    const a: DogPin = { id: 'osm:n1', type: 'water', lat, lng };
    const merged = mergeDogData([
      { pins: [a], green: [], rules: [] },
      { pins: [a, { ...a, id: 'osm:n2' }], green: [], rules: [] },
    ]);
    expect(merged.pins.map((p) => p.id)).toEqual(['osm:n1', 'osm:n2']);
  });

  it('joins the rules of every tile', () => {
    const rule: DogRuleFeature = {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [m(0, 0), m(9, 9)] },
      properties: { id: 'osm:w1', rule: 'no', tile: 'a' },
    };
    const merged = mergeDogData([
      { pins: [], green: [], rules: [rule] },
      { pins: [], green: [], rules: [rule] },
    ]);
    expect(merged.rules).toHaveLength(2);
  });
});

describe('the pins of T38', () => {
  const data = pinTile([
    { id: 'osm:n1', type: 'vet', at: [10, 20], name: 'Paws Vets' },
    { id: 'osm:n2', type: 'dog_cafe', at: [30, 40] },
    { id: 'osm:n3', type: 'bag_dispenser', at: [50, 60] },
    { id: 'osm:n4', type: 'dog_bin', at: [70, 80] },
    { id: 'osm:n5', type: 'playground', at: [90, 100] },
  ]);

  it('reads vets, dog cafes and bag dispensers, and skips types it does not know', () => {
    expect(pinsFromTile(data, tile).map((p) => [p.id, p.type])).toEqual([
      ['osm:n1', 'vet'],
      ['osm:n2', 'dog_cafe'],
      ['osm:n3', 'bag_dispenser'],
      ['osm:n4', 'dog_bin'],
    ]);
  });

  it('counts only the original dog spots for a loop (the new pins are map-only)', () => {
    const pins: DogPin[] = pinsFromTile(data, tile);
    expect(pins.filter(isLoopPin).map((p) => p.type)).toEqual(['dog_bin']);
    // The type narrows to what `Loop.pins` holds.
    const loopPins: Pin[] = pins.filter(isLoopPin);
    expect(loopPins).toHaveLength(1);
  });
});

describe('dog rules', () => {
  const rule = (
    id: string,
    kind: string,
    geometry: object,
    extra: Record<string, string> = {},
  ) => ({
    geometry,
    properties: { id, rule: kind, ...extra },
  });
  const polygon = (x0: number, y0: number, x1: number, y1: number) => ({
    type: 'Polygon' as const,
    coordinates: [ring(x0, y0, x1, y1)],
  });
  const data = encodeMvtTile(tile, {
    pins: [
      {
        geometry: { type: 'Point', coordinates: m(5, 5) },
        properties: { id: 'osm:n1', type: 'vet', source: 'osm' },
      },
    ],
    rules: [
      rule('osm:w1', 'no', polygon(0, 0, 200, 200), { name: 'The Pond Garden' }),
      rule('osm:w2', 'leashed', { type: 'LineString', coordinates: [m(300, 0), m(300, 400)] }),
      rule('osm:w3', 'conditional', polygon(500, 0, 700, 200), { cond: 'leashed @ (Mar-Jul)' }),
      rule('osm:w4', 'unleashed', polygon(900, 0, 1000, 100)),
    ] as never,
  });

  it('reads areas and ways with their kind, name and condition, and skips unknown kinds', () => {
    const rules = rulesFromTile(data, tile);
    expect(rules.map((r) => [r.properties.id, r.properties.rule, r.geometry.type])).toEqual([
      ['osm:w1', 'no', 'Polygon'],
      ['osm:w2', 'leashed', 'LineString'],
      ['osm:w3', 'conditional', 'Polygon'],
    ]);
    expect(rules[0]!.properties.name).toBe('The Pond Garden');
    expect(rules[2]!.properties.cond).toBe('leashed @ (Mar-Jul)');
    expect(rules[1]!.properties.cond).toBeUndefined();
  });

  it('reads the pins and the rules of one tile together', () => {
    const both = pinsArchiveFromTile(data, tile);
    expect(both.pins.map((p) => p.id)).toEqual(['osm:n1']);
    expect(both.rules).toHaveLength(3);
  });

  it('is empty for a tile with no rules layer', () => {
    expect(rulesFromTile(pinTile([]), tile)).toEqual([]);
    expect(rulesFromTile(new Uint8Array(0), tile)).toEqual([]);
  });

  describe('ruleExposure', () => {
    const rules: DogRuleFeature[] = rulesFromTile(data, tile);

    it('measures a loop through a no-dogs area', () => {
      // 200 m across the area (x 0 to 200), at y = 100.
      const e = ruleExposure(lineM([-50, 100], [250, 100]), rules);
      expect(e.no).toBeGreaterThan(195);
      expect(e.no).toBeLessThan(205);
      expect(e.leashed).toBeLessThan(0.5);
      expect(crossesDogNo(e)).toBe(true);
    });

    it('does not count a corner clipped by a few metres', () => {
      const e = ruleExposure(lineM([-50, 190], [10, 190], [10, 400]), rules);
      expect(e.no).toBeLessThan(DOG_NO_MIN_M);
      expect(crossesDogNo(e)).toBe(false);
    });

    it('counts a way with a rule when the loop runs along it, and not a crossing', () => {
      const along = ruleExposure(lineM([302, 20], [302, 220]), rules);
      expect(along.leashed).toBeGreaterThan(190);
      expect(ruleNote(along)).toBe('lead');
      const crossing = ruleExposure(lineM([250, 200], [350, 200]), rules);
      expect(crossing.leashed).toBeLessThan(20);
      expect(ruleNote(crossing)).toBeNull();
    });

    it('says "conditions" for a conditional rule, and leads with lead when both are there', () => {
      const cond = ruleExposure(lineM([450, 100], [750, 100]), rules);
      expect(cond.conditional).toBeGreaterThan(190);
      expect(crossesDogNo(cond)).toBe(false);
      expect(ruleNote(cond)).toBe('conditions');
      expect(ruleNote({ no: 0, leashed: 40, conditional: 90 })).toBe('lead');
    });

    it('counts a stretch under two rules of a kind once', () => {
      const twice = [...rules, ...rules];
      const once = ruleExposure(lineM([0, 100], [200, 100]), rules);
      expect(ruleExposure(lineM([0, 100], [200, 100]), twice).no).toBeCloseTo(once.no, 6);
    });

    it('leaves a hole in a no-dogs area alone', () => {
      const withHole: DogRuleFeature = {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [ring(0, 0, 400, 400), ring(100, 100, 300, 300)],
        },
        properties: { id: 'osm:w9', rule: 'no', tile: 'z' },
      };
      const e = ruleExposure(lineM([-50, 200], [450, 200]), [withHole]);
      // 500 m line: 100 m in the rim on the left, 100 m in the right rim, 200 m in the hole.
      expect(e.no).toBeGreaterThan(190);
      expect(e.no).toBeLessThan(210);
    });

    it('is zero for no rules, no line, or rules far away', () => {
      expect(ruleExposure(lineM([0, 0], [100, 0]), [])).toEqual({
        no: 0,
        leashed: 0,
        conditional: 0,
      });
      expect(ruleExposure([], rules)).toEqual({ no: 0, leashed: 0, conditional: 0 });
      expect(ruleExposure(lineM([5000, 5000], [5100, 5000]), rules).no).toBe(0);
    });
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

// A tile of the pins archive as built for T38 (schema version 3: layers `pins` and `rules`; the new
// pin type vet): the z14 tile over Kensington Gardens and Marylebone, from the full GB build of
// 2026-10-30. If the pipeline's rules or pin schema drifts from what the app reads, this is the
// test that fails.
describe('a real tile of the T38 pins archive (Kensington Gardens and Marylebone)', () => {
  const TILE = { z: 14, x: 8184, y: 5447 };
  const real = gunzipSync(
    readFileSync(new URL('../test-fixtures/pins-gb-v3-14-8184-5447.pbf.gz', import.meta.url)),
  );
  const { pins, rules } = pinsArchiveFromTile(real, TILE);

  it('reads its three vets and its water, and none of the plain bins', () => {
    expect(pins.filter((p) => p.type === 'vet').map((p) => p.name)).toEqual([
      'Hyde Park Veterinary Centre',
      'London Vet Clinic',
      'London Vet Clinic',
    ]);
    expect(pins.filter((p) => p.type === 'water')).toHaveLength(5);
    expect(pins).toHaveLength(10);
    // Vets are on the map only: none counts for a loop.
    expect(pins.filter(isLoopPin).some((p) => (p.type as string) === 'vet')).toBe(false);
  });

  it('reads a lead rule on a way and a no-dogs rule on an area, with their names', () => {
    expect(rules.map((r) => [r.properties.id, r.properties.rule, r.geometry.type])).toEqual([
      ['osm:w4059417', 'leashed', 'LineString'],
      ['osm:w27236826', 'no', 'Polygon'],
    ]);
    expect(rules.map((r) => r.properties.name)).toEqual([
      'North Flower Walk',
      'Broadley Street Gardens',
    ]);
  });

  it('measures a loop along the lead way, and keeps one through the garden out', () => {
    const along = (rules[0]!.geometry as LineString).coordinates as Line;
    // The tile holds 16 m of this way (it carries on in the next tile): all of it is on lead.
    expect(ruleExposure(along, rules).leashed).toBeCloseTo(15.9, 0);
    const garden = (rules[1]!.geometry as Polygon).coordinates[0]!;
    const mid = (i: 0 | 1) => garden.reduce((sum, p) => sum + p[i]!, 0) / garden.length;
    const across: Position[] = [
      [mid(0) - 0.001, mid(1)],
      [mid(0) + 0.001, mid(1)],
    ];
    expect(crossesDogNo(ruleExposure(across, rules))).toBe(true);
    // The same line 330 m north runs through neither.
    const north = across.map((p): Position => [p[0], p[1] + 0.003]);
    expect(crossesDogNo(ruleExposure(north, rules))).toBe(false);
  });
});
