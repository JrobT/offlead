// Encoded polylines (Google's format, precision 5, ~1 m) for `Loop.geometry`,
// and the loop id: a hash of that encoding (SPEC §11 `loops.id`).
import type { Line, Position } from './geo';

const PRECISION = 1e5;

function encodeValue(value: number): string {
  let v = value < 0 ? ~(value << 1) : value << 1;
  let out = '';
  while (v >= 0x20) {
    out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
    v >>>= 5;
  }
  return out + String.fromCharCode(v + 63);
}

/** Encodes [lng, lat] positions as a polyline (which stores lat first). */
export function encodePolyline(line: readonly Position[]): string {
  let lastLat = 0;
  let lastLng = 0;
  let out = '';
  for (const [lng, lat] of line) {
    const ilat = Math.round(lat * PRECISION);
    const ilng = Math.round(lng * PRECISION);
    out += encodeValue(ilat - lastLat) + encodeValue(ilng - lastLng);
    lastLat = ilat;
    lastLng = ilng;
  }
  return out;
}

/** Decodes a polyline back to [lng, lat] positions. Throws on a malformed string. */
export function decodePolyline(encoded: string): Line {
  const line: Line = [];
  let i = 0;
  let lat = 0;
  let lng = 0;
  const next = () => {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      if (i >= encoded.length) throw new RangeError('Malformed polyline');
      byte = encoded.charCodeAt(i++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < encoded.length) {
    lat += next();
    lng += next();
    line.push([lng / PRECISION, lat / PRECISION]);
  }
  return line;
}

/**
 * A stable id for a loop: 53-bit cyrb53 hash of its encoded geometry, in
 * base 36 and prefixed `l_`. The same route always gets the same id, so a
 * loop shown twice is saved once, and favourites survive a re-request.
 */
export function loopId(geometry: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < geometry.length; i++) {
    const ch = geometry.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hash = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return `l_${hash.toString(36)}`;
}
