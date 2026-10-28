// Anonymous counters (SPEC F15). One-line calls from the places events happen:
//
//   trackLoopsShown(count, latencyMs)   trackLoopSelected(index)
//   trackWalkStarted()                  trackWalkCompleted(durationSec, pct)
//   trackShareSent(style)               trackOffLeadReport()
//
// `startTelemetry()` (main.tsx) records `app_open` and wires the flush
// triggers. In unit tests (MODE 'test') nothing is queued or sent.
//
// The walker can switch counters off (Settings: "Share anonymous usage counts", PECR via
// privacy audit PRIV-06). Off means nothing is queued, nothing is sent, the install id is
// never read for it, and whatever was queued is forgotten. The choice lives in Dexie
// (`settings.shareUsageCounts`) and is mirrored to localStorage so the very first event of a
// launch knows it before the database has answered, like the theme.
import type { EventsRequest } from '@offlead/core';
import { API_BASE } from '../api/client';
import { installHash } from '../installHash';
import { loadSettings } from '../settings';
import { completionPct, durationBucket, latencyBucket } from './buckets';
import { Emitter, STORAGE_KEY, type SendResult, type TelemetryEvent } from './emitter';
import { isOnline } from '../platform/network';

export { completionPct, durationBucket, latencyBucket } from './buckets';
export { Emitter } from './emitter';

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Posts one batch. Never throws; says whether to keep, drop or retry the events. */
export async function sendBatch(
  events: TelemetryEvent[],
  opts: { keepalive: boolean },
  doFetch: typeof fetch = fetch,
): Promise<SendResult> {
  // Switched off while this batch waited: it will never be sent, and the id is not even read.
  if (!usageCounts) return { kind: 'drop' };
  let hash: string;
  try {
    hash = await installHash((await loadSettings()).settings.installId);
  } catch {
    // No Web Crypto (an insecure context) can't be fixed by waiting; a
    // storage hiccup can. Retry; the age limit drops them in the end.
    return { kind: 'retry' };
  }
  const body: EventsRequest = { installHash: hash, events };
  try {
    const res = await doFetch(`${API_BASE}/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      keepalive: opts.keepalive,
      signal: opts.keepalive ? null : AbortSignal.timeout(15_000),
    });
    if (res.status === 202) return { kind: 'ok' };
    if (res.status === 429 || res.status >= 500) {
      const retryAfter = Number(res.headers.get('Retry-After'));
      return Number.isFinite(retryAfter) && retryAfter > 0
        ? { kind: 'retry', afterMs: retryAfter * 1000 }
        : { kind: 'retry' };
    }
    // 400, 403, 413: the Worker refuses this batch and always will.
    return { kind: 'drop' };
  } catch {
    return { kind: 'retry' };
  }
}

/** The mirror's key: present (as 'off') only while the walker has switched counters off. */
export const USAGE_COUNTS_KEY = 'offlead.usageCounts';

let usageCounts = ((): boolean => {
  try {
    return safeStorage()?.getItem(USAGE_COUNTS_KEY) !== 'off';
  } catch {
    return true;
  }
})();

/** Whether anonymous counters are on. They are by default. */
export function usageCountsEnabled(): boolean {
  return usageCounts;
}

/** Switches counters on or off, now and for the next launch. Off forgets what was queued. */
export function setUsageCounts(on: boolean): void {
  usageCounts = on;
  try {
    if (on) safeStorage()?.removeItem(USAGE_COUNTS_KEY);
    else safeStorage()?.setItem(USAGE_COUNTS_KEY, 'off');
  } catch {
    // Blocked storage: the choice holds for this session and is re-read from Dexie next launch.
  }
  if (!on) clearTelemetryQueue();
}

// Off in unit tests, and in e2e runs (no Worker there; the emitter has its own tests).
const enabled = import.meta.env.MODE !== 'test' && import.meta.env.VITE_TELEMETRY !== 'off';
let emitter: Emitter | null = null;

function get(): Emitter | null {
  if (!enabled || !usageCounts || typeof window === 'undefined') return null;
  emitter ??= new Emitter({
    send: (events, opts) => sendBatch(events, opts),
    storage: safeStorage(),
    isOnline: isOnline,
  });
  return emitter;
}

let started = false;

/** Records `app_open` and flushes when the app is hidden or the network returns. Idempotent. */
export function startTelemetry(): void {
  if (!enabled || typeof window === 'undefined' || started) return;
  started = true;
  // Counters left over from before the walker switched them off are forgotten, not sent.
  if (!usageCounts) clearTelemetryQueue();
  get()?.track('app_open');
  // The listeners stay even with counters off, so switching them on later works at once;
  // `get()` is null while they are off, and then there is nothing to flush.
  const flush = (opts?: { keepalive: boolean }) => void get()?.flush(opts);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush({ keepalive: true });
  });
  window.addEventListener('pagehide', () => flush({ keepalive: true }));
  window.addEventListener('online', () => flush());
  // Counters left by the last session go out now rather than at the next event.
  if ((get()?.pending ?? 0) > 0) flush();
}

/** "Delete all data": forget counters that haven't been sent. */
export function clearTelemetryQueue(): void {
  if (emitter) emitter.clear();
  else {
    try {
      safeStorage()?.removeItem(STORAGE_KEY);
    } catch {
      // Nothing was stored.
    }
  }
}

/**
 * A set of loops reached the screen: `count` loops after `latencyMs` from asking.
 * The dimension is `<count>_<latency bucket>` ("3_2-5s"), so the "under 10 s" share
 * (SPEC §3 speed) can be read from the counters; the value keeps the mean.
 */
export function trackLoopsShown(count: number, latencyMs: number): void {
  get()?.track('loops_shown', { dim: `${count}_${latencyBucket(latencyMs)}`, value: latencyMs });
}

/** The walker picked the loop at `index` (0 = the first card) to walk. */
export function trackLoopSelected(index: number): void {
  get()?.track('loop_selected', { dim: String(index) });
}

export function trackWalkStarted(): void {
  get()?.track('walk_started');
}

/** `walkedMeters` and `loopMeters` become a whole percentage; neither is sent. */
export function trackWalkCompleted(
  durationSec: number,
  walkedMeters: number,
  loopMeters?: number,
): void {
  get()?.track('walk_completed', {
    dim: durationBucket(durationSec),
    value: completionPct(walkedMeters, loopMeters),
  });
}

/** `style` is the card style: 'graphic' or 'photo'. */
export function trackShareSent(style: string): void {
  get()?.track('share_sent', { dim: style });
}

/** The off-lead question was answered; which answer is not sent. */
export function trackOffLeadReport(): void {
  get()?.track('offlead_report');
}
