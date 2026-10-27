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
export const LoopsRequestSchema = z.object({
  start: LatLngSchema,
  targetMeters: z.number().int().min(500).max(20_000),
  /**
   * Every seed the client has already received for this start and target
   * (shown or not); the Worker picks fresh ones.
   */
  excludeSeeds: z.array(z.number().int().nonnegative()).max(64).optional(),
  /**
   * Weekly-salted SHA-256 of the install id, used for rate limiting.
   * Optional until the client sends it (T9/T10); then required.
   */
  installHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  /** Number of candidates to generate (default 6). */
  count: z.number().int().min(1).max(8).optional(),
});
export type LoopsRequest = z.infer<typeof LoopsRequestSchema>;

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
export const OffLeadAnswer = z.enum(['yes', 'no', 'unsure']);
export const ReportRequestSchema = z.object({
  parkId: z.string().min(1).max(64),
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
export type ParkScoresResponse = z.infer<typeof ParkScoresResponseSchema>;

// POST /events --------------------------------------------------------------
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
  dim: z.string().max(32).optional(),
  /** Numeric measure, e.g. latency in ms. */
  value: z.number().nonnegative().optional(),
});
export const EventsRequestSchema = z.object({
  installHash: z.string().regex(/^[a-f0-9]{64}$/),
  events: z.array(EventSchema).min(1).max(50),
});
export type EventsRequest = z.infer<typeof EventsRequestSchema>;
