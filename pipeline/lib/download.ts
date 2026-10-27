import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

interface CacheMeta {
  url: string;
  etag?: string;
  lastModified?: string;
  /** Anything else worth remembering, e.g. an md5 from an API listing. */
  extra?: string;
}

const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

/**
 * Download `url` to `dest`, skipping the transfer when the server says the
 * cached copy is still current (ETag / Last-Modified, sent as a conditional
 * GET). Returns true if a new file was downloaded.
 */
export async function downloadCached(
  url: string,
  dest: string,
  opts: { md5?: string } = {},
): Promise<boolean> {
  await mkdir(dirname(dest), { recursive: true });
  const metaPath = `${dest}.meta.json`;
  let meta: CacheMeta | null = null;
  if (await exists(dest)) {
    meta = await readFile(metaPath, 'utf8').then(
      (s) => JSON.parse(s) as CacheMeta,
      () => null,
    );
  }
  // Sources that publish a checksum (OS) are cached by checksum instead.
  if (opts.md5 && meta?.url === url && meta.extra === opts.md5) {
    console.log(`  cached (md5 ${opts.md5} unchanged): ${dest}`);
    return false;
  }
  const headers: Record<string, string> = {};
  if (!opts.md5 && meta?.url === url) {
    if (meta.etag) headers['If-None-Match'] = meta.etag;
    if (meta.lastModified) headers['If-Modified-Since'] = meta.lastModified;
  }
  const res = await fetch(url, { headers, redirect: 'follow' });
  if (res.status === 304) {
    console.log(`  cached (304 Not Modified): ${dest}`);
    return false;
  }
  if (!res.ok || !res.body) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  const tmp = `${dest}.part`;
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(tmp));
  if (opts.md5) {
    const got = await md5Of(tmp);
    if (got !== opts.md5)
      throw new Error(`md5 mismatch for ${url}: expected ${opts.md5}, got ${got}`);
  }
  await rename(tmp, dest);
  const next: CacheMeta = {
    url,
    extra: opts.md5,
    etag: res.headers.get('etag') ?? undefined,
    lastModified: res.headers.get('last-modified') ?? undefined,
  };
  await writeFile(metaPath, JSON.stringify(next, null, 2));
  console.log(
    `  downloaded ${(Number(res.headers.get('content-length')) / 1e6).toFixed(1)} MB: ${dest}`,
  );
  return true;
}

function md5Of(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('md5');
    createReadStream(path)
      .on('data', (c) => h.update(c))
      .on('end', () => resolve(h.digest('hex')))
      .on('error', reject);
  });
}

export interface OsDownload {
  url: string;
  fileName: string;
  md5: string;
  version: string;
}

/**
 * Find the OS Open Greenspace GeoPackage through the OS Downloads API
 * (no key needed for OpenData). The GB-wide GeoPackage is one file.
 */
export async function findOsGreenspace(): Promise<OsDownload> {
  const base = 'https://api.os.uk/downloads/v1/products/OpenGreenspace';
  const [product, list] = await Promise.all([
    fetch(base).then((r) => r.json() as Promise<{ version?: string }>),
    fetch(`${base}/downloads`).then((r) => r.json() as Promise<Array<Record<string, string>>>),
  ]);
  const gpkg = list.find((d) => d.format === 'GeoPackage' && d.area === 'GB');
  if (!gpkg) throw new Error('OS Downloads API no longer lists a GB GeoPackage for OpenGreenspace');
  return {
    url: gpkg.url!,
    fileName: gpkg.fileName!,
    md5: gpkg.md5!,
    version: product.version ?? 'unknown',
  };
}
