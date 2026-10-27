import { z } from 'zod';
import type { LatLng, LoopCandidate } from '@offlead/core';

/**
 * api.openrouteservice.org is deprecated (quota cut, switched off in November
 * 2026); the same keys work on api.heigit.org with an `/openrouteservice`
 * prefix. See docs/evidence/T03/lessons.md.
 */
export const ORS_URL = 'https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson';
const ORS_TIMEOUT_MS = 7_000;

/** Number of waypoints ORS uses to shape the loop (higher = rounder). */
const ROUND_TRIP_POINTS = 5;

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
        }),
      }),
    )
    .min(1),
});

/** An upstream failure. `upstreamStatus` is 0 for network errors, timeouts and aborts. */
export class OrsError extends Error {
  readonly upstreamStatus: number;
  constructor(upstreamStatus: number) {
    super(`ORS request failed (${upstreamStatus})`);
    this.name = 'OrsError';
    this.upstreamStatus = upstreamStatus;
  }
}

/**
 * Asks ORS for one round-trip walking loop. Resolves to `null` when ORS
 * answers but the loop is unusable (empty geometry, no distance). Rejects with
 * `OrsError` on HTTP or network failure. Neither the error message nor the
 * upstream body is ever echoed or logged: both can contain coordinates.
 * `signal` lets the caller cancel sibling requests once one reports a quota problem.
 */
export async function fetchLoop(
  apiKey: string,
  start: LatLng,
  targetMeters: number,
  seed: number,
  signal?: AbortSignal,
): Promise<LoopCandidate | null> {
  const timeout = AbortSignal.timeout(ORS_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(ORS_URL, {
      method: 'POST',
      headers: {
        Authorization: apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/geo+json',
      },
      body: JSON.stringify({
        coordinates: [[start.lng, start.lat]],
        // Turn-by-turn text and elevation are not used and make responses bigger and slower.
        instructions: false,
        elevation: false,
        options: { round_trip: { length: targetMeters, points: ROUND_TRIP_POINTS, seed } },
      }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch {
    throw new OrsError(0);
  }
  if (!res.ok) throw new OrsError(res.status);

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new OrsError(res.status);
  }
  const parsed = OrsResponseSchema.safeParse(json);
  if (!parsed.success) return null;

  const feature = parsed.data.features[0];
  if (!feature) return null;
  const coordinates = feature.geometry.coordinates.map(
    (p) => [p[0] as number, p[1] as number] as [number, number],
  );
  const { distance, duration } = feature.properties.summary;
  if (coordinates.length < 2 || distance <= 0) return null;
  return { seed, distanceMeters: distance, durationSeconds: duration, coordinates };
}
