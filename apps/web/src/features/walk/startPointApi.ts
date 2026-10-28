// Getting a start point: one position fix, or a postcode through the Worker.
// A postcode is personal (it can be home): it is never logged or stored here.
import type { LatLng } from '@offlead/core';
import { ApiFailure, postJson } from '../../lib/api/client';
import { GeoError } from '../../lib/platform/geoError';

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

export type PostcodeResult =
  | { ok: true; point: LatLng }
  /** invalid: not a postcode, or not one we know. The others are connection problems. */
  | { ok: false; reason: 'empty' | 'invalid' | 'offline' | 'busy' | 'error' };

export async function lookupPostcode(
  text: string,
  options: { signal?: AbortSignal } = {},
): Promise<PostcodeResult> {
  const q = text.trim();
  if (!q) return { ok: false, reason: 'empty' };
  try {
    // In the body, never the URL: a URL ends up in logs and breadcrumbs (privacy audit PRIV-03).
    // zod is a chunk of its own (the shell budget, SPEC §13), fetched with the first lookup.
    // A chunk that cannot be fetched is a connection problem like any other.
    const schemas = await import('@offlead/core/api').catch(() => null);
    if (!schemas) return { ok: false, reason: 'offline' };
    const found = await postJson('/geocode', { q }, schemas.GeocodeResponseSchema, options);
    return { ok: true, point: found.point };
  } catch (error) {
    if (!(error instanceof ApiFailure)) throw error;
    if (error.kind === 'offline' || error.kind === 'timeout') {
      return { ok: false, reason: 'offline' };
    }
    if (error.kind === 'busy') return { ok: false, reason: 'busy' };
    if (error.kind === 'http' && (error.status === 400 || error.status === 404)) {
      return { ok: false, reason: 'invalid' };
    }
    return { ok: false, reason: 'error' };
  }
}
