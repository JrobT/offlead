/**
 * Fails (exit 1) unless `--dir` holds exactly the files the weekly job may
 * publish to R2, each under its cap (pipeline/publish-files.json). Run by the
 * `publish` job in .github/workflows/dog-data.yml before it touches R2.
 *
 *   pnpm --filter @offlead/pipeline exec tsx publish-guard.ts --dir out
 */
import { readFileSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { checkPublishDir, type PublishManifest } from './lib/publish-guard';

const { values } = parseArgs({ options: { dir: { type: 'string' } } });
if (!values.dir) {
  console.error('usage: tsx publish-guard.ts --dir <folder with the built files>');
  process.exit(2);
}
const dir = values.dir;

const manifest = JSON.parse(
  readFileSync(new URL('./publish-files.json', import.meta.url), 'utf8'),
) as PublishManifest;

const entries = [];
for (const name of await readdir(dir)) {
  const s = await stat(join(dir, name));
  if (s.isFile()) entries.push({ name, size: s.size });
}

const result = checkPublishDir(entries, manifest);
for (const line of result.table) console.log(line);
if (!result.ok) {
  for (const error of result.errors) console.error(`::error title=Publish guard::${error}`);
  process.exit(1);
}
console.log('Publish guard passed.');
