import { RouterError, type RouterId } from './types';

/**
 * POSTs JSON to an upstream router and returns the parsed body. Failures
 * become `RouterError(status)` (0 for network, timeout and abort). Neither the
 * error message nor the upstream body is ever echoed or logged: both can
 * contain coordinates.
 */
export async function postJson(
  router: RouterId,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<unknown> {
  const timeout = AbortSignal.timeout(timeoutMs);
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch {
    throw new RouterError(router, 0);
  }
  if (!res.ok) throw new RouterError(router, res.status);
  try {
    return await res.json();
  } catch {
    throw new RouterError(router, res.status);
  }
}
