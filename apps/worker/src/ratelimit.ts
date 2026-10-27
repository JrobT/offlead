/**
 * Per-minute limit via a Workers Rate Limiting binding. Counts are per
 * Cloudflare location and eventually consistent, so this stops a loop or a
 * burst, not a patient distributed attacker (the D1 limits in `limits.ts` do
 * the persistent counting). Checked twice: by IP (so rotating install hashes
 * does not help) and by install hash when the client sends one.
 *
 * Fails open: no binding (tests, plain Node) or a binding error means allowed.
 */
export async function allowRequest(
  limiter: RateLimit | undefined,
  ip: string | undefined,
  installHash?: string,
): Promise<boolean> {
  if (!limiter) return true;
  const keys = [`ip:${ip ?? 'unknown'}`];
  if (installHash) keys.push(`install:${installHash}`);
  try {
    const outcomes = await Promise.all(keys.map((key) => limiter.limit({ key })));
    return outcomes.every((o) => o.success);
  } catch {
    return true;
  }
}
