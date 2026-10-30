// Postcode files for the app's own lookup (no third party).
//
//   pnpm --filter @offlead/pipeline postcodes:build
//   pnpm --filter @offlead/pipeline postcodes:build -- --out <dir>
//
// Downloads OS Code-Point Open (Open Government Licence, no key or account:
// OS Downloads API), checks its md5, converts British National Grid to WGS84,
// and writes one file per postcode area to apps/web/public/pc/<release>/,
// plus BT (Northern Ireland) from the committed sector positions in
// data/bt-sectors.json (OpenStreetMap, ODbL; refreshed by postcodes-bt.ts).
// The app fetches only the typed postcode's area file from our own site.
// apps/web/public/pc/ is git-ignored: it is built before `vite build`
// (scripts/build-web-release.sh) and served as static files.
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { findPostcode, postcodeArea, type PostcodePoint } from '@offlead/core';
import { downloadCached } from './lib/download';
import {
  LANDMARKS,
  buildAreaFiles,
  checkBuild,
  codePointToPoint,
  metresBetween,
  parseCodePointLine,
  type BtSectorsFile,
} from './lib/postcodes';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'out');
const DEFAULT_DEST = resolve(HERE, '../apps/web/public/pc');
const BT_FILE = join(HERE, 'data/bt-sectors.json');
const PRODUCT = 'https://api.os.uk/downloads/v1/products/CodePointOpen';
/** Code-Point Open lists about 1.75 million postcodes with a position; far fewer means a broken download. */
const MIN_POSTCODES = 1_600_000;
/** 120 GB areas in Code-Point Open, plus BT. */
const EXPECTED_AREAS = 121;

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function findCodePoint() {
  const [product, list] = await Promise.all([
    getJson<{ version?: string }>(PRODUCT),
    getJson<Record<string, string>[]>(`${PRODUCT}/downloads`),
  ]);
  const csv = list.find((d) => d.format === 'CSV' && d.area === 'GB');
  if (!csv?.url || !csv.md5)
    throw new Error('OS Downloads API no longer lists a GB CSV for Code-Point Open');
  return { url: csv.url, md5: csv.md5, version: product.version ?? 'unknown' };
}

async function readCodePoint(csvDir: string) {
  const points: PostcodePoint[] = [];
  let rows = 0;
  let noPosition = 0;
  for (const name of (await readdir(csvDir)).filter((f) => f.endsWith('.csv')).sort()) {
    const lines = createInterface({ input: createReadStream(join(csvDir, name)) });
    for await (const line of lines) {
      const row = parseCodePointLine(line);
      if (!row) continue;
      rows++;
      const point = codePointToPoint(row);
      if (point) points.push(point);
      else noPosition++;
    }
  }
  return { points, rows, noPosition };
}

const kb = (n: number) => `${(n / 1024).toFixed(0)} KB`;
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

