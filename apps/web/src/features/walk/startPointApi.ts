// Getting a start point: one position fix, or a postcode looked up on postcodes.io.
// A postcode is personal (it can be home): it goes from the app straight to postcodes.io
// (decision 67: our server never sees it) and is never logged or stored here.
import type { LatLng } from '@offlead/core';
import { GeoError } from '../../lib/platform/geoError';
import { isOnline } from '../../lib/platform/network';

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

/** postcodes.io: free, OGL data, no key, CORS open (also from the Android WebView's https://localhost). */
export const POSTCODES_URL = 'https://api.postcodes.io';
const TIMEOUT_MS = 10_000;
const MAX_QUERY_LENGTH = 16;

/** Outward code (A9, A99, AA9, AA99, A9A, AA9A) then inward code (9AA). */
const POSTCODE = /^([A-Z]{1,2}[0-9][A-Z0-9]?)\s?([0-9][ABD-HJLNP-UW-Z]{2})$/;

/**
 * Normalises a UK postcode ("sw4 0aa", "SW40AA") to "SW4 0AA", or null when it
 * is not one. GIR 0AA (the old Girobank code) is accepted. Full postcodes only.
 */
export function normalisePostcode(q: string): string | null {
  const compact = q.trim().replace(/\s+/g, ' ').toUpperCase();
  if (compact.length > MAX_QUERY_LENGTH) return null;
  if (compact.replace(/\s+/g, '') === 'GIR0AA') return 'GIR 0AA';
  const m = POSTCODE.exec(compact);
  return m ? `${m[1]} ${m[2]}` : null;
}

export type PostcodeResult =
  | {
      ok: true;
      point: LatLng;
      /** The postcode as postcodes.io writes it ("SW4 0AA"). */
      label: string;
    }
  /** invalid: not a postcode, or not one we know. The others are connection problems. */
  | { ok: false; reason: 'empty' | 'invalid' | 'offline' | 'busy' | 'error' };

/** What we read from `GET /postcodes/<postcode>`; null when it isn't the shape we expect. */
function readPostcodeAnswer(
  json: unknown,
): { label: string; lat: number | null; lng: number | null } | null {
  const result = (json as { result?: unknown } | null)?.result;
  if (typeof result !== 'object' || result === null) return null;
  const { postcode, latitude, longitude } = result as Record<string, unknown>;
  if (typeof postcode !== 'string') return null;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  // A terminated postcode is still listed, but with a null position.
  return { label: postcode, lat: num(latitude), lng: num(longitude) };
}

/**
 * Looks a UK postcode up on postcodes.io: a GET with the postcode URL-encoded in the path,
 * from the app to postcodes.io and nowhere else. A malformed postcode is refused here,
 * without a request.
 */
export async function lookupPostcode(
  text: string,
  options: { signal?: AbortSignal } = {},
): Promise<PostcodeResult> {
  const q = text.trim();
  if (!q) return { ok: false, reason: 'empty' };
  const postcode = normalisePostcode(q);
  if (!postcode) return { ok: false, reason: 'invalid' };
  if (!isOnline()) return { ok: false, reason: 'offline' };

  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  let res: Response;
  try {
    const path = encodeURIComponent(postcode.replace(' ', ''));
    res = await fetch(`${POSTCODES_URL}/postcodes/${path}`, {
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    return { ok: false, reason: 'offline' };
  }

  if (res.status === 404) return { ok: false, reason: 'invalid' };
  if (res.status === 429) return { ok: false, reason: 'busy' };
  if (!res.ok) return { ok: false, reason: 'error' };
  const answer = readPostcodeAnswer(await res.json().catch(() => null));
  if (!answer) return { ok: false, reason: 'error' };
  if (answer.lat === null || answer.lng === null) return { ok: false, reason: 'invalid' };
  return { ok: true, label: answer.label, point: { lat: answer.lat, lng: answer.lng } };
}
