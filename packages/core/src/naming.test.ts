import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { Feature, Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import { contextFromTile, type NamedPlace } from './areaContext';
import type { Line } from './geo';
import {
  autoName,
  cleanPlaceName,
  DEFAULT_NAME_FORMAT,
  alsoPasses,
  genericWord,
  loopDirection,
  nameLoops,
  namesPart,
  placesPassed,
  type NameFormat,
  type PassedPlace,
} from './naming';
import { lineM, m, rect } from './test-helpers';

const START = { lng: m(0, 0)[0], lat: m(0, 0)[1] };

const park = (
  name: string,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  featureId?: number,
) => ({
  area: {
    type: 'Feature',
    geometry: rect(x0, y0, x1, y1),
    properties: featureId === undefined ? {} : { featureId },
  } as Feature<Polygon>,
  label: {
    name,
    kind: 'park',
    position: m((x0 + x1) / 2, (y0 + y1) / 2),
    ...(featureId === undefined ? {} : { featureId, parkId: `osm:w${Math.floor(featureId / 10)}` }),
  } as NamedPlace,
});

describe('alsoPasses', () => {
  const p = (name: string, kind: PassedPlace['kind'] = 'park', meters = 500): PassedPlace => ({
    name,
    kind,
    meters,
  });

  it('says nothing when the name already covers what is passed, or nothing else is named', () => {
    expect(alsoPasses([])).toEqual([]);
    expect(alsoPasses([p('Clapham Common')])).toEqual([]);
    expect(alsoPasses([p('Clapham Common'), p('Eagle Pond', 'water', 0)])).toEqual([]);
  });

  it('names water the title leaves out, before parks, at most two', () => {
    const passed = [
      p('Clapham Common'),
      p('Cedars Park', 'park', 150),
      p('Eagle Pond', 'water', 0),
      p('Mount Pond', 'water', 0),
      p('Long Pond', 'water', 0),
    ];
    expect(alsoPasses(passed)).toEqual(['Mount Pond', 'Long Pond']);
    // "Common & Pond loop" loses both full names, so the line gives them.
    expect(alsoPasses([p('Tooting Common'), p('Tooting Common Lido Pond', 'water', 0)])).toEqual([
      'Tooting Common Lido Pond',
      'Tooting Common',
    ]);
  });

  it('adds a second park walked briefly, which the title does not name', () => {
    expect(alsoPasses([p('Clapham Common'), p('Grafton Square', 'park', 120)])).toEqual([
      'Grafton Square',
    ]);
  });
});

describe('placesPassed', () => {
  const common = park('Clapham Common', 0, 0, 800, 600, 12900653);
  const square = park('Grafton Square', 1000, 0, 1080, 80, 2306682522);
  const pond: NamedPlace = { name: 'Mount Pond', kind: 'water', position: m(400, 330) };
  const farPond: NamedPlace = { name: 'Long Pond', kind: 'water', position: m(700, 550) };
  const green = [common.area, square.area];
  const places = [common.label, square.label, pond, farPond];
  // Round the middle of the Common, 30 m from Mount Pond's label.
  const loop = lineM([200, 150], [600, 150], [600, 300], [200, 300], [200, 150]);

  it('finds the park walked through and a pond passed close by, park first', () => {
    const passed = placesPassed(loop, places, green);
    expect(passed.map((p) => p.name)).toEqual(['Clapham Common', 'Mount Pond']);
    expect(passed[0]!.meters).toBeGreaterThan(1000);
    expect(passed[0]!.parkId).toBe('osm:w1290065');
    expect(passed[1]!.parkId).toBeUndefined();
  });

  it('needs 100 m inside a park to count it', () => {
    const clip = lineM([1100, 40], [1070, 40], [1100, 40]); // 30 m into the square and out
    expect(placesPassed(clip, places, green)).toEqual([]);
  });

  it('matches a label to its park by feature id, even when the label is outside the area walked', () => {
    // The label sits in the middle, the loop runs along the north part only.
    const north = lineM([100, 450], [700, 450], [700, 550], [100, 550], [100, 450]);
    expect(placesPassed(north, [common.label], green).map((p) => p.name)).toEqual([
      'Clapham Common',
    ]);
  });

  it('falls back to the label point when no green area is loaded for it', () => {
    const label: NamedPlace = {
      name: 'Holy Trinity Churchyard',
      kind: 'park',
      position: m(400, 160),
    };
    expect(placesPassed(loop, [label], []).map((p) => p.name)).toEqual(['Holy Trinity Churchyard']);
  });

  it('counts a name once', () => {
    const twice = [common.label, { ...common.label, position: m(100, 100) }];
    expect(placesPassed(loop, twice, green)).toHaveLength(1);
  });
});

describe('names', () => {
  const p = (name: string, kind: PassedPlace['kind'] = 'park', meters = 500): PassedPlace => ({
    name,
    kind,
    meters,
  });

  it('names a loop after the park it passes', () => {
    expect(autoName([p('Clapham Common')], 'n')).toBe('Clapham Common loop');
  });

  it('adds a pond, cutting long names to their generic words ("Common & Pond loop")', () => {
    expect(autoName([p('Tooting Common'), p('Tooting Common Lido Pond', 'water', 0)], 'n')).toBe(
      'Common & Pond loop',
    );
    expect(autoName([p('Clapham Common'), p('Eagle Pond', 'water', 0)], 'n')).toBe(
      'Clapham Common & Eagle Pond loop',
    );
  });

  it('adds a second park only when a good stretch of it is walked', () => {
    expect(namesPart([p('Clapham Common'), p('Grafton Square', 'park', 120)])).toBe(
      'Clapham Common',
    );
    expect(namesPart([p('Clapham Common'), p('Agnes Riley Gardens', 'park', 400)])).toBe(
      'Common & Gardens',
    );
  });

  it('keeps the first name when the two would shorten to the same word', () => {
    expect(namesPart([p('Battersea Park'), p('Wandsworth Park', 'park', 400)])).toBe(
      'Battersea Park',
    );
  });

  it('falls back to the direction, or "Local loop", when nothing named is passed', () => {
    expect(autoName([], 'ne')).toBe('North-east loop');
    expect(autoName([], null)).toBe('Local loop');
    expect(autoName([p('Mount Pond', 'water', 0)], 'n')).toBe('Mount Pond loop');
  });

  it('cleans names and finds generic words', () => {
    expect(cleanPlaceName('Waterplay (Cock Pond)')).toBe('Cock Pond');
    expect(cleanPlaceName('Eagle Pond (east)')).toBe('Eagle Pond');
    expect(cleanPlaceName('The Rookery (gardens)')).toBe('The Rookery');
    expect(genericWord('Clapham Common')).toBe('Common');
    expect(genericWord('The Rookery')).toBeNull();
  });

  it('keeps names in a set distinct', () => {
    const names = nameLoops([
      { passed: [p('Clapham Common')], direction: 'n' },
      { passed: [p('Clapham Common')], direction: 's' },
      { passed: [], direction: 'e' },
      { passed: [], direction: 'e' },
    ]);
    expect(names).toEqual([
      'Clapham Common loop (north)',
      'Clapham Common loop (south)',
      'East loop',
      'East loop 2',
    ]);
  });

  it('takes the app’s words', () => {
    const format: NameFormat = { ...DEFAULT_NAME_FORMAT, loop: (n) => `Round ${n}` };
    expect(autoName([p('Clapham Common')], null, format)).toBe('Round Clapham Common');
  });
});

describe('loopDirection', () => {
  it('points from the start to the middle of the loop', () => {
    expect(loopDirection(lineM([0, 0], [0, 1000], [100, 1000], [0, 0]), START)).toBe('n');
    expect(loopDirection(lineM([0, 0], [800, -800], [900, -700], [0, 0]), START)).toBe('se');
    expect(loopDirection(lineM([0, 0], [50, 50], [0, 60], [0, 0]), START)).toBeNull();
  });
});

describe('on a real London tile', () => {
  const FIXTURES = new URL('../test-fixtures/', import.meta.url);
  const data = gunzipSync(readFileSync(new URL('14-8185-5451.pbf.gz', FIXTURES)));
  const context = contextFromTile(data, { z: 14, x: 8185, y: 5451 });
  const loops = JSON.parse(readFileSync(new URL('loops.json', FIXTURES), 'utf8')) as {
    claphamCommon: { coordinates: Line };
  };

  it('names the Clapham fixture loop after Clapham Common, with its park id', () => {
    const passed = placesPassed(loops.claphamCommon.coordinates, context.places, context.green);
    expect(passed[0]).toMatchObject({ name: 'Clapham Common', parkId: 'osm:r1290065' });
    expect(autoName(passed, null).startsWith('Clapham Common')).toBe(true);
  });
});
