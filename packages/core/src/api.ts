// Shared Worker API contract. Owned by the Orchestrator: builders code against
// these schemas and request changes rather than editing them.
import { z } from 'zod';

export const LatLngSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

const PositionSchema = z.tuple([z.number(), z.number()]);

export const ApiErrorCode = z.enum([
  'invalid_request',
  'rate_limited',
  'upstream_busy',
  'upstream_error',
  'not_found',
  'conflict',
  'forbidden',
  'internal',
]);
export const ApiErrorSchema = z.object({ error: ApiErrorCode, message: z.string() });
export type ApiError = z.infer<typeof ApiErrorSchema>;

/** Coarse way classes used for loop scoring: footpaths/tracks vs roads. */
export const WayKindSchema = z.enum(['path', 'road', 'other']);
export type WayKind = z.infer<typeof WayKindSchema>;

// POST /loops ---------------------------------------------------------------
/**
 * Most seeds one request may exclude. A load or shuffle gets up to 30 seeds a call (90 with
 * its two top-ups); past 256 the app keeps the newest and sends `seedsFrom`. It keeps a
 * worst-case body (256 four-digit seeds) inside the Worker's 2 KiB limit.
 */
export const MAX_EXCLUDE_SEEDS = 256;
/** A ~500 m grid square (`grid.ts`); the app never sends its position (decision 67). */
export const GridCellSchema = z.object({
  x: z.number().int().min(-24_000).max(24_000),
  y: z.number().int().min(-20_000).max(20_000),
});
/**
 * Loop options (T39), chosen on the loops screen. Each only changes how the router weighs ways
 * (none carries a position): `lit` favours ways mapped as lit, `paved` paved ways where possible,
 * `hot` more green (the app adds water stops), `quiet` paths and quiet streets away from dog parks,
 * playgrounds and schools. Only GraphHopper applies them; ORS ignores them.
 */
export const LoopModeSchema = z.enum(['lit', 'paved', 'hot', 'quiet']);
export type LoopMode = z.infer<typeof LoopModeSchema>;
export const LOOP_MODES = LoopModeSchema.options;

export const LoopsRequestSchema = z.object({
  /** The square the walker is in. The Worker plans loops around its centre. */
  cell: GridCellSchema,
  targetMeters: z.number().int().min(500).max(20_000),
  /**
   * Every seed the client has already received for this square and target
   * (shown or not); the Worker picks fresh ones.
   */
  excludeSeeds: z.array(z.number().int().nonnegative()).max(MAX_EXCLUDE_SEEDS).optional(),
  /**
   * Every seed below this one counts as excluded too. The app sends it only when it has
   * received more seeds than `MAX_EXCLUDE_SEEDS` and keeps the newest in `excludeSeeds`, so
   * the Worker does not hand the oldest out again. Optional; older Workers ignore it.
   */
  seedsFrom: z.number().int().nonnegative().max(1_000_000).optional(),
  /**
   * Number of candidates to generate. Left out (as the app does), the Worker
   * decides: 30 with GraphHopper, 8 with ORS only. Set, at most 8, and 1.5x that
   * up to 45 minutes with GraphHopper (the behaviour before MORE-LOOPS).
   */
  count: z.number().int().min(1).max(8).optional(),
  /**
   * Top-ups only (decision 70): the share of GraphHopper's usual round-trip length to ask
   * for, in percent, from the loops this load already received (`loopsLengthScale`: 60 to
   * 140 in steps of 5; 100 or left out is the usual length). It is computed from the
   * square's loops, never the walker's position. ORS ignores it. Optional; older Workers
   * ignore it.
   */
  lengthPercent: z.number().int().min(60).max(140).multipleOf(5).optional(),
  /**
   * One id per load or shuffle (`crypto.randomUUID()`, lower case), sent on
   * its first call and on its top-ups. It identifies the load, never the
   * install. The Worker's global daily caps charge the first call only: up to LOOPS_CALLS_PER_REQUEST calls with one id cost one
   * unit. Optional; without it every call is charged.
   */
  requestId: z
    .string()
    .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    .optional(),
  /**
   * Loop options (T39), each at most once. Left out or empty: the usual loops. Optional; older
   * Workers ignore it.
   */
  modes: z.array(LoopModeSchema).max(LOOP_MODES.length).optional(),
});
export type LoopsRequest = z.infer<typeof LoopsRequestSchema>;
/**
 * The most `POST /loops` calls one `requestId` covers (the first call and two
 * top-ups). A further call with the same id is charged as a new one.
 */
export const LOOPS_CALLS_PER_REQUEST = 3;

