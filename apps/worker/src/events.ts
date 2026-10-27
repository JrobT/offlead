import type { Context } from 'hono';
import { EventsRequestSchema } from '@offlead/core';
import type { Env } from './env';
import { apiError, clientIp, internalError, logLine, readBody, tooManyRequests } from './guards';
import { LIMITS, consumeSubjects, utcDay } from './limits';
import { allowRequest } from './ratelimit';

/**
 * A dimension is a short bucket label ("40-60min", "2", "graphic", "<1km"):
 * letters, digits, "_", "+", "<", ">" and "-", at most 32 characters, no run
 * of 5 or more digits. No ".", "," or spaces, so a coordinate pair or a
 * decimal position cannot pass.
 */
const DIM_PATTERN = /^[A-Za-z0-9_+<>-]{1,32}$/;
const LONG_DIGIT_RUN = /\d{5,}/;

export function isAllowedDim(dim: string): boolean {
  return DIM_PATTERN.test(dim) && !LONG_DIGIT_RUN.test(dim);
}

/** Largest numeric value accepted (a latency in ms, a count): keeps the stored sum finite. */
export const MAX_EVENT_VALUE = 1e9;

/** The contract's schema, with the dimension and value checks the Worker adds. */
export const EventsBodySchema = EventsRequestSchema.superRefine((body, ctx) => {
  body.events.forEach((event, i) => {
    if (event.value !== undefined && event.value > MAX_EVENT_VALUE) {
      ctx.addIssue({
        code: 'custom',
        path: ['events', i, 'value'],
        message: `must be at most ${MAX_EVENT_VALUE}`,
      });
    }
    if (event.dim !== undefined && !isAllowedDim(event.dim)) {
      ctx.addIssue({
        code: 'custom',
        path: ['events', i, 'dim'],
        message: 'must be a short bucket label (letters, digits, "-", "_", "+", "<", ">")',
      });
    }
  });
});

export const INSTALL_BUCKETS = 4096;

/** The install hash's first 12 bits: its bucket in the linear-counting bitmap (see migration 0002). */
export function installBucket(installHash: string): number {
  return Number.parseInt(installHash.slice(0, 3), 16) % INSTALL_BUCKETS;
}

/**
 * POST /events {installHash, events[]}: up to 50 counters per call, written to
 * events_daily (one row per UTC day, event and dimension). The install hash is
 * used only to estimate distinct installs; it is not stored. Limits: 200
 * events a day per install hash (1,000 per IP).
 */
export async function handleEvents(c: Context<{ Bindings: Env }>): Promise<Response> {
  const startedAt = Date.now();
  const log = (status: number, events = 0) =>
    logLine('POST /events', { status, events, latencyMs: Date.now() - startedAt });

  const body = await readBody(c, EventsBodySchema);
  if ('response' in body) return body.response;
  const { installHash, events } = body.data;

  const ip = clientIp(c);
  if (!(await allowRequest(c.env.API_LIMITER, ip, installHash))) {
    log(429);
    return tooManyRequests(c, 60);
  }
  const db = c.env.DB;
  if (!db) {
    console.error(JSON.stringify({ route: 'POST /events', cause: 'missing_db' }));
    log(500);
    return internalError(c);
  }
  const limit = await consumeSubjects(
    db,
    'events',
    'day',
    { ip, installHash },
    { ip: LIMITS.eventsPerDayIp, install: LIMITS.eventsPerDayInstall },
    events.length,
  );
  if (!limit.allowed) {
    log(429);
    return tooManyRequests(c, limit.retryAfter);
  }

  // One row per (event, dim) in the batch.
  const groups = new Map<string, { event: string; dim: string; count: number; valueSum: number }>();
  for (const e of events) {
    const dim = e.dim ?? '';
    const key = `${e.name}\u0000${dim}`;
    const group = groups.get(key) ?? { event: e.name, dim, count: 0, valueSum: 0 };
    group.count += 1;
    group.valueSum += e.value ?? 0;
    groups.set(key, group);
  }

  const day = utcDay();
  const bucket = installBucket(installHash);
  const statements = [...groups.values()].flatMap((g) => [
    db
      .prepare(
        'INSERT OR IGNORE INTO events_seen (day, event, dim, bucket) VALUES (?1, ?2, ?3, ?4)',
      )
      .bind(day, g.event, g.dim, bucket),
    db
      .prepare(
        `INSERT INTO events_daily (day, event, dim, count, value_sum) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(day, event, dim) DO UPDATE SET
           count = count + excluded.count,
           value_sum = value_sum + excluded.value_sum`,
      )
      .bind(day, g.event, g.dim, g.count, g.valueSum),
    db
      .prepare(
        `UPDATE events_daily SET installs_buckets =
           (SELECT COUNT(*) FROM events_seen WHERE day = ?1 AND event = ?2 AND dim = ?3)
         WHERE day = ?1 AND event = ?2 AND dim = ?3`,
      )
      .bind(day, g.event, g.dim),
  ]);
  try {
    await db.batch(statements);
  } catch (err) {
    console.error(
      JSON.stringify({
        route: 'POST /events',
        cause: 'db_error',
        error: err instanceof Error ? err.name : '?',
      }),
    );
    log(500);
    return apiError(c, 500, { error: 'internal', message: 'Something went wrong.' });
  }
  log(202, events.length);
  return c.json({ accepted: events.length }, 202);
}
