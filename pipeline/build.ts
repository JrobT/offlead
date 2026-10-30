// Dog-data pipeline (T22, SPEC F13).
//
//   pnpm pipeline:build -- --country gb                       full GB (CI)
//   pnpm pipeline:build -- --country gb --region greater-london   local, ~130 MB
//
// Flags: --pbf <file> (use this extract, read-only: no download, no network for it),
//        --os-zip <file> (use this OS Open Greenspace zip: no OS Downloads API call),
//        --baseline <file> (compare against another baseline),
//        --update-baseline (write this run's counts as the new baseline),
//        --access-geojson <file> / --access-zip <file> (use this CRoW access layer as it is: no
//        download; see lib/access-land.ts), --skip-access (no open access land archive),
//        --skip-tiles (stop after the sanity check),
//        --skip-check (CI: don't compare with a committed baseline; see check.ts).
import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import bboxOf from '@turf/bbox';
import pointOnFeature from '@turf/point-on-feature';
import type { Feature, Geometry, MultiPolygon, Point, Polygon } from 'geojson';
import { buildAccessLand, type AccessBuildResult } from './lib/access-build';
import { checkDrops, formatTable, type Counts } from './lib/drop-check';
import { downloadCached, findOsGreenspace } from './lib/download';
import { readOsSites, unzip } from './lib/os-greenspace';
import { AliasSelector, OVERLAP_THRESHOLD } from './lib/alias';
import { GridIndex, areaM2, intersectionArea, type Bbox } from './lib/overlap';
import {
  ALIAS_KINDS,
  avoidKindFor,
  dogRuleFor,
  gardenBigEnough,
  greenKindFor,
  isLinearWay,
  parkIdFor,
  pinTypeFor,
  type Tags,
} from './lib/tags';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'out');
const OS_ATTRIBUTION = 'Contains OS data © Crown copyright and database right';
const OSM_ATTRIBUTION = '© OpenStreetMap contributors';
/** A category may fall this far below the baseline before the build fails. */
const MAX_DROP = 0.2;

