// Pure track helpers for the T5 recording spike. The real versions belong in
// packages/core (walking stats arrive with T12/T15); these stay small and
// spike-only on purpose.
import type { LatLng, TrackPoint, Walk } from '@offlead/core';

const EARTH_RADIUS_M = 6_371_008.8;

/** Great-circle distance in metres. */
export function haversineM(a: LatLng, b: LatLng): number {
  const toRad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toRad;
  const dLng = (b.lng - a.lng) * toRad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface DistanceOptions {
  /** Only count movement once you're this far from the last counted point. */
  minStepM: number;
  /** Ignore fixes worse than this for distance (they're still recorded). */
  maxAccuracyM: number;
}

export const DEFAULT_DISTANCE_OPTIONS: DistanceOptions = { minStepM: 5, maxAccuracyM: 30 };

/**
 * Running distance totals. `rawM` sums every segment; `distanceM` ignores
 * poor fixes and sub-`minStepM` jitter (standing still at a sniff stop).
 */
export function createDistanceAccumulator(options: DistanceOptions = DEFAULT_DISTANCE_OPTIONS) {
  let last: TrackPoint | undefined;
  let anchor: TrackPoint | undefined;
  let rawM = 0;
  let distanceM = 0;
  return {
    add(point: TrackPoint) {
      if (last) rawM += haversineM(last, point);
      last = point;
      if (point.accuracy > options.maxAccuracyM) return;
      if (!anchor) {
        anchor = point;
        return;
      }
      const step = haversineM(anchor, point);
      if (step >= options.minStepM) {
        distanceM += step;
        anchor = point;
      }
    },
    get rawM() {
      return rawM;
    },
    get distanceM() {
      return distanceM;
    },
  };
}

export function trackDistance(track: readonly TrackPoint[], options?: DistanceOptions) {
  const acc = createDistanceAccumulator(options);
  for (const point of track) acc.add(point);
  return { rawM: acc.rawM, distanceM: acc.distanceM };
}

export interface Gap {
  /** Index of the point after the gap. */
  index: number;
  fromT: number;
  toT: number;
  ms: number;
}

/** Gaps between consecutive points longer than `thresholdMs`. */
export function gapsOver(track: readonly TrackPoint[], thresholdMs: number): Gap[] {
  const gaps: Gap[] = [];
  for (let i = 1; i < track.length; i++) {
    const prev = track[i - 1]!;
    const cur = track[i]!;
    const ms = cur.t - prev.t;
    if (ms > thresholdMs) gaps.push({ index: i, fromT: prev.t, toT: cur.t, ms });
  }
  return gaps;
}

export function maxGapMs(track: readonly TrackPoint[]): number {
  let max = 0;
  for (let i = 1; i < track.length; i++) max = Math.max(max, track[i]!.t - track[i - 1]!.t);
  return max;
}

/**
 * A walk as GeoJSON: one LineString, with per-point times (epoch ms) and
 * accuracies (m) in `properties`, the shape `adb pull` hands to the analysis
 * script.
 */
export function walkToGeoJSON(walk: Walk, extra: Record<string, number> = {}) {
  const { rawM } = trackDistance(walk.track);
  return {
    type: 'FeatureCollection' as const,
    features: [
      {
        type: 'Feature' as const,
        properties: {
          walkId: walk.id,
          startedAt: walk.startedAt,
          endedAt: walk.endedAt,
          durationSec: walk.durationSec,
          distanceM: walk.distanceM,
          rawDistanceM: rawM,
          pointCount: walk.track.length,
          maxGapMs: maxGapMs(walk.track),
          ...extra,
          times: walk.track.map((p) => p.t),
          accuracy: walk.track.map((p) => p.accuracy),
        },
        geometry: {
          type: 'LineString' as const,
          coordinates: walk.track.map((p) => [p.lng, p.lat]),
        },
      },
    ],
  };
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
