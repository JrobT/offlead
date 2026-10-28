// Anonymous counters (SPEC F15). One-line calls from the places events happen:
//
//   trackLoopsShown(count, latencyMs)   trackLoopSelected(index)
//   trackWalkStarted()                  trackWalkCompleted(durationSec, pct)
//   trackShareSent(style)               trackOffLeadReport()
//
// `startTelemetry()` (main.tsx) records `app_open` and wires the flush
// triggers. In unit tests (MODE 'test') nothing is queued or sent.
import type { EventsRequest } from '@offlead/core';
import { API_BASE } from '../api/client';
import { installHash } from '../installHash';
import { loadSettings } from '../settings';
import { completionPct, durationBucket, latencyBucket } from './buckets';
import { Emitter, STORAGE_KEY, type SendResult, type TelemetryEvent } from './emitter';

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

const enabled = import.meta.env.MODE !== 'test';
let emitter: Emitter | null = null;

function get(): Emitter | null {
  if (!enabled || typeof window === 'undefined') return null;
  emitter ??= new Emitter({
    send: (events, opts) => sendBatch(events, opts),
    storage: safeStorage(),
    isOnline: () => navigator.onLine !== false,
  });
  return emitter;
}

let started = false;

/** Records `app_open` and flushes when the app is hidden or the network returns. Idempotent. */
export function startTelemetry(): void {
  const e = get();
  if (!e || started) return;
  started = true;
  e.track('app_open');
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void e.flush({ keepalive: true });
  });
  window.addEventListener('pagehide', () => void e.flush({ keepalive: true }));
  window.addEventListener('online', () => void e.flush());
  // Counters left by the last session go out now rather than at the next event.
  if (e.pending > 0) void e.flush();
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
