import { describe, expect, it } from 'vitest';
import { parseGpkgPolygons } from './os-greenspace';

/** Little-endian WKB writer for tiny hand-made fixtures. */
function wkbPolygon(rings: number[][][], type = 3): number[] {
  const b = Buffer.alloc(9);
  b.writeUInt8(1, 0);
  b.writeUInt32LE(type, 1);
  b.writeUInt32LE(rings.length, 5);
  const out = [...b];
  for (const ring of rings) {
    const n = Buffer.alloc(4);
    n.writeUInt32LE(ring.length, 0);
    out.push(...n);
    for (const [x, y] of ring) {
      const c = Buffer.alloc(16);
      c.writeDoubleLE(x!, 0);
      c.writeDoubleLE(y!, 8);
      out.push(...c);
    }
  }
  return out;
}

function wkbMulti(polys: number[][]): number[] {
  const b = Buffer.alloc(9);
  b.writeUInt8(1, 0);
  b.writeUInt32LE(6, 1);
  b.writeUInt32LE(polys.length, 5);
  return [...b, ...polys.flat()];
}

/** GP header: magic, version 0, flags, srs_id 27700, optional 32-byte XY envelope. */
function gpkg(wkb: number[], opts: { flags?: number; envelope?: boolean } = {}): Uint8Array {
  const flags = (opts.flags ?? 0x01) | (opts.envelope ? 0x02 : 0);
  const head = Buffer.alloc(8);
  head.write('GP', 0, 'latin1');
  head.writeUInt8(0, 2);
  head.writeUInt8(flags, 3);
  head.writeInt32LE(27700, 4);
  const env = opts.envelope ? Buffer.alloc(32) : Buffer.alloc(0);
  return new Uint8Array([...head, ...env, ...wkb]);
}

const square = [
  [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
    [0, 0],
  ],
];

describe('parseGpkgPolygons', () => {
  it('reads a polygon', () => {
    expect(parseGpkgPolygons(gpkg(wkbPolygon(square)))).toEqual([square]);
  });

  it('skips the envelope when the header has one', () => {
    expect(parseGpkgPolygons(gpkg(wkbPolygon(square), { envelope: true }))).toEqual([square]);
  });

  it('reads a multipolygon', () => {
    const blob = gpkg(wkbMulti([wkbPolygon(square), wkbPolygon(square)]));
    expect(parseGpkgPolygons(blob)).toHaveLength(2);
  });

  it('drops a polygon with zero rings as empty', () => {
    expect(parseGpkgPolygons(gpkg(wkbPolygon([])))).toEqual([]);
    expect(parseGpkgPolygons(gpkg(wkbMulti([wkbPolygon([]), wkbPolygon(square)])))).toEqual([
      square,
    ]);
  });

  it('treats the header empty flag as no geometry', () => {
    expect(parseGpkgPolygons(gpkg([], { flags: 0x01 | 0x10 }))).toEqual([]);
  });

  it('rejects ISO Z/M geometry types (1000+)', () => {
    expect(() => parseGpkgPolygons(gpkg(wkbPolygon(square, 1003)))).toThrow(/2D/);
  });

  it('rejects EWKB Z/M/SRID flags', () => {
    expect(() => parseGpkgPolygons(gpkg(wkbPolygon(square, 0x80000003)))).toThrow(/EWKB/);
    expect(() => parseGpkgPolygons(gpkg(wkbPolygon(square, 0x20000003)))).toThrow(/EWKB/);
  });

  it('rejects the extended GeoPackage geometry flag', () => {
    expect(() => parseGpkgPolygons(gpkg(wkbPolygon(square), { flags: 0x01 | 0x20 }))).toThrow(
      /extended/,
    );
  });

  it('rejects data that is not a GeoPackage geometry', () => {
    expect(() => parseGpkgPolygons(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toThrow(/not a Geo/);
  });

  it('rejects other WKB types', () => {
    expect(() => parseGpkgPolygons(gpkg(wkbPolygon(square, 2)))).toThrow(/unexpected WKB/);
  });
});
