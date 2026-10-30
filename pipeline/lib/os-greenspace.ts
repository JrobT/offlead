// Reader for OS Open Greenspace, GeoPackage edition.
//
// No GDAL here: a GeoPackage is a SQLite file (read with node:sqlite) whose
// geometry column is a small header plus standard WKB. OS publishes it in
// British National Grid (EPSG:27700), so we reproject to WGS84 with proj4.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import proj4 from 'proj4';
import type { MultiPolygon, Polygon, Position } from 'geojson';
import { osKeep, osKind } from './tags';

// EPSG:27700 with the standard 7-parameter OSGB36 -> WGS84 Helmert shift.
// Good to a few metres, which is plenty for park outlines (OSTN15 would
// need a grid file).
const BNG =
  '+proj=tmerc +lat_0=49 +lon_0=-2 +k=0.9996012717 +x_0=400000 +y_0=-100000 +ellps=airy ' +
  '+towgs84=446.448,-125.157,542.06,0.15,0.247,0.842,-20.489 +units=m +no_defs';
export const toWgs84 = proj4(BNG, 'EPSG:4326');

export interface OsSite {
  /** OS feature id (a GUID). */
  id: string;
  name: string | null;
  /** Slug of the OS `function`, e.g. `public_park_or_garden`. */
  kind: string;
  geometry: Polygon | MultiPolygon;
}

export function unzip(zip: string, outDir: string): string {
  mkdirSync(outDir, { recursive: true });
  execFileSync('unzip', ['-o', '-q', zip, '-d', outDir]);
  const dataDir = join(outDir, 'Data');
  const gpkg = readdirSync(dataDir).find((f) => f.endsWith('.gpkg'));
  if (!gpkg) throw new Error(`no .gpkg inside ${zip}`);
  return join(dataDir, gpkg);
}

/** Decode a GeoPackage geometry blob (GP header + WKB) into BNG rings. */
export function parseGpkgPolygons(blob: Uint8Array): Position[][][] {
  const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  if (blob[0] !== 0x47 || blob[1] !== 0x50) throw new Error('not a GeoPackage geometry');
  const flags = blob[3]!;
  const envelopeBytes = [0, 32, 48, 48, 64][(flags >> 1) & 7];
  if (envelopeBytes === undefined) throw new Error('bad GeoPackage envelope flag');
  if (flags & 0x20) throw new Error('GeoPackage extended geometry types are not supported');
  if (flags & 0x10) return []; // empty geometry
  return parseWkbPolygons(dv, 8 + envelopeBytes).polys;
}

function parseWkbPolygons(dv: DataView, start: number): { polys: Position[][][]; end: number } {
  let o = start;
  const le = dv.getUint8(o) === 1;
  const rawType = dv.getUint32(o + 1, le);
  if (rawType & 0xe0000000) {
    throw new Error(`EWKB Z/M/SRID flags in WKB geometry type 0x${rawType.toString(16)}`);
  }
  if (rawType >= 1000) {
    throw new Error(`Z/M (ISO 1000+) WKB geometry type ${rawType} is not supported; expected 2D`);
  }
  const type = rawType;
  o += 5;
  if (type === 3) {
    const nRings = dv.getUint32(o, le);
    o += 4;
    const rings: Position[][] = [];
    for (let r = 0; r < nRings; r++) {
      const n = dv.getUint32(o, le);
      o += 4;
      const ring: Position[] = [];
      for (let i = 0; i < n; i++) {
        ring.push([dv.getFloat64(o, le), dv.getFloat64(o + 8, le)]);
        o += 16;
      }
      rings.push(ring);
    }
    // A polygon with no rings is empty: drop it.
    return { polys: rings.length ? [rings] : [], end: o };
  }
  if (type === 6) {
    const n = dv.getUint32(o, le);
    o += 4;
    const polys: Position[][][] = [];
    for (let i = 0; i < n; i++) {
      const sub = parseWkbPolygons(dv, o);
      polys.push(...sub.polys);
      o = sub.end;
    }
    return { polys, end: o };
  }
  throw new Error(`unexpected WKB geometry type ${type}`);
}

function toGeometry(polys: Position[][][]): Polygon | MultiPolygon {
  const ll = polys.map((rings) => rings.map((ring) => ring.map((p) => toWgs84.forward(p))));
  return ll.length === 1
    ? { type: 'Polygon', coordinates: ll[0]! }
    : { type: 'MultiPolygon', coordinates: ll };
}

/** The WKB reader is 2D only: refuse a file that declares Z or M values or another CRS. */
function assertPlanarBng(db: DatabaseSync): void {
  const row = db
    .prepare(
      "SELECT z, m, srs_id AS srs FROM gpkg_geometry_columns WHERE table_name = 'greenspace_site'",
    )
    .get() as { z: number; m: number; srs: number } | undefined;
  if (!row) throw new Error('greenspace_site is missing from gpkg_geometry_columns');
  if (row.z !== 0 || row.m !== 0) {
    throw new Error(`greenspace_site has z=${row.z} m=${row.m}; the reader only handles 2D`);
  }
  if (row.srs !== 27700) throw new Error(`expected EPSG:27700, file declares srs_id ${row.srs}`);
}

/**
 * Read the sites worth merging (see `osKeep`). With `bbox` ([w, s, e, n] in
 * WGS84) only sites whose envelope touches it are decoded, which is how the
 * local Greater London run clips the national file.
 */
export function readOsSites(gpkgPath: string, bbox?: [number, number, number, number]): OsSite[] {
  const db = new DatabaseSync(gpkgPath, { readOnly: true });
  try {
    assertPlanarBng(db);
    let where = '';
    const params: number[] = [];
    if (bbox) {
      // Envelope test through the GeoPackage R-tree, in BNG metres.
      const [w, s, e, n] = bbox;
      const corners = [
        [w, s],
        [w, n],
        [e, s],
        [e, n],
      ].map((c) => proj4('EPSG:4326', BNG, c as [number, number]));
      const xs = corners.map((c) => c[0]!);
      const ys = corners.map((c) => c[1]!);
      where =
        ' AND fid IN (SELECT id FROM rtree_greenspace_site_geometry WHERE maxx >= ? AND minx <= ? AND maxy >= ? AND miny <= ?)';
      params.push(Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys));
    }
    const rows = db
      .prepare(
        `SELECT id, function AS fn, distinctive_name_1 AS name, geometry FROM greenspace_site WHERE geometry IS NOT NULL${where}`,
      )
      .all(...params) as Array<{
      id: string;
      fn: string;
      name: string | null;
      geometry: Uint8Array;
    }>;
    const sites: OsSite[] = [];
    for (const r of rows) {
      if (!osKeep(r.fn)) continue;
      const polys = parseGpkgPolygons(r.geometry);
      if (polys.length === 0) continue;
      sites.push({
        id: r.id,
        name: r.name || null,
        kind: osKind(r.fn),
        geometry: toGeometry(polys),
      });
    }
    return sites;
  } finally {
    db.close();
  }
}
