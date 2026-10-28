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
 * Most seeds one request may exclude. A load or shuffle gets 6 to 12 seeds, and the
 * install limit is 30 charged requests an hour, so 256 covers an hour of shuffles. It
 * keeps a worst-case body (256 four-digit seeds) inside the Worker's 2 KiB limit.
 */
export const MAX_EXCLUDE_SEEDS = 256;
export const LoopsRequestSchema = z.object({
  start: LatLngSchema,
  targetMeters: z.number().int().min(500).max(20_000),
  /**
   * Every seed the client has already received for this start and target
   * (shown or not); the Worker picks fresh ones.
   */
  excludeSeeds: z.array(z.number().int().nonnegative()).max(MAX_EXCLUDE_SEEDS).optional(),
  /**
   * Weekly-salted SHA-256 of the install id, used for rate limiting.
   * Required: the app always sends it.
   */
  installHash: z.string().regex(/^[a-f0-9]{64}$/),
  /** Number of candidates to generate (default 8; max 8 keeps the Worker under 50 subrequests). */
  count: z.number().int().min(1).max(8).optional(),
  /**
   * One id per load or shuffle (`crypto.randomUUID()`, lower case), sent on
   * its first call and on its top-ups. The Worker's rate limits charge the
   * first call only: up to LOOPS_CALLS_PER_REQUEST calls with one id cost one
   * unit. Optional; without it every call is charged.
   */
  requestId: z
    .string()
    .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    .optional(),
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
});
export type LoopCandidate = z.infer<typeof LoopCandidateSchema>;

export const LoopsResponseSchema = z.object({
  candidates: z.array(LoopCandidateSchema),
  cached: z.boolean(),
});
export type LoopsResponse = z.infer<typeof LoopsResponseSchema>;

// GET /geocode?q=SW4%200AA -----------------------------------------------------
export const GeocodeResponseSchema = z.object({
  label: z.string(),
  point: LatLngSchema,
});
export type GeocodeResponse = z.infer<typeof GeocodeResponseSchema>;

// POST /route-home ----------------------------------------------------------
export const RouteHomeRequestSchema = z.object({ from: LatLngSchema, to: LatLngSchema });
export type RouteHomeRequest = z.infer<typeof RouteHomeRequestSchema>;
export const RouteHomeResponseSchema = z.object({
  distanceMeters: z.number().nonnegative(),
  durationSeconds: z.number().nonnegative(),
  coordinates: z.array(PositionSchema).min(2),
});
export type RouteHomeResponse = z.infer<typeof RouteHomeResponseSchema>;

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
  installHash: z.string().regex(/^[a-f0-9]{64}$/),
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
export const EventsRequestSchema = z.object({
  installHash: z.string().regex(/^[a-f0-9]{64}$/),
  events: z.array(EventSchema).min(1).max(50),
});
export type EventsRequest = z.infer<typeof EventsRequestSchema>;

/** POST /events → 202. */
export const EventsResponseSchema = z.object({ accepted: z.number().int().nonnegative() });
export type EventsResponse = z.infer<typeof EventsResponseSchema>;
