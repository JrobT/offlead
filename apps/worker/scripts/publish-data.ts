// Publishes the dog data (pipeline/publish-files.json) to the real R2 bucket
// from this Mac, with the same checks as the weekly job (dog-data.yml):
//
//   node apps/worker/scripts/publish-data.ts --dir <folder> --dry-run
//   node apps/worker/scripts/publish-data.ts --dir <folder> \
//     --i-understand-this-writes-to-production [--allow-no-baseline]
//
// 1. The publish guard (pipeline/lib/publish-guard.ts) on the folder: only the
//    listed files, each under its cap. A dry run stops here, after printing
//    the uploads and their R2 Class A operations; it makes no Cloudflare call.
// 2. The drop check against the baseline `counts-gb.json` in the bucket (a
//    missing baseline needs --allow-no-baseline, as on the first publish).
// 3. The tiles, then the baseline last. Each upload goes through a Worker R2
//    binding (Wrangler's remote bindings, with your `wrangler login`):
//    Cloudflare's object API, and so `wrangler r2 object put`, stops at
//    300 MiB, under the green file, so large files go up in 16 MiB parts.
//    Each object is then checked by size (one HeadObject).
//
// It never lists the bucket and never deletes an object; a failed multipart
// upload is aborted (free). Runs with Node 22.18+ (type stripping).
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { getPlatformProxy } from 'wrangler';
import publishFiles from '../../../pipeline/publish-files.json' with { type: 'json' };
import { checkDrops, formatTable, type Counts } from '../../../pipeline/lib/drop-check.ts';
import {
  checkPublishDir,
  type DirEntry,
  type PublishManifest,
  UPLOAD_PART_BYTES,
  uploadPlan,
} from '../../../pipeline/lib/publish-guard.ts';

const BUCKET = 'offlead-data';
const BASELINE_KEY = 'counts-gb.json';
/** As dog-data.yml: tiles may sit in a browser or CDN for an hour. */
const HTTP_METADATA: Record<string, { contentType: string; cacheControl?: string }> = {
  '.pmtiles': { contentType: 'application/octet-stream', cacheControl: 'public, max-age=3600' },
  '.json': { contentType: 'application/json' },
};

interface UploadedPart {
  partNumber: number;
  etag: string;
}
interface MultipartUpload {
  uploadPart(partNumber: number, body: Uint8Array): Promise<UploadedPart>;
  complete(parts: UploadedPart[]): Promise<unknown>;
  abort(): Promise<void>;
}
interface Bucket {
  head(key: string): Promise<{ size: number; etag: string; uploaded: Date } | null>;
  get(key: string): Promise<{ text(): Promise<string> } | null>;
  put(key: string, body: Uint8Array, options: object): Promise<unknown>;
  createMultipartUpload(key: string, options: object): Promise<MultipartUpload>;
}

const args = process.argv.slice(2);
const dirArg = args[args.indexOf('--dir') + 1];
const dryRun = args.includes('--dry-run');
const confirmed = args.includes('--i-understand-this-writes-to-production');
const allowNoBaseline = args.includes('--allow-no-baseline');
if (!args.includes('--dir') || !dirArg || (!dryRun && !confirmed)) {
  console.error(
    'usage: node apps/worker/scripts/publish-data.ts --dir <folder> ' +
      '(--dry-run | --i-understand-this-writes-to-production) [--allow-no-baseline]',
  );
  process.exit(2);
}
const dir = resolve(dirArg);
const manifest = publishFiles as PublishManifest;

// 1. The publish guard.
const entries: DirEntry[] = readdirSync(dir)
  .map((name) => ({ name, stat: statSync(join(dir, name)) }))
  .filter((e) => e.stat.isFile())
  .map((e) => ({ name: e.name, size: e.stat.size }));
const guard = checkPublishDir(entries, manifest);
for (const line of guard.table) console.log(line);
if (!guard.ok) {
  for (const error of guard.errors) console.error(`Publish guard: ${error}`);
  process.exit(1);
}
console.log('Publish guard passed.');

