import type { Context } from 'hono';
import { ReportRequestSchema, type ParkScoresResponse, type ReportResponse } from '@offlead/core';
import { z } from 'zod';
import type { Env } from './env';
import { apiError, defer, internalError, logLine, readBody, tooManyRequests } from './guards';
import {
  LIMITS,
  REPORT_WRITES,
  chargeParkScoreReads,
  chargeStatement,
  checkCap,
  consume,
  gateFull,
  globalCap,
  globalKey,
  utcDay,
  windowOf,
} from './limits';

/**
 * POST /reports {parkId, answer}: one off-lead answer for a park. Only parks
 * in the `parks` table (loaded from the pipeline) are accepted (404
 * otherwise): clients never send a position. The report and the park's
 * running totals change in one transaction. Returns the park's totals;
 * whether they are enough to show (>= 3 reports) is the client's call (F6).
 *
 * Nothing about the sender is used or kept (decision 67): no install hash, no
 * IP address. The app sends at most one report per park per day; the Worker
 * caps every park at LIMITS.reportsPerParkPerDay reports a UTC day from
 * everyone (security audit L-11), so a flood can move one park's tally only
 * that far, and all reports at the global daily write cap. The report itself
 * is park, answer and day, and is deleted after the retention period.
 *
 * A park that is full for the day answers 409 `conflict`, not 429: nothing is
 * wrong and trying again won't help today, so the app marks the park reported
 * and stops asking (the same as for a report it already sent). A spent global
 * cap stays 429 with Retry-After.
 */
export async function handleReport(c: Context<{ Bindings: Env }>): Promise<Response> {
  const startedAt = Date.now();
  const log = (status: number, refusedBy?: 'park' | 'global') =>
    logLine('POST /reports', {
      status,
      ...(refusedBy ? { refusedBy } : {}),
      latencyMs: Date.now() - startedAt,
    });

  const body = await readBody(c, ReportRequestSchema);
  if ('response' in body) return body.response;
  const { parkId, answer } = body.data;

  const db = c.env.DB;
  if (!db) {
    console.error(JSON.stringify({ route: 'POST /reports', cause: 'missing_db' }));
    log(500);
    return internalError(c);
  }
  const known = await db
    .prepare('SELECT lat, lng FROM parks WHERE park_id = ?1')
    .bind(parkId)
    .first<{ lat: number; lng: number }>();
  if (!known) {
    log(404);
    return apiError(c, 404, { error: 'not_found', message: 'Unknown park.' });
  }

  // The park's count today, in one statement with a check that the global cap
  // still has room for this report: either refusal writes nothing.
  const day = windowOf('day');
  const cap = globalCap(c.env, 'reports');
  const gate = { key: globalKey('reports', day), units: REPORT_WRITES, limit: cap.limit };
  const park = await consume(
    db,
    `reports-park:${day.id}:${parkId}`,
    1,
    LIMITS.reportsPerParkPerDay,
    day,
    false,
    gate,
  );
  if (!park.allowed) {
    const global = await gateFull(db, gate);
    if (!global) {
      log(409, 'park');
      return apiError(c, 409, {
        error: 'conflict',
        message: 'This park has had enough reports for today.',
      });
    }
    log(429, 'global');
    return tooManyRequests(c, park.retryAfter);
  }

  const today = utcDay();
  const dayStart = Date.parse(`${today}T00:00:00Z`);
  const yes = answer === 'yes' ? 1 : 0;
  const no = answer === 'no' ? 1 : 0;
  const unsure = answer === 'unsure' ? 1 : 0;
  // One transaction: the report, the park's totals and the global charge (the worst case).
  const [, , , scoreRow] = await db.batch([
    db
      .prepare(
        `INSERT INTO offlead_reports (park_id, answer, created_at, day) VALUES (?1, ?2, ?3, ?4)`,
      )
      .bind(parkId, answer, dayStart, today),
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
    chargeStatement(db, 'reports', REPORT_WRITES),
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

  const db = c.env.DB;
  if (!db) {
    console.error(JSON.stringify({ route: 'GET /park-scores', cause: 'missing_db' }));
    log(500);
    return internalError(c);
  }
  // Room in the day's rows-read budget; the call is charged what it read, below.
  const spend = await checkCap(c.env, 'park-scores');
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