async function main() {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const outFlag = args.indexOf('--out');
  const dest = outFlag >= 0 && args[outFlag + 1] ? resolve(args[outFlag + 1]!) : DEFAULT_DEST;

  console.log('Code-Point Open: finding the current release (OS Downloads API, no key)');
  const cp = await findCodePoint();
  const zip = join(OUT, 'downloads/codepo_gb.zip');
  await downloadCached(cp.url, zip, { md5: cp.md5 });
  const unzipped = join(OUT, 'codepo');
  await rm(unzipped, { recursive: true, force: true });
  await mkdir(unzipped, { recursive: true });
  execFileSync('unzip', ['-o', '-q', zip, '-d', unzipped]);
  const licence = await readFile(join(unzipped, 'Doc/licence.txt'), 'latin1');
  const year = /Ordnance Survey data . Crown copyright and database right (\d{4})/.exec(
    licence,
  )?.[1];
  if (!year) throw new Error('Code-Point Open licence.txt no longer has the OS attribution line');

  const gb = await readCodePoint(join(unzipped, 'Data/CSV'));
  console.log(`  ${gb.rows} rows, ${gb.points.length} with a position, ${gb.noPosition} without`);

  let bt: BtSectorsFile | null = null;
  if (existsSync(BT_FILE)) {
    bt = JSON.parse(await readFile(BT_FILE, 'utf8')) as BtSectorsFile;
    console.log(
      `  BT: ${Object.keys(bt.sectors).length} sectors, ${Object.keys(bt.districts).length} districts (OpenStreetMap, ${bt.dataDate})`,
    );
  } else {
    console.warn(`  no ${BT_FILE}: Northern Ireland postcodes will not be found`);
  }

  const files = buildAreaFiles(gb.points, bt);
  const bodies = files.map((f) => ({ ...f, body: JSON.stringify(f.shard) }));
  const sized = bodies.map((f) => ({
    area: f.area,
    postcodes: f.postcodes,
    bytes: Buffer.byteLength(f.body),
    gzip: gzipSync(f.body, { level: 9 }).length,
  }));
  const check = checkBuild({
    files: sized,
    minPostcodes: MIN_POSTCODES,
    expectedAreas: EXPECTED_AREAS,
  });
  for (const l of LANDMARKS) {
    const file = files.find((f) => f.area === postcodeArea(l.postcode));
    const found = file && findPostcode(file.shard, l.postcode);
    const off = found ? metresBetween(found.point, l) : Infinity;
    if (off > l.withinMetres)
      check.problems.push(`${l.postcode} is ${off.toFixed(0)} m from where it should be`);
    else
      console.log(
        `  ${l.postcode}: ${found!.point.lat}, ${found!.point.lng} (${off.toFixed(0)} m from the known place)`,
      );
  }
  if (check.problems.length > 0) {
    throw new Error(`postcode build failed its checks:\n  ${check.problems.join('\n  ')}`);
  }

  // The release name changes whenever any file does, so the files can be cached forever.
  const hash = createHash('sha256');
  for (const f of bodies) hash.update(f.area).update(f.body);
  const release = `${cp.version}-${hash.digest('hex').slice(0, 8)}`;
  await rm(dest, { recursive: true, force: true });
  const dir = join(dest, release);
  await mkdir(dir, { recursive: true });
  for (const f of bodies) await writeFile(join(dir, `${f.area}.json`), f.body);
  const index = {
    release,
    areas: files.map((f) => f.area),
    sources: {
      gb: {
        name: 'OS Code-Point Open',
        version: cp.version,
        licence: 'Open Government Licence v3.0',
        attribution: [
          `Contains OS data © Crown copyright and database right ${year}`,
          `Contains Royal Mail data © Royal Mail copyright and database right ${year}`,
          `Contains National Statistics data © Crown copyright and database right ${year}`,
        ],
      },
      bt: bt && {
        name: bt.source,
        licence: bt.licence,
        attribution: bt.attribution,
        date: bt.dataDate,
      },
    },
  };
  await writeFile(join(dir, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);

  const total = sized.reduce((n, f) => n + f.bytes, 0);
  const totalGzip = sized.reduce((n, f) => n + f.gzip, 0);
  const lines = [
    `release ${release}: ${files.length} areas, ${gb.points.length} postcodes`,
    `total ${mb(total)} (${mb(totalGzip)} gzipped)`,
    'area  postcodes      bytes       gzip',
    ...sized.map(
      (f) =>
        `${f.area.padEnd(4)} ${String(f.postcodes).padStart(10)} ${kb(f.bytes).padStart(10)} ${kb(f.gzip).padStart(10)}`,
    ),
  ];
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, 'postcodes-report.txt'), `${lines.join('\n')}\n`);
  const biggest = [...sized].sort((a, b) => b.bytes - a.bytes).slice(0, 5);
  console.log(`Wrote ${dir}`);
  console.log(`  ${lines[1]}`);
  console.log(
    `  largest: ${biggest.map((f) => `${f.area} ${kb(f.bytes)} (${kb(f.gzip)} gz)`).join(', ')}`,
  );
  console.log(`  per-area table: ${join(OUT, 'postcodes-report.txt')}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
