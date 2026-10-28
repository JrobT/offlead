import type { Context } from 'hono';
import publishFiles from '../../../pipeline/publish-files.json';
import { defaultCache } from './cache';
import type { Env } from './env';
import { apiError, clientIp, defer, logLine, tooManyRequests } from './guards';
import { consume, consumeSubjects, dataR2Budget, dataR2IpShare, windowOf } from './limits';
import { allowRequest } from './ratelimit';

/**
 * GET /data/:file — the dog-data PMTiles from R2, by HTTP range request (T23
 * reads them with the `pmtiles` library). Built so the R2 bill can't move
 * (T33, docs/audits/spend.md):
 *
 * - **Kill switch:** nothing is served unless `DATA_SERVING` is exactly `on`.
 * - **Allow-list:** only the keys marked `serve` in pipeline/publish-files.json
 *   (the weekly job may upload nothing else). The bucket is never listed.
 * - **Ranges only:** one `bytes=start-end` range of at most MAX_RANGE_BYTES,
 *   so the Worker never streams a whole 600 MB file.
 * - **Cache first:** every range is cached (Cache API, per data centre) under
 *   the object's ETag for 30 days, so a repeated range is not an R2 read. The
 *   object's ETag and size are cached for META_TTL_SECONDS: after a new build
 *   is uploaded, new ranges are keyed by the new ETag within 5 minutes, and
 *   the `pmtiles` client re-reads the header when the ETag changes.
 * - **Limits, cheapest first:** a per-IP per-minute limiter on every request
 *   (no D1), then, only before an actual R2 read, a per-IP daily share and a
 *   global daily budget in D1. The global budget fails closed.
 *
 * Every refusal happens before any R2 call. Logs carry the file name, status
 * and counts, never the IP or the range.
 */

interface PublishEntry {
  key: string;
  serve: boolean;
}

/** Object keys GET /data serves. */
export const DATA_FILES: readonly string[] = (publishFiles.files as PublishEntry[])
  .filter((f) => f.serve)
  .map((f) => f.key);

/** Largest range served in one request. PMTiles reads 16 KiB headers, directories and single tiles. */
export const MAX_RANGE_BYTES = 2 * 1024 * 1024;
/** How long the object's ETag and size are trusted before R2 is asked again. */
export const META_TTL_SECONDS = 300;
/** Cached ranges are keyed by ETag, so they never go stale: keep them 30 days. */
export const RANGE_TTL_SECONDS = 30 * 86_400;
/** Browser cache. The URL's content changes weekly; the ETag lets the client notice. */
export const BROWSER_MAX_AGE_SECONDS = 86_400;

const CACHE_BASE = 'https://cache.offlead.invalid/data/v1';

export interface ByteRange {
  start: number;
  end: number;
}

/** Parses one closed range `bytes=start-end`; anything else (suffix, open, multi, too long) is null. */
export function parseRange(header: string | undefined): ByteRange | null {
  const m = /^bytes=(\d{1,15})-(\d{1,15})$/.exec((header ?? '').trim());
  if (!m) return null;
  const start = Number(m[1]);
  const end = Number(m[2]);
  if (end < start || end - start + 1 > MAX_RANGE_BYTES) return null;
  return { start, end };
}

type Meta = { found: true; etag: string; httpEtag: string; size: number } | { found: false };

export function metaKey(file: string): Request {
  return new Request(`${CACHE_BASE}/meta/${file}`);
}

export function rangeKey(file: string, etag: string, r: ByteRange): Request {
  return new Request(
    `${CACHE_BASE}/range/${file}?etag=${encodeURIComponent(etag)}&r=${r.start}-${r.end}`,
  );
}

async function readMeta(file: string): Promise<Meta | null> {
  try {
    const hit = await defaultCache()?.match(metaKey(file));
    return hit ? ((await hit.json()) as Meta) : null;
  } catch {
    return null;
  }
}

function writeMeta(file: string, meta: Meta): Promise<void> {
  const cache = defaultCache();
  if (!cache) return Promise.resolve();
  return cache
    .put(
      metaKey(file),
      Response.json(meta, { headers: { 'Cache-Control': `max-age=${META_TTL_SECONDS}` } }),
    )
    .catch(() => {});
}

type Reservation = { allowed: true } | { allowed: false; by: 'ip' | 'global'; retryAfter: number };

/** One R2 read from this IP's daily share, then from the global daily budget (fails closed). */
async function reserveR2Read(env: Env, ip: string | undefined): Promise<Reservation> {
  const share = dataR2IpShare(env);
  const perIp = await consumeSubjects(env, 'data-r2', 'day', { ip }, { ip: share, install: share });
  const by = perIp.refusedBy === 'global' ? 'global' : 'ip';
  if (!perIp.allowed) return { allowed: false, by, retryAfter: perIp.retryAfter };
  const window = windowOf('day');
  const global = await consume(env.DB, `data-r2:${window.id}`, 1, dataR2Budget(env), window, true);
  return global.allowed
    ? { allowed: true }
    : { allowed: false, by: 'global', retryAfter: global.retryAfter };
}

function refused(c: Context<{ Bindings: Env }>, r: Reservation & { allowed: false }): Response {
  if (r.by === 'ip') return tooManyRequests(c, r.retryAfter);
  c.header('Retry-After', String(r.retryAfter));
  return apiError(c, 503, {
    error: 'upstream_busy',
    message: 'Dog data is resting for today. Loops still work.',
  });
}

