import { afterEach, describe, expect, it, vi } from 'vitest';
import { BasemapFailover, isBasemapOutage, PRIMARY_SOURCE_ID } from './basemap';
import { readRouteTokens, resolveTheme, watchTheme } from './tokens';

/** A failover with a hand-cranked timer. */
function failover(options: { online?: boolean; threshold?: number; timeoutMs?: number } = {}) {
  const onFail = vi.fn();
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const monitor = new BasemapFailover({
    onFail,
    errorThreshold: options.threshold,
    timeoutMs: options.timeoutMs,
    isOnline: () => options.online ?? true,
    setTimer: (fn, ms) => {
      timers.push({ fn, ms, live: true });
      return timers.length - 1;
    },
    clearTimer: (h) => {
      const t = timers[h as number];
      if (t) t.live = false;
    },
  });
  return {
    monitor,
    onFail,
    timers,
    fireTimer: () => timers.filter((t) => t.live).forEach((t) => t.fn()),
  };
}

const tileError = (status?: number) => ({
  sourceId: PRIMARY_SOURCE_ID,
  tile: {},
  error: { status, message: status ? `HTTP ${status}` : 'Failed to fetch' },
});
const sourceError = () => ({ sourceId: PRIMARY_SOURCE_ID, error: { message: 'Failed to fetch' } });

describe('isBasemapOutage', () => {
  it('counts network failures and server errors on the basemap source', () => {
    expect(isBasemapOutage(tileError())).toBe(true);
    expect(isBasemapOutage(tileError(0))).toBe(true);
    expect(isBasemapOutage(tileError(500))).toBe(true);
    expect(isBasemapOutage(tileError(503))).toBe(true);
    expect(isBasemapOutage(tileError(403))).toBe(true);
    expect(isBasemapOutage(tileError(429))).toBe(true);
  });

  it('ignores missing tiles and other sources', () => {
    expect(isBasemapOutage(tileError(404))).toBe(false);
    expect(isBasemapOutage(tileError(204))).toBe(false);
    expect(isBasemapOutage({ error: { message: 'glyphs' } })).toBe(false);
    expect(isBasemapOutage({ sourceId: 'offlead-route', error: { status: 500 } })).toBe(false);
  });
});

describe('BasemapFailover', () => {
  it('fails over once, after three network errors in a row', () => {
    const { monitor, onFail } = failover();
    monitor.start();
    monitor.recordError(tileError());
    monitor.recordError(tileError(500));
    expect(onFail).not.toHaveBeenCalled();
    monitor.recordError(tileError());
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(monitor.failed).toBe(true);
    monitor.recordError(tileError());
    monitor.recordError(tileError());
    expect(onFail).toHaveBeenCalledTimes(1);
  });

  it('is not fooled by a few errors between good tiles', () => {
    const { monitor, onFail } = failover();
    monitor.start();
    monitor.recordError(tileError());
    monitor.recordError(tileError());
    monitor.recordSuccess();
    monitor.recordError(tileError());
    monitor.recordError(tileError());
    expect(onFail).not.toHaveBeenCalled();
  });

  it('fails over at once when the source itself cannot load (its TileJSON)', () => {
    const { monitor, onFail } = failover();
    monitor.start();
    monitor.recordError(sourceError());
    expect(onFail).toHaveBeenCalledTimes(1);
  });

  it('does not count 404s as an outage', () => {
    const { monitor, onFail } = failover();
    for (let i = 0; i < 20; i++) monitor.recordError(tileError(404));
    expect(onFail).not.toHaveBeenCalled();
  });

  it('fails over if no tile arrives within the timeout', () => {
    const { monitor, onFail, timers, fireTimer } = failover({ timeoutMs: 10_000 });
    monitor.start();
    expect(timers[0]?.ms).toBe(10_000);
    fireTimer();
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(onFail.mock.calls[0]?.[0]).toMatch(/no tile within 10000 ms/);
  });

  it('cancels the timeout when a tile arrives', () => {
    const { monitor, onFail, fireTimer } = failover();
    monitor.start();
    monitor.recordSuccess();
    fireTimer();
    expect(onFail).not.toHaveBeenCalled();
  });

  it('does not fail over while offline (the fallback would be as unreachable)', () => {
    const { monitor, onFail, fireTimer } = failover({ online: false });
    monitor.start();
    monitor.recordError(sourceError());
    fireTimer();
    expect(onFail).not.toHaveBeenCalled();
    expect(monitor.failed).toBe(false);
  });

  it('does nothing after dispose', () => {
    const { monitor, onFail, fireTimer } = failover();
    monitor.start();
    monitor.dispose();
    monitor.recordError(sourceError());
    fireTimer();
    expect(onFail).not.toHaveBeenCalled();
  });
});

describe('theme and tokens', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('style');
  });

  const win = (dark: boolean) => ({
    matchMedia: () =>
      ({
        matches: dark,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }) as unknown as MediaQueryList,
  });

  it('resolves data-theme first, then the system setting', () => {
    expect(resolveTheme(document, win(true))).toBe('dark');
    expect(resolveTheme(document, win(false))).toBe('light');
    document.documentElement.setAttribute('data-theme', 'light');
    expect(resolveTheme(document, win(true))).toBe('light');
    document.documentElement.setAttribute('data-theme', 'dark');
    expect(resolveTheme(document, win(false))).toBe('dark');
  });

  it('tells a watcher when data-theme changes the resolved theme', async () => {
    const seen: string[] = [];
    const stop = watchTheme((t) => seen.push(t), document, win(false));
    document.documentElement.setAttribute('data-theme', 'dark');
    await new Promise((r) => setTimeout(r, 0));
    document.documentElement.setAttribute('data-theme', 'light');
    await new Promise((r) => setTimeout(r, 0));
    stop();
    expect(seen).toEqual(['dark', 'light']);
  });

  it('reads the route tokens from the CSS variables', () => {
    document.documentElement.style.setProperty('--ol-route', ' #123456 ');
    document.documentElement.style.setProperty('--ol-route-casing', '#ffffff');
    document.documentElement.style.setProperty('--ol-primary', '#14532d');
    expect(readRouteTokens()).toEqual({
      route: '#123456',
      routeCasing: '#ffffff',
      primary: '#14532d',
    });
  });

  it('says so when the tokens are not loaded', () => {
    expect(() => readRouteTokens()).toThrow(/--ol-route/);
  });
});
