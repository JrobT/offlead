import type { Context } from 'hono';
import { ReportRequestSchema, type ParkScoresResponse, type ReportResponse } from '@offlead/core';
import { z } from 'zod';
import type { Env } from './env';
import {
  apiError,
  clientIp,
  defer,
  internalError,
  logLine,
  readBody,
  tooManyRequests,
} from './guards';
import { hmacHex } from './hmac';
import { LIMITS, chargeParkScoreReads, consumeSubjects, utcDay } from './limits';
import { allowRequest } from './ratelimit';

function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Error && /UNIQUE constraint failed/i.test(`${err.message} ${err.cause ?? ''}`)
  );
}

/**
 * POST /reports {parkId, answer, installHash}: one off-lead answer per park
 * per install per day, and per park per IP per day (409 otherwise), at most 20
 * a day per install hash and per IP. Only parks in the `parks` table (loaded
 * from the pipeline) are accepted (404 otherwise): clients never send a
 * position. The report and the park's running totals change in one
 * transaction. Returns the park's totals; whether they are enough to show
 * (>= 3 reports) is the client's call (F6).
 *
 * Privacy (PRIV-02): neither the install hash nor the IP address is stored.
 * The duplicate guard keeps HMAC(REPORTS_SECRET, ... + day) of each in
 * `report_guards` for the rest of the UTC day only: the daily cron deletes
 * every earlier day's guards (src/retention.ts). The report itself is park,
 * answer and day, with nothing to link it to a person, and is deleted after
 * the retention period. Deleted rows stay in D1 Time Travel (point-in-time
 * recovery, restorable only by the account owner) for D1_TIME_TRAVEL_DAYS
 * more, 7 on the Free plan (review S3).
 */
