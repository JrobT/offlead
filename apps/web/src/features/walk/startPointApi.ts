// Getting a start point: one position fix, or a postcode through the Worker.
// A postcode is personal (it can be home): it is never logged or stored here.
import { GeocodeResponseSchema, type LatLng } from '@offlead/core';
import { ApiFailure, getJson } from '../../lib/api/client';
import { GeoError } from '../../lib/platform/geoError';

export type FixResult =
  { ok: true; point: LatLng } | { ok: false; reason: 'refused' | 'unavailable' };

/** One position fix through the platform provider (it asks the system first time). */
export async function getFix(
  currentPosition: () => Promise<{ lat: number; lng: number }>,
): Promise<FixResult> {
  try {
    const { lat, lng } = await currentPosition();
    return { ok: true, point: { lat, lng } };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof GeoError && error.code === 'denied' ? 'refused' : 'unavailable',
    };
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
    const found = await getJson(
      `/geocode?q=${encodeURIComponent(q)}`,
      GeocodeResponseSchema,
      options,
    );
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
