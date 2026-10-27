// Dog-data pipeline (T22, SPEC F13).
//
//   pnpm pipeline:build -- --country gb                       full GB (CI)
//   pnpm pipeline:build -- --country gb --region greater-london   local, ~130 MB
//
// Flags: --baseline <file> (compare against another baseline),
//        --update-baseline (write this run's counts as the new baseline),
//        --skip-tiles (stop after the sanity check).
import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import bboxOf from '@turf/bbox';
import pointOnFeature from '@turf/point-on-feature';
import type { Feature, Geometry, MultiPolygon, Point, Polygon } from 'geojson';
import { checkDrops, formatTable, type Counts } from './lib/drop-check';
import { downloadCached, findOsGreenspace } from './lib/download';
import { readOsSites, unzip } from './lib/os-greenspace';
import { GridIndex, coveredFraction, type Bbox } from './lib/overlap';
import { greenKindFor, parkIdFor, pinTypeFor, type Tags } from './lib/tags';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'out');
const OS_ATTRIBUTION = 'Contains OS data © Crown copyright and database right';
const OSM_ATTRIBUTION = '© OpenStreetMap contributors';
/** An OS site that is at least this covered by one OSM polygon is an alias, not a new park. */
const OVERLAP_THRESHOLD = 0.8;
/** A category may fall this far below the baseline before the build fails. */
const MAX_DROP = 0.2;

interface RegionConfig {
  pbf: string;
  bbox?: Bbox;
}
interface CountryConfig extends RegionConfig {
  osGreenspace?: boolean;
  regions?: Record<string, RegionConfig>;
}

function parseArgs(argv: string[]) {
  const args = argv.filter((a) => a !== '--');
  const get = (name: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  return {
    country: get('country'),
    region: get('region') ?? process.env.DOG_DATA_REGION,
    baseline: get('baseline'),
    updateBaseline: args.includes('--update-baseline'),
    skipTiles: args.includes('--skip-tiles'),
  };
}

function run(cmd: string, args: string[], opts: { stdout?: string } = {}): Promise<void> {
  console.log(`  $ ${cmd} ${args.join(' ')}${opts.stdout ? ` > ${opts.stdout}` : ''}`);
  return new Promise((res, rej) => {
    const child = spawn(cmd, args, {
      stdio: ['ignore', opts.stdout ? 'pipe' : 'inherit', 'inherit'],
    });
    if (opts.stdout) child.stdout!.pipe(createWriteStream(opts.stdout));
    child.on('error', rej);
    child.on('close', (code) =>
      code === 0 ? res() : rej(new Error(`${cmd} exited with code ${code}`)),
    );
  });
}

function capture(cmd: string, args: string[]): Promise<string> {
  return new Promise((res, rej) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout!.on('data', (d) => (out += d));
    child.on('error', rej);
    child.on('close', (code) => (code === 0 ? res(out) : rej(new Error(`${cmd} exited ${code}`))));
  });
}

async function* lines(path: string): AsyncGenerator<string> {
  for await (const line of createInterface({
    input: createReadStream(path),
    crlfDelay: Infinity,
  })) {
    if (line.trim()) yield line;
  }
}

type OsmFeature = Feature<Geometry, Tags> & { id?: string };

