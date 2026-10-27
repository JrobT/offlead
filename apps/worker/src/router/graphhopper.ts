import { z } from 'zod';
import type { LatLng, LoopCandidate } from '@offlead/core';
import customModel from './graphhopper-model.json';
import { postJson } from './http';
import {
  mergeWayKinds,
  type LoopRouter,
  type RequestOptions,
  type RouteResult,
  type WayKindRange,
} from './types';

/** GraphHopper's share of one request's deadline; ORS gets what is left. */
export const GRAPHHOPPER_TIMEOUT_MS = 3_000;
/** The approved path-preferring profile (pipeline/spikes/graphhopper/config.yml, foot-green.json). */
export const DEFAULT_LOOP_PROFILE = 'foot_green';
/** GraphHopper's stock foot model: the shortest sensible way home. */
export const DEFAULT_ROUTE_PROFILE = 'foot';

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
 * `road_class` is GraphHopper's encoded value for the OSM `highway` tag. The
 * `/route` response writes it in lower case ("residential", "footway"), so
 * matching ignores case, and a `_link` suffix counts as its road. Footpaths,
 * tracks and the like are "path"; everything a car could use is "road"; the
 * rest, and anything unknown (including null), is "other".
 */
const PATH_CLASSES: ReadonlySet<string> = new Set([
  'footway',
  'path',
  'track',
  'bridleway',
  'cycleway',
  'pedestrian',
  'steps',
]);
const ROAD_CLASSES: ReadonlySet<string> = new Set([
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'residential',
  'unclassified',
  'service',
  'living_street',
  'road',
]);

export function graphHopperWayKind(roadClass: unknown): WayKindRange[2] {
  if (typeof roadClass !== 'string') return 'other';
  const value = roadClass.toLowerCase().replace(/_link$/, '');
  if (PATH_CLASSES.has(value)) return 'path';
  if (ROAD_CLASSES.has(value)) return 'road';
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
  /** Profile for loops (default `foot_green`). */
  profile?: string | undefined;
  /** Profile for walking home (default `foot`). */
  routeProfile?: string | undefined;
  /**
   * Send `graphhopper-model.json` as the request's custom model. Off by
   * default: the `foot_green` profile carries its own model, and this file is
   * a placeholder until the tuned one lands.
   */
  sendCustomModel?: boolean | undefined;
}

export class GraphHopperRouter implements LoopRouter {
  readonly id = 'graphhopper' as const;
  private readonly endpoint: string;
  private readonly headers: Record<string, string>;
  private readonly profile: string;
  private readonly routeProfile: string;
  private readonly sendCustomModel: boolean;

  constructor(config: GraphHopperConfig) {
    this.endpoint = `${config.url.replace(/\/+$/, '')}/route`;
    this.headers = config.token ? { Authorization: `Bearer ${config.token}` } : {};
    this.profile = config.profile || DEFAULT_LOOP_PROFILE;
    this.routeProfile = config.routeProfile || DEFAULT_ROUTE_PROFILE;
    this.sendCustomModel = config.sendCustomModel === true;
  }

  /**
   * One round-trip loop from `/route` with `algorithm=round_trip` (flexible
   * mode, hence `ch.disable`). `details` carries the way info mapped to
   * `wayKinds`: only `road_class` (used) and `road_environment`; `surface` is
   * not among the graph's encoded values, and GraphHopper answers 400 for a
   * detail it does not have.
   */
  async loop(
    start: LatLng,
    targetMeters: number,
    seed: number,
    options: RequestOptions = {},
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
        ...(this.sendCustomModel ? { custom_model: customModel } : {}),
        details: ['road_class', 'road_environment'],
        points_encoded: false,
        instructions: false,
        elevation: false,
      },
      options.timeoutMs ?? GRAPHHOPPER_TIMEOUT_MS,
      options.signal,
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

  /** Plain point-to-point walking directions on the stock foot profile. */
  async route(from: LatLng, to: LatLng, options: RequestOptions = {}): Promise<RouteResult | null> {
    const json = await postJson(
      'graphhopper',
      this.endpoint,
      this.headers,
      {
        profile: this.routeProfile,
        points: [
          [from.lng, from.lat],
          [to.lng, to.lat],
        ],
        points_encoded: false,
        instructions: false,
        elevation: false,
      },
      options.timeoutMs ?? GRAPHHOPPER_TIMEOUT_MS,
      options.signal,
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
