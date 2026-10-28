// Small pure helpers the walking screen and the T5 recording spike share
// (moved out of spike/track.ts, which re-exports them).
import type { TrackPoint } from '@offlead/core';

/** A usable fix: finite coordinates in range, a finite time, a finite accuracy ≥ 0. */
export function isValidPoint(value: unknown): value is TrackPoint {
  if (typeof value !== 'object' || value === null) return false;
  const { lat, lng, t, accuracy } = value as Record<string, unknown>;
  return (
    typeof lat === 'number' &&
    Number.isFinite(lat) &&
    lat >= -90 &&
    lat <= 90 &&
    typeof lng === 'number' &&
    Number.isFinite(lng) &&
    lng >= -180 &&
    lng <= 180 &&
    typeof t === 'number' &&
    Number.isFinite(t) &&
    typeof accuracy === 'number' &&
    Number.isFinite(accuracy) &&
    accuracy >= 0
  );
}

/** RFC 9562 UUIDv7: 48-bit ms timestamp, then random bits. */
export function uuidv7(now: number = Date.now()): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let ts = now;
  for (let i = 5; i >= 0; i--) {
    bytes[i] = ts % 256;
    ts = Math.floor(ts / 256);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
