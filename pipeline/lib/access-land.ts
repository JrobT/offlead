// Natural England's CRoW Act 2000 Access Layer (T41): England's open access land, as polygons.
//
// Licence: Open Government Licence v3.0, "© Natural England copyright. Contains Ordnance Survey
// data © Crown copyright and database right [year]" (docs/audits/open-access-land.md). The
// layer is "access land": Open Country, Registered Common Land and Section 16 dedicated land,
// with MoD byelaw land, section 28 exclusions, racecourses, aerodromes and the England Coast
// Path margin removed (the layer's own `descrip`).
//
// The download is one GeoJSON in WGS84 (CRS84), a FeatureCollection with one feature per
// line. This reader streams it line by line (it is over 300 MB), drops every property (the app
// needs only where the land is), and writes GeoJSON text sequence for tippecanoe. A file that
// declares EPSG:27700 is reprojected with the same transform the OS Greenspace reader uses.
import { execFileSync } from 'node:child_process';
import { createReadStream, createWriteStream, mkdirSync, readdirSync, statSync } from 'node:fs';
import { readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import { toWgs84 } from './os-greenspace';

/** The data service's GeoJSON download (the data.gov.uk record links to it). */
export const ACCESS_ZIP_URL =
  'https://environment.data.gov.uk/api/file/download?fileDataSetId=4603b96a-9f69-43ba-b3cf-76603a594a89&fileName=CRoW_Act_2000_Access_Layer.geojson.zip';
/** Where the download is cached (git-ignored `pipeline/out/downloads/`). */
export const ACCESS_ZIP_NAME = 'CRoW_Act_2000_Access_Layer.geojson.zip';

/** A whole-England file has about 42,000 features (2026); far fewer means a changed download. */
export const MIN_ACCESS_FEATURES = 10_000;
/** England, with a margin: a feature outside this box means the wrong CRS or the wrong file. */
const ENGLAND_BOUNDS: [number, number, number, number] = [-6.6, 49.8, 2, 55.9];

export type Bbox = [number, number, number, number];

export const accessAttribution = (year: number | string) =>
  `© Natural England copyright. Contains Ordnance Survey data © Crown copyright and database right ${year}`;

export type AccessCrs = 'wgs84' | 'bng';

/** The CRS a GeoJSON header declares: none or CRS84 / EPSG:4326 (WGS84), or EPSG:27700. */
export function crsOfHeader(header: string): AccessCrs {
  const m = /"crs"\s*:\s*\{[^}]*?"name"\s*:\s*"([^"]*)"/.exec(header);
  if (!m) return 'wgs84';
  const name = m[1]!;
  if (/27700/.test(name)) return 'bng';
  if (/CRS84|4326/.test(name)) return 'wgs84';
  throw new Error(`access layer declares an unsupported CRS "${name}" (expected CRS84 or 27700)`);
}

function mapPositions(g: Polygon | MultiPolygon, f: (p: Position) => Position) {
  return g.type === 'Polygon'
    ? { type: 'Polygon' as const, coordinates: g.coordinates.map((r) => r.map(f)) }
    : {
        type: 'MultiPolygon' as const,
        coordinates: g.coordinates.map((poly) => poly.map((r) => r.map(f))),
      };
}

function geometryBbox(g: Polygon | MultiPolygon): Bbox {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  for (const poly of polys) {
    for (const [x, y] of poly[0] ?? []) {
      w = Math.min(w, x!);
      e = Math.max(e, x!);
      s = Math.min(s, y!);
      n = Math.max(n, y!);
    }
  }
  return [w, s, e, n];
}

const touches = (a: Bbox, b: Bbox) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

export interface AccessReadStats {
  /** Features written. */
  features: number;
  /** Features skipped because they were outside `bbox` (a region run). */
  outside: number;
  /** Features that were not polygons (skipped). */
  notPolygons: number;
  /** The bounds of what was written [w, s, e, n]. */
  bounds: Bbox;
}

/**
 * Streams the layer's GeoJSON, calling `emit` with one property-less WGS84 polygon feature per
 * source feature. Throws when the file is not what the pipeline expects.
 */
