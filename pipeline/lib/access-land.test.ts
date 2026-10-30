import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import proj4 from 'proj4';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accessAttribution,
  crsOfHeader,
  MIN_ACCESS_FEATURES,
  readAccessLand,
  writeAccessGeojsonSeq,
} from './access-land';

let dir = '';
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'offlead-access-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// Public places: Dartmoor, Devon (open access land) and a square near Kendal, Cumbria.
const square = (lng: number, lat: number, d = 0.01): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [lng, lat],
      [lng + d, lat],
      [lng + d, lat + d],
      [lng, lat + d],
      [lng, lat],
    ],
  ],
});

const feature = (geometry: Polygon | MultiPolygon | { type: 'Point'; coordinates: number[] }) =>
  JSON.stringify({
    type: 'Feature',
    properties: { descrip: 'Access Land - Combined', oc: 'Yes', rcl: 'No', map_area: 3 },
    geometry,
  });

/** The data service's layout: a header, then one feature per line, the last without a comma. */
function geojson(
  name: string,
  features: string[],
  crs = '{ "type": "name", "properties": { "name": "urn:ogc:def:crs:OGC:1.3:CRS84" } }',
): string {
  const path = join(dir, name);
  const header = `{\n"type": "FeatureCollection",\n"name": "x",\n"crs": ${crs},\n"features": [\n`;
  writeFileSync(path, header + features.join(',\n') + '\n]\n}\n');
  return path;
}

describe('crsOfHeader', () => {
  it('reads CRS84 and EPSG:4326 as WGS84, EPSG:27700 as British National Grid, none as WGS84', () => {
    expect(
      crsOfHeader(
        '"crs": { "type": "name", "properties": { "name": "urn:ogc:def:crs:OGC:1.3:CRS84" } },',
      ),
    ).toBe('wgs84');
    expect(crsOfHeader('"crs": { "properties": { "name": "EPSG:4326" } }')).toBe('wgs84');
    expect(crsOfHeader('"crs": { "properties": { "name": "urn:ogc:def:crs:EPSG::27700" } }')).toBe(
      'bng',
    );
    expect(crsOfHeader('{ "type": "FeatureCollection", "features": [')).toBe('wgs84');
  });

  it('refuses another CRS rather than guess', () => {
    expect(() => crsOfHeader('"crs": { "properties": { "name": "EPSG:3857" } }')).toThrow(
      /unsupported CRS/,
    );
  });
});

describe('readAccessLand', () => {
  it('streams one polygon feature per line, with no properties', async () => {
    const file = geojson('a.geojson', [
      feature(square(-3.97, 50.58)),
      feature({
        type: 'MultiPolygon',
        coordinates: [square(-2.75, 54.3).coordinates, square(-2.7, 54.31).coordinates],
      }),
    ]);
    const out: Feature<Polygon | MultiPolygon>[] = [];
    const stats = await readAccessLand(file, (f) => out.push(f), { bbox: [-6, 49, 2, 56] });
    expect(stats.features).toBe(2);
    expect(out.map((f) => f.geometry.type)).toEqual(['Polygon', 'MultiPolygon']);
    expect(out.every((f) => Object.keys(f.properties ?? {}).length === 0)).toBe(true);
    expect(stats.bounds[0]).toBeCloseTo(-3.97, 5);
    expect(stats.bounds[3]).toBeCloseTo(54.32, 5);
  });

  it('skips anything that is not a polygon, and what is outside the box of a region run', async () => {
    const file = geojson('b.geojson', [
      feature(square(-3.97, 50.58)),
      feature({ type: 'Point', coordinates: [-3.9, 50.5] }),
      feature(square(-2.75, 54.3)),
    ]);
    const out: Feature[] = [];
    const stats = await readAccessLand(file, (f) => out.push(f), {
      bbox: [-4.2, 50.3, -3.6, 50.9],
    });
    expect(stats).toMatchObject({ features: 1, notPolygons: 1, outside: 1 });
  });

  it('reprojects a file declared in British National Grid to WGS84', async () => {
    const [x, y] = proj4(
      '+proj=tmerc +lat_0=49 +lon_0=-2 +k=0.9996012717 +x_0=400000 +y_0=-100000 +ellps=airy ' +
        '+towgs84=446.448,-125.157,542.06,0.15,0.247,0.842,-20.489 +units=m +no_defs',
      [-3.97, 50.58],
    ) as [number, number];
    const bng: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [x, y],
          [x + 500, y],
          [x + 500, y + 500],
          [x, y + 500],
          [x, y],
        ],
      ],
    };
    const file = geojson('c.geojson', [feature(bng)], '{ "properties": { "name": "EPSG:27700" } }');
    const out: Feature<Polygon | MultiPolygon>[] = [];
    await readAccessLand(file, (f) => out.push(f), { bbox: [-6, 49, 2, 56] });
    const [lng, lat] = (out[0]!.geometry as Polygon).coordinates[0]![0]!;
    expect(lng).toBeCloseTo(-3.97, 3);
    expect(lat).toBeCloseTo(50.58, 3);
  });

  it('fails when a feature lies outside England (the wrong CRS or the wrong file)', async () => {
    // BNG metres read as degrees.
    const file = geojson('d.geojson', [feature(square(300000, 100000, 500))]);
    await expect(readAccessLand(file, () => undefined)).rejects.toThrow(/outside England/);
  });

  it('fails on a layout it does not know, or far too few features, rather than ship a thin layer', async () => {
    const one = geojson('e.geojson', [feature(square(-3.97, 50.58))]);
    await expect(readAccessLand(one, () => undefined)).rejects.toThrow(
      new RegExp(`only 1 access features.*at least ${MIN_ACCESS_FEATURES}`),
    );
    const oneLine = join(dir, 'f.geojson');
    writeFileSync(
      oneLine,
      `{"type":"FeatureCollection","features":[${feature(square(-3.97, 50.58))}]}`,
    );
    await expect(
      readAccessLand(oneLine, () => undefined, { bbox: [-6, 49, 2, 56] }),
    ).rejects.toThrow(/only 0 access features/);
  });
});

describe('writeAccessGeojsonSeq', () => {
  it('writes GeoJSON text sequence: one compact feature per line', async () => {
    const file = geojson('g.geojson', [
      feature(square(-3.97, 50.58)),
      feature(square(-2.75, 54.3)),
    ]);
    const out = join(dir, 'g.geojsonseq');
    await writeAccessGeojsonSeq(file, out, { bbox: [-6, 49, 2, 56] });
    const lines = (await readFile(out, 'utf8')).trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]!)).toMatchObject({ type: 'Feature', properties: {} });
  });
});

describe('accessAttribution', () => {
  it('is the record’s attribution line with the year filled in', () => {
    expect(accessAttribution(2026)).toBe(
      '© Natural England copyright. Contains Ordnance Survey data © Crown copyright and database right 2026',
    );
  });
});
