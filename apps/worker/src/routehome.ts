import type { Context } from 'hono';
import { RouteHomeRequestSchema, type LatLng, type RouteHomeResponse } from '@offlead/core';
import type { Env } from './env';
import {
  BUSY_STATUSES,
  GRAPHHOPPER_AUTH_BREAKER_MS,
  GRAPHHOPPER_AUTH_STATUSES,
  breakerFor,
} from './breaker';
import { NOT_IN_UK_MESSAGE, inUk } from './geo';
import {
  apiError,
  clientIp,
  defer,
  internalError,
  logLine,
  readBody,
  tooManyRequests,
} from './guards';
import {
  ROUTER_RESERVATION_ROWS,
  chargeGlobal,
  consumeSubjects,
  reserveRouterCalls,
} from './limits';
import { allowRequest } from './ratelimit';
import { RouterError, createRouters, type RouterId } from './router';
import { REQUEST_DEADLINE_MS, callTimeout } from './loops';

/** Walking home from further than this is not a dog walk; refuse before spending upstream calls. */
export const MAX_ROUTE_HOME_METERS = 50_000;

export function haversineMeters(a: LatLng, b: LatLng): number {
  const R = 6_371_000;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * POST /route-home: walking directions from the current position to the start.
 * GraphHopper first (when configured), then ORS, through the same router layer
 * as /loops. Nothing is cached (positions are unique) and no coordinate is
 * logged.
 */
export async function handleRouteHome(c: Context<{ Bindings: Env }>): Promise<Response> {
  const startedAt = Date.now();
  const deadline = startedAt + REQUEST_DEADLINE_MS;
  const state = { router: 'none' as RouterId | 'none', fallback: false, budgetExhausted: false };
  const log = (status: number, upstreamStatuses: number[] = []) =>
    logLine('POST /route-home', {
      router: state.router,
      fallback: state.fallback,
      budgetExhausted: state.budgetExhausted,
      upstreamStatuses: upstreamStatuses.join(','),
      status,
      latencyMs: Date.now() - startedAt,
    });

  const body = await readBody(c, RouteHomeRequestSchema);
  if ('response' in body) return body.response;
  const { from, to } = body.data;
  if (!inUk(from) || !inUk(to)) {
    log(400);
    return apiError(c, 400, { error: 'invalid_request', message: NOT_IN_UK_MESSAGE });
  }

  if (haversineMeters(from, to) > MAX_ROUTE_HOME_METERS) {
    log(400);
    return apiError(c, 400, {
      error: 'invalid_request',
      message: 'from and to must be within 50 km of each other.',
    });
  }

  const ip = clientIp(c);
  if (!(await allowRequest(c.env.API_LIMITER, ip))) {
    log(429);
    return tooManyRequests(c, 60);
  }
  // This address's daily share of the route-home cap (review M1).
  const limit = await consumeSubjects(c.env, 'route-home', { ip }, undefined);
  if (!limit.allowed) {
    log(429);
    return tooManyRequests(c, limit.retryAfter);
  }
  // Charged in rows written: its counter, the global's own row and its router reservation.
  await defer(c, chargeGlobal(c.env, 'route-home', limit.rows + 1 + ROUTER_RESERVATION_ROWS));

  const routers = createRouters(c.env);
  if (routers.length === 0) {
    console.error(JSON.stringify({ route: 'POST /route-home', cause: 'no_router_configured' }));
    log(500);
    return internalError(c);
  }

  const statuses: number[] = [];
  let busy = false;
  let ipShareRetryAfter: number | null = null;
  for (const [index, router] of routers.entries()) {
    if (index > 0) state.fallback = true;
    if (breakerFor(router.id).isBusy()) {
      busy ||= router.id === 'ors';
      continue;
    }
    const budget = await reserveRouterCalls(c.env, router.id, 1, ip);
    if (!budget.allowed) {
      state.budgetExhausted = true;
      if (budget.refusedBy === 'ip') ipShareRetryAfter = budget.retryAfter;
      else busy = true;
      continue;
    }
    try {
      const route = await router.route(from, to, {
        timeoutMs: callTimeout(router.id, index < routers.length - 1, deadline),
      });
      statuses.push(200);
      if (!route) continue; // empty: try the next router
      state.router = router.id;
      log(200, statuses);
      return c.json(route satisfies RouteHomeResponse);
    } catch (err) {
      const status = err instanceof RouterError ? err.upstreamStatus : 0;
      statuses.push(status);
      if (router.id === 'ors' && BUSY_STATUSES.includes(status)) {
        breakerFor('ors').trip();
        busy = true;
      }
      // A refused GraphHopper token: later loads and walks home go straight to ORS.
      if (router.id === 'graphhopper' && GRAPHHOPPER_AUTH_STATUSES.includes(status)) {
        breakerFor('graphhopper').trip(Date.now(), GRAPHHOPPER_AUTH_BREAKER_MS);
      }
    }
  }

  if (ipShareRetryAfter !== null && !busy) {
    log(429, statuses);
    return tooManyRequests(c, ipShareRetryAfter);
  }
  log(busy ? 503 : 502, statuses);
  if (busy) {
    c.header('Retry-After', '60');
    return apiError(c, 503, {
      error: 'upstream_busy',
      message: 'The routing service is busy. Try again in a minute.',
    });
  }
  return apiError(c, 502, {
    error: 'upstream_error',
    message: 'The routing service could not find a way home.',
  });
}
