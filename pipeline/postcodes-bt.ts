// Northern Ireland (BT) postcode sectors from OpenStreetMap, for the app's own
// postcode lookup.
//
//   pnpm --filter @offlead/pipeline postcodes:bt
//
// OS Code-Point Open covers Great Britain only. The full NI postcode lists
// (ONSPD's NI rows, LPS's Central Postcode Directory, OS's NI postcode units)
// are under licences that don't allow use in an app like ours, so we take
// sector and district positions from OpenStreetMap's tagged addresses (ODbL):
// the median of each sector's addresses. Run it now and then (sectors rarely
// change); it rewrites data/bt-sectors.json (committed, small), which
// postcodes.ts reads on every build. Needs osmium; downloads Geofabrik's
// Ireland and Northern Ireland extract (about 420 MB, cached in out/downloads).
import { execFileSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import type { PostcodePoint } from '@offlead/core';
import { downloadCached } from './lib/download';
import {
  coarseCentroids,
  formatBtFile,
  osmPostcodePoint,
  type BtSectorsFile,
} from './lib/postcodes';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'out');
const PBF_URL = 'https://download.geofabrik.de/europe/ireland-and-northern-ireland-latest.osm.pbf';
/** About 80 BT districts exist; far fewer means a broken extract. */
const MIN_DISTRICTS = 70;

async function main() {
  const pbf = join(OUT, 'downloads/ireland-and-northern-ireland.osm.pbf');
  await downloadCached(PBF_URL, pbf, { md5Url: `${PBF_URL}.md5` });
  const work = join(OUT, 'postcodes-bt');
  await mkdir(work, { recursive: true });
  const filtered = join(work, 'postcodes.osm.pbf');
  const seq = join(work, 'postcodes.geojsonseq');
  execFileSync('osmium', [
    'tags-filter',
    '-O',
    '-o',
    filtered,
    pbf,
    'nwr/addr:postcode',
    'nwr/postal_code',
  ]);
  execFileSync('osmium', [
    'export',
    '-O',
    '-f',
    'geojsonseq',
    '--geometry-types=point,polygon',
    '-o',
    seq,
    filtered,
  ]);
  const timestamp = execFileSync('osmium', [
    'fileinfo',
    '-g',
    'header.option.osmosis_replication_timestamp',
    pbf,
  ])
    .toString()
    .trim();

  const points: PostcodePoint[] = [];
  for await (const raw of createInterface({ input: createReadStream(seq) })) {
    // geojsonseq starts each record with an RS character (0x1e).
    const line = (raw.startsWith('\u001e') ? raw.slice(1) : raw).trim();
    if (!line) continue;
    const point = osmPostcodePoint(JSON.parse(line) as Parameters<typeof osmPostcodePoint>[0]);
    if (point) points.push(point);
  }
  const { sectors, districts } = coarseCentroids(points);
  const nDistricts = Object.keys(districts).length;
  if (nDistricts < MIN_DISTRICTS) {
    throw new Error(
      `only ${nDistricts} BT districts from OpenStreetMap (expected ${MIN_DISTRICTS}+)`,
    );
  }
  const file: BtSectorsFile = {
    source: 'OpenStreetMap addresses (Geofabrik Ireland and Northern Ireland extract)',
    licence: 'Open Database Licence (ODbL) 1.0',
    attribution: '© OpenStreetMap contributors',
    dataDate: timestamp.slice(0, 10) || 'unknown',
    addressPoints: points.length,
    sectors,
    districts,
  };
  await writeFile(join(HERE, 'data/bt-sectors.json'), formatBtFile(file));
  console.log(
    `BT: ${points.length} tagged addresses -> ${Object.keys(sectors).length} sectors, ${nDistricts} districts (${file.dataDate})`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
