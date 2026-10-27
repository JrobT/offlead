import { describe, expect, it, vi } from 'vitest';
import {
  allowedHosts,
  BasemapFailover,
  isBasemapOutage,
  isRequestAllowed,
  PRIMARY_SOURCE_ID,
  statusAfterTile,
} from './basemap';

/** A failover with a hand-cranked clock and timer. */
function setup(options: { online?: boolean } = {}) {
  const onFail = vi.fn();
  let now = 0;
  let online = options.online ?? true;
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const monitor = new BasemapFailover({
    onFail,
    isOnline: () => online,
    now: () => now,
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
    advance: (ms: number) => (now += ms),
    setOnline: (v: boolean) => (online = v),
    /** Timers that are still running. */
    running: () => timers.filter((t) => t.live),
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

describe('BasemapFailover: the no-tile timer', () => {
  it('does not run until the source starts loading', () => {
    const { monitor, running, onFail } = setup();
    expect(running()).toHaveLength(0);
    monitor.recordLoading();
    expect(running()).toHaveLength(1);
    expect(running()[0]?.ms).toBe(10_000);
    expect(onFail).not.toHaveBeenCalled();
  });

  it('starts only on the first dataloading event', () => {
    const { monitor, running } = setup();
    monitor.recordLoading();
    monitor.recordLoading();
    monitor.recordLoading();
    expect(running()).toHaveLength(1);
  });

  it('fails over if no tile arrives in 10 s', () => {
    const { monitor, onFail, fireTimer } = setup();
    monitor.recordLoading();
    fireTimer();
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(onFail.mock.calls[0]?.[0]).toMatch(/no tile within 10000 ms/);
  });

  it('is cancelled by a tile', () => {
    const { monitor, onFail, running, fireTimer } = setup();
    monitor.recordLoading();
    monitor.recordSuccess();
    expect(running()).toHaveLength(0);
    fireTimer();
    expect(onFail).not.toHaveBeenCalled();
  });

  it('is paused while the page is hidden and restarted, in full, when it is shown', () => {
    const { monitor, onFail, running, fireTimer } = setup();
    monitor.recordLoading();
    monitor.pause();
    expect(running()).toHaveLength(0);
    fireTimer(); // nothing is running, so nothing can trip while hidden
    expect(onFail).not.toHaveBeenCalled();
    monitor.resume();
    expect(running()).toHaveLength(1);
    expect(running()[0]?.ms).toBe(10_000);
  });

  it('does not start from a resume before the source loads, or after a tile', () => {
    const early = setup();
    early.monitor.resume();
    expect(early.running()).toHaveLength(0);

    const late = setup();
    late.monitor.recordLoading();
    late.monitor.recordSuccess();
    late.monitor.resume();
    expect(late.running()).toHaveLength(0);
  });

  it('restarts when the device comes back online, after it fired while offline', () => {
    const { monitor, onFail, setOnline, running, fireTimer } = setup({ online: false });
    monitor.recordLoading();
    fireTimer(); // offline: ignored, and the clock is stopped
    expect(onFail).not.toHaveBeenCalled();
    expect(running()).toHaveLength(0);
    setOnline(true);
    monitor.resume(); // the `online` event
    expect(running()).toHaveLength(1);
    fireTimer();
    expect(onFail).toHaveBeenCalledTimes(1);
  });
});

describe('BasemapFailover: tile errors', () => {
  it('needs three errors in a row that span at least 3 s', () => {
    const { monitor, onFail, advance } = setup();
    monitor.recordError(tileError());
    advance(1000);
    monitor.recordError(tileError(500));
    advance(1000);
    monitor.recordError(tileError());
    // Three in a row, but only 2 s apart: not yet.
    expect(onFail).not.toHaveBeenCalled();
    advance(1500);
    monitor.recordError(tileError());
    expect(onFail).toHaveBeenCalledTimes(1);
  });

  it('is not tripped by one burst', () => {
    const { monitor, onFail } = setup();
    for (let i = 0; i < 12; i++) monitor.recordError(tileError()); // all at the same instant
    expect(onFail).not.toHaveBeenCalled();
  });

  it('is not fooled by errors between good tiles', () => {
    const { monitor, onFail, advance } = setup();
    monitor.recordError(tileError());
    advance(2000);
    monitor.recordError(tileError());
    monitor.recordSuccess();
    advance(2000);
    monitor.recordError(tileError());
    advance(2000);
    monitor.recordError(tileError());
    expect(onFail).not.toHaveBeenCalled();
  });

  it('fails at once when the source itself cannot load (its TileJSON)', () => {
    const { monitor, onFail } = setup();
    monitor.recordError(sourceError());
    expect(onFail).toHaveBeenCalledTimes(1);
  });

  it('does not count 404s', () => {
    const { monitor, onFail, advance } = setup();
    for (let i = 0; i < 20; i++) {
      advance(1000);
      monitor.recordError(tileError(404));
    }
    expect(onFail).not.toHaveBeenCalled();
  });

  it('fails only once', () => {
    const { monitor, onFail } = setup();
    monitor.recordError(sourceError());
    monitor.recordError(sourceError());
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(monitor.failed).toBe(true);
  });

  it('does not fail while offline', () => {
    const { monitor, onFail } = setup({ online: false });
    monitor.recordError(sourceError());
    expect(onFail).not.toHaveBeenCalled();
    expect(monitor.failed).toBe(false);
  });
});

describe('recovering from "failed"', () => {
  it('maps a tile arriving to primary, and leaves other states alone', () => {
    expect(statusAfterTile('loading')).toBe('primary');
    expect(statusAfterTile('failed')).toBe('primary');
    expect(statusAfterTile('primary')).toBe('primary');
    expect(statusAfterTile('fallback')).toBe('fallback');
  });

  it('can fail, reset, and fail again on the next outage', () => {
    const { monitor, onFail } = setup();
    monitor.recordError(sourceError());
    expect(monitor.failed).toBe(true);
    monitor.reset();
    expect(monitor.failed).toBe(false);
    monitor.recordError(sourceError());
    expect(onFail).toHaveBeenCalledTimes(2);
  });

  it('after a reset, the no-tile timer does not come back', () => {
    const { monitor, running } = setup();
    monitor.recordLoading();
    monitor.recordError(sourceError());
    monitor.reset();
    monitor.resume();
    expect(running()).toHaveLength(0);
  });

  it('does nothing after dispose', () => {
    const { monitor, onFail, fireTimer } = setup();
    monitor.recordLoading();
    monitor.dispose();
    monitor.recordError(sourceError());
    fireTimer();
    expect(onFail).not.toHaveBeenCalled();
  });
});

describe('the host allowlist', () => {
  const hosts = allowedHosts({ pmtilesUrl: 'https://maps.example.org/london.pmtiles' });

  it('allows OpenFreeMap and the fallback host', () => {
    expect(isRequestAllowed('https://tiles.openfreemap.org/planet', hosts)).toBe(true);
    expect(
      isRequestAllowed('https://tiles.openfreemap.org/fonts/Noto%20Sans/0-255.pbf', hosts),
    ).toBe(true);
    expect(
      isRequestAllowed('pmtiles://https://maps.example.org/london.pmtiles/14/1/2', hosts),
    ).toBe(true);
    expect(isRequestAllowed('https://maps.example.org/london.pmtiles', hosts)).toBe(true);
  });

  it('allows same-origin, blob and data URLs', () => {
    expect(isRequestAllowed('/assets/sprite.png', hosts)).toBe(true);
    expect(isRequestAllowed(`${window.location.origin}/x`, hosts)).toBe(true);
    expect(isRequestAllowed('blob:http://localhost/abc', hosts)).toBe(true);
    expect(isRequestAllowed('data:,', hosts)).toBe(true);
  });

  it('blocks everything else', () => {
    expect(isRequestAllowed('https://evil.example.com/tiles/1/2/3.pbf', hosts)).toBe(false);
    expect(isRequestAllowed('pmtiles://https://evil.example.com/x.pmtiles/1/2/3', hosts)).toBe(
      false,
    );
    expect(isRequestAllowed('https://tiles.openfreemap.org.evil.example.com/planet', hosts)).toBe(
      false,
    );
  });

  it('takes a style URL fallback and extra hosts', () => {
    const more = allowedHosts({ styleUrl: 'https://styles.example.net/{theme}.json' }, [
      'cdn.example.io',
    ]);
    expect(isRequestAllowed('https://styles.example.net/dark.json', more)).toBe(true);
    expect(isRequestAllowed('https://cdn.example.io/glyphs/1.pbf', more)).toBe(true);
    expect(isRequestAllowed('https://maps.example.org/london.pmtiles', more)).toBe(false);
  });
});
