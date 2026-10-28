import type { ApiError } from '@offlead/core';

/**
 * The Worker's address. Dev defaults to the orchestrator's `wrangler dev`
 * (slot 0); builders and device builds set `VITE_API_BASE`.
 */
export const API_BASE: string =
  (import.meta.env.VITE_API_BASE as string | undefined) ?? 'http://localhost:8787';

/** Why a call failed, in the terms the screens care about. */
export type ApiFailureKind = 'offline' | 'busy' | 'http' | 'invalid' | 'timeout';

export class ApiFailure extends Error {
  constructor(
    readonly kind: ApiFailureKind,
    readonly status?: number,
    readonly body?: ApiError,
    readonly retryAfterSec?: number,
  ) {
    super(`API ${kind}${status ? ` ${status}` : ''}${body ? `: ${body.error}` : ''}`);
    this.name = 'ApiFailure';
  }
}

/** Any zod schema from `@offlead/core` (the web app doesn't import zod itself). */
export interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

export interface CallOptions {
  signal?: AbortSignal;
  /** Default 15 s; loops can take a few seconds on the router. */
  timeoutMs?: number;
}

async function call<T>(
  path: string,
  init: RequestInit,
  schema: Schema<T>,
  { signal, timeoutMs = 15_000 }: CallOptions,
): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new ApiFailure('offline');
  }
  const timeout = AbortSignal.timeout(timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    if (timeout.aborted) throw new ApiFailure('timeout');
    throw new ApiFailure('offline');
  }
  const json: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    // zod is a chunk of its own (the shell budget, SPEC §13); only a failed call needs it here,
    // and a call that fails to fetch it still fails, just without the Worker's error body.
    const body = await import('@offlead/core/api').then(
      (m) => m.ApiErrorSchema.safeParse(json),
      () => ({ success: false as const }),
    );
    const retryAfter = Number(res.headers.get('Retry-After'));
    throw new ApiFailure(
      res.status === 429 ? 'busy' : 'http',
      res.status,
      body.success ? body.data : undefined,
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
    );
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new ApiFailure('invalid', res.status);
  return parsed.data;
}

export function getJson<T>(path: string, schema: Schema<T>, opts: CallOptions = {}) {
  return call(path, { method: 'GET' }, schema, opts);
}

export function postJson<T>(
  path: string,
  body: unknown,
  schema: Schema<T>,
  opts: CallOptions = {},
) {
  return call(
    path,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    schema,
    opts,
  );
}
