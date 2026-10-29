import type { Context } from 'hono';
import { EventsRequestSchema, type EventsRequest, type EventsResponse } from '@offlead/core';
import type { Env } from './env';
import { apiError, defer, internalError, logLine, readBody, tooManyRequests } from './guards';
import { chargeGlobal, checkCap, utcDay } from './limits';

/** Largest numeric value accepted (a latency in ms, a count): keeps the stored sum finite. */
export const MAX_EVENT_VALUE = 1e9;

/**
 * The contract's schema (names, and dimensions as short bucket labels via
 * `isAllowedDim` in core), plus a cap on `value` that the Worker adds.
 */
export const EventsBodySchema = EventsRequestSchema.superRefine((body, ctx) => {
  body.events.forEach((event, i) => {
    if (event.value !== undefined && event.value > MAX_EVENT_VALUE) {
      ctx.addIssue({
        code: 'custom',
        path: ['events', i, 'value'],
        message: `must be at most ${MAX_EVENT_VALUE}`,
      });
    }
  });
});

type EventName = EventsRequest['events'][number]['name'];

const LATENCY_BUCKETS = ['<2s', '2-5s', '5-10s', '10s+'];
/** The most loops one load can show (the Worker returns up to 12). */
const MAX_LOOPS_SHOWN = 12;

/**
 * The dimension labels each event may carry: the buckets the app sends
 * (apps/web/src/lib/telemetry). A fixed list bounds the rows a day of
 * events can create in `events_daily`, whatever an
 * attacker makes up (T31 S-3). Events without a list take no dimension.
 */
export const EVENT_DIMS: Readonly<Record<EventName, ReadonlySet<string>>> = {
  app_open: new Set(),
  loops_shown: new Set(
    Array.from({ length: MAX_LOOPS_SHOWN }, (_, i) =>
      LATENCY_BUCKETS.map((l) => `${i + 1}_${l}`),
    ).flat(),
  ),
  loop_selected: new Set(Array.from({ length: MAX_LOOPS_SHOWN }, (_, i) => String(i))),
  walk_started: new Set(),
  walk_completed: new Set(['<5min', '5-20min', '20-40min', '40-60min', '60-90min', '90+min']),
  share_sent: new Set(['graphic', 'photo']),
  offlead_report: new Set(),
};

/** Stored for a label not on the event's list, so the event still counts but adds no new row. */
export const OTHER_DIM = 'other';

/** The label stored for an event: '' without one, the label when it is on the list, else `other`. */
export function storedDim(name: EventName, dim: string | undefined): string {
  if (dim === undefined || dim === '') return '';
  return EVENT_DIMS[name].has(dim) ? dim : OTHER_DIM;
}

/**
 * POST /events {events[]}: up to 50 events added to plain daily tallies in
 * events_daily (one row per UTC day, event and dimension: a count and a sum).
 * No identifier is sent, used or kept (decision 67): nothing can tell two
 * calls, or two people, apart. The only limit is the global daily events
 * write budget, charged the rows a call really wrote after room for its
 * worst case was checked. The daily cron deletes tallies older than 13
 * months (decision 52).
 *
 * The batch is grouped by (event, dim) in the Worker and written with one
 * `INSERT ... SELECT ... FROM json_each(?)` upsert, however many groups there
 * are, so the query count (and bound parameters) stays constant.
 */
export async function handleEvents(c: Context<{ Bindings: Env }>): Promise<Response> {
  const startedAt = Date.now();
  const log = (status: number, events = 0) =>
    logLine('POST /events', { status, events, latencyMs: Date.now() - startedAt });

  const body = await readBody(c, EventsBodySchema);
  if ('response' in body) return body.response;
  const { events } = body.data;

  const db = c.env.DB;
  if (!db) {
    console.error(JSON.stringify({ route: 'POST /events', cause: 'missing_db' }));
    log(500);
    return internalError(c);
  }
  const room = await checkCap(c.env, 'events', events.length);
  if (!room.allowed) {
    log(429);
    return tooManyRequests(c, room.retryAfter);
  }

  // One entry per (event, dim) in the batch.
  const groups = new Map<string, { e: string; d: string; c: number; v: number }>();
  for (const e of events) {
    const dim = storedDim(e.name, e.dim);
    const key = `${e.name}\u0000${dim}`;
    const group = groups.get(key) ?? { e: e.name, d: dim, c: 0, v: 0 };
    group.c += 1;
    group.v += e.value ?? 0;
    groups.set(key, group);
  }
  const json = JSON.stringify([...groups.values()]);

  // The global counter's own row; the tallies' rows are added below.
  let written = 1;
  try {
    const result = await db
      .prepare(
        `INSERT INTO events_daily (day, event, dim, count, value_sum)
         SELECT ?1, json_extract(value, '$.e'), json_extract(value, '$.d'),
                json_extract(value, '$.c'), json_extract(value, '$.v')
         FROM json_each(?2) WHERE true
         ON CONFLICT(day, event, dim) DO UPDATE SET
           count = count + excluded.count,
           value_sum = value_sum + excluded.value_sum`,
      )
      .bind(utcDay(), json)
      .run();
    written += result.meta.rows_written ?? 0;
  } catch (err) {
    await defer(c, chargeGlobal(c.env, 'events', written));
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
  await defer(c, chargeGlobal(c.env, 'events', written));
  log(202, events.length);
  return c.json({ accepted: events.length } satisfies EventsResponse, 202);
}
