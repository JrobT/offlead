import { z } from 'zod';
import type { LatLng, LoopCandidate } from '@offlead/core';
import { postJson } from './http';
import {
  mergeWayKinds,
  type LoopRouter,
  type RequestOptions,
  type RouteResult,
  type WayKindRange,
} from './types';

/**
 * api.openrouteservice.org is deprecated (quota cut, switched off in November
 * 2026); the same keys work on api.heigit.org with an `/openrouteservice`
 * prefix. See docs/evidence/T03/lessons.md.
 */
export const ORS_URL = 'https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson';
const ORS_TIMEOUT_MS = 7_000;

/** Number of waypoints ORS uses to shape the loop (higher = rounder). */
const ROUND_TRIP_POINTS = 5;
/** Shortest length we ask ORS for. */
const MIN_REQUEST_METERS = 200;

/**
 * Expected ORS round_trip overshoot for a requested length: the real loop is
 * about `target * (1.025 + 0.54 / km)` long. Fitted to the live run of
 * 2026-10-27 (median 1.21x, 1.40x at 1.4 km; docs/evidence/CPA-live/).
 * Each router owns its own factor: GraphHopper's is separate and, so far,
 * unmeasured (see graphhopper.ts).
 */
export function orsOvershoot(targetMeters: number): number {
  return 1.025 + 0.54 / (targetMeters / 1000);
}

/** The length to request so the loop that comes back is about `targetMeters`. */
export function orsRequestLength(targetMeters: number): number {
  return Math.max(MIN_REQUEST_METERS, Math.round(targetMeters / orsOvershoot(targetMeters)));
}

/**
 * Minimal shape of an ORS `/geojson` directions response. Extra fields
 * (metadata, bbox, segments, way_points, ...) are ignored.
 */
const OrsResponseSchema = z.object({
  features: z
    .array(
      z.object({
        geometry: z.object({
          type: z.literal('LineString'),
          coordinates: z.array(z.array(z.number()).min(2)),
        }),
        properties: z.object({
          summary: z.object({ distance: z.number(), duration: z.number() }),
          extras: z
            .object({
              waytype: z.object({ values: z.array(z.array(z.number())) }).optional(),
            })
            .optional(),
        }),
      }),
    )
    .min(1),
});

/**
 * ORS waytype codes: 0 unknown, 1 state road, 2 road, 3 street, 4 path,
 * 5 track, 6 cycleway, 7 footway, 8 steps, 9 ferry, 10 construction.
 * 1-3 are roads, 4-8 are paths; the rest is "other".
 */
export function orsWayKind(code: number): WayKindRange[2] {
  if (code >= 1 && code <= 3) return 'road';
  if (code >= 4 && code <= 8) return 'path';
  return 'other';
}

export function mapOrsWayKinds(values: readonly (readonly number[])[]): WayKindRange[] {
  const ranges: WayKindRange[] = [];
  for (const v of values) {
    const [from, to, code] = v;
    if (from === undefined || to === undefined || code === undefined) continue;
    ranges.push([from, to, orsWayKind(code)]);
  }
  return mergeWayKinds(ranges);
}

type OrsFeature = z.infer<typeof OrsResponseSchema>['features'][number];

function parseFeature(
  json: unknown,
): { feature: OrsFeature; coordinates: [number, number][] } | null {
  const parsed = OrsResponseSchema.safeParse(json);
  if (!parsed.success) return null;
  const feature = parsed.data.features[0];
  if (!feature) return null;
  const coordinates = feature.geometry.coordinates.map(
    (p) => [p[0] as number, p[1] as number] as [number, number],
  );
  const { distance } = feature.properties.summary;
  if (coordinates.length < 2 || distance <= 0) return null;
  return { feature, coordinates };
}

export class OrsRouter implements LoopRouter {
  readonly id = 'ors' as const;

  constructor(
    private readonly apiKey: string,
    private readonly url: string = ORS_URL,
  ) {}

  /**
   * One round-trip loop. Resolves to `null` when ORS answers but the loop is
   * unusable (empty geometry, no distance); rejects with `RouterError` on
   * failure. `signal` lets the caller cancel sibling requests once one reports
   * a quota problem.
   */
  async loop(
    start: LatLng,
    targetMeters: number,
    seed: number,
    options: RequestOptions = {},
  ): Promise<LoopCandidate | null> {
    const json = await postJson(
      'ors',
      this.url,
      { Authorization: this.apiKey, Accept: 'application/geo+json' },
      {
        coordinates: [[start.lng, start.lat]],
        // Turn-by-turn text and elevation are not used and make responses bigger and slower.
        instructions: false,
        elevation: false,
        extra_info: ['waytype'],
        options: {
          round_trip: { length: orsRequestLength(targetMeters), points: ROUND_TRIP_POINTS, seed },
        },
      },
      options.timeoutMs ?? ORS_TIMEOUT_MS,
      options.signal,
    );
    const parsed = parseFeature(json);
    if (!parsed) return null;
    const { distance, duration } = parsed.feature.properties.summary;
    const candidate: LoopCandidate = {
      seed,
      distanceMeters: distance,
      durationSeconds: duration,
      coordinates: parsed.coordinates,
    };
    const values = parsed.feature.properties.extras?.waytype?.values;
    if (values) {
      const wayKinds = mapOrsWayKinds(values);
      if (wayKinds.length > 0) candidate.wayKinds = wayKinds;
    }
    return candidate;
  }

  async route(from: LatLng, to: LatLng, options: RequestOptions = {}): Promise<RouteResult | null> {
    const json = await postJson(
      'ors',
      this.url,
      { Authorization: this.apiKey, Accept: 'application/geo+json' },
      {
        coordinates: [
          [from.lng, from.lat],
          [to.lng, to.lat],
        ],
        instructions: false,
        elevation: false,
      },
      options.timeoutMs ?? ORS_TIMEOUT_MS,
      options.signal,
    );
    const parsed = parseFeature(json);
    if (!parsed) return null;
    const { distance, duration } = parsed.feature.properties.summary;
    return { distanceMeters: distance, durationSeconds: duration, coordinates: parsed.coordinates };
  }
}