export async function handleReport(c: Context<{ Bindings: Env }>): Promise<Response> {
  const startedAt = Date.now();
  const log = (status: number) =>
    logLine('POST /reports', { status, latencyMs: Date.now() - startedAt });

  const body = await readBody(c, ReportRequestSchema);
  if ('response' in body) return body.response;
  const { parkId, answer, installHash } = body.data;

  const ip = clientIp(c);
  if (!(await allowRequest(c.env.API_LIMITER, ip, installHash))) {
    log(429);
    return tooManyRequests(c, 60);
  }
  const db = c.env.DB;
  const secret = c.env.REPORTS_SECRET;
  if (!db || !secret) {
    console.error(
      JSON.stringify({
        route: 'POST /reports',
        cause: db ? 'missing_reports_secret' : 'missing_db',
      }),
    );
    log(500);
    return internalError(c);
  }
  const limit = await consumeSubjects(
    c.env,
    'reports',
    { ip, installHash },
    { limit: LIMITS.reportsPerDay, window: 'day' },
  );
  if (!limit.allowed) {
    log(429);
    return tooManyRequests(c, limit.retryAfter);
  }

  const known = await db
    .prepare('SELECT lat, lng FROM parks WHERE park_id = ?1')
    .bind(parkId)
    .first<{ lat: number; lng: number }>();
  if (!known) {
    log(404);
    return apiError(c, 404, { error: 'not_found', message: 'Unknown park.' });
  }

  const day = utcDay();
  const dayStart = Date.parse(`${day}T00:00:00Z`);
  const [installHmac, ipHmac] = await Promise.all([
    hmacHex(secret, `install:${installHash}:${day}`),
    hmacHex(secret, `ip:${ip ?? 'unknown'}:${day}`, 32),
  ]);
  const yes = answer === 'yes' ? 1 : 0;
  const no = answer === 'no' ? 1 : 0;
  const unsure = answer === 'unsure' ? 1 : 0;
  try {
    // One transaction: a second report today trips a unique key on the guard
    // (install or IP), and then neither the report nor the totals change.
    const [, , , , scoreRow] = await db.batch([
      db
        .prepare(
          `INSERT INTO report_guards (day, park_id, install_hmac, ip_hmac) VALUES (?1, ?2, ?3, ?4)`,
        )
        .bind(day, parkId, installHmac, ipHmac),
      db
        .prepare(
          `INSERT INTO offlead_reports (park_id, answer, created_at, day) VALUES (?1, ?2, ?3, ?4)`,
        )
        .bind(parkId, answer, dayStart, day),
      // The park's position is copied with its first report, so that
      // GET /park-scores reads park_scores alone (migration 0006). The upsert
      // leaves it alone, so the totals' position index is not rewritten by
      // every report; the next statement fixes it only when it changed.
      db
        .prepare(
          `INSERT INTO park_scores (park_id, "yes", "no", unsure, updated_at, lat, lng)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
           ON CONFLICT(park_id) DO UPDATE SET
             "yes" = "yes" + excluded."yes",
             "no" = "no" + excluded."no",
             unsure = unsure + excluded.unsure,
             updated_at = excluded.updated_at`,
        )
        .bind(parkId, yes, no, unsure, dayStart, known.lat, known.lng),
      // A row 0006 left without a position (the park was not loaded yet), or a
      // park the weekly pipeline moved (review S6). Writes nothing otherwise.
      db
        .prepare(
          `UPDATE park_scores SET lat = ?2, lng = ?3
           WHERE park_id = ?1 AND (lat IS NULL OR lng IS NULL OR lat <> ?2 OR lng <> ?3)`,
        )
        .bind(parkId, known.lat, known.lng),
      db.prepare('SELECT "yes", "no", unsure FROM park_scores WHERE park_id = ?1').bind(parkId),
    ]);
    const row = scoreRow?.results[0] as { yes: number; no: number; unsure: number } | undefined;
    log(201);
    return c.json(
      {
        parkId,
        yes: row?.yes ?? yes,
        no: row?.no ?? no,
        unsure: row?.unsure ?? unsure,
      } satisfies ReportResponse,
      201,
    );
  } catch (err) {
    if (isUniqueViolation(err)) {
      log(409);
      return apiError(c, 409, {
        error: 'conflict',
        message: 'A report for this park has already been sent today.',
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
 * The query behind GET /park-scores; exported so a test can ask SQLite for its
 * plan. Driven from park_scores and its (lat, lng) index (migration 0006): it
 * reads only parks that have reports, never the whole `parks` latitude band.
 * `parks` is now read only by its primary key (POST /reports), so its
 * `parks_position` index served nothing and migration 0007 drops it (review
 * S5): a parks load writes 2 rows a park instead of 3.
 */
export const PARK_SCORES_SQL = `SELECT park_id, "yes", "no", unsure
  FROM park_scores
  WHERE lat BETWEEN ?1 AND ?2 AND lng BETWEEN ?3 AND ?4
  ORDER BY "yes" + "no" + unsure DESC, park_id
  LIMIT ?5`;

/**
 * GET /park-scores?bbox=minLng,minLat,maxLng,maxLat: the running totals for
 * parks inside the box (by the position copied from `parks` with each park's
 * first report).
 * Counts only: the client shows them from 3 reports (F6).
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

  if (!(await allowRequest(c.env.API_LIMITER, clientIp(c), undefined, 'park-scores'))) {
    log(429);
    return tooManyRequests(c, 60);
  }
  const db = c.env.DB;
  if (!db) {
    console.error(JSON.stringify({ route: 'GET /park-scores', cause: 'missing_db' }));
    log(500);
    return internalError(c);
  }
  // This address's daily share of the rows-read budget; the call is charged what it read, below.
  const spend = await consumeSubjects(c.env, 'park-scores', { ip: clientIp(c) }, undefined);
  if (!spend.allowed) {
    log(429);
    return tooManyRequests(c, spend.retryAfter);
  }

  const [minLng, minLat, maxLng, maxLat] = bbox.data;
  const { results, meta } = await db
    .prepare(PARK_SCORES_SQL)
    .bind(minLat, maxLat, minLng, maxLng, MAX_PARK_SCORES)
    .all<{ park_id: string; yes: number; no: number; unsure: number }>();
  await defer(c, chargeParkScoreReads(c.env, meta.rows_read));

  const response: ParkScoresResponse = {
    scores: results.map((r) => ({ parkId: r.park_id, yes: r.yes, no: r.no, unsure: r.unsure })),
  };
  log(200, response.scores.length);
  c.header('Cache-Control', 'public, max-age=300');
  return c.json(response);
}
