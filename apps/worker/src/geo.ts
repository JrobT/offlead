import type { LatLng } from '@offlead/core';

/**
 * Where we answer: Great Britain and Northern Ireland, with a little sea
 * around them (Shetland to the Isles of Scilly). The product is UK first; the
 * limit stops anyone spending the routing quota on loops in other countries.
 * [minLng, minLat, maxLng, maxLat].
 */
export const UK_BBOX = [-8.7, 49.8, 1.9, 60.95] as const;

export function inUk(p: LatLng): boolean {
  const [minLng, minLat, maxLng, maxLat] = UK_BBOX;
  return p.lng >= minLng && p.lng <= maxLng && p.lat >= minLat && p.lat <= maxLat;
}

export const NOT_IN_UK_MESSAGE = 'Offlead only plans walks in the United Kingdom for now.';