export const LoopCandidateSchema = z.object({
  seed: z.number().int().nonnegative(),
  distanceMeters: z.number().nonnegative(),
  durationSeconds: z.number().nonnegative(),
  /** [lng, lat] positions, closed loop (first ≈ last). */
  coordinates: z.array(PositionSchema).min(2),
  /**
   * Way kind per stretch, as [fromIndex, toIndex, kind] over `coordinates`
   * (router-agnostic; e.g. ORS extra_info waytype mapped to path/road/other).
   * Optional: scoring falls back to geometry-only metrics without it.
   */
  wayKinds: z
    .array(z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative(), WayKindSchema]))
    .optional(),
  /**
   * Metres of the loop that cross farmland or pasture (OSM landuse=farmland, meadow=pasture), for
   * the app's livestock notice (T39, advice only). GraphHopper only; left out when none, or when
   * the router cannot tell.
   */
  livestockMeters: z.number().nonnegative().optional(),
  /**
   * True when the request asked for `modes` and this loop came from a router that ignores them
   * (ORS, the fallback). Optional.
   */
  modesIgnored: z.boolean().optional(),
});
export type LoopCandidate = z.infer<typeof LoopCandidateSchema>;

export const LoopsResponseSchema = z.object({
  candidates: z.array(LoopCandidateSchema),
  cached: z.boolean(),
  /**
   * Seeds this call asked the router for that gave no usable loop (none, or one far
   * off the target length, which no trimming could bring into the window). The app
   * adds them to `excludeSeeds` with the seeds received. Optional; older clients ignore it.
   */
  emptySeeds: z.array(z.number().int().nonnegative()).optional(),
});
export type LoopsResponse = z.infer<typeof LoopsResponseSchema>;

// POST /reports -------------------------------------------------------------
/**
 * Park ids from the dog-data pipeline: `osm:<n|w|r><id>` (pipeline/lib/tags.ts) or `os:<OS Greenspace id>`.
 * The Worker only accepts reports for ids it knows (parks table, built from
 * the pipeline); clients never send a park position.
 */
export const ParkIdSchema = z.string().regex(/^(osm:[nwr]\d{1,12}|os:[A-Za-z0-9{}-]{1,48})$/);

export const OffLeadAnswer = z.enum(['yes', 'no', 'unsure']);
export const ReportRequestSchema = z.object({
  parkId: ParkIdSchema,
  answer: OffLeadAnswer,
});
export type ReportRequest = z.infer<typeof ReportRequestSchema>;

// GET /park-scores?bbox=minLng,minLat,maxLng,maxLat -------------------------
export const ParkScoreSchema = z.object({
  parkId: z.string(),
  yes: z.number().int().nonnegative(),
  no: z.number().int().nonnegative(),
  unsure: z.number().int().nonnegative(),
});
export const ParkScoresResponseSchema = z.object({ scores: z.array(ParkScoreSchema) });

/** POST /reports → 201 with the park's updated tally. */
export const ReportResponseSchema = ParkScoreSchema;
export type ReportResponse = z.infer<typeof ReportResponseSchema>;

export type ParkScoresResponse = z.infer<typeof ParkScoresResponseSchema>;

// POST /events --------------------------------------------------------------
/**
 * Event dims are short bucket labels ("40-60min", "2", "graphic"): letters,
 * digits and _ + < > -, at most 32 chars, and never a run of 5+ digits (which
 * could smuggle coordinates or ids).
 */
export function isAllowedDim(dim: string): boolean {
  return /^[A-Za-z0-9_+<>-]{1,32}$/.test(dim) && !/\d{5,}/.test(dim);
}
export const EventName = z.enum([
  'app_open',
  'loops_shown',
  'loop_selected',
  'walk_started',
  'walk_completed',
  'share_sent',
  'offlead_report',
]);
export const EventSchema = z.object({
  name: EventName,
  /** Small bucketed dimension only (e.g. "40-60min", "2", "graphic"); never coordinates. */
  dim: z
    .string()
    .refine((d) => isAllowedDim(d), 'dim must be a short bucket label, never coordinates')
    .optional(),
  /** Numeric measure, e.g. latency in ms. */
  value: z.number().nonnegative().optional(),
});
/** No install id or other identifier: events only add to daily tallies (decision 67). */
export const EventsRequestSchema = z.object({
  events: z.array(EventSchema).min(1).max(50),
});
export type EventsRequest = z.infer<typeof EventsRequestSchema>;

/** POST /events → 202. */
export const EventsResponseSchema = z.object({ accepted: z.number().int().nonnegative() });
export type EventsResponse = z.infer<typeof EventsResponseSchema>;
