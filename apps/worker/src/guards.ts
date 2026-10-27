import type { Context, MiddlewareHandler } from 'hono';
import type { z } from 'zod';
import type { ApiError } from '@offlead/core';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { Env } from './env';

export function apiError(c: Context, status: ContentfulStatusCode, body: ApiError): Response {
  return c.json(body, status);
}

export function parseOrigins(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
}

/**
 * Browsers always send Origin on cross-site POSTs. Reject one that is not on
 * the allowlist, so a page on another site cannot spend our upstream quota
 * from its visitors' browsers. No Origin (curl, the native app) is allowed:
 * Origin is a browser-enforced header, not an authentication mechanism.
 */
export const originGuard: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const origin = c.req.header('Origin');
  if (origin !== undefined && !parseOrigins(c.env.ALLOWED_ORIGINS).includes(origin)) {
    return apiError(c, 403, { error: 'forbidden', message: 'Origin not allowed.' });
  }
  await next();
};

/**
 * Only `application/json` is accepted. A `text/plain` body is a CORS "simple
 * request": it needs no preflight, so the browser would send it cross-site.
 */
export const requireJson: MiddlewareHandler = async (c, next) => {
  const mediaType = (c.req.header('Content-Type') ?? '').split(';')[0]?.trim().toLowerCase();
  if (mediaType !== 'application/json') {
    return apiError(c, 415, {
      error: 'invalid_request',
      message: 'Content-Type must be application/json.',
    });
  }
  await next();
};

/** Runs `p` after the response is sent in the Workers runtime; awaits it where there is no execution context. */
export async function defer(c: Context, p: Promise<unknown>): Promise<void> {
  try {
    c.executionCtx.waitUntil(p);
  } catch {
    await p;
  }
}

export function clientIp(c: Context): string | undefined {
  return c.req.header('cf-connecting-ip');
}

/** Zod messages describe the constraint, they do not echo the input value. */
export function describeIssues(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
}

/** Reads and validates a JSON body: the parsed data, or the 400 response to send. */
export async function readBody<S extends z.ZodType>(
  c: Context,
  schema: S,
): Promise<{ data: z.infer<S> } | { response: Response }> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return {
      response: apiError(c, 400, {
        error: 'invalid_request',
        message: 'Request body must be JSON.',
      }),
    };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      response: apiError(c, 400, {
        error: 'invalid_request',
        message: describeIssues(parsed.error),
      }),
    };
  }
  return { data: parsed.data };
}

export function tooManyRequests(c: Context, retryAfterSeconds: number): Response {
  c.header('Retry-After', String(retryAfterSeconds));
  return apiError(c, 429, {
    error: 'rate_limited',
    message: 'Too many requests. Try again later.',
  });
}

export function internalError(c: Context): Response {
  return apiError(c, 500, { error: 'internal', message: 'Something went wrong.' });
}

/**
 * One JSON log line per request. Callers pass only counts, statuses, buckets
 * and latency; never coordinates, postcodes, hashes or keys (SPEC F14).
 */
export function logLine(
  route: string,
  fields: Record<string, string | number | boolean | number[]>,
): void {
  console.log(JSON.stringify({ route, ...fields }));
}