const plan = uploadPlan(entries, manifest);
for (const step of plan) {
  const how = step.parts ? `${step.parts} parts of ${UPLOAD_PART_BYTES / 2 ** 20} MiB` : 'one put';
  console.log(
    `plan: ${step.source} -> ${BUCKET}/${step.key}: ${step.size} bytes, ${how}, ${step.classA} Class A`,
  );
}
const planned = plan.reduce((n, s) => n + s.classA, 0);
console.log(
  `plan: ${planned} Class A operations in all, plus 1 baseline read and ${plan.length} size checks (Class B).`,
);
if (dryRun) {
  console.log('Dry run: nothing sent to Cloudflare.');
  process.exit(0);
}

// A throwaway config holding only the bucket, as a remote binding.
const configDir = mkdtempSync(join(tmpdir(), 'offlead-publish-'));
const configPath = join(configDir, 'wrangler.json');
writeFileSync(
  configPath,
  JSON.stringify({
    name: 'offlead-publish-data',
    compatibility_date: '2026-10-01',
    r2_buckets: [{ binding: 'DATA', bucket_name: BUCKET, remote: true }],
  }),
);
const proxy = await getPlatformProxy<{ DATA: Bucket }>({ configPath });
const bucket = proxy.env.DATA;
let classA = 0;

async function upload(key: string, path: string, size: number, parts: number): Promise<void> {
  const ext = key.slice(key.lastIndexOf('.'));
  const options = { httpMetadata: HTTP_METADATA[ext] };
  const file = await open(path, 'r');
  try {
    if (!parts) {
      const body = new Uint8Array(size);
      await file.read(body, 0, size, 0);
      await bucket.put(key, body, options);
      classA += 1;
      return;
    }
    const mpu = await bucket.createMultipartUpload(key, options);
    classA += 1;
    try {
      const done: UploadedPart[] = [];
      for (let i = 0; i < parts; i++) {
        const offset = i * UPLOAD_PART_BYTES;
        const length = Math.min(UPLOAD_PART_BYTES, size - offset);
        const body = new Uint8Array(length);
        await file.read(body, 0, length, offset);
        done.push(await mpu.uploadPart(i + 1, body));
        classA += 1;
        process.stdout.write(`\r${key}: part ${i + 1}/${parts}`);
      }
      process.stdout.write('\n');
      await mpu.complete(done);
      classA += 1;
    } catch (err) {
      await mpu.abort().catch(() => {});
      throw err;
    }
  } finally {
    await file.close();
  }
}

let exitCode = 0;
try {
  // 2. The drop check.
  const baselineObject = await bucket.get(BASELINE_KEY);
  const current = (
    JSON.parse(await readFile(join(dir, 'counts.json'), 'utf8')) as { counts: Counts }
  ).counts;
  const baseline = baselineObject
    ? (JSON.parse(await baselineObject.text()) as { counts: Counts }).counts
    : null;
  const rows = checkDrops(baseline, current);
  console.log(formatTable(rows));
  if (!baseline && !allowNoBaseline) {
    throw new Error('no baseline in R2: re-run with --allow-no-baseline for the first publish');
  }
  const failed = rows.filter((r) => r.failed);
  if (failed.length)
    throw new Error(`drop check failed: ${failed.map((r) => r.category).join(', ')}`);

  // 3. The uploads, tiles first, the baseline last; each checked by size.
  for (const step of plan) {
    const started = Date.now();
    await upload(step.key, join(dir, step.source), step.size, step.parts);
    const head = await bucket.head(step.key);
    if (!head || head.size !== step.size) {
      throw new Error(`${step.key}: R2 holds ${head?.size ?? 'nothing'}, expected ${step.size}`);
    }
    console.log(
      `uploaded ${BUCKET}/${step.key}: ${head.size} bytes, etag ${head.etag}, ` +
        `${((Date.now() - started) / 1000).toFixed(1)} s`,
    );
  }
} catch (err) {
  console.error(`FAILED: ${(err as Error).message}`);
  exitCode = 1;
} finally {
  console.log(`Class A operations used: ${classA} (planned ${planned}).`);
  await proxy.dispose();
  rmSync(configDir, { recursive: true, force: true });
}
process.exit(exitCode);
