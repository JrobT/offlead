import { describe, expect, it } from 'vitest';
import { LoopsRequestSchema, EventsRequestSchema } from '@offlead/core';
import {
  BATCH_SIZE,
  Emitter,
  MAX_AGE_MS,
  MAX_QUEUE,
  STORAGE_KEY,
  type EmitterDeps,
  type SendResult,
  type TelemetryEvent,
} from './emitter';
import { completionPct, durationBucket, latencyBucket } from './buckets';
import { sendBatch } from './index';

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

function rig(results: SendResult[] = []) {
  const sent: { events: TelemetryEvent[]; keepalive: boolean }[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  const storage = new MemoryStorage();
  const clock = { t: 1_000_000 };
  let online = true;
  const deps: EmitterDeps = {
    send: async (events, opts) => {
      sent.push({ events, keepalive: opts.keepalive });
      return results.shift() ?? { kind: 'ok' };
    },
    storage,
    now: () => clock.t,
    setTimer: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    clearTimer: () => {
      timers.length = 0;
    },
    isOnline: () => online,
  };
  return {
    sent,
    timers,
    storage,
    clock,
    setOnline: (v: boolean) => (online = v),
    make: () => new Emitter(deps),
  };
}

describe('Emitter batching', () => {
  it('waits for the flush timer, then sends everything in one batch', async () => {
    const r = rig();
    const e = r.make();
    e.track('app_open');
    e.track('walk_started');
    expect(r.sent).toHaveLength(0);
    expect(r.timers).toHaveLength(1);
    r.timers[0]!.fn();
    await e.flush();
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0]!.events.map((x) => x.name)).toEqual(['app_open', 'walk_started']);
    expect(e.pending).toBe(0);
    expect(r.storage.data.has(STORAGE_KEY)).toBe(false);
  });

  it('sends at once when a batch fills, and never more than 50 per request', async () => {
    const r = rig();
    const e = r.make();
    for (let i = 0; i < BATCH_SIZE; i++) e.track('app_open');
    await e.flush();
    expect(r.sent.length).toBeGreaterThanOrEqual(1);
    expect(e.pending).toBe(0);
    const big = rig();
    const e2 = big.make();
    for (let i = 0; i < 120; i++) e2.track('app_open');
    await e2.flush();
    expect(Math.max(...big.sent.map((s) => s.events.length))).toBeLessThanOrEqual(50);
    expect(big.sent.reduce((n, s) => n + s.events.length, 0)).toBe(120);
  });

  it('builds bodies the Worker accepts', async () => {
    const r = rig();
    const e = r.make();
    e.track('loops_shown', { dim: '3_2-5s', value: 1234.6 });
    e.track('walk_completed', { dim: durationBucket(45 * 60), value: completionPct(950, 1000) });
    await e.flush();
    const body = { installHash: 'a'.repeat(64), events: r.sent[0]!.events };
    expect(EventsRequestSchema.safeParse(body).success).toBe(true);
    expect(r.sent[0]!.events[0]).toEqual({ name: 'loops_shown', dim: '3_2-5s', value: 1235 });
    expect(r.sent[0]!.events[1]).toEqual({ name: 'walk_completed', dim: '40-60min', value: 95 });
  });

  it('flushes a closing page with keepalive', async () => {
    const r = rig();
    const e = r.make();
    e.track('app_open');
    await e.flush({ keepalive: true });
    expect(r.sent[0]!.keepalive).toBe(true);
  });
});

describe('Emitter privacy', () => {
  it('drops dims that could carry a position or an id, and bad values', () => {
    const r = rig();
    const e = r.make();
    for (const dim of ['51.4617', '51.4617,-0.1385', '123456', 'osm:w123', 'a b', '']) {
      e.track('loop_selected', { dim });
    }
    e.track('loops_shown', { value: -1 });
    e.track('loops_shown', { value: Number.NaN });
    e.track('loops_shown', { value: 1e12 });
    expect(e.pending).toBe(0);
  });

  it('queues nothing but name, dim and value', async () => {
    const r = rig();
    const e = r.make();
    e.track('share_sent', { dim: 'graphic', lat: 51.46, lng: -0.13 } as never);
    await e.flush();
    expect(r.sent[0]!.events).toEqual([{ name: 'share_sent', dim: 'graphic' }]);
  });
});