function partial(
  c: Context<{ Bindings: Env }>,
  bytes: ArrayBuffer,
  r: ByteRange,
  size: number,
  httpEtag: string,
  cache: 'HIT' | 'MISS',
): Response {
  // The pmtiles client compares ETags across reads to notice a new build.
  c.header('Access-Control-Expose-Headers', 'Retry-After, ETag, Content-Range');
  return c.body(bytes, 206, {
    'Content-Type': 'application/octet-stream',
    'Content-Range': `bytes ${r.start}-${r.end}/${size}`,
    'Content-Length': String(bytes.byteLength),
    'Accept-Ranges': 'bytes',
    ETag: httpEtag,
    'Cache-Control': `public, max-age=${BROWSER_MAX_AGE_SECONDS}`,
    'X-Offlead-Cache': cache,
  });
}

export async function handleData(c: Context<{ Bindings: Env }>): Promise<Response> {
  const startedAt = Date.now();
  const param = c.req.param('file') ?? '';
  const file = DATA_FILES.includes(param) ? param : 'other';
  let r2Reads = 0;
  const log = (status: number, fields: Record<string, string | number | boolean> = {}) =>
    logLine('GET /data', { status, file, r2Reads, latencyMs: Date.now() - startedAt, ...fields });

  const bucket = c.env.DATA;
  if (c.env.DATA_SERVING !== 'on' || !bucket) {
    log(503, { off: true });
    c.header('Retry-After', '3600');
    return apiError(c, 503, {
      error: 'upstream_busy',
      message: 'Dog data is switched off. Loops still work.',
    });
  }
  if (file === 'other') {
    log(404);
    return apiError(c, 404, { error: 'not_found', message: 'No such data file.' });
  }

  const ip = clientIp(c);
  if (!(await allowRequest(c.env.DATA_LIMITER, ip))) {
    log(429);
    return tooManyRequests(c, 60);
  }

  const asked = parseRange(c.req.header('Range'));
  if (!asked) {
    log(400);
    return apiError(c, 400, {
      error: 'invalid_request',
      message: `Send one Range header, bytes=start-end, of at most ${MAX_RANGE_BYTES} bytes.`,
    });
  }

  let meta = await readMeta(file);
  if (!meta) {
    const reservation = await reserveR2Read(c.env, ip);
    if (!reservation.allowed) {
      log(reservation.by === 'ip' ? 429 : 503);
      return refused(c, reservation);
    }
    r2Reads++;
    const head = await bucket.head(file);
    meta = head
      ? { found: true, etag: head.etag, httpEtag: head.httpEtag, size: head.size }
      : { found: false };
    await defer(c, writeMeta(file, meta));
  }
  if (!meta.found) {
    log(404);
    return apiError(c, 404, { error: 'not_found', message: 'No such data file.' });
  }
  if (asked.start >= meta.size) {
    log(416);
    c.header('Content-Range', `bytes */${meta.size}`);
    c.header('Access-Control-Expose-Headers', 'Retry-After, ETag, Content-Range');
    return apiError(c, 416, { error: 'invalid_request', message: 'Range not satisfiable.' });
  }
  const range = { start: asked.start, end: Math.min(asked.end, meta.size - 1) };

  const cache = defaultCache();
  try {
    const hit = await cache?.match(rangeKey(file, meta.etag, range));
    if (hit) {
      const bytes = await hit.arrayBuffer();
      log(206, { cached: true });
      return partial(c, bytes, range, meta.size, meta.httpEtag, 'HIT');
    }
  } catch {
    // A cache failure is a miss.
  }

  const reservation = await reserveR2Read(c.env, ip);
  if (!reservation.allowed) {
    log(reservation.by === 'ip' ? 429 : 503);
    return refused(c, reservation);
  }
  r2Reads++;
  const object = await bucket.get(file, {
    range: { offset: range.start, length: range.end - range.start + 1 },
  });
  if (!object) {
    // Deleted since the lookup: forget it, so the next request looks again.
    await defer(c, writeMeta(file, { found: false }));
    log(404);
    return apiError(c, 404, { error: 'not_found', message: 'No such data file.' });
  }
  const bytes = await object.arrayBuffer();
  if (bytes.byteLength === 0) {
    // The new build is shorter than this range starts.
    await defer(
      c,
      writeMeta(file, {
        found: true,
        etag: object.etag,
        httpEtag: object.httpEtag,
        size: object.size,
      }),
    );
    log(416);
    c.header('Content-Range', `bytes */${object.size}`);
    return apiError(c, 416, { error: 'invalid_request', message: 'Range not satisfiable.' });
  }
  const current = { etag: object.etag, httpEtag: object.httpEtag, size: object.size };
  if (current.etag !== meta.etag) {
    // A new build landed since the lookup: serve and cache it under its own ETag.
    await defer(c, writeMeta(file, { found: true, ...current }));
  }
  const served = { start: range.start, end: range.start + bytes.byteLength - 1 };
  if (cache) {
    const entry = new Response(bytes.slice(0), {
      headers: {
        'Cache-Control': `public, max-age=${RANGE_TTL_SECONDS}, immutable`,
        'Content-Type': 'application/octet-stream',
      },
    });
    await defer(
      c,
      cache.put(rangeKey(file, current.etag, served), entry).catch(() => {}),
    );
  }
  log(206, { cached: false });
  return partial(c, bytes, served, current.size, current.httpEtag, 'MISS');
}