async function buildCountry(
  country: string,
  regionName: string | undefined,
  opts: ReturnType<typeof parseArgs>,
) {
  const all = JSON.parse(await readFile(join(HERE, 'regions.json'), 'utf8')) as Record<
    string,
    CountryConfig
  >;
  const cfg = all[country];
  if (!cfg) throw new Error(`no entry for "${country}" in pipeline/regions.json`);
  const region = regionName ? cfg.regions?.[regionName] : undefined;
  if (regionName && !region) throw new Error(`unknown region "${regionName}" for ${country}`);
  const source = region ?? cfg;
  const key = regionName ? `${country}-${regionName}` : country;
  const work = join(OUT, 'work', key);
  await mkdir(work, { recursive: true });
  console.log(`\n== ${key} ==`);

  // A failed run must never leave last run's tiles behind for the upload step.
  await Promise.all(
    ['pins', 'green'].map((l) => rm(join(OUT, `${l}-${key}.pmtiles`), { force: true })),
  );

  // 1. Download (cached by ETag / Last-Modified).
  console.log('1. download');
  const pbf = join(OUT, 'downloads', `${key}.osm.pbf`);
  await downloadCached(source.pbf, pbf);
  const osmTimestamp = (
    await capture('osmium', ['fileinfo', '-g', 'header.option.timestamp', pbf])
  ).trim();

  // 2. Filter, then export to GeoJSON lines. osmium builds multipolygon areas
  //    from relations on export, and gives them ids like a<N> (decoded in lib/tags).
  console.log('2. osmium tags-filter + export');
  const filtered = join(work, 'filtered.osm.pbf');
  const exported = join(work, 'export.geojsonseq');
  await run('osmium', [
    'tags-filter',
    pbf,
    '-e',
    join(HERE, 'filters.osmium.txt'),
    '-o',
    filtered,
    '--overwrite',
  ]);
  await run('osmium', [
    'export',
    filtered,
    '--geometry-types=point,polygon',
    '-f',
    'geojsonseq',
    '-x',
    'print_record_separator=false',
    '--add-unique-id=type_id',
    '-o',
    exported,
    '--overwrite',
  ]);

  // 3. OS Open Greenspace (GB only).
  let os: GridIndex<{ id: string; name: string | null; kind: string }> | null = null;
  let osVersion: string | null = null;
  if (cfg.osGreenspace) {
    console.log('3. OS Open Greenspace');
    const dl = await findOsGreenspace();
    osVersion = dl.version;
    const zip = join(OUT, 'downloads', dl.fileName);
    await downloadCached(dl.url, zip, { md5: dl.md5 });
    const gpkg = unzip(zip, join(work, 'os'));
    const sites = readOsSites(gpkg, source.bbox);
    console.log(
      `  ${sites.length} OS sites${source.bbox ? ` inside bbox ${source.bbox.join(',')}` : ''}`,
    );
    os = new GridIndex();
    for (const s of sites) os.add({ id: s.id, name: s.name, kind: s.kind }, s.geometry);
  }

  // 4a. Match pass: which OS sites are >80% covered by an OSM polygon?
  //     Each OS site is aliased to its best-covering OSM polygon only.
  const best = new Map<string, { osm: string; frac: number; size: number }>();
  if (os) {
    console.log('4. matching OS sites to OSM parks');
    for await (const line of lines(exported)) {
      if (!line.includes('Polygon')) continue;
      const f = JSON.parse(line) as OsmFeature;
      const g = f.geometry as Polygon | MultiPolygon;
      if (!greenKindFor(f.properties ?? {})) continue;
      const parkId = parkIdFor(f.id);
      if (!parkId) continue;
      const bbox = bboxOf(f) as Bbox;
      const outerSize = (bbox[2] - bbox[0]) * (bbox[3] - bbox[1]);
      for (const site of os.query(bbox)) {
        const frac = coveredFraction(
          site.geometry,
          site.bbox,
          site.planar,
          g,
          bbox,
          OVERLAP_THRESHOLD,
        );
        if (frac <= OVERLAP_THRESHOLD) continue;
        const prev = best.get(site.item.id);
        // Highest coverage wins; on a tie the smaller (more specific) OSM polygon.
        if (
          !prev ||
          frac > prev.frac + 1e-6 ||
          (Math.abs(frac - prev.frac) <= 1e-6 && outerSize < prev.size)
        ) {
          best.set(site.item.id, { osm: parkId, frac, size: outerSize });
        }
      }
    }
  }
  const aliases = new Map<string, string[]>();
  for (const [osId, m] of best) {
    const list = aliases.get(m.osm) ?? [];
    list.push(`os:${osId}`);
    aliases.set(m.osm, list);
  }

  // 4b. Write pass: pins and green polygons as GeoJSON lines for tippecanoe.
  console.log('5. writing pins and green GeoJSON');
  const pinsPath = join(work, 'pins.geojsonseq');
  const greenPath = join(work, 'green.geojsonseq');
  const pinsOut = createWriteStream(pinsPath);
  const greenOut = createWriteStream(greenPath);
  const counts: Counts = {
    water: 0,
    dog_bin: 0,
    dog_park: 0,
    dog_pub: 0,
    bin: 0,
    green_osm: 0,
    green_os: 0,
    green_os_aliased: 0,
  };

  for await (const line of lines(exported)) {
    const f = JSON.parse(line) as OsmFeature;
    const tags = f.properties ?? {};
    const objectId = parkIdFor(f.id);
    if (!objectId) continue;
    const id = objectId; // same `osm:<type><id>` shape serves as pin id and park_id

    const pinType = pinTypeFor(tags);
    if (pinType) {
      const point: Feature<Point> =
        f.geometry.type === 'Point'
          ? (f as Feature<Point>)
          : (pointOnFeature(f as Feature<Polygon | MultiPolygon>) as Feature<Point>);
      const props: Record<string, string> = { id, type: pinType, source: 'osm' };
      if (tags.name) props.name = tags.name;
      pinsOut.write(
        JSON.stringify({ type: 'Feature', geometry: point.geometry, properties: props }) + '\n',
      );
      counts[pinType]!++;
    }

    const kind = greenKindFor(tags);
    if (kind && f.geometry.type !== 'Point') {
      const props: Record<string, string> = { park_id: id, kind, source: 'osm' };
      if (tags.name) props.name = tags.name;
      if (tags.dog) props.dog = tags.dog;
      const a = aliases.get(id);
      if (a) props.aliases = a.join(',');
      greenOut.write(
        JSON.stringify({ type: 'Feature', geometry: f.geometry, properties: props }) + '\n',
      );
      counts.green_osm!++;
    }
  }

  // OS sites that no OSM polygon covers are added as-is.
  if (os) {
    for (const { item, geometry } of os.sites) {
      if (best.has(item.id)) {
        counts.green_os_aliased!++;
        continue;
      }
      const props: Record<string, string> = {
        park_id: `os:${item.id}`,
        kind: item.kind,
        source: 'os',
      };
      if (item.name) props.name = item.name;
      greenOut.write(JSON.stringify({ type: 'Feature', geometry, properties: props }) + '\n');
      counts.green_os!++;
    }
  }
  await Promise.all([pinsOut, greenOut].map((s) => new Promise((r) => s.end(r))));

  // 5. Sanity check against the committed baseline.
  console.log('6. sanity check');
  const baselinePath = opts.baseline
    ? resolve(opts.baseline)
    : join(HERE, 'baselines', `${key}.counts.json`);
  const baseline: Counts | null = existsSync(baselinePath)
    ? (JSON.parse(await readFile(baselinePath, 'utf8')) as { counts: Counts }).counts
    : null;
  const rows = checkDrops(baseline, counts, MAX_DROP);
  const table = formatTable(rows);
  console.log(
    baseline ? `  baseline: ${baselinePath}` : '  no baseline yet: nothing to compare against',
  );
  console.log(table);

  const attribution = [OSM_ATTRIBUTION, ...(cfg.osGreenspace ? [OS_ATTRIBUTION] : [])];
  const summary = {
    country,
    region: regionName ?? null,
    builtAt: new Date().toISOString(),
    osmTimestamp,
    osGreenspaceVersion: osVersion,
    attribution,
    counts,
  };
  await writeFile(join(OUT, 'counts.json'), JSON.stringify(summary, null, 2) + '\n');
  await writeFile(join(OUT, `counts-${key}.table.txt`), table + '\n');
  if (opts.updateBaseline) {
    await mkdir(join(HERE, 'baselines'), { recursive: true });
    await writeFile(
      join(HERE, 'baselines', `${key}.counts.json`),
      JSON.stringify({ counts }, null, 2) + '\n',
    );
    console.log(`  wrote baseline pipeline/baselines/${key}.counts.json`);
  }

  const failed = rows.filter((r) => r.failed);
  if (failed.length) {
    throw new Error(
      `sanity check failed: ${failed.map((r) => `${r.category} ${(r.change! * 100).toFixed(1)}%`).join(', ')} ` +
        `(limit -${MAX_DROP * 100}%). No tiles were built.`,
    );
  }
  if (opts.skipTiles) return;

  // 6. Tiles.
  console.log('7. tippecanoe -> PMTiles');
  const suffix = regionName ? `${country}-${regionName}` : country;
  const pinsTiles = join(OUT, `pins-${suffix}.pmtiles`);
  const greenTiles = join(OUT, `green-${suffix}.pmtiles`);
  // Pins: every point kept at every zoom 10..16 (no dropping), so the app can trust what it reads.
  await run('tippecanoe', [
    '-o',
    pinsTiles,
    '--force',
    '-l',
    'pins',
    '-n',
    `pins-${suffix}`,
    '-Z10',
    '-z16',
    '-r1',
    '--no-feature-limit',
    '--no-tile-size-limit',
    '-q',
    `--description=Offlead dog pins (${key}). ${attribution.join('. ')}`,
    pinsPath,
  ]);
  // Green: simplified at low zooms, small polygons dropped as tiles fill up, full detail at z15.
  await run('tippecanoe', [
    '-o',
    greenTiles,
    '--force',
    '-l',
    'green',
    '-n',
    `green-${suffix}`,
    '-Z10',
    '-z15',
    '--simplification=8',
    '--simplify-only-low-zooms',
    '--drop-smallest-as-needed',
    '--detect-shared-borders',
    '-q',
    `--description=Offlead green spaces (${key}). ${attribution.join('. ')}`,
    greenPath,
  ]);
  for (const f of [pinsTiles, greenTiles]) {
    console.log('');
    await run('pmtiles', ['show', f]);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const countries = JSON.parse(await readFile(join(HERE, 'countries.json'), 'utf8')) as string[];
  const targets = opts.country ? [opts.country] : countries;
  if (opts.region && targets.length !== 1) throw new Error('--region needs --country');
  for (const country of targets) await buildCountry(country, opts.region, opts);
}

main().catch((err) => {
  console.error(`\nFAILED: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