export async function readAccessLand(
  path: string,
  emit: (f: Feature<Polygon | MultiPolygon>) => void,
  opts: { bbox?: Bbox } = {},
): Promise<AccessReadStats> {
  const head = await readHeader(path);
  const crs = crsOfHeader(head);
  const project = crs === 'bng' ? (p: Position) => toWgs84.forward(p) : null;
  const stats: AccessReadStats = {
    features: 0,
    outside: 0,
    notPolygons: 0,
    bounds: [Infinity, Infinity, -Infinity, -Infinity],
  };
  const rl = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  for await (const raw of rl) {
    // One feature per line: `{"type":"Feature",...},` (the last has no comma).
    if (!raw.startsWith('{"type":"Feature"')) continue;
    const line = raw.endsWith(',') ? raw.slice(0, -1) : raw;
    const feature = JSON.parse(line) as Feature;
    const g = feature.geometry;
    if (!g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon')) {
      stats.notPolygons++;
      continue;
    }
    const geometry = project ? mapPositions(g, project) : g;
    const box = geometryBbox(geometry);
    if (
      box[0] < ENGLAND_BOUNDS[0] ||
      box[1] < ENGLAND_BOUNDS[1] ||
      box[2] > ENGLAND_BOUNDS[2] ||
      box[3] > ENGLAND_BOUNDS[3]
    ) {
      throw new Error(
        `an access feature lies outside England (${box.map((v) => v.toFixed(3)).join(', ')}): ` +
          `wrong CRS or wrong file? Declared CRS: ${crs}`,
      );
    }
    if (opts.bbox && !touches(box, opts.bbox)) {
      stats.outside++;
      continue;
    }
    emit({ type: 'Feature', properties: {}, geometry });
    stats.features++;
    stats.bounds = [
      Math.min(stats.bounds[0], box[0]),
      Math.min(stats.bounds[1], box[1]),
      Math.max(stats.bounds[2], box[2]),
      Math.max(stats.bounds[3], box[3]),
    ];
  }
  const minimum = opts.bbox ? 1 : MIN_ACCESS_FEATURES;
  if (stats.features < minimum) {
    throw new Error(
      `only ${stats.features} access features read from ${path} (expected at least ${minimum}): ` +
        'has the download changed its layout (one feature per line)?',
    );
  }
  return stats;
}

async function readHeader(path: string): Promise<string> {
  const chunks: string[] = [];
  const rl = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  for await (const line of rl) {
    chunks.push(line);
    if (line.startsWith('{"type":"Feature"') || chunks.length > 20) break;
  }
  rl.close();
  return chunks.join('\n');
}

/** Writes the layer as GeoJSON text sequence (one feature per line) for tippecanoe. */
export async function writeAccessGeojsonSeq(
  geojson: string,
  out: string,
  opts: { bbox?: Bbox } = {},
): Promise<AccessReadStats> {
  const stream = createWriteStream(out);
  const stats = await readAccessLand(
    geojson,
    (f) => {
      stream.write(JSON.stringify(f) + '\n');
    },
    opts,
  );
  await new Promise((r) => stream.end(r));
  return stats;
}

/** Unzips the download into `outDir` (its own, empty folder) and returns the `.geojson` inside. */
export function unzipAccess(zip: string, outDir: string): string {
  mkdirSync(outDir, { recursive: true });
  execFileSync('unzip', ['-o', '-q', zip, '-d', outDir]);
  const file = readdirSync(outDir).find((f) => f.endsWith('.geojson'));
  if (!file) throw new Error(`no .geojson inside ${zip}`);
  return join(outDir, file);
}

interface AccessMeta {
  url: string;
  /** When the file was fetched (the server sends no ETag or Last-Modified). */
  fetchedAt: string;
  bytes: number;
}

/** A cached download is reused for this long: the layer is "notPlanned" for updates. */
const REUSE_DAYS = 30;

/**
 * The zip, downloaded once. The data service sends neither ETag nor Last-Modified, so a copy
 * fetched within REUSE_DAYS is used as it is; CI starts empty and always downloads.
 */
export async function downloadAccessZip(dest: string): Promise<void> {
  const metaPath = `${dest}.meta.json`;
  const have = await stat(dest).then(
    () => true,
    () => false,
  );
  if (have) {
    const meta = await readFile(metaPath, 'utf8').then(
      (s) => JSON.parse(s) as AccessMeta,
      () => null,
    );
    if (meta?.url === ACCESS_ZIP_URL) {
      const ageDays = (Date.now() - Date.parse(meta.fetchedAt)) / 86_400_000;
      if (ageDays >= 0 && ageDays < REUSE_DAYS) {
        console.log(`  cached (fetched ${meta.fetchedAt}, under ${REUSE_DAYS} days): ${dest}`);
        return;
      }
    }
  }
  const res = await fetch(ACCESS_ZIP_URL, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`GET ${ACCESS_ZIP_URL} -> HTTP ${res.status}`);
  const tmp = `${dest}.part`;
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(tmp));
  await rename(tmp, dest);
  const bytes = statSync(dest).size;
  const meta: AccessMeta = { url: ACCESS_ZIP_URL, fetchedAt: new Date().toISOString(), bytes };
  await writeFile(metaPath, JSON.stringify(meta, null, 2));
  console.log(`  downloaded ${(bytes / 1e6).toFixed(1)} MB: ${dest}`);
}

/** The year of the data we built from: the file's own modified date (the zip keeps it). */
export function dataYear(geojson: string): number {
  return statSync(geojson).mtime.getUTCFullYear();
}
