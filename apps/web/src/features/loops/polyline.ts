import type { Line } from '@offlead/core';

/**
 * `Loop.geometry` is an encoded polyline (SPEC §11). The contract doesn't say
 * how many decimals it keeps, so this is the one place to change: 5 is the
 * Google / openrouteservice / GraphHopper default (about 1 m), and the fake
 * hook encodes with the same value.
 */
export const POLYLINE_PRECISION = 5;

/** Decodes an encoded polyline to GeoJSON-order `[lng, lat]` positions. */
export function decodePolyline(encoded: string, precision = POLYLINE_PRECISION): Line {
  const factor = 10 ** precision;
  const line: Line = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const next = (): number => {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index <= encoded.length);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    lat += next();
    lng += next();
    line.push([lng / factor, lat / factor]);
  }
  return line;
}

/** The inverse of `decodePolyline`, for fixtures and tests. */
export function encodePolyline(line: Line, precision = POLYLINE_PRECISION): string {
  const factor = 10 ** precision;
  let out = '';
  let prevLat = 0;
  let prevLng = 0;
  const put = (value: number) => {
    let v = value < 0 ? ~(value << 1) : value << 1;
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    out += String.fromCharCode(v + 63);
  };
  for (const [lng, lat] of line) {
    const la = Math.round(lat * factor);
    const ln = Math.round(lng * factor);
    put(la - prevLat);
    put(ln - prevLng);
    prevLat = la;
    prevLng = ln;
  }
  return out;
}

const CACHE_SIZE = 12;
const cache = new Map<string, Line>();

/**
 * Decodes once per geometry, so the map gets the same array back for the same
 * loop (it redraws when the `route` prop changes identity).
 */
export function decodeLoopLine(geometry: string): Line {
  const hit = cache.get(geometry);
  if (hit) return hit;
  const line = decodePolyline(geometry);
  cache.set(geometry, line);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value as string);
  return line;
}
