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

/**
 * The IPv6 network an address belongs to, as `<first 4 groups>::/64`, or null
 * when `ip` is not an IPv6 address. An IPv4-mapped address (`::ffff:1.2.3.4`)
 * is its IPv4 address.
 */
export function ipv6Prefix64(ip: string): string | null {
  const addr = ip.trim().toLowerCase().split('%')[0] ?? '';
  if (!addr.includes(':')) return null;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(addr);
  if (mapped) return mapped[1] ?? null;
  const halves = addr.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves[1] ? halves[1].split(':') : [];
  const gap = halves.length === 2 ? 8 - left.length - right.length : 0;
  if (gap < 0 || (halves.length === 2 && gap === 0)) return null;
  const groups = [...left, ...Array<string>(gap).fill('0'), ...right];
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  return `${groups
    .slice(0, 4)
    .map((g) => Number.parseInt(g, 16).toString(16))
    .join(':')}::/64`;
}

/**
 * The caller, as the subject of every per-IP limit and of the report
 * de-duplication: the IPv4 address, or the IPv6 /64 network. One
 * subscriber or one cloud VM is normally given a whole /64, so keying on the
 * full IPv6 address would let a single host rotate through 2^64 "addresses"
 * and reset every per-IP limit (T31 finding S-1). Cloudflare sets
 * `cf-connecting-ip`; clients cannot forge it through the proxy.
 */
export function clientIp(c: Context): string | undefined {
  const ip = c.req.header('cf-connecting-ip');
  if (ip === undefined) return undefined;
  return ipv6Prefix64(ip) ?? ip;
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
