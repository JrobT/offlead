// The event emitter (SPEC F15): queues anonymous counters, sends them in
// batches to POST /events, and keeps them until they are delivered.
//
// - Batching: a flush after FLUSH_DELAY_MS, at once at BATCH_SIZE events, and
//   when the page is hidden (a `keepalive` request survives closing the app).
// - Offline tolerant: a failed send (offline, 429, 5xx) leaves the events in
//   the queue, which is mirrored to storage so a closed app still delivers
//   them, with a back-off before the next try. Events older than MAX_AGE_MS,
//   or beyond MAX_QUEUE, are dropped: a counter is not worth a backlog.
// - Privacy: only an event name, a bucket label and a number are ever queued
//   (`EventSchema` from core is the gate), no timestamps of the user's day
//   reach the Worker, and the install hash is made at send time, with the
//   weekly salt of the day the batch is sent.
import { EventSchema, type EventsRequest } from '@offlead/core/api';
import { STORAGE_KEY } from './storageKey';

export { STORAGE_KEY };

export type TelemetryEvent = EventsRequest['events'][number];

/** `ok`: delivered. `drop`: the Worker will never accept it. `retry`: try again later. */
export type SendResult = { kind: 'ok' } | { kind: 'drop' } | { kind: 'retry'; afterMs?: number };

export interface EmitterDeps {
  /** Delivers one batch (at most 50 events). Must not throw. */
  send(events: TelemetryEvent[], opts: { keepalive: boolean }): Promise<SendResult>;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  isOnline?: () => boolean;
}

export const FLUSH_DELAY_MS = 5_000;
export const BATCH_SIZE = 20;
/** The Worker's limit per call. */
export const MAX_PER_REQUEST = 50;
export const MAX_QUEUE = 200;
export const MAX_AGE_MS = 2 * 86_400_000;
export const MAX_VALUE = 1e9;
const BACKOFF_START_MS = 30_000;
const BACKOFF_MAX_MS = 15 * 60_000;

interface Queued {
  event: TelemetryEvent;
  at: number;
}

export class Emitter {
  private queue: Queued[] = [];
  private timer: unknown = null;
  private flushing: Promise<void> | null = null;
  private failures = 0;
  private notBefore = 0;
  private readonly now: () => number;

  constructor(private readonly deps: EmitterDeps) {
    this.now = deps.now ?? Date.now;
    this.queue = this.load();
  }

  /** Events waiting to be sent (for tests and the "delete all data" path). */
  get pending(): number {
    return this.queue.length;
  }

  /** Queues one event. Anything the Worker would refuse is dropped here. */
  track(name: TelemetryEvent['name'], extra: { dim?: string; value?: number } = {}): void {
    const candidate: Record<string, unknown> = { name };
    if (extra.dim !== undefined) candidate.dim = extra.dim;
    if (extra.value !== undefined) {
      const v = Math.round(extra.value);
      if (!Number.isFinite(v) || v < 0 || v > MAX_VALUE) return;
      candidate.value = v;
    }
    const parsed = EventSchema.safeParse(candidate);
    if (!parsed.success) return;
    this.queue.push({ event: parsed.data, at: this.now() });
    if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
    this.save();
    if (this.queue.length >= BATCH_SIZE) void this.flush();
    else this.schedule(FLUSH_DELAY_MS);
  }

  /** Sends what is queued, a request at a time, until it is empty or a send needs a retry. */
  flush(opts: { keepalive?: boolean } = {}): Promise<void> {
    this.flushing ??= this.run(opts.keepalive ?? false).finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  /** Forgets everything queued ("Delete all data"). */
  clear(): void {
    this.queue = [];
    this.cancelTimer();
    try {
      this.deps.storage?.removeItem(STORAGE_KEY);
    } catch {
      // Storage unavailable: nothing was persisted either.
    }
  }

  private async run(keepalive: boolean): Promise<void> {
    this.cancelTimer();
    const online = this.deps.isOnline?.() ?? true;
    while (online) {
      this.expire();
      if (this.queue.length === 0) return;
      // A page that is closing sends regardless of back-off: this is its last chance.
      if (!keepalive && this.now() < this.notBefore) {
        this.schedule(this.notBefore - this.now());
        return;
      }
      const batch = this.queue.slice(0, MAX_PER_REQUEST);
      const result = await this.deps.send(
        batch.map((q) => q.event),
        { keepalive },
      );
      if (result.kind === 'retry') {
        this.failures += 1;
        const wait =
          result.afterMs ?? Math.min(BACKOFF_MAX_MS, BACKOFF_START_MS * 2 ** (this.failures - 1));
        this.notBefore = this.now() + wait;
        this.schedule(wait);
        return;
      }
      this.failures = 0;
      this.notBefore = 0;
      // Delivered or refused for good: either way these are gone. New events
      // were appended during the await, so remove by identity.
      const sent = new Set(batch);
      this.queue = this.queue.filter((q) => !sent.has(q));
      this.save();
    }
  }

  private expire(): void {
    const cutoff = this.now() - MAX_AGE_MS;
    const kept = this.queue.filter((q) => q.at >= cutoff);
    if (kept.length !== this.queue.length) {
      this.queue = kept;
      this.save();
    }
  }

  private schedule(ms: number): void {
    if (this.timer !== null) return;
    const set = this.deps.setTimer ?? ((fn, delay) => setTimeout(fn, delay));
    this.timer = set(
      () => {
        this.timer = null;
        void this.flush();
      },
      Math.max(0, ms),
    );
  }

  private cancelTimer(): void {
    if (this.timer === null) return;
    const clear = this.deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    clear(this.timer);
    this.timer = null;
  }

  private load(): Queued[] {
    try {
      const raw = this.deps.storage?.getItem(STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      const cutoff = this.now() - MAX_AGE_MS;
      const out: Queued[] = [];
      for (const item of parsed as { event?: unknown; at?: unknown }[]) {
        const event = EventSchema.safeParse(item?.event);
        if (event.success && typeof item.at === 'number' && item.at >= cutoff) {
          out.push({ event: event.data, at: item.at });
        }
      }
      return out.slice(-MAX_QUEUE);
    } catch {
      return [];
    }
  }

  private save(): void {
    try {
      if (this.queue.length === 0) this.deps.storage?.removeItem(STORAGE_KEY);
      else this.deps.storage?.setItem(STORAGE_KEY, JSON.stringify(this.queue));
    } catch {
      // Private mode or full storage: the queue still works in memory.
    }
  }
}