interface RegionConfig {
  pbf: string;
  bbox?: Bbox;
}
interface CountryConfig extends RegionConfig {
  osGreenspace?: boolean;
  /** Also build `access-<key>.pmtiles`: England's open access land (T41). */
  access?: boolean;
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
    pbf: get('pbf'),
    osZip: get('os-zip'),
    accessGeojson: get('access-geojson'),
    accessZip: get('access-zip'),
    skipAccess: args.includes('--skip-access'),
    updateBaseline: args.includes('--update-baseline'),
    skipTiles: args.includes('--skip-tiles'),
    skipCheck: args.includes('--skip-check'),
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
    ['pins', 'green', 'access'].map((l) => rm(join(OUT, `${l}-${key}.pmtiles`), { force: true })),
  );

  // Open access land (T41) first: it is the quick step, so a failed download shows at once
  // rather than after the long OSM build. England only, so a GB build holds it and a region
  // run clips it to the region's box.
  let access: AccessBuildResult | null = null;
  if (cfg.access && !opts.skipAccess && !opts.skipTiles) {
    console.log('0. open access land (CRoW Act 2000 Access Layer, England)');
    access = await buildAccessLand({
      outDir: OUT,
      workDir: join(work, 'access'),
      key,
      geojson: opts.accessGeojson,
      zip: opts.accessZip,
      bbox: region?.bbox,
    });
  }

  // 1. Download (cached by ETag / Last-Modified).
  console.log('1. download');
  // --pbf: an extract already on disk, used as it is (never written to, never re-downloaded).
  const pbf = opts.pbf ? resolve(opts.pbf) : join(OUT, 'downloads', `${key}.osm.pbf`);
  if (opts.pbf) console.log(`  using ${pbf} (--pbf: no download)`);
  else await downloadCached(source.pbf, pbf, { md5Url: `${source.pbf}.md5` });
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
    // Lines only for the dog rules on ways (a footpath marked dog=no); other lines are skipped below.
    '--geometry-types=point,linestring,polygon',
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
    let zip: string;
    if (opts.osZip) {
      zip = resolve(opts.osZip);
      console.log(`  using ${zip} (--os-zip: no download)`);
    } else {
      const dl = await findOsGreenspace();
      osVersion = dl.version;
      zip = join(OUT, 'downloads', dl.fileName);
      await downloadCached(dl.url, zip, { md5: dl.md5 });
    }
    const gpkg = unzip(zip, join(work, 'os'));
    const sites = readOsSites(gpkg, source.bbox);
    console.log(
      `  ${sites.length} OS sites${source.bbox ? ` inside bbox ${source.bbox.join(',')}` : ''}`,
    );
    os = new GridIndex();
    for (const s of sites) os.add({ id: s.id, name: s.name, kind: s.kind }, s.geometry);
  }

  // 4a. Match pass: which OS sites are >80% covered by a park-like OSM polygon?
  //     Each OS site is aliased to one OSM polygon only (see lib/alias.ts).
  const selector = new AliasSelector();
  if (os) {
    console.log('4. matching OS sites to OSM parks');
    for await (const line of lines(exported)) {
      if (!line.includes('Polygon')) continue;
      const f = JSON.parse(line) as OsmFeature;
      const g = f.geometry as Polygon | MultiPolygon;
      const kind = greenKindFor(f.properties ?? {});
      if (!kind || !ALIAS_KINDS.has(kind)) continue;
      const parkId = parkIdFor(f.id);
      if (!parkId) continue;
      const bbox = bboxOf(f) as Bbox;
      let osmArea: number | null = null;
      for (const site of os.query(bbox)) {
        const hit = intersectionArea(
          site.geometry,
          site.bbox,
          site.planar,
          g,
          bbox,
          OVERLAP_THRESHOLD,
        );
        if (!hit || hit.inter / hit.innerArea <= OVERLAP_THRESHOLD) continue;
        osmArea ??= areaM2(g);
        selector.offer({
          osId: site.item.id,
          osName: site.item.name,
          osmId: parkId,
          covOs: hit.inter / hit.innerArea,
          iou: hit.inter / (hit.innerArea + osmArea - hit.inter),
        });
      }
    }
  }
  const aliases = selector.byOsm();

  // 4b. Write pass: pins and green polygons as GeoJSON lines for tippecanoe.
  console.log('5. writing pins and green GeoJSON');
  const pinsPath = join(work, 'pins.geojsonseq');
  const greenPath = join(work, 'green.geojsonseq');
  const rulesPath = join(work, 'rules.geojsonseq');
  const avoidPath = join(OUT, `avoid-${key}.geojsonseq`);
  const pinsOut = createWriteStream(pinsPath);
  const greenOut = createWriteStream(greenPath);
  const rulesOut = createWriteStream(rulesPath);
  const avoidOut = createWriteStream(avoidPath);
  const counts: Counts = {
    water: 0,
    dog_bin: 0,
    dog_park: 0,
    dog_pub: 0,
    dog_cafe: 0,
    vet: 0,
    bag_dispenser: 0,
    bin: 0,
    avoid_playground: 0,
    avoid_school: 0,
    rule_no: 0,
    rule_leashed: 0,
    rule_conditional: 0,
    green_osm: 0,
    green_garden: 0, // public gardens: counted here only, so green_osm stays comparable
    green_os: 0,
    green_os_aliased: 0,
  };

  for await (const line of lines(exported)) {
    const f = JSON.parse(line) as OsmFeature;
    const tags = f.properties ?? {};
    const objectId = parkIdFor(f.id);
    if (!objectId) continue;
    const id = objectId; // same `osm:<type><id>` shape serves as pin id and park_id
    const gType = f.geometry.type;

    // Dog rules (T38) sit on areas and ways, never on a point. A way that is a path is a line; any
    // other closed way is the area it encloses (osmium exports a closed way as both).
    const rule = gType === 'Point' ? null : dogRuleFor(tags);
    if (rule) {
      const wantLine = gType === 'LineString' || gType === 'MultiLineString';
      if (isLinearWay(tags) === wantLine) {
        const props: Record<string, string> = { id, rule: rule.rule };
        if (rule.cond) props.cond = rule.cond;
        if (tags.name) props.name = tags.name;
        rulesOut.write(
          JSON.stringify({ type: 'Feature', geometry: f.geometry, properties: props }) + '\n',
        );
        counts[`rule_${rule.rule}`]!++;
      }
    }
    // Everything below is for points and areas.
    if (gType === 'LineString' || gType === 'MultiLineString') continue;

    // Avoid-areas for quiet mode (T38): a point (a school mapped as one) or an area. Not tiled:
    // see "Avoid areas" in pipeline/README.md.
    const avoid = avoidKindFor(tags);
    if (avoid) {
      const props: Record<string, string> = { id, avoid };
      if (tags.name) props.name = tags.name;
      avoidOut.write(
        JSON.stringify({ type: 'Feature', geometry: f.geometry, properties: props }) + '\n',
      );
      counts[`avoid_${avoid}`]!++;
    }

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
      if (kind === 'garden' && !gardenBigEnough(areaM2(f.geometry as Polygon | MultiPolygon))) {
        continue;
      }
      const props: Record<string, string> = { park_id: id, kind, source: 'osm' };
      if (tags.name) props.name = tags.name;
      if (tags.dog) props.dog = tags.dog;
      const a = aliases.get(id);
      if (a) {
        props.aliases = a.aliases.join(',');
        // An unnamed OSM park takes the name of the OS site it absorbed.
        if (!props.name && a.fallbackName) props.name = a.fallbackName;
      }
      greenOut.write(
        JSON.stringify({ type: 'Feature', geometry: f.geometry, properties: props }) + '\n',
      );
      if (kind === 'garden') counts.green_garden!++;
      else counts.green_osm!++;
    }
  }

  // OS sites that no OSM polygon covers are added as-is.
  if (os) {
    for (const { item, geometry } of os.sites) {
      if (selector.has(item.id)) {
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
  await Promise.all(
    [pinsOut, greenOut, rulesOut, avoidOut].map((s) => new Promise((r) => s.end(r))),
  );

  // 5. Sanity check against the committed baseline.
  console.log('6. sanity check');
  // CI passes --skip-check: its baseline lives in R2 and is checked by check.ts before upload.
  // The committed baselines in pipeline/baselines/ are for local runs only.
  const baselinePath = opts.baseline
    ? resolve(opts.baseline)
    : join(HERE, 'baselines', `${key}.counts.json`);
  const baseline: Counts | null = existsSync(baselinePath)
    ? (JSON.parse(await readFile(baselinePath, 'utf8')) as { counts: Counts }).counts
    : null;
  const rows = checkDrops(opts.skipCheck ? null : baseline, counts, MAX_DROP);
  const table = formatTable(rows);
  if (opts.skipCheck)
    console.log('  skipped (--skip-check): check.ts compares against the R2 baseline');
  else {
    console.log(
      baseline
        ? `  baseline: ${baselinePath}`
        : '  no committed baseline: nothing to compare against',
    );
    console.log(table);
  }

  const attribution = [OSM_ATTRIBUTION, ...(cfg.osGreenspace ? [OS_ATTRIBUTION] : [])];
  const summary = {
    country,
    region: regionName ?? null,
    builtAt: new Date().toISOString(),
    osmTimestamp,
    osGreenspaceVersion: osVersion,
    attribution,
    accessLand: access
      ? { features: access.features, dataYear: access.year, attribution: access.attribution }
      : null,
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
  // Pins: every point kept (no dropping) at z12..z14; the client overzooms past z14. The same
  // archive carries the dog rules (layer `rules`: areas and ways, see lib/tags.ts dogRuleFor),
  // so the set of files in R2 stays as it was.
  await run('tippecanoe', [
    '-o',
    pinsTiles,
    '--force',
    '-L',
    `pins:${pinsPath}`,
    '-L',
    `rules:${rulesPath}`,
    '-n',
    `pins-${suffix}`,
    '-Z12',
    '-z14',
    '-r1',
    '--no-feature-limit',
    '--no-tile-size-limit',
    '-q',
    `--attribution=${OSM_ATTRIBUTION}`,
    `--description=Offlead dog pins and rules (${key}). ${OSM_ATTRIBUTION}`,
  ]);
  // Green: simplified at low zooms, small polygons dropped as tiles fill up, full detail at z15;
  // extend-zooms keeps polygons at z15 (T23 scores there) rather than dropping them.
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
    '--extend-zooms-if-still-dropping',
    '--detect-shared-borders',
    '-q',
    `--attribution=${attribution.join('. ')}`,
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
