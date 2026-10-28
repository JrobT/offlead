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
