import type { Context } from 'hono';
import { z } from 'zod';
import type { GeocodeResponse } from '@offlead/core';
import type { Env } from './env';
import { defaultCache } from './cache';
import { apiError, clientIp, defer, logLine, tooManyRequests } from './guards';
import { sha256Hex } from './hmac';
import { LIMITS, consumeSubjects } from './limits';
import { allowRequest } from './ratelimit';
import { upstreamOverride } from './upstream';

export const POSTCODES_URL = 'https://api.postcodes.io';
const TIMEOUT_MS = 5_000;
const CACHE_FOUND_SECONDS = 30 * 24 * 60 * 60;
/** Unknown postcodes are cached briefly, so a typo loop does not hit postcodes.io each time. */
const CACHE_MISSING_SECONDS = 24 * 60 * 60;
const MAX_QUERY_LENGTH = 16;
const GEO_LIMITS = { ip: LIMITS.geocodeMissesPerDayIp, install: LIMITS.geocodeMissesPerDayIp };

/** Outward code (A9, A99, AA9, AA99, A9A, AA9A) then inward code (9AA). */
const POSTCODE = /^([A-Z]{1,2}[0-9][A-Z0-9]?)\s?([0-9][ABD-HJLNP-UW-Z]{2})$/;

/**
 * Normalises a UK postcode ("sw4 0aa", "SW40AA") to "SW4 0AA", or null when it
 * is not one. GIR 0AA (the old Girobank code) is accepted.
 */
export function normalisePostcode(q: string): string | null {
  const compact = q.trim().replace(/\s+/g, ' ').toUpperCase();
  if (compact.length > MAX_QUERY_LENGTH) return null;
  if (compact.replace(/\s+/g, '') === 'GIR0AA') return 'GIR 0AA';
  const m = POSTCODE.exec(compact);
  return m ? `${m[1]} ${m[2]}` : null;
}

const PostcodesResponseSchema = z.object({
  result: z.object({
    postcode: z.string(),
    latitude: z.number().nullable(),
    longitude: z.number().nullable(),
  }),
});

type Cached = { found: true; value: GeocodeResponse } | { found: false };

/** Synthetic cache key: the postcode is hashed, so it appears nowhere (cache listings, logs). */
export async function geocodeCacheKey(postcode: string): Promise<Request> {
  const hash = await sha256Hex(`geocode:${postcode.replace(' ', '')}`);
  return new Request(`https://cache.offlead.invalid/geocode/v2?h=${hash}`);
}

async function readCache(key: Request): Promise<Cached | null> {
  try {
    const hit = await defaultCache()?.match(key);
    if (!hit) return null;
    const body = (await hit.json()) as Cached;
    return body.found === false || (body.found === true && body.value) ? body : null;
  } catch {
    return null;
  }
}

async function writeCache(key: Request, value: Cached, seconds: number): Promise<void> {
  try {
    await defaultCache()?.put(
      key,
      new Response(JSON.stringify(value), {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': `public, max-age=${seconds}`,
        },
      }),
    );
  } catch {
    // A cache that cannot be written only costs us an upstream call later.
  }
}

const notFound = (c: Context) =>
  apiError(c, 404, { error: 'not_found', message: 'No UK postcode matches that.' });

/**
 * GET /geocode?q=SW4 0AA: UK postcodes only, through postcodes.io (free, OGL
 * data, no key; the openrouteservice key is refused by HeiGIT's geocoder).
 * Free-text addresses are not supported in release 1.
 *
 * The postcode is personal-ish (it can be a home): it is never logged, and
 * the cache key holds only its hash. Results are cached for 30 days.
 */
export async function handleGeocode(c: Context<{ Bindings: Env }>): Promise<Response> {
  const startedAt = Date.now();
  const log = (status: number, cached: boolean) =>
    logLine('GET /geocode', { status, cached, latencyMs: Date.now() - startedAt });

  const postcode = normalisePostcode(c.req.query('q') ?? '');
  if (!postcode) {
    log(400, false);
    return apiError(c, 400, {
      error: 'invalid_request',
      message: 'q must be a UK postcode, for example "SW4 0AA".',
    });
  }

  if (!(await allowRequest(c.env.API_LIMITER, clientIp(c)))) {
    log(429, false);
    return tooManyRequests(c, 60);
  }

  const key = await geocodeCacheKey(postcode);
  const hit = await readCache(key);
  if (hit) {
    log(hit.found ? 200 : 404, true);
    return hit.found ? c.json(hit.value satisfies GeocodeResponse) : notFound(c);
  }

  const spend = await consumeSubjects(c.env, 'geocode', 'day', { ip: clientIp(c) }, GEO_LIMITS);
  if (!spend.allowed) {
    log(429, false);
    return tooManyRequests(c, spend.retryAfter);
  }
  let res: Response;
  try {
    const base = (upstreamOverride(c.env, c.env.POSTCODES_URL) ?? POSTCODES_URL).replace(
      /\/+$/,
      '',
    );
    res = await fetch(`${base}/postcodes/${encodeURIComponent(postcode.replace(' ', ''))}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    log(502, false);
    return apiError(c, 502, { error: 'upstream_error', message: 'The postcode lookup failed.' });
  }

  if (res.status === 404) {
    await defer(c, writeCache(key, { found: false }, CACHE_MISSING_SECONDS));
    log(404, false);
    return notFound(c);
  }
  if (res.status === 429) {
    log(503, false);
    c.header('Retry-After', '60');
    return apiError(c, 503, {
      error: 'upstream_busy',
      message: 'The postcode lookup is busy. Try again in a minute.',
    });
  }
  const parsed = res.ok
    ? PostcodesResponseSchema.safeParse(await res.json().catch(() => null))
    : null;
  if (!parsed?.success) {
    log(502, false);
    return apiError(c, 502, { error: 'upstream_error', message: 'The postcode lookup failed.' });
  }

  const { result } = parsed.data;
  // Terminated postcodes are still listed, but without a position.
  if (result.latitude === null || result.longitude === null) {
    await defer(c, writeCache(key, { found: false }, CACHE_MISSING_SECONDS));
    log(404, false);
    return notFound(c);
  }
  const value: GeocodeResponse = {
    label: result.postcode,
    point: { lat: result.latitude, lng: result.longitude },
  };
  await defer(c, writeCache(key, { found: true, value }, CACHE_FOUND_SECONDS));
  log(200, false);
  return c.json(value);
}
