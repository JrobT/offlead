// A synthetic walk where the loop starts 250 m from where the walker stands (decision 67): out to
// the loop, round it, and back. The real recorder runs it (fake location stream, fake clock); the
// screen shows what `shownOffRoute` lets through.
import {
  decodePolyline,
  distanceMeters,
  type LatLng,
  type Line,
  type Loop,
  type Position,
  type TrackPoint,
} from '@offlead/core';
import { syntheticWalk } from '../../../../../packages/core/src/syntheticWalk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OffleadDB } from '../../lib/db/schema';
import { finishWalk } from '../summary/finishWalk';
import { LONDON_START, makeLoops } from '../loops/fixtures';
import { WalkRecorder, type RecorderGeo, type RecorderView } from './WalkRecorder';
import { shownOffRoute } from './offRouteShown';

// A London 40-minute loop from the fixtures (never anyone's real route).
const fixtureLoop: Loop = makeLoops({
  goal: { kind: 'time', minutes: 40 },
  start: LONDON_START,
  startSource: 'gps',
})[0]!;
const line: Line = decodePolyline(fixtureLoop.geometry);
const first = line[0]!;

const M_LAT = 111_320;
const mLng = (lat: number) => 111_320 * Math.cos((lat * Math.PI) / 180);
/** `p` moved `metres` along the unit direction (dx east, dy north). */
const move = (p: Position, dx: number, dy: number, metres: number): Position => [
  p[0] + (dx * metres) / mLng(p[1]),
  p[1] + (dy * metres) / M_LAT,
];

// Home is 250 m from the loop's start, straight out from the loop's middle.
const cx = line.reduce((s, p) => s + p[0], 0) / line.length;
const cy = line.reduce((s, p) => s + p[1], 0) / line.length;
const ox = (first[0] - cx) * mLng(first[1]);
const oy = (first[1] - cy) * M_LAT;
const norm = Math.hypot(ox, oy);
const homePos = move(first, ox / norm, oy / norm, 250);
const home: LatLng = { lng: homePos[0], lat: homePos[1] };
const loop: Loop = { ...fixtureLoop, start: home };

const T0 = Date.UTC(2026, 9, 29, 7, 0, 0);

let n = 0;
let db: OffleadDB;
const live: WalkRecorder[] = [];
beforeEach(() => {
  db = new OffleadDB(`off-route-shown-${n++}`);
});
afterEach(async () => {
  for (const recorder of live.splice(0)) {
    recorder.dispose();
    await recorder.settled();
  }
  db.close();
});

/** A recorder on a fake location stream; `feed` plays fixes and records each view. */
async function rig() {
  let onPoint: (fix: TrackPoint) => void = () => {};
  const clock = { now: T0 };
  const geo: RecorderGeo = {
    requestPermission: async () => 'granted',
    permission: async () => 'granted',
    watch: (async (_options: unknown, point: (fix: TrackPoint) => void) => {
      onPoint = point;
      return async () => {};
    }) as unknown as RecorderGeo['watch'],
    journal: { list: async () => [], read: async () => [], clear: async () => {} },
    updateNotification: async () => {},
    recordingStatus: async () => ({ recording: false }),
    locationEnabled: async () => true,
  };
  const recorder = new WalkRecorder(
    { loop, line, start: home },
    {
      db,
      geo,
      now: () => clock.now,
      prefetch: async () => {},
      finish: (id, endedAt) => finishWalk(id, endedAt, db),
      saveEveryMs: 60_000,
    },
  );
  live.push(recorder);
  await recorder.start();
  return {
    recorder,
    /** Plays the fixes; returns the view after each. */
    feed(fixes: readonly TrackPoint[]): RecorderView[] {
      const views: RecorderView[] = [];
      for (const fix of fixes) {
        clock.now = Math.max(clock.now, fix.t);
        onPoint(fix);
        views.push(recorder.getSnapshot());
      }
      return views;
    },
  };
}

