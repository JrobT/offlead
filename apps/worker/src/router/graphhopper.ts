import { z } from 'zod';
import type { LatLng, LoopCandidate } from '@offlead/core';
import customModel from './graphhopper-model.json';
import { postJson } from './http';
import { mergeWayKinds, type LoopRouter, type RouteResult, type WayKindRange } from './types';

const GRAPHHOPPER_TIMEOUT_MS = 5_000;
const DEFAULT_PROFILE = 'foot';

/**
 * GraphHopper's own overshoot factor (returned loop / requested length).
 * Not measured yet, so 1 (no correction); replace with a fitted function of
 * the target once the self-hosted service has been sampled, the way
 * `orsOvershoot` was fitted for ORS.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- same shape as orsOvershoot, ready for a fitted curve
export function graphHopperOvershoot(_targetMeters: number): number {
  return 1;
}

export function graphHopperRequestLength(targetMeters: number): number {
  return Math.round(targetMeters / graphHopperOvershoot(targetMeters));
}

/**
 * `road_class` values are GraphHopper's encoded values for the OSM `highway`
 * tag. Footpaths, tracks and the like are "path"; everything a car (or a
 * dog-unfriendly kerb) could use is "road"; the rest, and anything unknown
 * (including null), is "other".
 */
const PATH_CLASSES: ReadonlySet<string> = new Set([
  'FOOTWAY',
  'PATH',
  'TRACK',
  'BRIDLEWAY',
  'CYCLEWAY',
  'PEDESTRIAN',
  'STEPS',
]);
const ROAD_CLASSES: ReadonlySet<string> = new Set([
  'MOTORWAY',
  'TRUNK',
  'PRIMARY',
  'SECONDARY',
  'TERTIARY',
  'RESIDENTIAL',
  'UNCLASSIFIED',
  'SERVICE',
  'LIVING_STREET',
  'ROAD',
]);

export function graphHopperWayKind(roadClass: unknown): WayKindRange[2] {
  if (typeof roadClass !== 'string') return 'other';
  if (PATH_CLASSES.has(roadClass)) return 'path';
  if (ROAD_CLASSES.has(roadClass)) return 'road';
  return 'other';
}

/** Maps GraphHopper `details.road_class` ([from, to, value] over point indices) to way kinds. */
export function mapGraphHopperWayKinds(details: readonly (readonly unknown[])[]): WayKindRange[] {
  const ranges: WayKindRange[] = [];
  for (const d of details) {
    const [from, to, value] = d;
    if (typeof from !== 'number' || typeof to !== 'number') continue;
    ranges.push([from, to, graphHopperWayKind(value)]);
  }
  return mergeWayKinds(ranges);
}

const PointSchema = z.array(z.number()).min(2);
const GraphHopperResponseSchema = z.object({
  paths: z
    .array(
      z.object({
        distance: z.number(),
        /** Milliseconds. */
        time: z.number(),
        // `points_encoded=false` gives GeoJSON; accept a bare coordinate array too.
        points: z.union([z.object({ coordinates: z.array(PointSchema) }), z.array(PointSchema)]),
        details: z.record(z.string(), z.array(z.array(z.unknown()))).optional(),
      }),
    )
    .min(1),
});

type GhPath = z.infer<typeof GraphHopperResponseSchema>['paths'][number];

function parsePath(json: unknown): { path: GhPath; coordinates: [number, number][] } | null {
  const parsed = GraphHopperResponseSchema.safeParse(json);
  if (!parsed.success) return null;
  const path = parsed.data.paths[0];
  if (!path) return null;
  const raw = Array.isArray(path.points) ? path.points : path.points.coordinates;
  const coordinates = raw.map((p) => [p[0] as number, p[1] as number] as [number, number]);
  if (coordinates.length < 2 || path.distance <= 0) return null;
  return { path, coordinates };
}

export interface GraphHopperConfig {
  /** Base URL, e.g. `https://gh.example.com`. `/route` is appended. */
  url: string;
  /** Optional shared secret, sent as `Authorization: Bearer`. */
  token?: string | undefined;
  /** Profile name (default `foot`). */
  profile?: string | undefined;
}

export class GraphHopperRouter implements LoopRouter {
  readonly id = 'graphhopper' as const;
  private readonly endpoint: string;
  private readonly headers: Record<string, string>;
  private readonly profile: string;

  constructor(config: GraphHopperConfig) {
    this.endpoint = `${config.url.replace(/\/+$/, '')}/route`;
    this.headers = config.token ? { Authorization: `Bearer ${config.token}` } : {};
    this.profile = config.profile || DEFAULT_PROFILE;
  }

  /**
   * One round-trip loop from `/route` with `algorithm=round_trip`, steered by
   * the custom model in `graphhopper-model.json`. Custom models need flexible
   * mode, hence `ch.disable`. `details` carries the way info mapped to
   * `wayKinds`; `surface` and `road_environment` are requested for later use.
   */
  async loop(
    start: LatLng,
    targetMeters: number,
    seed: number,
    signal?: AbortSignal,
  ): Promise<LoopCandidate | null> {
    const json = await postJson(
      'graphhopper',
      this.endpoint,
      this.headers,
      {
        profile: this.profile,
        points: [[start.lng, start.lat]],
        algorithm: 'round_trip',
        'round_trip.distance': graphHopperRequestLength(targetMeters),
        'round_trip.seed': seed,
        'ch.disable': true,
        custom_model: customModel,
        details: ['road_class', 'road_environment', 'surface'],
        points_encoded: false,
        instructions: false,
        elevation: false,
      },
      GRAPHHOPPER_TIMEOUT_MS,
      signal,
    );
    const parsed = parsePath(json);
    if (!parsed) return null;
    const candidate: LoopCandidate = {
      seed,
      distanceMeters: parsed.path.distance,
      durationSeconds: parsed.path.time / 1000,
      coordinates: parsed.coordinates,
    };
    const roadClass = parsed.path.details?.['road_class'];
    if (roadClass) {
      const wayKinds = mapGraphHopperWayKinds(roadClass);
      if (wayKinds.length > 0) candidate.wayKinds = wayKinds;
    }
    return candidate;
  }

  /** Plain point-to-point walking directions: no custom model, so the shortest sensible way home. */
  async route(from: LatLng, to: LatLng, signal?: AbortSignal): Promise<RouteResult | null> {
    const json = await postJson(
      'graphhopper',
      this.endpoint,
      this.headers,
      {
        profile: this.profile,
        points: [
          [from.lng, from.lat],
          [to.lng, to.lat],
        ],
        points_encoded: false,
        instructions: false,
        elevation: false,
      },
      GRAPHHOPPER_TIMEOUT_MS,
      signal,
    );
    const parsed = parsePath(json);
    if (!parsed) return null;
    return {
      distanceMeters: parsed.path.distance,
      durationSeconds: parsed.path.time / 1000,
      coordinates: parsed.coordinates,
    };
  }
}
