import type { Env } from './env';

const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * An upstream base URL we are willing to send requests (and keys) to: https,
 * or http to a local host. Anything else (plain http to a real host, other
 * schemes, garbage) is refused so a mistyped or malicious setting cannot
 * send a key or a start point over the open internet.
 */
export function safeUpstreamUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  // Credentials belong in a secret (GRAPHHOPPER_TOKEN), not in a URL that may be logged.
  if (url.username || url.password) return null;
  if (url.protocol === 'https:') return url.href;
  if (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname)) return url.href;
  return null;
}

/**
 * The URL override for ORS or postcodes.io, if there is a safe one. Never in
 * production: the overrides exist only so local runs can point at fakes.
 */
export function upstreamOverride(env: Env, raw: string | undefined): string | null {
  if (env.ENVIRONMENT === 'production') return null;
  return safeUpstreamUrl(raw);
}