/** Fixes from `path`, at a walking pace, with the synthetic walk's noise, spikes and jumps. */
const walkAlong = (path: Line, startT = T0 + 1_000) =>
  syntheticWalk(path, { speedMps: 1.4, seed: 11, startT }).fixes;

const warned = (view: RecorderView) => {
  const shown = shownOffRoute(view);
  return (
    shown.offerWayHome ||
    shown.update?.status === 'off' ||
    shown.update?.status === 'farOff' ||
    shown.update?.event != null
  );
};

describe('a loop that starts 250 m away', () => {
  it('has the walk set up as described', () => {
    expect(distanceMeters(homePos, first)).toBeCloseTo(250, -1);
  });

  it('says nothing walking out to the loop, round it, or back home, and ends at home', async () => {
    const r = await rig();
    const fixes = walkAlong([homePos, ...line, homePos]);
    const views = r.feed(fixes);

    // Out: 250 m to the loop's start, before joining: progress is still locating, nothing said.
    const outT = fixes.findIndex((f) => distanceMeters([f.lng, f.lat], first) < 30);
    expect(outT).toBeGreaterThan(100);
    const out = views.slice(0, outT - 30);
    expect(out.every((v) => v.progress?.phase === 'locating')).toBe(true);
    expect(out.filter(warned)).toEqual([]);

    // Round the loop and back: never warned.
    expect(views.filter(warned).map((v) => v.offRoute?.distanceM)).toEqual([]);

    // The way back really is off the loop (the raw detector does go off route there) ...
    const backFrom = views.findIndex((v) => shownOffRoute(v).homeward);
    expect(backFrom).toBeGreaterThan(outT);
    const raw = views.slice(backFrom).filter((v) => v.offRoute?.status === 'off');
    expect(raw.length).toBeGreaterThan(0);
    // ... and once homeward, it stays so until the walk auto-ends at home.
    const end = views.findIndex((v) => v.autoEnd);
    expect(end).toBeGreaterThan(backFrom);
    expect(views.slice(backFrom, end + 1).every((v) => shownOffRoute(v).homeward)).toBe(true);
    const at = fixes[end]!;
    expect(distanceMeters([at.lng, at.lat], homePos)).toBeLessThanOrEqual(35);
  });

  it('still warns when the walker leaves the loop half way round', async () => {
    const r = await rig();
    // Out and half way round, then straight out from the loop for 3 minutes.
    const half = line.slice(0, Math.round(line.length / 2));
    const turn = half.at(-1)!;
    const dx = (turn[0] - cx) * mLng(turn[1]);
    const dy = (turn[1] - cy) * M_LAT;
    const len = Math.hypot(dx, dy);
    const away = move(turn, dx / len, dy / len, 250);
    const views = r.feed(walkAlong([homePos, ...half, away]));
    const last = views.at(-1)!;
    expect(shownOffRoute(last).homeward).toBe(false);
    expect(views.some((v) => shownOffRoute(v).update?.event === 'nudge')).toBe(true);
    expect(views.some((v) => shownOffRoute(v).offerWayHome)).toBe(true);
  });

  it('shows what the detector says while a way home is followed, even after the loop', () => {
    const view = {
      offRoute: {
        status: 'off',
        event: 'nudge',
        distanceM: 60,
        offForSec: 12,
        nearest: undefined,
        bearingDeg: 90,
        used: true,
      },
      offerWayHome: false,
      progress: {
        phase: 'tracking',
        reversed: false,
        alongM: 3000,
        share: 1,
        loopLengthM: 3000,
        remainingM: 0,
        distanceFromLoopM: 60,
        onLoop: undefined,
        nearStart: false,
        autoEnd: false,
      },
      wayHomeLine: [first, homePos],
    } satisfies Parameters<typeof shownOffRoute>[0];
    expect(shownOffRoute(view).update?.event).toBe('nudge');
    expect(shownOffRoute({ ...view, wayHomeLine: null })).toEqual({
      update: null,
      offerWayHome: false,
      homeward: true,
    });
  });
});
