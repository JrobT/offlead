import { limitSubjectIp } from './limits';

/**
 * Per-minute limit via a Workers Rate Limiting binding. Counts are per
 * Cloudflare location and eventually consistent, so this stops a loop or a
 * burst, not a patient distributed attacker (the D1 limits in `limits/` do
 * the persistent counting, and their global daily caps bound the rest).
 * Checked twice: by IP (so rotating install hashes does not help) and by
 * install hash when the client sends one. An IPv6 address counts as its /64
 * (`limitSubjectIp`).
 *
 * `scope` gives a route its own allowance inside a shared binding:
 * API_LIMITER is shared by /geocode, /route-home, /reports and /events
 * (20 a minute per IP between them), and GET /park-scores, one call per loop
 * load, counts separately so a brisk session cannot starve the others.
 *
 * Fails open: no binding (tests, plain Node) or a binding error means allowed.
 *
 * POST /loops calls it once per load or shuffle, not per call: a request id's
 * follow-up calls skip it (`claimFollowUp` in `limits/requestId.ts`).
 */
export async function allowRequest(
  limiter: RateLimit | undefined,
  ip: string | undefined,
  installHash?: string,
  scope?: string,
): Promise<boolean> {
  if (!limiter) return true;
  const prefix = scope ? `${scope}:` : '';
  const keys = [`${prefix}ip:${limitSubjectIp(ip)}`];
  if (installHash) keys.push(`${prefix}install:${installHash}`);
  try {
    const outcomes = await Promise.all(keys.map((key) => limiter.limit({ key })));
    return outcomes.every((o) => o.success);
  } catch {
    return true;
  }
}
