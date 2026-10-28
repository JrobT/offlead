// "Share anonymous usage counts" (PRIV-06): off means nothing is queued, sent or read.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const event = { name: 'walk_started' } as const;

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
  vi.stubEnv('MODE', 'production'); // the emitter is inert in MODE 'test'
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('usage counts opt-out', () => {
  it('is on by default and mirrors the choice to localStorage', async () => {
    const t = await import('./index');
    expect(t.usageCountsEnabled()).toBe(true);
    t.setUsageCounts(false);
    expect(t.usageCountsEnabled()).toBe(false);
    expect(localStorage.getItem(t.USAGE_COUNTS_KEY)).toBe('off');
    t.setUsageCounts(true);
    expect(localStorage.getItem(t.USAGE_COUNTS_KEY)).toBeNull();
  });

  it('remembers an opt-out across launches, before the database has answered', async () => {
    localStorage.setItem('offlead.usageCounts', 'off');
    const t = await import('./index');
    expect(t.usageCountsEnabled()).toBe(false);
  });

  it('sendBatch sends nothing and drops the batch when counts are off', async () => {
    const t = await import('./index');
    t.setUsageCounts(false);
    const doFetch = vi.fn();
    expect(await t.sendBatch([event], { keepalive: false }, doFetch)).toEqual({ kind: 'drop' });
    expect(doFetch).not.toHaveBeenCalled();
  });

  it('queues and calls nothing when off, even at launch, and forgets the old queue', async () => {
    localStorage.setItem('offlead.usageCounts', 'off');
    localStorage.setItem('offlead.telemetry.queue', JSON.stringify([{ event, at: Date.now() }]));
    const fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.useFakeTimers();
    const t = await import('./index');
    t.startTelemetry();
    t.trackWalkStarted();
    t.trackLoopsShown(3, 1200);
    t.trackOffLeadReport();
    await vi.advanceTimersByTimeAsync(60_000);
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(localStorage.getItem('offlead.telemetry.queue')).toBeNull();
  });

  it('counts normally when on, and switching off at once empties the queue', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.useFakeTimers();
    const t = await import('./index');
    t.trackWalkStarted();
    // The emitter (and zod) is a lazy chunk, so the event is queued a tick later.
    await vi.waitFor(() =>
      expect(localStorage.getItem('offlead.telemetry.queue') ?? '').toContain('walk_started'),
    );
    t.setUsageCounts(false);
    expect(localStorage.getItem('offlead.telemetry.queue')).toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('an event asked for just before switching off is never queued', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 202 })),
    );
    const t = await import('./index');
    t.trackWalkStarted();
    t.setUsageCounts(false); // the emitter's chunk has not arrived yet
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(localStorage.getItem('offlead.telemetry.queue')).toBeNull();
  });

  it('"Delete all data" forgets an event that was still on its way', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 202 })),
    );
    const t = await import('./index');
    t.trackWalkStarted();
    t.clearTelemetryQueue();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(localStorage.getItem('offlead.telemetry.queue')).toBeNull();
  });
});
