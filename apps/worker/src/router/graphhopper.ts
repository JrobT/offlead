import { z } from 'zod';
import {
  distanceMeters,
  LOOP_MODES,
  type LatLng,
  type LoopCandidate,
  type LoopMode,
} from '@offlead/core';
import tuningDelta from './graphhopper-delta.json';
import modeModels from './graphhopper-modes.json';
import { postJson } from './http';
import { mergeWayKinds, type LoopRouter, type RequestOptions, type WayKindRange } from './types';

/**
 * GraphHopper's share of one request's deadline; ORS gets what is left. With the areas
 * as encoded values a round trip takes 10 to 30 ms (docs/evidence/GH-EV), so 3 s only
 * matters when the server is down.
 */
export const GRAPHHOPPER_TIMEOUT_MS = 3_000;
/**
 * The tuned server profile (pipeline/spikes/graphhopper/config.yml and
 * foot-green-tuned.json): `foot_green` plus paths by water x 2.2 and housing
 * estates x 0.45. It lives on the server; the Worker only names it.
 */
export const DEFAULT_LOOP_PROFILE = 'foot_green_tuned';
/**
 * `round_trip.points`: N makes N - 1 waypoints, 360 / N degrees on from each
 * other. 4 gives rounder circuits than GraphHopper's default of 2 (out and
 * back); the tuning and the overshoot calibration below were measured with
 * it, so the three go together.
 */
export const GRAPHHOPPER_ROUND_TRIP_POINTS = 4;

const GRAPHHOPPER_OVERSHOOT = 4 / 3;

/**
 * GraphHopper's own overshoot factor: returned loop (after core's spur
 * trimming, which is what the client judges) over the length asked for, with
 * `round_trip.points` 4 on the tuned profile. It is 4/3 at every target: ask
 * for three quarters of the length wanted.
 *
 * Why a constant, and why not the median: a round trip is a draw from a wide,
 * right-skewed spread (docs/evidence/GH-CAL/README.md). Its median overshoot is
 * 1.6 at 15 to 20 minutes and 1.3 from 50 minutes, but the densest part of the
 * spread, the mode, sits near 1.3 at every length. Sizing the request by the
 * median puts the target in the thin left tail and fewer loops land inside the
 * client's +-10% window (16% against 21% of loops at 15 minutes, and 3 or more
 * in the window in 41% against 62% of start-and-target cells from 16 loops). Sizing it
 * by the mode gave the most loops in the window at all of 15, 20, 30, 40, 50
 * and 60 minutes (and 90 and 120 were as good as before). The old fit
 * (1.25 + 0.26 / km) came from 40-minute samples and asked for too much at
 * short lengths, where the start leg and the trimmed spurs are a larger part of
 * the walk.
 *
 * This is not ORS's factor (`orsOvershoot`); each router keeps its own.
 */
export function graphHopperOvershoot(): number {
  return GRAPHHOPPER_OVERSHOOT;
}
/**
 * The lengths, as routed and as a share of the target, a GraphHopper loop is returned at.
 * The client trims spurs and detours, which only ever shortens a loop, then keeps loops
 * within +-10% of the walker's target (the bucket is at most 5% from it). Of 2,296 loops in
 * docs/evidence/MORE-LOOPS, every one that ended in the window was routed at 0.89 to 1.48
 * times the bucket (0.88 to 1.78 of 4,764 with this rule); 17% were outside 0.85 to 2,
 * among them 849 km round trips that took a ferry (the client would have loaded ~18,000
 * map tiles to judge one). Such a loop goes back as an empty seed instead.
 */
export const GRAPHHOPPER_KEEP_LENGTH = { min: 0.85, max: 2 } as const;

export function keepGraphHopperLength(distanceMeters: number, targetMeters: number): boolean {
  return (
    distanceMeters >= GRAPHHOPPER_KEEP_LENGTH.min * targetMeters &&
    distanceMeters <= GRAPHHOPPER_KEEP_LENGTH.max * targetMeters
  );
}

/**
 * `round_trip.distance` for a target: the target over the overshoot, times a top-up's length
 * scale (decision 70: the app's `loopsLengthScale`, 0.6 to 1.4, when the loops it received ran
 * long or short at this place).
 */
export function graphHopperRequestLength(targetMeters: number, lengthScale = 1): number {
  return Math.round((targetMeters / graphHopperOvershoot()) * lengthScale);
}