describe('Emitter offline tolerance', () => {
  it('keeps events through a failed send, then delivers them after the back-off', async () => {
    const r = rig([{ kind: 'retry' }]);
    const e = r.make();
    e.track('app_open');
    await e.flush();
    expect(e.pending).toBe(1);
    expect(r.storage.data.has(STORAGE_KEY)).toBe(true);
    // Too soon: held back by the back-off.
    await e.flush();
    expect(r.sent).toHaveLength(1);
    r.clock.t += 31_000;
    await e.flush();
    expect(r.sent).toHaveLength(2);
    expect(e.pending).toBe(0);
  });

  it('does not send while offline, and loses nothing', async () => {
    const r = rig();
    r.setOnline(false);
    const e = r.make();
    e.track('app_open');
    await e.flush();
    expect(r.sent).toHaveLength(0);
    expect(e.pending).toBe(1);
    r.setOnline(true);
    await e.flush();
    expect(r.sent).toHaveLength(1);
  });

  it('survives a restart: the queue is read back from storage', async () => {
    const r = rig([{ kind: 'retry' }]);
    const first = r.make();
    first.track('walk_started');
    await first.flush();
    const second = r.make();
    expect(second.pending).toBe(1);
    await second.flush({ keepalive: true });
    expect(r.sent.at(-1)!.events).toEqual([{ name: 'walk_started' }]);
  });

  it('drops a refused batch for good, instead of resending it forever', async () => {
    const r = rig([{ kind: 'drop' }]);
    const e = r.make();
    e.track('app_open');
    await e.flush();
    expect(e.pending).toBe(0);
  });

  it('drops events older than two days and caps the queue', async () => {
    const r = rig([{ kind: 'retry' }]);
    const e = r.make();
    e.track('app_open');
    await e.flush();
    r.clock.t += MAX_AGE_MS + 31_000;
    await e.flush();
    expect(e.pending).toBe(0);
    expect(r.sent).toHaveLength(1);

    const full = rig([{ kind: 'retry' }]);
    full.setOnline(false);
    const e2 = full.make();
    for (let i = 0; i < MAX_QUEUE + 30; i++) e2.track('app_open');
    expect(e2.pending).toBe(MAX_QUEUE);
  });

  it('forgets everything on clear (Delete all data)', () => {
    const r = rig();
    const e = r.make();
    e.track('app_open');
    e.clear();
    expect(e.pending).toBe(0);
    expect(r.storage.data.has(STORAGE_KEY)).toBe(false);
  });

  it('ignores a corrupt stored queue', () => {
    const r = rig();
    r.storage.setItem(STORAGE_KEY, '{nope');
    expect(r.make().pending).toBe(0);
    r.storage.setItem(STORAGE_KEY, JSON.stringify([{ event: { name: 'nope' }, at: r.clock.t }]));
    expect(r.make().pending).toBe(0);
  });
});

describe('buckets', () => {
  it('buckets loop latency', () => {
    expect([500, 2000, 4999, 9999, 10_000, 60_000].map(latencyBucket)).toEqual([
      '<2s',
      '2-5s',
      '2-5s',
      '5-10s',
      '10s+',
      '10s+',
    ]);
  });
  it('buckets a walk length', () => {
    expect([60, 5 * 60, 25 * 60, 45 * 60, 75 * 60, 3 * 3600].map((s) => durationBucket(s))).toEqual(
      ['<5min', '5-20min', '20-40min', '40-60min', '60-90min', '90+min'],
    );
  });
  it('gives completion as a whole percentage, 0 without a loop', () => {
    expect(completionPct(500, 1000)).toBe(50);
    expect(completionPct(1500, 1000)).toBe(100);
    expect(completionPct(500, undefined)).toBe(0);
  });
});

describe('sendBatch', () => {
  const events: TelemetryEvent[] = [{ name: 'app_open' }];
  const respond = (status: number, headers: Record<string, string> = {}) =>
    (async () => new Response('{}', { status, headers })) as unknown as typeof fetch;

  it('sends a 64-hex install hash and no raw install id', async () => {
    let body = '';
    const doFetch = (async (_url: string, init: RequestInit) => {
      body = String(init.body);
      return new Response('{"accepted":1}', { status: 202 });
    }) as unknown as typeof fetch;
    expect(await sendBatch(events, { keepalive: false }, doFetch)).toEqual({ kind: 'ok' });
    const parsed = JSON.parse(body) as { installHash: string };
    expect(parsed.installHash).toMatch(/^[0-9a-f]{64}$/);
    expect(LoopsRequestSchema.shape.installHash.safeParse(parsed.installHash).success).toBe(true);
    expect(Object.keys(parsed).sort()).toEqual(['events', 'installHash']);
  });

  it('maps responses: 429 and 5xx retry (honouring Retry-After), other 4xx drop, network errors retry', async () => {
    expect(
      await sendBatch(events, { keepalive: false }, respond(429, { 'Retry-After': '60' })),
    ).toEqual({
      kind: 'retry',
      afterMs: 60_000,
    });
    expect(await sendBatch(events, { keepalive: false }, respond(503))).toEqual({ kind: 'retry' });
    expect(await sendBatch(events, { keepalive: false }, respond(400))).toEqual({ kind: 'drop' });
    expect(await sendBatch(events, { keepalive: false }, respond(403))).toEqual({ kind: 'drop' });
    const offline = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    expect(await sendBatch(events, { keepalive: false }, offline)).toEqual({ kind: 'retry' });
  });
});
