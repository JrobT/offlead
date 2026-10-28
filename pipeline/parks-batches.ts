// The parks table for the production D1 as sorted SQL batch files with a
// manifest, for pipeline/scripts/load-parks.ts to apply a few thousand rows a
// day. Full load, or a weekly diff against the last loaded build (--since).
//
//   pnpm --filter @offlead/pipeline parks:batches -- --country gb
//   pnpm --filter @offlead/pipeline parks:batches -- --country gb --region greater-london
//   pnpm --filter @offlead/pipeline parks:batches -- --country gb --since out/parks-d1/gb/<id>/manifest.json
//
// Input: out/work/<key>/green.geojsonseq from `pnpm pipeline:build` (a region
// with no build of its own is clipped from the country's build by its bbox).
// Output: out/parks-d1/<key>/<manifest id>/ with manifest.json, rows.ndjson
// (the snapshot a later --since diffs against) and batch-NNNN.sql. All of it is
// git-ignored, and none of it is printed: it holds park positions and names.
//
// Why only "reportable" parks, and the budget: docs/evidence/PARKS/README.md.
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  D1_WRITES_PER_ROW,
  DEFAULT_BATCH_ROWS,
  MAX_DELETE_SHARE,
  PARK_FILTERS,
  describeBatches,
  diffParks,
  keepPark,
  manifestId,
  parseRowLine,
  planBatches,
  rowLine,
  sha256,
  sortParks,
  type ParkFilter,
  type ParksManifest,
} from './lib/parks-d1';
import {
  DEFAULT_MAX_WRITES,
  DEFAULT_RESERVE,
  D1_FREE_WRITES_PER_DAY,
  runsNeeded,
} from './lib/parks-load';
import { parseBbox, parseFeatureLine, parkRowFor, type Bbox, type ParkRow } from './lib/parks-sql';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'out');

