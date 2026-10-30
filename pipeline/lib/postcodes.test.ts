import { findPostcode } from '@offlead/core';
import { describe, expect, it } from 'vitest';
import {
  buildAreaFiles,
  checkBuild,
  coarseCentroids,
  codePointToPoint,
  formatBtFile,
  groupByArea,
  metresBetween,
  osmPostcodePoint,
  parseCodePointLine,
  PAGES_MAX_FILE_BYTES,
} from './postcodes';

// Code-Point Open rows for public landmarks (never a personal postcode), in OS's own format.
const ROWS = [
  '"SW1A 1AA",10,529090,179645,"E92000001","E19000003","E18000007","","E09000033","E05013806"',
  '"SW1A 2AA",10,530047,179951,"E92000001","E19000003","E18000007","","E09000033","E05013806"',
  '"EH1 2NG",10,325066,673533,"S92000003","","S08000024","","S12000036","S13002929"',
  // Older releases padded short outward codes to 7 characters ("M1  1AE").
  '"M1  1AE",10,384756,398553,"E92000001","E19000001","E18000002","","E08000003","E05011376"',
  // No position (quality 90, at 0, 0): skipped.
  '"AB43 1AJ",90,0,0,"S92000003","","","","",""',
];

describe('Code-Point Open rows', () => {
  it('reads and normalises a row', () => {
    expect(parseCodePointLine(ROWS[3]!)).toEqual({
      postcode: 'M1 1AE',
      quality: 10,
      easting: 384756,
      northing: 398553,
    });
    expect(parseCodePointLine('')).toBeNull();
    expect(parseCodePointLine('"NOT A PC",10,1,2')).toBeNull();
    expect(parseCodePointLine('"SW1A 1AA",x,1,2')).toBeNull();
  });

  it('converts British National Grid to WGS84 within metres of the known place', () => {
    const palace = codePointToPoint(parseCodePointLine(ROWS[0]!)!)!;
    // Buckingham Palace, from the OS grid reference TQ 29090 79645.
    expect(metresBetween(palace, { lat: 51.50101, lng: -0.14156 })).toBeLessThan(15);
    const edinburgh = codePointToPoint(parseCodePointLine(ROWS[2]!)!)!;
    expect(edinburgh.lat).toBeCloseTo(55.95, 1);
    expect(edinburgh.lng).toBeCloseTo(-3.2, 1);
  });

  it('skips a postcode OS has no position for', () => {
    expect(codePointToPoint(parseCodePointLine(ROWS[4]!)!)).toBeNull();
  });
});

describe('area files', () => {
  const points = ROWS.map(parseCodePointLine).flatMap((r) => (r && codePointToPoint(r)) ?? []);

  it('groups postcodes by area, sorted', () => {
    expect([...groupByArea(points).keys()]).toEqual(['EH', 'M', 'SW']);
  });

  it('writes one file per area, plus BT from sector positions, and every postcode is found again', () => {
    const files = buildAreaFiles(points, {
      sectors: { 'BT1 5': [545_978, -59_305] },
      districts: { BT1: [545_995, -59_287] },
    });
    expect(files.map((f) => [f.area, f.postcodes])).toEqual([
      ['BT', 0],
      ['EH', 1],
      ['M', 1],
      ['SW', 2],
    ]);
    for (const p of points) {
      const file = files.find((f) => p.postcode.startsWith(f.area))!;
      const found = findPostcode(file.shard, p.postcode)!;
      expect(metresBetween(found.point, p)).toBeLessThan(10);
    }
    expect(findPostcode(files[0]!.shard, 'BT1 5GS')?.precision).toBe('sector');
  });

  it('refuses BT rows in Code-Point Open (they would hide the sector file)', () => {
    expect(() => buildAreaFiles([{ postcode: 'BT1 5GS', lat: 54.6, lng: -5.93 }], null)).toThrow();
  });

  it('fails a build that is too small, has areas missing or a file over the Pages limit', () => {
    const files = [
      { area: 'SW', bytes: 1000, postcodes: 10 },
      { area: 'B', bytes: PAGES_MAX_FILE_BYTES + 1, postcodes: 10 },
    ];
    const check = checkBuild({ files, minPostcodes: 100, expectedAreas: 3 });
    expect(check.ok).toBe(false);
    expect(check.problems).toHaveLength(3);
    expect(checkBuild({ files: files.slice(0, 1), minPostcodes: 10, expectedAreas: 1 }).ok).toBe(
      true,
    );
  });
});

describe('Northern Ireland sectors from OpenStreetMap', () => {
  const at = (postcode: string, lat: number, lng: number) => ({ postcode, lat, lng });

  it('reads a postcode and a position from an address point or a building outline', () => {
    expect(
      osmPostcodePoint({
        properties: { 'addr:postcode': 'bt1 5gs' },
        geometry: { type: 'Point', coordinates: [-5.93, 54.6] },
      }),
    ).toEqual(at('BT1 5GS', 54.6, -5.93));
    const square = [
      [-5.94, 54.59],
      [-5.92, 54.59],
      [-5.92, 54.61],
      [-5.94, 54.61],
      [-5.94, 54.59],
    ];
    expect(
      osmPostcodePoint({
        properties: { postal_code: 'BT1 5GS' },
        geometry: { type: 'Polygon', coordinates: [square] },
      }),
    ).toMatchObject({ postcode: 'BT1 5GS', lat: expect.closeTo(54.6, 6) });
  });

  it('ignores GB postcodes, Eircodes, junk and points outside Northern Ireland', () => {
    const point = (pc: string, lng = -5.93, lat = 54.6) => ({
      properties: { 'addr:postcode': pc },
      geometry: { type: 'Point', coordinates: [lng, lat] },
    });
    expect(osmPostcodePoint(point('SW1A 1AA'))).toBeNull();
    expect(osmPostcodePoint(point('D02 X285'))).toBeNull();
    expect(osmPostcodePoint(point('BT1'))).toBeNull();
    expect(osmPostcodePoint(point('BT1 5GS', -0.12, 51.5))).toBeNull();
    expect(osmPostcodePoint({ properties: {}, geometry: null })).toBeNull();
  });

  it('takes the median of each sector and district, dropping a far-off mistake', () => {
    const points = [
      at('BT1 5AA', 54.6, -5.93),
      at('BT1 5AB', 54.601, -5.931),
      at('BT1 5AD', 54.602, -5.932),
      // A mistyped tag 60 km away: dropped before the medians.
      at('BT1 5AE', 55.1, -6.5),
      at('BT1 1AA', 54.6, -5.92),
      at('BT1 1AB', 54.6, -5.92),
      // Too few points for a sector or district of their own.
      at('BT9 1AA', 54.57, -5.95),
    ];
    const { sectors, districts } = coarseCentroids(points);
    expect(sectors).toEqual({ 'BT1 5': [546_010, -59_310] });
    expect(Object.keys(districts)).toEqual(['BT1']);
  });

  it('writes the sector file one entry per line, as Prettier would', () => {
    const text = formatBtFile({
      source: 's',
      licence: 'l',
      attribution: 'a',
      dataDate: '2026-10-28',
      addressPoints: 3,
      sectors: { 'BT1 5': [546_010, -59_310] },
      districts: { BT1: [546_000, -59_300] },
    });
    expect(text).toContain('    "BT1 5": [546010, -59310]\n');
    expect(JSON.parse(text)).toMatchObject({ districts: { BT1: [546_000, -59_300] } });
  });
});
