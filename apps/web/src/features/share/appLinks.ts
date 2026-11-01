/**
 * Handles loop links that arrive while the app is running (Capacitor App plugin
 * `appUrlOpen` listener), and cold-start loop links from `App.getLaunchUrl()`.
 *
 * Only runs on the Android app (`Capacitor.isNativePlatform()`). On the web
 * it is a no-op: the browser handles the fragment itself.
 *
 * Exports:
 *   - `initAppLinks()` — registers the listener (lazy-imports `@capacitor/app`).
 *   - `deliverLoopPayload` / `subscribeLoopPayload` — a tiny external store so
 *     the boot path (SharedLoopGate) and the runtime path (this module) share
 *     the same payload.
 */
import { Capacitor } from '@capacitor/core';
import { LOOP_FRAGMENT_PREFIX } from './sharedLoopBoot';

const SITE_ORIGIN = 'https://offlead.uk';

/* ── tiny external store ────────────────────────────────────────────── */

/** A link that arrived before anything was listening (a cold start): kept until the gate subscribes. */
let pending: string | null = null;
const listeners: Set<(payload: string) => void> = new Set();

/** Hands a loop payload to whoever is listening; with nobody listening yet, keeps it for the next subscriber. */
export function deliverLoopPayload(payload: string): void {
  if (listeners.size === 0) {
    pending = payload;
    return;
  }
  for (const fn of listeners) fn(payload);
}

/** Subscribe to loop links (returns unsubscribe). A link that came first is delivered at once, then forgotten. */
export function subscribeLoopPayload(fn: (payload: string) => void): () => void {
  listeners.add(fn);
  if (pending !== null) {
    const waiting = pending;
    pending = null;
    fn(waiting);
  }
  return () => {
    listeners.delete(fn);
  };
}

/* ── parsing ────────────────────────────────────────────────────────── */

/**
 * Parse a URL string: return the payload (what follows `#/loop=`) when the
 * origin is our site and the hash starts with the loop prefix, else null.
 */
export function parseLoopUrl(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.origin !== SITE_ORIGIN) return null;
  if (!parsed.hash.startsWith(LOOP_FRAGMENT_PREFIX)) return null;
  return parsed.hash.slice(LOOP_FRAGMENT_PREFIX.length);
}

/* ── init (Android only) ────────────────────────────────────────────── */

/**
 * Registers the `appUrlOpen` listener and checks `getLaunchUrl()` for a
 * cold-start loop link. Only runs on native platforms (Android).
 */
export function initAppLinks(): void {
  if (!Capacitor.isNativePlatform()) return;

  void import('@capacitor/app').then(({ App }) => {
    // Cold start: the app was opened from a loop link.
    void App.getLaunchUrl().then((result: { url?: string } | undefined) => {
      const payload = parseLoopUrl(result?.url ?? '');
      if (payload !== null) {
        deliverLoopPayload(payload);
      }
    });

    // Hot start: a loop link arrives while the app is running.
    void App.addListener('appUrlOpen', ({ url }: { url: string }) => {
      const payload = parseLoopUrl(url);
      if (payload !== null) {
        deliverLoopPayload(payload);
      }
    });
  });
}
