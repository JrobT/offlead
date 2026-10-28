import type { MiddlewareHandler } from 'hono';
import type { Env } from '../env';
import { apiError, logLine } from '../guards';

/** The features with a kill switch (one Worker variable each; GET /data has DATA_SERVING in data.ts). */
export type Feature = 'routing' | 'reports' | 'events';

export const KILL_SWITCHES: Record<Feature, keyof Env> = {
  routing: 'ROUTING_SERVING',
  reports: 'REPORTS_SERVING',
  events: 'EVENTS_SERVING',
};

const OFF_VALUES: ReadonlySet<string> = new Set(['off', 'false', '0', 'no']);

/**
 * Whether a feature is switched on. On unless its variable says `off` (or
 * `false`, `0`, `no`; any case): the runbook keeps these on by default. Dog
 * data is the other way round (`DATA_SERVING` must be exactly `on`).
 */
export function featureOn(env: Env, feature: Feature): boolean {
  const raw = env[KILL_SWITCHES[feature]];
  return !(typeof raw === 'string' && OFF_VALUES.has(raw.trim().toLowerCase()));
}

const OFF_MESSAGES: Record<Feature, string> = {
  routing: 'Loops are switched off for now. Try again later.',
  reports: "Walkers' reports are switched off for now.",
  events: 'Usage counters are switched off for now.',
};

/**
 * Route middleware for a kill switch: when the feature is off, answer 503
 * (`Retry-After: 3600`) before the body is read, so no D1 row, upstream
 * call or rate-limit count is spent.
 */
export function killSwitch(feature: Feature): MiddlewareHandler<{ Bindings: Env }> {
  return async (c, next) => {
    if (featureOn(c.env, feature)) return next();
    logLine(`${c.req.method} ${c.req.path}`, { status: 503, off: feature });
    c.header('Retry-After', '3600');
    return apiError(c, 503, { error: 'upstream_busy', message: OFF_MESSAGES[feature] });
  };
}