function parseArgs(argv: string[]) {
  const args = argv.filter((a) => a !== '--');
  const get = (name: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const filter = (get('filter') ?? 'reportable') as ParkFilter;
  if (!PARK_FILTERS.includes(filter))
    throw new Error(`--filter must be ${PARK_FILTERS.join(' or ')}`);
  const batchRows = Number(get('batch-rows') ?? DEFAULT_BATCH_ROWS);
  if (!Number.isInteger(batchRows) || batchRows < 1 || batchRows > 5000) {
    throw new Error('--batch-rows must be 1 to 5000');
  }
  return {
    country: get('country'),
    region: get('region'),
    bbox: get('bbox'),
    input: get('input'),
    outDir: get('out-dir'),
    since: get('since'),
    filter,
    batchRows,
    allowMassDelete: args.includes('--allow-mass-delete'),
  };
}

async function readSnapshot(manifestPath: string) {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as ParksManifest;
  const text = await readFile(join(dirname(manifestPath), manifest.snapshot.file), 'utf8');
  if (sha256(text) !== manifest.snapshot.sha256) {
    throw new Error(`${manifestPath}: its snapshot does not match its sha256`);
  }
  const rows = text.split('\n').flatMap((l) => {
    const r = parseRowLine(l);
    return r ? [r] : [];
  });
  return { manifest, text, rows };
}

/** The OSM and OS versions, from the counts.json of the build `input` came from (out/work/<key>/…). */
async function sourceInfo(input: string): Promise<ParksManifest['source']> {
  const buildKey = basename(dirname(input));
  const path = join(dirname(dirname(dirname(input))), 'counts.json');
  if (!existsSync(path)) return {};
  const counts = JSON.parse(await readFile(path, 'utf8')) as {
    country?: string;
    region?: string | null;
    osmTimestamp?: string;
    osGreenspaceVersion?: string;
  };
  const key = counts.region ? `${counts.country}-${counts.region}` : counts.country;
  if (key !== buildKey) return {};
  const out: ParksManifest['source'] = {};
  if (counts.osmTimestamp) out.osmTimestamp = counts.osmTimestamp;
  if (counts.osGreenspaceVersion) out.osGreenspaceVersion = counts.osGreenspaceVersion;
  return out;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  let bbox: Bbox | undefined;
  const key =
    (opts.country && opts.region ? `${opts.country}-${opts.region}` : opts.country) ?? 'custom';
  if (opts.country && opts.region) {
    const regions = JSON.parse(await readFile(join(HERE, 'regions.json'), 'utf8')) as Record<
      string,
      { regions?: Record<string, { bbox?: Bbox }> }
    >;
    const region = regions[opts.country]?.regions?.[opts.region];
    if (!region) throw new Error(`unknown region "${opts.region}" for ${opts.country}`);
    bbox = region.bbox;
  }
  if (opts.bbox) bbox = parseBbox(opts.bbox);

  // The input build: the key's own, else (for a region) the country's, clipped by the bbox.
  let input = opts.input ? resolve(opts.input) : join(OUT, 'work', key, 'green.geojsonseq');
  if (!opts.input && !existsSync(input) && opts.country && bbox) {
    input = join(OUT, 'work', opts.country, 'green.geojsonseq');
  }
  if (!opts.input && key === 'custom') {
    throw new Error('give --country (and --region), or --input <green.geojsonseq>');
  }
  if (!existsSync(input)) {
    throw new Error(`${input} not found: run \`pnpm pipeline:build\` first (or pass --input)`);
  }

  const seen = new Set<string>();
  const parks: ParkRow[] = [];
  let features = 0;
  for await (const line of createInterface({
    input: createReadStream(input),
    crlfDelay: Infinity,
  })) {
    const feature = parseFeatureLine(line);
    if (!feature) continue;
    features++;
    if (!keepPark(feature.properties, opts.filter)) continue;
    const row = parkRowFor(feature, bbox);
    if (!row || seen.has(row.parkId)) continue;
    seen.add(row.parkId);
    parks.push(row);
  }
  const sorted = sortParks(parks);
  const snapshotText = sorted.map(rowLine).join('\n') + '\n';
  const snapshotSha = sha256(snapshotText);

  let base: ParksManifest['base'] = null;
  let diff = {
    upserts: sorted,
    deletes: [] as string[],
    added: sorted.length,
    changed: 0,
    unchanged: 0,
  };
  if (opts.since) {
    const prev = await readSnapshot(resolve(opts.since));
    if (prev.manifest.filter !== opts.filter) {
      throw new Error(
        `--since was built with --filter ${prev.manifest.filter}, this is ${opts.filter}`,
      );
    }
    base = {
      manifestId: prev.manifest.id,
      snapshotSha256: prev.manifest.snapshot.sha256,
      rows: prev.rows.length,
    };
    diff = diffParks(prev.rows, sorted);
    const limit = Math.floor(prev.rows.length * MAX_DELETE_SHARE);
    if (diff.deletes.length > limit && !opts.allowMassDelete) {
      throw new Error(
        `${diff.deletes.length} parks would be deleted (over ${MAX_DELETE_SHARE * 100}% of ${prev.rows.length}). ` +
          'That looks like a filter or source problem; check the build, or pass --allow-mass-delete.',
      );
    }
  }

  const described = describeBatches(planBatches(diff.upserts, diff.deletes, opts.batchRows));
  const entries = described.map((d) => d.entry);
  const id = manifestId(snapshotSha, base, entries);
  const rowsInBatches = entries.reduce((n, b) => n + b.rows, 0);
  const manifest: ParksManifest = {
    version: 1,
    id,
    key,
    createdAt: new Date().toISOString(),
    filter: opts.filter,
    bbox: bbox ? [...bbox] : null,
    source: await sourceInfo(input),
    snapshot: { file: 'rows.ndjson', rows: sorted.length, sha256: snapshotSha },
    base,
    totals: {
      features,
      parks: sorted.length,
      added: diff.added,
      changed: diff.changed,
      unchanged: diff.unchanged,
      deletes: diff.deletes.length,
      batches: entries.length,
      maxRowsWritten: rowsInBatches * D1_WRITES_PER_ROW,
    },
    batches: entries,
  };

  // Written next to the final folder, then renamed: a half-written manifest never looks complete.
  const dir = opts.outDir ? resolve(opts.outDir) : join(OUT, 'parks-d1', key, id);
  const tmp = `${dir}.tmp-${process.pid}`;
  await rm(tmp, { recursive: true, force: true });
  await mkdir(tmp, { recursive: true });
  await writeFile(join(tmp, 'rows.ndjson'), snapshotText);
  for (const d of described) await writeFile(join(tmp, d.entry.file), d.sql);
  await writeFile(join(tmp, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  await rm(dir, { recursive: true, force: true });
  await rename(tmp, dir);

  const budget = Math.min(DEFAULT_MAX_WRITES, D1_FREE_WRITES_PER_DAY - DEFAULT_RESERVE);
  console.log(
    [
      `${features} features read, ${sorted.length} parks (filter ${opts.filter})`,
      base
        ? `diff on ${base.manifestId}: ${diff.added} new, ${diff.changed} changed, ${diff.unchanged} unchanged, ${diff.deletes.length} to delete`
        : 'full load',
      `${entries.length} batches, ${rowsInBatches} rows, at most ${manifest.totals.maxRowsWritten} D1 rows written`,
      `days to load: ${runsNeeded(entries, budget)} at the default budget (${budget} a day)`,
      `manifest ${id}: ${join(dir, 'manifest.json')}`,
    ].join('\n'),
  );
}

main().catch((err) => {
  console.error(`FAILED: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
