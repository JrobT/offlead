import { describe, expect, it } from 'vitest';
import type { Line } from './geo';
import { OffRouteDetector, type OffRouteEvent, type OffRouteUpdate } from './offRoute';
import { at } from './syntheticWalk';

const T0 = Date.UTC(2026, 9, 27, 7, 0, 0);
// A 1 km × 500 m rectangle starting at the origin.
const loop: Line = [at(0, 0), at(1000, 0), at(1000, 500), at(0, 500), at(0, 0)];

/** Feeds one fix per second at (x, y(t)) and collects the events. */
function feed(
  d: OffRouteDetector,
  fromSec: number,
  toSec: number,
  y: (sec: number) => number,
  x: (sec: number) => number = (s) => 100 + s,
): { events: [number, OffRouteEvent][]; last: OffRouteUpdate } {
  const events: [number, OffRouteEvent][] = [];
  let last!: OffRouteUpdate;
  for (let s = fromSec; s <= toSec; s++) {
    const [lng, lat] = at(x(s), y(s));
    last = d.update({ lat, lng, t: T0 + s * 1000, accuracy: 5 });
    if (last.event) events.push([s, last.event]);
  }
  return { events, last };
}

describe('OffRouteDetector', () => {
  it('stays quiet on route, including a few metres of GPS wobble', () => {
    const d = new OffRouteDetector(loop);
    const { events, last } = feed(d, 0, 300, (s) => 15 * Math.sin(s / 7));
    expect(events).toEqual([]);
    expect(last.status).toBe('on');
  });

  it('ignores a brief wobble beyond 40 m', () => {
    const d = new OffRouteDetector(loop);
    // 45 m off for 6 s, then back.
    const { events, last } = feed(d, 0, 60, (s) => (s >= 20 && s < 26 ? -45 : 0));
    expect(events).toEqual([]);
    expect(last.status).toBe('on');
  });

  it('nudges once after 10 s more than 40 m off, then offers a way home after 60 s', () => {
    const d = new OffRouteDetector(loop);
    // Walk off south from 20 s: beyond 40 m from 25 s on, for good.
    const { events, last } = feed(d, 0, 120, (s) => (s < 20 ? 0 : -Math.min(80, (s - 20) * 8.5)));
    expect(events).toEqual([
      [35, 'nudge'],
      [85, 'offerWayHome'],
    ]);
    expect(last.status).toBe('farOff');
    expect(last.offForSec).toBe(95);
    // The arrow points back north to the loop.
    expect(last.bearingDeg).toBeDefined();
    expect(Math.min(last.bearingDeg!, 360 - last.bearingDeg!)).toBeLessThan(1);
  });

  it('ends the episode only after 3 s back within 30 m (hysteresis)', () => {
    const d = new OffRouteDetector(loop);
    feed(d, 0, 30, (s) => (s < 5 ? 0 : -50)); // nudged at 15 s
    expect(d.state).toBe('off');
    // 35 m off: between the thresholds, still off.
    let r = feed(d, 31, 40, () => -35);
    expect(r.events).toEqual([]);
    expect(d.state).toBe('off');
    // Back on the path.
    r = feed(d, 41, 50, () => 0);
    expect(r.events).toEqual([[44, 'backOnRoute']]);
    expect(r.last.status).toBe('on');
    expect(r.last.offForSec).toBe(0);
  });

  it('catches up at once after a gap in fixes (no timers)', () => {
    const d = new OffRouteDetector(loop);
    feed(d, 0, 10, (s) => (s < 5 ? 0 : -60)); // drifting from 5 s
    // The screen was off; the next fix arrives 70 s later.
    const [lng, lat] = at(200, -60);
    const r = d.update({ lat, lng, t: T0 + 80_000, accuracy: 5 });
    expect(r.event).toBe('offerWayHome');
    expect(r.status).toBe('farOff');
  });

  it('counts being near another part of the loop as on route', () => {
    const d = new OffRouteDetector(loop);
    // Cut across the middle of the loop's short side: within 40 m of the
    // far edge the whole time.
    const { events } = feed(
      d,
      0,
      100,
      () => 480,
      (s) => 200 + s * 5,
    );
    expect(events).toEqual([]);
  });

  it('ignores stale, out-of-order and inaccurate fixes', () => {
    const d = new OffRouteDetector(loop);
    const [lng, lat] = at(100, -100);
    expect(d.update({ lat, lng, t: T0, accuracy: 50 }).used).toBe(false);
    expect(d.update({ lat, lng, t: T0 + 1000, accuracy: 5 }).used).toBe(true);
    expect(d.update({ lat, lng, t: T0 + 1000, accuracy: 5 }).used).toBe(false);
    expect(d.update({ lat, lng, t: T0 + 500, accuracy: 5 }).used).toBe(false);
    expect(d.update({ lat: Number.NaN, lng, t: T0 + 2000 }).used).toBe(false);
    expect(d.state).toBe('drifting');
  });

  it('accepts [lng, lat] positions too', () => {
    const d = new OffRouteDetector(loop);
    const r = d.update({ position: at(100, -50), t: T0 });
    expect(r.distanceM).toBeCloseTo(50, 0);
    expect(r.status).toBe('drifting');
  });

  it('setRoute swaps to the way-home line and resets', () => {
    const d = new OffRouteDetector(loop);
    feed(d, 0, 80, (s) => (s < 5 ? 0 : -200));
    expect(d.state).toBe('farOff');
    // Way home: straight back north from where the walker is.
    d.setRoute([at(185, -200), at(185, 0), at(0, 0)]);
    expect(d.state).toBe('on');
    const { events } = feed(
      d,
      81,
      140,
      (s) => -200 + (s - 81) * 1.5,
      () => 185,
    );
    expect(events).toEqual([]);
  });

  it('a burst of 300 queued fixes surfaces at most one event, for the final state', () => {
    // Five minutes queued while the WebView was frozen: 50 m off for 20 s,
    // on the path for 20 s, repeatedly; all delivered at once at the end.
    const line: Line = [at(0, 0), at(2000, 0)];
    const now = T0 + 300_000;
    const run = (offAtEnd: boolean) => {
      const d = new OffRouteDetector(line);
      const events: OffRouteEvent[] = [];
      for (let s = 0; s < 300; s++) {
        const off = s >= 280 ? offAtEnd : Math.floor(s / 20) % 2 === 1;
        const u = d.update(
          { position: at(s * 1.4, off ? 50 : 0), t: T0 + s * 1000, accuracy: 5 },
          now,
        );
        if (u.event) events.push(u.event);
      }
      return { events, status: d.state };
    };
    // Ends on the path: the walker was never told anything, so nothing to say.
    expect(run(false).events).toEqual([]);
    // Ends 20 s off: one nudge, from the last fresh fixes only.
    const off = run(true);
    expect(off.events).toEqual(['nudge']);
    expect(off.status).toBe('off');
  });

  it('after a burst, offers the way home once if it was never shown live', () => {
    const d = new OffRouteDetector(loop);
    const now = T0 + 200_000;
    const events: OffRouteEvent[] = [];
    for (let s = 0; s <= 200; s++) {
      const [lng, lat] = at(100 + s, s < 20 ? 0 : -100);
      const u = d.update({ lat, lng, t: T0 + s * 1000, accuracy: 5 }, now);
      if (u.event) events.push(u.event);
    }
    expect(events).toEqual(['offerWayHome']);
    // Live fixes after that don't repeat it.
    const [lng, lat] = at(400, -100);
    expect(d.update({ lat, lng, t: T0 + 201_000, accuracy: 5 }, T0 + 201_000).event).toBeNull();
  });

  it('a stale backlog that ends back on route says backOnRoute once if the walker was nudged', () => {
    const d = new OffRouteDetector(loop);
    feed(d, 0, 30, (s) => (s < 5 ? 0 : -50)); // nudged live at 15 s
    const now = T0 + 120_000;
    const events: OffRouteEvent[] = [];
    for (let s = 31; s <= 120; s++) {
      const [lng, lat] = at(100 + s, s < 60 ? -50 : 0);
      const u = d.update({ lat, lng, t: T0 + s * 1000, accuracy: 5 }, now);
      if (u.event) events.push(u.event);
    }
    expect(events).toEqual(['backOnRoute']);
  });

  it('respects custom thresholds', () => {
    const d = new OffRouteDetector(loop, {
      offDistanceM: 20,
      nudgeAfterSec: 5,
      wayHomeAfterSec: 20,
    });
    const { events } = feed(d, 0, 40, (s) => (s < 5 ? 0 : -25));
    expect(events).toEqual([
      [10, 'nudge'],
      [25, 'offerWayHome'],
    ]);
  });
});
