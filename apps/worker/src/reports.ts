import type { Context } from 'hono';
import { LatLngSchema, ReportRequestSchema, type ParkScoresResponse } from '@offlead/core';
import { z } from 'zod';
import type { Env } from './env';
import { apiError, clientIp, internalError, logLine, readBody, tooManyRequests } from './guards';
import { LIMITS, consumeSubjects, utcDay } from './limits';
import { allowRequest } from './ratelimit';

/**
 * The contract's ReportRequest plus the park's centroid, which the Worker
 * needs for `GET /park-scores?bbox=` (park_scores has no other position).
 * Optional, so a client built against the unextended contract still works.
 * Contract change requested in the W2 report.
 */
export const ReportBodySchema = ReportRequestSchema.extend({ center: LatLngSchema.optional() });

/** ~100 m, the same rounding as the loop cache keys. */
const round3 = (n: number) => Math.round(n * 1000) / 1000;

function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Error && /UNIQUE constraint failed/i.test(`${err.message} ${err.cause ?? ''}`)
  );
}

/**
 * POST /reports {parkId, answer, installHash, center?}: one off-lead answer per
 * park per install per day (409 otherwise), at most 20 a day per install hash
 * and per IP. The report and the park's running totals change in one
 * transaction. Returns the park's totals; whether they are enough to show
 * (>= 3 reports) is the client's call (F6).
 */
export async function handleReport(c: Context<{ Bindings: Env }>): Promise<Response> {
  const startedAt = Date.now();
  const log = (status: number) =>
    logLine('POST /reports', { status, latencyMs: Date.now() - startedAt });

  const body = await readBody(c, ReportBodySchema);
  if ('response' in body) return body.response;
  const { parkId, answer, installHash, center } = body.data;

  const ip = clientIp(c);
  if (!(await allowRequest(c.env.API_LIMITER, ip, installHash))) {
    log(429);
    return tooManyRequests(c, 60);
  }
  const db = c.env.DB;
  if (!db) {
    console.error(JSON.stringify({ route: 'POST /reports', cause: 'missing_db' }));
    log(500);
    return internalError(c);
  }
  const limit = await consumeSubjects(
    db,
    'reports',
    'day',
    { ip, installHash },
    { ip: LIMITS.reportsPerDay, install: LIMITS.reportsPerDay },
  );
  if (!limit.allowed) {
    log(429);
    return tooManyRequests(c, limit.retryAfter);
  }

  const now = Date.now();
  const yes = answer === 'yes' ? 1 : 0;
  const no = answer === 'no' ? 1 : 0;
  const unsure = answer === 'unsure' ? 1 : 0;
  try {
    const [, , scoreRow] = await db.batch([
      db
        .prepare(
          'INSERT INTO offlead_reports (park_id, answer, created_at, install_hash, day) VALUES (?1, ?2, ?3, ?4, ?5)',
        )
        .bind(parkId, answer, now, installHash, utcDay(now)),
      db
        .prepare(
          `INSERT INTO park_scores (park_id, "yes", "no", unsure, updated_at, lat, lng)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
           ON CONFLICT(park_id) DO UPDATE SET
             "yes" = "yes" + excluded."yes",
             "no" = "no" + excluded."no",
             unsure = unsure + excluded.unsure,
             updated_at = excluded.updated_at,
             lat = COALESCE(park_scores.lat, excluded.lat),
             lng = COALESCE(park_scores.lng, excluded.lng)`,
        )
        .bind(
          parkId,
          yes,
          no,
          unsure,
          now,
          center ? round3(center.lat) : null,
          center ? round3(center.lng) : null,
        ),
      db
        .prepare('SELECT park_id, "yes", "no", unsure FROM park_scores WHERE park_id = ?1')
        .bind(parkId),
    ]);
    const row = scoreRow?.results[0] as
      { park_id: string; yes: number; no: number; unsure: number } | undefined;
    log(201);
    return c.json(
      { parkId, yes: row?.yes ?? yes, no: row?.no ?? no, unsure: row?.unsure ?? unsure },
      201,
    );
  } catch (err) {
    if (isUniqueViolation(err)) {
      log(409);
      return apiError(c, 409, {
        error: 'conflict',
        message: 'You already answered for this park today.',
      });
    }
    throw err;
  }
}

/** Widest bbox we answer for, per axis, in degrees (about 110 km north-south). */
export const MAX_BBOX_SPAN_DEGREES = 1;
/** The most parks returned for one box. */
export const MAX_PARK_SCORES = 500;

const BboxSchema = z
  .tuple([
    z.number().min(-180).max(180),
    z.number().min(-90).max(90),
    z.number().min(-180).max(180),
    z.number().min(-90).max(90),
  ])
  .refine(([minLng, minLat, maxLng, maxLat]) => minLng < maxLng && minLat < maxLat, {
    message: 'min must be less than max',
  })
  .refine(
    ([minLng, minLat, maxLng, maxLat]) =>
      maxLng - minLng <= MAX_BBOX_SPAN_DEGREES && maxLat - minLat <= MAX_BBOX_SPAN_DEGREES,
    { message: `must span at most ${MAX_BBOX_SPAN_DEGREES} degree on each axis` },
  );

/**
 * GET /park-scores?bbox=minLng,minLat,maxLng,maxLat: the running totals for
 * parks in the box. Parks whose centroid is not known yet (reports from a
 * client that does not send `center`) are included too, up to the same cap, so
 * the answer is a superset until every client sends it; the client joins on
 * parkId. Counts only: the client shows them from 3 reports (F6).
 */
export async function handleParkScores(c: Context<{ Bindings: Env }>): Promise<Response> {
  const startedAt = Date.now();
  const log = (status: number, scores = 0) =>
    logLine('GET /park-scores', { status, scores, latencyMs: Date.now() - startedAt });

  const parts = (c.req.query('bbox') ?? '').split(',');
  const nums = parts.map((p) => (p.trim() === '' ? Number.NaN : Number(p)));
  const bbox = parts.length === 4 ? BboxSchema.safeParse(nums) : null;
  if (!bbox?.success) {
    log(400);
    return apiError(c, 400, {
      error: 'invalid_request',
      message: bbox
        ? `bbox ${bbox.error.issues.map((i) => i.message).join('; ')}`
        : 'bbox must be minLng,minLat,maxLng,maxLat.',
    });
  }

  if (!(await allowRequest(c.env.API_LIMITER, clientIp(c)))) {
    log(429);
    return tooManyRequests(c, 60);
  }
  const db = c.env.DB;
  if (!db) {
    console.error(JSON.stringify({ route: 'GET /park-scores', cause: 'missing_db' }));
    log(500);
    return internalError(c);
  }

  const [minLng, minLat, maxLng, maxLat] = bbox.data;
  const { results } = await db
    .prepare(
      `SELECT park_id, "yes", "no", unsure FROM park_scores
       WHERE (lat BETWEEN ?1 AND ?2 AND lng BETWEEN ?3 AND ?4) OR lat IS NULL
       ORDER BY "yes" + "no" + unsure DESC, park_id
       LIMIT ?5`,
    )
    .bind(minLat, maxLat, minLng, maxLng, MAX_PARK_SCORES)
    .all<{ park_id: string; yes: number; no: number; unsure: number }>();

  const response: ParkScoresResponse = {
    scores: results.map((r) => ({ parkId: r.park_id, yes: r.yes, no: r.no, unsure: r.unsure })),
  };
  log(200, response.scores.length);
  c.header('Cache-Control', 'public, max-age=300');
  return c.json(response);
}
