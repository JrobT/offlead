// Builds only the open access land archive (T41), without the OSM build:
//
//   pnpm --filter @offlead/pipeline data:access                              # download, then build
//   pnpm --filter @offlead/pipeline data:access --zip <file.geojson.zip>     # a zip already on disk
//   pnpm --filter @offlead/pipeline data:access --geojson <file>             # a GeoJSON used as it is
//   pnpm --filter @offlead/pipeline data:access --region greater-london
//
// Writes out/access-gb.pmtiles (out/access-gb-<region>.pmtiles for a region). `pnpm
// pipeline:build` builds the same file as part of a GB build; this is for a refresh on its own.
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAccessLand } from './lib/access-build';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'out');

const args = process.argv.slice(2).filter((a) => a !== '--');
const get = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const region = get('region');

const regions = JSON.parse(await readFile(join(HERE, 'regions.json'), 'utf8')) as {
  gb: { regions?: Record<string, { bbox?: [number, number, number, number] }> };
};
const bbox = region ? regions.gb.regions?.[region]?.bbox : undefined;
if (region && !bbox) {
  console.error(`unknown region "${region}" (or it has no bbox) in pipeline/regions.json`);
  process.exit(1);
}
const key = region ? `gb-${region}` : 'gb';

try {
  const r = await buildAccessLand({
    outDir: OUT,
    workDir: join(OUT, 'work', key, 'access'),
    key,
    geojson: get('geojson'),
    zip: get('zip'),
    bbox,
  });
  console.log(`\nwrote ${r.file} (${r.features} features, data year ${r.year})`);
  console.log(r.attribution);
} catch (err) {
  console.error(`\nFAILED: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
}
