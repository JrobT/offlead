// Anonymous counters (SPEC F15). The emitter (and zod, which gates every event) is a chunk
// of its own, loaded after the first screen, so the app shell stays within its 150 KB budget
// (SPEC §13): the calls below are fire-and-forget and take effect a moment later. One-line calls from the places events happen:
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
import type { Emitter, SendResult, TelemetryEvent } from './emitter';
import { STORAGE_KEY } from './storageKey';
import { isOnline } from '../platform/network';

export { completionPct, durationBucket, latencyBucket } from './buckets';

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
let loading: Promise<typeof import('./emitter')> | null = null;

/**
 * Runs `action` with the emitter once its chunk is in, in the order the calls were made. The
 * on/off choice is read when `action` runs, not when it was asked for, so switching counters off
 * while the chunk loads still means nothing is queued.
 */
function withEmitter(action: (emitter: Emitter) => void): void {
  if (!enabled || !usageCounts || typeof window === 'undefined') return;
  const run = (module: typeof import('./emitter')) => {
    if (!usageCounts) return;
    emitter ??= new module.Emitter({
      send: (events, opts) => sendBatch(events, opts),
      storage: safeStorage(),
      isOnline,
    });
    action(emitter);
  };
  loading ??= import('./emitter');
  void loading.then(run, (error: unknown) => console.warn('[telemetry] could not load', error));
}

let started = false;

/** Records `app_open` and flushes when the app is hidden or the network returns. Idempotent. */
export function startTelemetry(): void {
  if (!enabled || typeof window === 'undefined' || started) return;
  started = true;
  // Counters left over from before the walker switched them off are forgotten, not sent.
  if (!usageCounts) clearTelemetryQueue();
  withEmitter((e) => {
    e.track('app_open');
    // Counters left by the last session go out now rather than at the next event.
    if (e.pending > 0) void e.flush();
  });
  // The listeners stay even with counters off, so switching them on later works at once;
  // `withEmitter` does nothing while they are off, and then there is nothing to flush.
  const flush = (opts?: { keepalive: boolean }) => withEmitter((e) => void e.flush(opts));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush({ keepalive: true });
  });
  window.addEventListener('pagehide', () => flush({ keepalive: true }));
  window.addEventListener('online', () => flush());
}

/** "Delete all data": forget counters that haven't been sent. */
export function clearTelemetryQueue(): void {
  try {
    safeStorage()?.removeItem(STORAGE_KEY);
  } catch {
    // Nothing was stored.
  }
  // Events asked for just before are still on their way to the emitter: clear after them.
  if (emitter) emitter.clear();
  else if (loading) void loading.then(() => emitter?.clear()).catch(() => undefined);
}

/**
 * A set of loops reached the screen: `count` loops after `latencyMs` from asking.
 * The dimension is `<count>_<latency bucket>` ("3_2-5s"), so the "under 10 s" share
 * (SPEC §3 speed) can be read from the counters; the value keeps the mean.
 */
export function trackLoopsShown(count: number, latencyMs: number): void {
  withEmitter((e) =>
    e.track('loops_shown', { dim: `${count}_${latencyBucket(latencyMs)}`, value: latencyMs }),
  );
}

/** The walker picked the loop at `index` (0 = the first card) to walk. */
export function trackLoopSelected(index: number): void {
  withEmitter((e) => e.track('loop_selected', { dim: String(index) }));
}

export function trackWalkStarted(): void {
  withEmitter((e) => e.track('walk_started'));
}

/** `walkedMeters` and `loopMeters` become a whole percentage; neither is sent. */
export function trackWalkCompleted(
  durationSec: number,
  walkedMeters: number,
  loopMeters?: number,
): void {
  withEmitter((e) =>
    e.track('walk_completed', {
      dim: durationBucket(durationSec),
      value: completionPct(walkedMeters, loopMeters),
    }),
  );
}

/** `style` is the card style: 'graphic' or 'photo'. */
export function trackShareSent(style: string): void {
  withEmitter((e) => e.track('share_sent', { dim: style }));
}

/** The off-lead question was answered; which answer is not sent. */
export function trackOffLeadReport(): void {
  withEmitter((e) => e.track('offlead_report'));
}
