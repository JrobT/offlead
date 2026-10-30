// Builds `access-<key>.pmtiles` (T41): England's open access land as polygons, one layer
// `access`, one zoom (z11), no properties. The app tests a loop's line against the polygons on
// the phone (packages/core/src/accessLand.ts), so nothing about the loop reaches a server.
//
// One zoom, because the app reads at the archive's top zoom and a single level keeps the file
// small: z11 tiles are about 12 km wide, and with `--simplification=2` the edge is within about
// 6 m of the source (the layer's own accuracy is no better). Measured on the 2026-10 layer:
// 42,054 features (296 MB as GeoJSON text) become a 2.0 MB archive, 994 tiles, largest tile
// 23 KB gzipped, far under the Worker's 2 MiB range.
import { spawn } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  accessAttribution,
  ACCESS_ZIP_NAME,
  dataYear,
  downloadAccessZip,
  unzipAccess,
  writeAccessGeojsonSeq,
  type Bbox,
} from './access-land';

export const ACCESS_ZOOM = 11;
export const ACCESS_SIMPLIFICATION = 2;

export function run(cmd: string, args: string[]): Promise<void> {
  console.log(`  $ ${cmd} ${args.join(' ')}`);
  return new Promise((res, rej) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'inherit', 'inherit'] });
    child.on('error', rej);
    child.on('close', (code) =>
      code === 0 ? res() : rej(new Error(`${cmd} exited with code ${code}`)),
    );
  });
}

export interface AccessBuildOptions {
  /** `pipeline/out`: where the archive lands and where downloads are cached. */
  outDir: string;
  /** Scratch folder for the unzipped layer and the GeoJSON text sequence. */
  workDir: string;
  /** `gb`, or `gb-greater-london` for a region run: names the archive `access-<key>.pmtiles`. */
  key: string;
  /** A GeoJSON file used as it is: no download, never written to. */
  geojson?: string;
  /** A downloaded zip used as it is: no download. */
  zip?: string;
  /** Keep only features that touch this box (a region run). */
  bbox?: Bbox;
}

export interface AccessBuildResult {
  file: string;
  features: number;
  year: number;
  attribution: string;
}

export async function buildAccessLand(opts: AccessBuildOptions): Promise<AccessBuildResult> {
  const file = join(opts.outDir, `access-${opts.key}.pmtiles`);
  // A failed run must never leave last run's archive behind for the upload step.
  await rm(file, { force: true });
  await mkdir(opts.workDir, { recursive: true });

  let geojson: string;
  if (opts.geojson) {
    geojson = resolve(opts.geojson);
    console.log(`  using ${geojson} (no download)`);
  } else {
    let zip: string;
    if (opts.zip) {
      zip = resolve(opts.zip);
      console.log(`  using ${zip} (no download)`);
    } else {
      zip = join(opts.outDir, 'downloads', ACCESS_ZIP_NAME);
      await mkdir(join(opts.outDir, 'downloads'), { recursive: true });
      await downloadAccessZip(zip);
    }
    const unzipped = join(opts.workDir, 'unzipped');
    await rm(unzipped, { recursive: true, force: true });
    geojson = unzipAccess(zip, unzipped);
  }

  const year = dataYear(geojson);
  const attribution = accessAttribution(year);
  const seq = join(opts.workDir, 'access.geojsonseq');
  const stats = await writeAccessGeojsonSeq(geojson, seq, { bbox: opts.bbox });
  console.log(
    `  ${stats.features} access-land features` +
      (opts.bbox ? ` (${stats.outside} outside ${opts.bbox.join(',')})` : ''),
  );

  await run('tippecanoe', [
    '-o',
    file,
    '--force',
    '-l',
    'access',
    '-n',
    `access-${opts.key}`,
    `-Z${ACCESS_ZOOM}`,
    `-z${ACCESS_ZOOM}`,
    `--simplification=${ACCESS_SIMPLIFICATION}`,
    '--no-feature-limit',
    '--no-tile-size-limit',
    '-q',
    `--attribution=${attribution}`,
    `--description=Offlead open access land (${opts.key}), CRoW Act 2000 Access Layer, Natural England, Open Government Licence v3.0. ${attribution}`,
    seq,
  ]);
  // Only the archive is wanted; the text sequence is as big as the download.
  await rm(seq, { force: true });
  await rm(join(opts.workDir, 'unzipped'), { recursive: true, force: true });
  return { file, features: stats.features, year, attribution };
}
