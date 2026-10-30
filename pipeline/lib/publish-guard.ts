/**
 * The R2 spend guard for the weekly publish (T33): only the files listed in
 * `publish-files.json` may be uploaded, each under its size cap, and all of
 * them together under `maxTotalBytes`. Anything else in the output folder
 * that looks like a publishable file (`*.pmtiles`) fails the run, so a renamed
 * or extra layer can't slip into the bucket unnoticed.
 */

export interface PublishFile {
  /** Object key in the bucket. */
  key: string;
  /** File name in `pipeline/out`. */
  source: string;
  maxBytes: number;
  /** Served by the Worker at GET /data/:key. */
  serve: boolean;
}

export interface PublishManifest {
  maxTotalBytes: number;
  files: PublishFile[];
}

export interface DirEntry {
  name: string;
  size: number;
}

export interface GuardResult {
  ok: boolean;
  errors: string[];
  /** One line per listed file, for the job log. */
  table: string[];
}

const MiB = 1024 * 1024;
const mib = (n: number) => `${(n / MiB).toFixed(1)} MiB`;

export function checkPublishDir(entries: DirEntry[], manifest: PublishManifest): GuardResult {
  const errors: string[] = [];
  const table: string[] = [];
  const byName = new Map(entries.map((e) => [e.name, e]));
  let total = 0;

  for (const file of manifest.files) {
    const entry = byName.get(file.source);
    if (!entry) {
      errors.push(`${file.source} is missing`);
      table.push(`${file.source} -> ${file.key}: missing (cap ${mib(file.maxBytes)})`);
      continue;
    }
    total += entry.size;
    table.push(`${file.source} -> ${file.key}: ${mib(entry.size)} (cap ${mib(file.maxBytes)})`);
    if (entry.size === 0) errors.push(`${file.source} is empty`);
    if (entry.size > file.maxBytes) {
      errors.push(
        `${file.source} is ${mib(entry.size)}, over its ${mib(file.maxBytes)} cap: check the build before raising the cap in pipeline/publish-files.json`,
      );
    }
  }

  const known = new Set(manifest.files.map((f) => f.source));
  for (const entry of entries) {
    if (entry.name.endsWith('.pmtiles') && !known.has(entry.name)) {
      errors.push(`${entry.name} is not in pipeline/publish-files.json and must not be published`);
    }
  }

  if (total > manifest.maxTotalBytes) {
    errors.push(`the files total ${mib(total)}, over the ${mib(manifest.maxTotalBytes)} cap`);
  }
  table.push(`total: ${mib(total)} (cap ${mib(manifest.maxTotalBytes)})`);
  return { ok: errors.length === 0, errors, table };
}

/**
 * Part size for uploads through a Worker binding. Cloudflare's object API
 * (and so `wrangler r2 object put`) stops at 300 MiB, under the green file,
 * so larger files go up in parts; one part is one Workers RPC message, which
 * is capped at 32 MiB.
 */
export const UPLOAD_PART_BYTES = 16 * MiB;

export interface UploadStep {
  key: string;
  source: string;
  size: number;
  /** 0 for a single put; otherwise the number of multipart parts. */
  parts: number;
  /** R2 Class A operations: 1 for a put; create + parts + complete for multipart. */
  classA: number;
}

/**
 * The uploads, in the order they must happen: the served files first and the
 * baseline last, so the baseline only moves once the tiles are in (as in
 * dog-data.yml). Call only after `checkPublishDir` passed.
 */
export function uploadPlan(
  entries: DirEntry[],
  manifest: PublishManifest,
  partBytes = UPLOAD_PART_BYTES,
): UploadStep[] {
  const byName = new Map(entries.map((e) => [e.name, e]));
  const ordered = [
    ...manifest.files.filter((f) => f.serve),
    ...manifest.files.filter((f) => !f.serve),
  ];
  return ordered.map((file) => {
    const size = byName.get(file.source)?.size ?? 0;
    const parts = size > partBytes ? Math.ceil(size / partBytes) : 0;
    return { key: file.key, source: file.source, size, parts, classA: parts ? parts + 2 : 1 };
  });
}
