// Getting a start point: one position fix, or a postcode looked up on the phone.
// A postcode is personal (it can be home), so it never leaves the phone: the app fetches
// the file for the postcode's area (the letters, "SW") from our own site and looks the
// postcode up in it here (decision 67). The request names only the area, far coarser
// than the ~500 m square a loop request names, and nothing is logged or stored here.
import {
  findPostcode,
  isPostcodeShard,
  normalisePostcode,
  postcodeArea,
  type LatLng,
  type PostcodePrecision,
  type PostcodeShard,
} from '@offlead/core';
import { GeoError } from '../../lib/platform/geoError';

export { normalisePostcode };

/** refused: the user said no to the app. off: Location is switched off on the phone. */
export type FixResult =
  { ok: true; point: LatLng } | { ok: false; reason: 'refused' | 'off' | 'unavailable' };

export function fixFailure(error: unknown): 'refused' | 'off' | 'unavailable' {
  if (error instanceof GeoError) {
    if (error.code === 'denied') return 'refused';
    if (error.code === 'off') return 'off';
  }
  return 'unavailable';
}

/** One position fix through the platform provider (it asks the system first time). */
export async function getFix(
  currentPosition: () => Promise<{ lat: number; lng: number }>,
): Promise<FixResult> {
  try {
    const { lat, lng } = await currentPosition();
    return { ok: true, point: { lat, lng } };
  } catch (error) {
    return { ok: false, reason: fixFailure(error) };
  }
}

/**
 * Where the area files are: `/pc/<release>/<AREA>.json` on our own site (in the Android
 * app, the copy bundled with it). vite.postcodes.ts sets the release and the areas it has;
 * without built files (dev, tests) the release is "dev" and every area is tried.
 */
export const POSTCODE_RELEASE: string =
  (import.meta.env.VITE_POSTCODE_RELEASE as string | undefined) ?? 'dev';
const BUILT_AREAS: readonly string[] = (
  (import.meta.env.VITE_POSTCODE_AREAS as string | undefined) ?? ''
)
  .split(',')
  .filter(Boolean);

/** Real postcodes we have no open data for: the Channel Islands and the Isle of Man (and BT without its file). */
const ELSEWHERE: ReadonlySet<string> = new Set(['GY', 'JE', 'IM', 'BT']);

export const postcodeFileUrl = (area: string, release: string = POSTCODE_RELEASE) =>
  `/pc/${encodeURIComponent(release)}/${encodeURIComponent(area)}.json`;

const TIMEOUT_MS = 10_000;

export type PostcodeResult =
  | {
      ok: true;
      point: LatLng;
      /** The postcode as typed, tidied ("SW4 0AA"). */
      label: string;
      /**
       * Northern Ireland postcodes are found by their sector or district, and so is a
       * postcode too new for the data (the middle of its neighbours).
       */
      precision: PostcodePrecision;
    }
  /**
   * invalid: not a postcode, or not in a district we know. unsupported: a real postcode where we
   * have no data (Channel Islands, Isle of Man). offline: the area's file couldn't be fetched.
   */
  | { ok: false; reason: 'empty' | 'invalid' | 'unsupported' | 'offline' | 'error' };

export interface LookupOptions {
  signal?: AbortSignal;
  /** The areas there are files for; empty means unknown (try any). Defaults to the build's. */
  areas?: readonly string[];
  /** The data release (the folder under /pc/). Defaults to the build's. */
  release?: string;
}

/** Area files already fetched, by URL: a second search in the same area asks no one. */
const cache = new Map<string, PostcodeShard>();

/** Forgets fetched area files (tests). */
export function clearPostcodeCache(): void {
  cache.clear();
}

const missing = (area: string) =>
  ({ ok: false, reason: ELSEWHERE.has(area) ? 'unsupported' : 'invalid' }) as const;

/**
 * Looks a UK postcode up on the phone. A malformed postcode, or one in an area we have no
 * file for, is answered here without a request; otherwise the area's file is fetched from
 * our own site (once) and searched. The postcode itself is never sent anywhere.
 */
export async function lookupPostcode(
  text: string,
  options: LookupOptions = {},
): Promise<PostcodeResult> {
  const q = text.trim();
  if (!q) return { ok: false, reason: 'empty' };
  const postcode = normalisePostcode(q);
  if (!postcode) return { ok: false, reason: 'invalid' };
  const area = postcodeArea(postcode);
  const areas = options.areas ?? BUILT_AREAS;
  if (areas.length > 0 && !areas.includes(area)) return missing(area);

  const url = postcodeFileUrl(area, options.release);
  let shard = cache.get(url);
  if (!shard) {
    // No early "offline" answer: the Android app has the files on the phone, and a
    // browser may have this area's file in its cache.
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(url, {
        signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
      });
    } catch (error) {
      if (options.signal?.aborted) throw error;
      return { ok: false, reason: 'offline' };
    }
    if (res.status === 404) return missing(area);
    if (!res.ok) return { ok: false, reason: 'error' };
    const json: unknown = await res.json().catch(() => null);
    if (!isPostcodeShard(json, area)) return { ok: false, reason: 'error' };
    shard = json;
    cache.set(url, shard);
  }

  const found = findPostcode(shard, postcode);
  if (!found) return { ok: false, reason: 'invalid' };
  return { ok: true, label: postcode, point: found.point, precision: found.precision };
}