/**
 * The first waypoint's direction for a seed, in degrees: golden-angle steps
 * (137.5 degrees), so any run of seeds is spread evenly round the compass.
 * GraphHopper forces the first leg of a round trip this way.
 */
export function graphHopperHeading(seed: number): number {
  // GraphHopper rejects 360 (its range is [0, 360)), so round first, then wrap.
  return Math.round((seed * 137.5) % 360) % 360;
}

/**
 * Sent with every round trip: no ferries. Where a round-trip waypoint lands in water
 * (Liverpool Pier Head, heading west), GraphHopper reached it by ferry: a 1,108 km
 * "loop" after 2 million nodes and 2.6 s of the server's time, where the same request
 * without ferries takes 0.09 s and 6,500 nodes (docs/evidence/MORE-LOOPS). With 30
 * seeds a load, enough of them did this to time a load out and trip the breaker. A
 * request's model is merged into the profile's, so this changes only ferry edges.
 */
export const GRAPHHOPPER_REQUEST_MODEL = {
  priority: [{ if: 'road_environment == FERRY', multiply_by: '0' }],
} as const;

/**
 * A loop option's rules (T39), added to the request's model after the ferry rule; GraphHopper
 * multiplies them into the profile's. They name the graph's encoded values (services/graphhopper
 * config.yml): `offlead_lit` and `offlead_unlit` from each way's lit tag (untagged is neither:
 * most lit streets are not tagged, docs/evidence/T39), `surface`, `offlead_green`,
 * `offlead_busy` and `offlead_meet` (dog parks, playgrounds and schools, with a 25 m band).
 * None forbids a way (no factor of 0): a loop may still pass a school where it is the only way.
 */
export const GRAPHHOPPER_MODE_MODELS: Readonly<
  Record<LoopMode, { priority: readonly { multiply_by: string }[] }>
> = modeModels;

/** The modes as a request carries them: each once, in `LOOP_MODES` order (so a cache key is stable). */
export function normalizeModes(modes: readonly LoopMode[] = []): LoopMode[] {
  const wanted = new Set(modes);
  return LOOP_MODES.filter((m) => wanted.has(m));
}

/**
 * The details asked of GraphHopper: way kinds come from `road_class`, the livestock notice from
 * `offlead_livestock` (the graph must have it: GraphHopper answers 400 for a detail it does not have,
 * so it is asked for only with loop options on, `GRAPHHOPPER_LOOP_OPTIONS`).
 */
export const GRAPHHOPPER_DETAILS = ['road_class', 'road_environment', 'offlead_livestock'] as const;
/** The details a graph built before T39 has. */
export const GRAPHHOPPER_BASE_DETAILS = ['road_class', 'road_environment'] as const;

export interface LoopBodyInput {
  profile: string;
  start: LatLng;
  /** `round_trip.distance`: the length asked of GraphHopper, not the user's target. */
  requestMeters: number;
  seed: number;
  points: number;
  sendCustomModel?: boolean | undefined;
  /** Loop options (T39); their rules follow the ferry rule and the tuning delta. */
  modes?: readonly LoopMode[] | undefined;
  /**
   * False for a graph built before T39: no option rules and no livestock detail, which such a
   * graph answers with a 400. True when absent.
   */
  loopOptions?: boolean | undefined;
}

