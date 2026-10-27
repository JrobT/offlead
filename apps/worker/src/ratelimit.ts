import type { Env } from './env';

/**
 * Per-minute limit via the Workers Rate Limiting binding. Counts are per
 * Cloudflare location and eventually consistent, so this stops a loop or a
 * burst, not a patient distributed attacker. Checked twice: by IP (so rotating
 * install hashes does not help) and by install hash when the client sends one.
 *
 * Fails open: no binding (tests, plain Node) or a binding error means allowed.
 */
export async function allowRequest(
  env: Env,
  ip: string | undefined,
  installHash: string | undefined,
): Promise<boolean> {
  const limiter = env.LOOPS_LIMITER;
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
