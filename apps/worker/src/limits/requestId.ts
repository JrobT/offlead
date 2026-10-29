import type { Env } from '../env';
import { hmacHex } from '../hmac';
import { ROUTER_RESERVATION_ROWS, REQUEST_ID_ROWS, chargeStatement } from './budgets';
import { logUnavailable } from './counters';

/** How long a request id's follow-up calls stay free after its charged call (seconds). */
export const REQUEST_ID_TTL_SECONDS = 600;

/**
 * The D1 key for one request id: a random id per load or shuffle, chosen by
 * the app, that identifies the load and never the install or the person
 * (decision 67). Only an HMAC of it is stored, for REQUEST_ID_TTL_SECONDS.
 */
async function requestIdKey(secret: string, scope: string, requestId: string): Promise<string> {
  return `${scope}-req:${await hmacHex(secret, `${scope}-req:${requestId}`, 32)}`;
}

/**
 * True when this call is a free follow-up of a request id that was already
 * charged: its row exists, has not expired, and has been used fewer than
 * `maxCalls` times. The use is counted in the same statement, so parallel
 * calls cannot share one slot. Anything else (a new id, an id used up, an
 * expired one, no LIMITS_SECRET, D1 down) is false, and the caller charges the
 * call as usual: errors fall on the side of charging.
 */
export async function claimFollowUp(
  env: Env,
  scope: string,
  requestId: string,
  maxCalls: number,
): Promise<boolean> {
  const secret = env.LIMITS_SECRET;
  if (!secret || !env.DB) return false;
  try {
    const key = await requestIdKey(secret, scope, requestId);
    const { results } = await env.DB.prepare(
      `UPDATE limit_counters SET count = count + 1
         WHERE key = ?1 AND count < ?2 AND expires_at > ?3
         RETURNING count`,
    )
      .bind(key, maxCalls, Math.floor(Date.now() / 1000))
      .all();
    return results.length > 0;
  } catch (err) {
    logUnavailable(err);
    return false;
  }
}

/**
 * After a charged call: records its request id, if it has one, and charges the
 * scope's global counter what the call wrote, in one round trip.
 *
 * - The request id: from now on its next `maxCalls - 1` calls (within
 *   REQUEST_ID_TTL_SECONDS) are free of the limits. Re-charging an id that was
 *   used up starts it again at 1. Call this only after every limit has allowed
 *   the call, so a refused call never earns free follow-ups.
 * - The charge: `rows` (anything else the call wrote) plus the global counter's
 *   own row, the call's router reservation and, when an id is recorded, its
 *   row (review M1). A follow-up is charged when it happens (`chargeGlobal`
 *   with LOOPS_FOLLOW_UP_ROWS).
 *
 * Failures are swallowed: the follow-ups are then charged as new calls.
 */
export async function recordCharged(
  env: Env,
  scope: 'loops',
  requestId: string | null,
  rows: number,
): Promise<void> {
  const db = env.DB;
  if (!db) return;
  const secret = env.LIMITS_SECRET;
  try {
    const statements: D1PreparedStatement[] = [];
    let units = rows + 1 + ROUTER_RESERVATION_ROWS;
    if (requestId && !secret) console.error(JSON.stringify({ cause: 'missing_limits_secret' }));
    if (requestId && secret) {
      const key = await requestIdKey(secret, scope, requestId);
      const expiresAt = Math.floor(Date.now() / 1000) + REQUEST_ID_TTL_SECONDS;
      statements.push(
        db
          .prepare(
            `INSERT INTO limit_counters (key, count, expires_at) VALUES (?1, 1, ?2)
               ON CONFLICT(key) DO UPDATE SET count = 1, expires_at = ?2`,
          )
          .bind(key, expiresAt),
      );
      units += REQUEST_ID_ROWS;
    }
    statements.push(chargeStatement(db, scope, units));
    await db.batch(statements);
  } catch (err) {
    logUnavailable(err);
  }
}
