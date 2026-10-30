import type { Env } from '../env';
import { graphHopperBudget, orsBudget } from './budgets';
import { consume, globalKey, windowOf, type ConsumeResult } from './counters';

export interface OrsReservation extends ConsumeResult {
  /** Set when the global budget refused. */
  refusedBy?: 'global';
}

/**
 * Calls a minute each isolate may make to a router while that router's daily
 * budget fails open (its D1 counter cannot be read): a best-effort guard per
 * isolate, like the breakers. ORS also enforces its own 2,000 a day and 40 a
 * minute, at $0 (no payment method).
 */
export const FAIL_OPEN_PER_MINUTE: Readonly<Record<'ors' | 'graphhopper', number>> = {
  ors: 20,
  // 20 GraphHopper fan-outs of GRAPHHOPPER_POOL (30) a minute per isolate.
  graphhopper: 600,
};

const failOpenWindows = new Map<'ors' | 'graphhopper', { minute: number; used: number }>();

/** Forgets the per-isolate fail-open counts (tests). */
export function resetFailOpenBudgets(): void {
  failOpenWindows.clear();
}

/**
 * The answer when a router budget's counter cannot be read: allowed while this
 * isolate has made fewer than FAIL_OPEN_PER_MINUTE calls this minute, else
 * "busy" (503). Logs the budget's name only: no coordinates.
 */
function failOpen(
  budget: 'ors' | 'graphhopper',
  calls: number,
  retryAfter: number,
): OrsReservation {
  console.error(JSON.stringify({ cause: 'limits_unavailable', budget, failOpen: true }));
  const minute = Math.floor(Date.now() / 60_000);
  const w = failOpenWindows.get(budget);
  const used = w && w.minute === minute ? w.used : 0;
  if (used + calls > FAIL_OPEN_PER_MINUTE[budget]) {
    return { allowed: false, retryAfter: 60, refusedBy: 'global', unavailable: true };
  }
  failOpenWindows.set(budget, { minute, used: used + calls });
  return { allowed: true, retryAfter, unavailable: true };
}

/**
 * Reserves `calls` ORS requests from the global budget of the UTC day (the
 * ORS quota resets then), all or nothing, in one statement; a refusal writes
 * nothing. No per-address share (decision 67): one caller can spend the day's
 * budget, which costs availability (GraphHopper still serves), never money.
 *
 * **Fails open** (review M2): with no database or a D1 error, calls are
 * allowed up to FAIL_OPEN_PER_MINUTE per isolate. The key has no payment
 * method (docs/audits/spend.md), so failing closed would protect no money and
 * would stop routing for everyone until D1 is back.
 */
export async function reserveOrsCalls(env: Env, calls: number): Promise<OrsReservation> {
  const window = windowOf('day');
  const result = await consume(env.DB, globalKey('ors', window), calls, orsBudget(env), window);
  if (result.unavailable) return failOpen('ors', calls, result.retryAfter);
  return result.allowed ? result : { ...result, refusedBy: 'global' };
}

/** True when GRAPHHOPPER_METERED says the host bills per request (then its budget fails closed). */
export function graphHopperMetered(env: Env): boolean {
  return env.GRAPHHOPPER_METERED?.trim().toLowerCase() === 'true';
}

/**
 * Reserves `calls` GraphHopper requests from the global daily budget
 * (GRAPHHOPPER_DAILY_BUDGET, default 450,000). One statement; a refusal
 * writes nothing.
 *
 * When D1 cannot be read it **fails open** (FAIL_OPEN_PER_MINUTE per
 * isolate), because the host is fixed-price or not chosen yet and there is
 * nothing to bill; with GRAPHHOPPER_METERED=true it **fails closed** (review M2).
 */
export async function reserveGraphHopperCalls(env: Env, calls: number): Promise<OrsReservation> {
  const window = windowOf('day');
  const key = globalKey('graphhopper', window);
  const budget = graphHopperBudget(env);
  const result = await consume(env.DB, key, calls, budget, window);
  if (result.unavailable) {
    if (!graphHopperMetered(env)) return failOpen('graphhopper', calls, result.retryAfter);
    console.error(
      JSON.stringify({ cause: 'limits_unavailable', budget: 'graphhopper', failOpen: false }),
    );
    return { allowed: false, retryAfter: 60, refusedBy: 'global', unavailable: true };
  }
  return result.allowed ? result : { ...result, refusedBy: 'global' };
}

/** The upstream budget for one router: ORS or GraphHopper, both global. */
export function reserveRouterCalls(
  env: Env,
  router: 'ors' | 'graphhopper',
  calls: number,
): Promise<OrsReservation> {
  return router === 'ors' ? reserveOrsCalls(env, calls) : reserveGraphHopperCalls(env, calls);
}