/** The `/route` body for one round-trip loop. Shared with the calibration spike. */
export function graphHopperLoopBody(input: LoopBodyInput): Record<string, unknown> {
  const loopOptions = input.loopOptions !== false;
  return {
    profile: input.profile,
    points: [[input.start.lng, input.start.lat]],
    algorithm: 'round_trip',
    'round_trip.distance': input.requestMeters,
    'round_trip.seed': input.seed,
    'round_trip.points': input.points,
    headings: [graphHopperHeading(input.seed)],
    'ch.disable': true,
    custom_model: {
      priority: [
        ...GRAPHHOPPER_REQUEST_MODEL.priority,
        ...(input.sendCustomModel ? tuningDelta.priority : []),
        ...(loopOptions ? normalizeModes(input.modes) : []).flatMap(
          (mode) => GRAPHHOPPER_MODE_MODELS[mode].priority,
        ),
      ],
    },
    details: loopOptions ? [...GRAPHHOPPER_DETAILS] : [...GRAPHHOPPER_BASE_DETAILS],
    points_encoded: false,
    instructions: false,
    elevation: false,
  };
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

/**
 * Metres of the line inside the ranges whose value is true (`details.offlead_livestock`:
 * [from, to, boolean] over point indices). 0 when there are none.
 */
export function metersWhereTrue(
  coordinates: readonly (readonly [number, number])[],
  details: readonly (readonly unknown[])[],
): number {
  let total = 0;
  for (const [from, to, value] of details) {
    if (value !== true || typeof from !== 'number' || typeof to !== 'number') continue;
    for (let i = Math.max(0, from); i < Math.min(to, coordinates.length - 1); i++) {
      total += distanceMeters(
        coordinates[i] as [number, number],
        coordinates[i + 1] as [number, number],
      );
    }
  }
  return total;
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
  /** Profile for loops (default `foot_green_tuned`). */
  profile?: string | undefined;
  /**
   * Send `graphhopper-delta.json` in the request's custom model, after the
   * ferry rule (`GRAPHHOPPER_REQUEST_MODEL`, always sent). Off by
   * default: the tuned profile already carries these rules. GraphHopper
   * merges a request's model into the profile's, so this is only ever the
   * delta (paths by water, housing estates), never the whole model: sending
   * the full model would apply every rule twice. For a server that has only
   * `foot_green`. It names the areas as the graph's encoded values
   * (`offlead_water`, set at import by services/graphhopper), not as custom
   * areas (`in_water`), which GraphHopper 11.1 would rebuild for every request.
   */
  sendCustomModel?: boolean | undefined;
  /**
   * The server's graph has T39's encoded values (`offlead_lit`, `surface`, `offlead_meet`,
   * `offlead_livestock`): send the loop options' rules and ask for the livestock detail. Off by
   * default, because a graph built before T39 answers both with a 400, which would send every
   * load to the fallback. Turned on with `GRAPHHOPPER_LOOP_OPTIONS = "on"` once the new graph
   * serves (services/graphhopper/README.md, "Deploy order").
   */
  loopOptions?: boolean | undefined;
}

export class GraphHopperRouter implements LoopRouter {
  readonly id = 'graphhopper' as const;
  readonly appliesModes: boolean;
  private readonly endpoint: string;
  private readonly headers: Record<string, string>;
  private readonly profile: string;
  private readonly sendCustomModel: boolean;

  constructor(config: GraphHopperConfig) {
    this.endpoint = `${config.url.replace(/\/+$/, '')}/route`;
    // A secret pasted with a trailing newline must still make a valid header, and a
    // blank one must send nothing (the proxy then answers 401 and ORS covers).
    const token = config.token?.trim();
    this.headers = token ? { Authorization: `Bearer ${token}` } : {};
    this.profile = config.profile || DEFAULT_LOOP_PROFILE;
    this.sendCustomModel = config.sendCustomModel === true;
    this.appliesModes = config.loopOptions === true;
  }

  /**
   * One round-trip loop from `/route` with `algorithm=round_trip` (flexible
   * mode, hence `ch.disable`): four points, a first heading spread by seed,
   * and the length corrected for GraphHopper's overshoot. `details` carries the way info mapped to
   * `wayKinds` (`road_class`) and the metres in farmland or pasture (`offlead_livestock`).
   * `options.modes` adds the loop options' rules to the request's model (T39).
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
      graphHopperLoopBody({
        profile: this.profile,
        start,
        requestMeters: graphHopperRequestLength(targetMeters, options.lengthScale),
        seed,
        points: GRAPHHOPPER_ROUND_TRIP_POINTS,
        sendCustomModel: this.sendCustomModel,
        modes: options.modes,
        loopOptions: this.appliesModes,
      }),
      options.timeoutMs ?? GRAPHHOPPER_TIMEOUT_MS,
      options.signal,
    );
    const parsed = parsePath(json);
    if (!parsed) return null;
    if (!keepGraphHopperLength(parsed.path.distance, targetMeters)) return null;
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
    const livestock = parsed.path.details?.['offlead_livestock'];
    if (livestock) {
      const meters = Math.round(metersWhereTrue(parsed.coordinates, livestock));
      if (meters > 0) candidate.livestockMeters = meters;
    }
    return candidate;
  }
}
