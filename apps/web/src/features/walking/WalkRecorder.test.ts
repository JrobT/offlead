import {
  decodePolyline,
  lineLengthMeters,
  type Line,
  type Loop,
  type TrackPoint,
  type Walk,
} from '@offlead/core';
import { syntheticWalk } from '../../../../../packages/core/src/syntheticWalk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const telemetry = vi.hoisted(() => ({ walkStarted: vi.fn() }));
vi.mock('../../lib/telemetry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/telemetry')>()),
  trackWalkStarted: telemetry.walkStarted,
}));
import { meterDb } from '../../lib/db/dbMeter';
import { OffleadDB } from '../../lib/db/schema';
import { readWalk } from '../../lib/db/walks';
import { GeoError } from '../../lib/platform/geoError';
import type { GeoPermission } from '../../lib/platform/types';
import { finishWalk } from '../summary/finishWalk';
import { LONDON_START, makeLoops } from '../loops/fixtures';
import { elapsedMs, mergeFixes } from './draft';
import { saveCadenceMs, WalkRecorder, type RecorderDeps, type RecorderGeo } from './WalkRecorder';

// A London 40-minute loop from the fixtures (never anyone's real route).
const loop: Loop = makeLoops({
  goal: { kind: 'time', minutes: 40 },
  start: LONDON_START,
  startSource: 'gps',
})[0]!;
const line: Line = decodePolyline(loop.geometry);
const LOOP_M = lineLengthMeters(line);
/** Walks the whole loop in exactly 40 minutes. */
const SPEED = LOOP_M / (40 * 60);

let n = 0;
let db: OffleadDB;
beforeEach(() => {
  db = new OffleadDB(`recorder-${n++}`);
});
/** Recorders made by `rig`, disposed after each test so their page listeners go too. */
const live: WalkRecorder[] = [];
afterEach(async () => {
  for (const recorder of live.splice(0)) {
    recorder.dispose();
    await recorder.settled();
  }
  db.close();
  vi.restoreAllMocks();
  telemetry.walkStarted.mockClear();
});

interface Rig {
  geo: RecorderGeo;
  recorder: WalkRecorder;
  emit: (fix: TrackPoint) => void;
  /** Feeds fixes one by one, advancing the clock to each fix's time. */
  feed: (fixes: readonly TrackPoint[], lockstep?: boolean) => Promise<void>;
  clock: { now: number };
  journal: Map<string, TrackPoint[]>;
  watch: ReturnType<typeof vi.fn>;
  /** The last fix time in each draft write: how far the saved track reached. */
  saves: number[];
  stopped: () => boolean;
  /** What the native recorder says it is doing (Android); not recording by default. */
  native: { recording: boolean; walkId?: string };
  /** The phone's Location switch. */
  location: { on: boolean };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function rig(
  options: {
    permission?: GeoPermission;
    watchError?: Error;
    startAt?: number;
    withLoop?: boolean;
    /** Replaces the watcher's stop (it resolves at once by default). */
    stop?: () => Promise<void>;
    /** The page's clock minus the fix's (N7): a phone with automatic time off. */
    skewMs?: number;
  } = {},
): Rig {
  const skew = options.skewMs ?? 0;
  const clock = { now: (options.startAt ?? Date.UTC(2026, 9, 27, 7, 0, 0)) + skew };
  const journal = new Map<string, TrackPoint[]>();
  let onPoint: (fix: TrackPoint) => void = () => {};
  let stopped = false;
  const saves: number[] = [];
  const native: Rig['native'] = { recording: false };
  const location: Rig['location'] = { on: true };
  // Saves append chunks (S10). A second rig on the same database (a relaunch) must not wrap
  // the first one's spy.
  if (!vi.isMockFunction(db.walkChunks.add)) {
    const realAdd = db.walkChunks.add.bind(db.walkChunks);
    vi.spyOn(db.walkChunks, 'add').mockImplementation(((chunk: { fixes: TrackPoint[] }) => {
      if (chunk.fixes.length) saves.push(chunk.fixes.at(-1)!.t);
      return realAdd(chunk as never);
    }) as typeof db.walkChunks.add);
  }
  const watch = vi.fn(async (_options: unknown, point: (fix: TrackPoint) => void) => {
    if (options.watchError) throw options.watchError;
    onPoint = point;
    return async () => {
      if (options.stop) await options.stop();
      stopped = true;
    };
  });
  const geo: RecorderGeo = {
    requestPermission: async () => options.permission ?? 'granted',
    permission: async () => options.permission ?? 'granted',
    watch: watch as unknown as RecorderGeo['watch'],
    journal: {
      list: async () => [...journal.keys()],
      read: async (id, afterT) =>
        (journal.get(id) ?? []).filter((p) => afterT === undefined || p.t > afterT),
      clear: async (id) => {
        journal.delete(id);
      },
    },
    updateNotification: async () => {},
    recordingStatus: async () => ({ ...native }),
    locationEnabled: async () => location.on,
  };
  const deps: RecorderDeps = {
    db,
    geo,
    now: () => clock.now,
    prefetch: async () => {},
    finish: (id, endedAt, offset) => finishWalk(id, endedAt, db, offset),
    saveEveryMs: 5_000,
  };
  const r_settled = () => recorder.settled();
  const recorder = new WalkRecorder(
    options.withLoop === false
      ? { loop: null, line: null, start: null }
      : { loop, line, start: LONDON_START },
    deps,
  );
  live.push(recorder);
  const emit = (fix: TrackPoint) => {
    clock.now = Math.max(clock.now, fix.t + skew);
    onPoint(fix);
  };
  return {
    geo,
    recorder,
    emit,
    clock,
    journal,
    watch,
    saves,
    native,
    location,
    stopped: () => stopped,
    feed: async (fixes, lockstep = false) => {
      let i = 0;
      for (const fix of fixes) {
        emit(fix);
        // Lockstep lets each save finish before the next fix, as a real phone's 1 s gap does.
        if (lockstep) await r_settled();
        else if (++i % 200 === 0) await tick();
      }
      await tick();
    },
  };
}

function walkOf(speed = SPEED, options = {}) {
  return syntheticWalk(line, { speedMps: speed, ...options });
}

describe('starting', () => {
  it('writes the draft before it starts watching', async () => {
    const r = rig();
    let draftSeen: Walk | undefined;
    r.watch.mockImplementationOnce(async () => {
      draftSeen = await db.walks.toCollection().first();
      return async () => {};
    });
    await r.recorder.start();
    expect(draftSeen).toMatchObject({ recording: true, endedAt: 0, loopId: loop.id });
    expect(r.watch).toHaveBeenCalledWith(
      expect.objectContaining({ background: true, walkId: draftSeen?.id }),
      expect.any(Function),
      expect.any(Function),
    );
    expect(r.recorder.getSnapshot().status).toBe('recording');
  });

  it('does not watch, or save a draft, when location is refused', async () => {
    const r = rig({ permission: 'denied' });
    await r.recorder.start();
    expect(r.recorder.getSnapshot()).toMatchObject({ status: 'idle', failure: 'denied' });
    expect(r.watch).not.toHaveBeenCalled();
    expect(await db.walks.count()).toBe(0);
  });

  it('removes the draft when the watcher cannot start', async () => {
    const r = rig({ watchError: new GeoError('unavailable', 'No geolocation.') });
    await r.recorder.start();
    expect(r.recorder.getSnapshot()).toMatchObject({ status: 'idle', failure: 'unavailable' });
    expect(await db.walks.count()).toBe(0);
  });

  // Release test, 29 Oct: Location switched off showed "We couldn't start recording".
  it('says Location is off, and writes no draft, when the phone’s Location switch is off', async () => {
    const r = rig();
    r.location.on = false;
    await r.recorder.start();
    expect(r.recorder.getSnapshot()).toMatchObject({ status: 'idle', failure: 'off' });
    expect(r.watch).not.toHaveBeenCalled();
    expect(await db.walks.count()).toBe(0);
    expect(telemetry.walkStarted).not.toHaveBeenCalled();
  });

  it('says Location is off when the Android recorder refuses to start for it', async () => {
    const r = rig({ watchError: new GeoError('off', 'Location is switched off.') });
    await r.recorder.start();
    expect(r.recorder.getSnapshot()).toMatchObject({ status: 'idle', failure: 'off' });
    expect(await db.walks.count()).toBe(0);
  });

  it('says Location is off when a start fails just as the switch goes off', async () => {
    const r = rig();
    r.watch.mockImplementationOnce(async () => {
      r.location.on = false;
      throw new GeoError('failed', 'START_FAILED');
    });
    await r.recorder.start();
    expect(r.recorder.getSnapshot()).toMatchObject({ status: 'idle', failure: 'off' });
  });

  it('starts on Try again once Location is back on', async () => {
    const r = rig();
    r.location.on = false;
    await r.recorder.start();
    expect(r.recorder.getSnapshot().failure).toBe('off');
    await r.recorder.retry();
    expect(r.recorder.getSnapshot().failure).toBe('off');
    r.location.on = true;
    await r.recorder.retry();
    expect(r.recorder.getSnapshot()).toMatchObject({ status: 'recording', failure: null });
    expect(telemetry.walkStarted).toHaveBeenCalledOnce();
  });

  it('counts walk_started only once the watcher is running', async () => {
    const failing = rig({ watchError: new GeoError('unavailable', 'No geolocation.') });
    await failing.recorder.start();
    expect(telemetry.walkStarted).not.toHaveBeenCalled();
    await rig().recorder.start();
    expect(telemetry.walkStarted).toHaveBeenCalledOnce();
  });

  it('leaving during the location prompt writes no draft and starts nothing (S2)', async () => {
    const r = rig();
    let answer: (p: GeoPermission) => void = () => {};
    r.geo.permission = async () => 'prompt';
    r.geo.requestPermission = () => new Promise((resolve) => (answer = resolve));
    const starting = r.recorder.start();
    await tick();
    r.recorder.dispose();
    answer('granted');
    await starting;
    await r.recorder.settled();
    expect(r.watch).not.toHaveBeenCalled();
    expect(await db.walks.count()).toBe(0);
    expect(telemetry.walkStarted).not.toHaveBeenCalled();
  });

  it('leaving while the watcher starts stops it and removes the empty draft', async () => {
    const r = rig();
    let release: () => void = () => {};
    r.watch.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return async () => {};
    });
    const starting = r.recorder.start();
    await vi.waitFor(() => expect(r.watch).toHaveBeenCalled());
    r.recorder.dispose();
    release();
    await starting;
    await r.recorder.settled();
    expect(await db.walks.count()).toBe(0);
    expect(telemetry.walkStarted).not.toHaveBeenCalled();
  });

  it('can be started again after a refusal', async () => {
    let permission: GeoPermission = 'denied';
    const r = rig();
    r.geo.requestPermission = async () => permission;
    r.geo.permission = async () => permission;
    await r.recorder.start();
    expect(r.recorder.getSnapshot().failure).toBe('denied');
    permission = 'granted';
    await r.recorder.retry();
    expect(r.recorder.getSnapshot()).toMatchObject({ status: 'recording', failure: null });
  });
});

describe('a simulated 40-minute walk (acceptance)', () => {
  it('records the distance within 2% and saves raw fixes at least every 10 s', async () => {
    const r = rig();
    await r.recorder.start();
    const walk = walkOf();
    expect(walk.durationSec).toBeGreaterThan(38 * 60);
    expect(walk.durationSec).toBeLessThan(43 * 60);
    await r.feed(walk.fixes, true);

    const view = r.recorder.getSnapshot();
    const truth = walk.walkedM.at(-1)!;
    expect(Math.abs(view.distanceM - truth) / truth).toBeLessThan(0.02);
    expect(view.fixCount).toBe(walk.fixes.length);
    expect(view.progress?.share).toBeGreaterThan(0.95);
    // The loop is walked end to end and the walker is back at the start.
    expect(view.autoEnd).toBe(true);

    // Raw fixes in Dexie, never the filter's kept points.
    await r.recorder.save();
    const stored = (await readWalk(db, view.walkId!))!;
    expect(stored.track.length).toBe(walk.fixes.length);
    expect(stored.track[10]).toEqual(walk.fixes[10]);
    expect(stored.recording).toBe(true);

    // The saved track never trails the walk by more than 10 s (the recorder saves every 5 s).
    const gaps = r.saves.slice(1).map((t, i) => t - r.saves[i]!);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(10_000);
  }, 60_000);

  it('goes round the other way and still measures the walk', async () => {
    const r = rig();
    await r.recorder.start();
    const walk = syntheticWalk([...line].reverse(), { speedMps: SPEED });
    await r.feed(walk.fixes);
    const view = r.recorder.getSnapshot();
    expect(view.progress?.reversed).toBe(true);
    expect(view.progress?.share).toBeGreaterThan(0.9);
    expect(Math.abs(view.distanceM - walk.walkedM.at(-1)!) / walk.walkedM.at(-1)!).toBeLessThan(
      0.02,
    );
  }, 60_000);
});

describe('reloading mid-walk', () => {
  it('loses at most 10 s of track and resumes where it left off', async () => {
    const r = rig();
    await r.recorder.start();
    const walk = walkOf();
    const cut = Math.floor(walk.fixes.length * 0.4);
    await r.feed(walk.fixes.slice(0, cut));
    await r.recorder.settled();
    const lastT = walk.fixes[cut - 1]!.t;

    // The page goes away: nothing more is saved.
    const stored = (await readWalk(db, r.recorder.getSnapshot().walkId!))!;
    const savedLastT = stored.track.at(-1)!.t;
    expect(lastT - savedLastT).toBeLessThanOrEqual(10_000);
    const before = r.recorder.getSnapshot();

    // Reload 3 s after the last save, 20 s after the last fix.
    const r2 = rig({ startAt: lastT + 20_000 });
    await r2.recorder.resume(stored);
    const after = r2.recorder.getSnapshot();
    expect(after.status).toBe('recording');
    expect(after.fixCount).toBe(stored.track.length);
    expect(Math.abs(after.distanceM - before.distanceM)).toBeLessThan(before.distanceM * 0.05 + 15);
    expect(after.progress?.share).toBeGreaterThan(0.3);
    // The gap while the app was away is a pause, not walking time.
    expect(after.pauses.length).toBe(1);
    expect(after.pauses[0]!.from).toBe(savedLastT + 1);

    // And it carries on from the rest of the stream.
    await r2.feed(walk.fixes.slice(cut + 20));
    const end = r2.recorder.getSnapshot();
    const truth = walk.walkedM.at(-1)!;
    // About a minute of walking was missed (the reload gap), so allow for it.
    expect(end.distanceM).toBeGreaterThan(truth * 0.9);
    expect(end.distanceM).toBeLessThan(truth * 1.02);
    expect(end.progress?.share).toBeGreaterThan(0.9);
  }, 60_000);
});

describe('resuming after a swipe-away (the service kept recording)', () => {
  it('folds the journal and adds no pause when the native session is still recording', async () => {
    const r = rig();
    await r.recorder.start();
    const walk = walkOf();
    await r.feed(walk.fixes.slice(0, 100));
    await r.recorder.save();
    await r.recorder.settled();
    const id = r.recorder.getSnapshot().walkId!;
    // The prompt's snapshot: the draft as it was when the app was relaunched.
    const snapshot = (await readWalk(db, id))!;
    const T = snapshot.track.at(-1)!.t;
    // While the prompt was open the service went on recording: fixes from T+1 s to T+60 s.
    const later = Array.from({ length: 60 }, (_, i) => ({
      ...walk.fixes[100 + i]!,
      t: T + (i + 1) * 1000,
    }));
    const r2 = rig({ startAt: T + 60_000 });
    r2.journal.set(id, [...snapshot.track, ...later]);
    r2.native.recording = true;
    r2.native.walkId = id;
    await r2.recorder.resume(snapshot);
    const view = r2.recorder.getSnapshot();
    expect(view.status).toBe('recording');
    expect(view.fixCount).toBe(snapshot.track.length + 60);
    expect(view.lastFix?.t).toBe(T + 60_000);
    expect(view.pauses).toEqual(snapshot.pauses);
    // Saved like that, and folding the journal again keeps every fix.
    await r2.recorder.save();
    const stored = (await readWalk(db, id))!;
    expect(stored.track).toHaveLength(snapshot.track.length + 60);
    expect(mergeFixes(stored.track, r2.journal.get(id)!, stored.pauses).added).toBe(0);
  });

  it('adds the gap as a pause after the journal when the recording really stopped', async () => {
    const r = rig();
    await r.recorder.start();
    const walk = walkOf();
    await r.feed(walk.fixes.slice(0, 100));
    await r.recorder.save();
    await r.recorder.settled();
    const id = r.recorder.getSnapshot().walkId!;
    const snapshot = (await readWalk(db, id))!;
    const T = snapshot.track.at(-1)!.t;
    // Killed 30 s later: the journal has those 30 s, then nothing until Resume at T+10 min.
    const later = Array.from({ length: 30 }, (_, i) => ({
      ...walk.fixes[100 + i]!,
      t: T + (i + 1) * 1000,
    }));
    const r2 = rig({ startAt: T + 600_000 });
    r2.journal.set(id, [...snapshot.track, ...later]);
    await r2.recorder.resume(snapshot);
    const view = r2.recorder.getSnapshot();
    expect(view.fixCount).toBe(snapshot.track.length + 30);
    expect(view.pauses).toEqual([{ from: T + 30_001, to: T + 600_000 }]);
  });

  it('resumes the draft as it is in Dexie, not the prompt’s older copy', async () => {
    const r = rig();
    await r.recorder.start();
    const walk = walkOf();
    await r.feed(walk.fixes.slice(0, 50));
    await r.recorder.save();
    await r.recorder.settled();
    const id = r.recorder.getSnapshot().walkId!;
    const stale = (await readWalk(db, id))!;
    await r.feed(walk.fixes.slice(50, 80));
    await r.recorder.save();
    await r.recorder.settled();
    const r2 = rig({ startAt: walk.fixes[79]!.t + 2_000 });
    await r2.recorder.resume(stale);
    expect(r2.recorder.getSnapshot().fixCount).toBe(80);
  });
});

describe('pause and resume', () => {
  it('stops counting while paused and records the pause', async () => {
    const r = rig();
    await r.recorder.start();
    const walk = walkOf();
    await r.feed(walk.fixes.slice(0, 400));
    const before = r.recorder.getSnapshot();
    r.recorder.pause();
    const pausedAt = r.clock.now;
    expect(r.recorder.getSnapshot().status).toBe('paused');
    // Fixes while paused are ignored (a walker who walks on doesn't add distance).
    await r.feed(walk.fixes.slice(400, 700));
    expect(r.recorder.getSnapshot().fixCount).toBe(before.fixCount);
    expect(r.recorder.getSnapshot().distanceM).toBe(before.distanceM);
    await r.recorder.resumeFromPause();
    const view = r.recorder.getSnapshot();
    expect(view.status).toBe('recording');
    expect(view.pauses).toHaveLength(1);
    expect(view.pauses[0]!.from).toBe(pausedAt);
    expect(view.pauses[0]!.to).toBeGreaterThan(view.pauses[0]!.from);
    await r.feed(walk.fixes.slice(700, 900));
    // No jump is counted across the pause.
    const stored = (await db.walks.toCollection().first())!;
    expect(stored.pauses).toHaveLength(1);
    expect(r.recorder.getSnapshot().distanceM).toBeLessThan(walk.walkedM[900]! + 40);
    expect(r.recorder.getSnapshot().distanceM - before.distanceM).toBeLessThan(
      walk.walkedM[900]! - walk.walkedM[400]! - 200,
    );
  });

  it('saves an open pause so a crash during it is still a pause', async () => {
    const r = rig();
    await r.recorder.start();
    const walk = walkOf();
    await r.feed(walk.fixes.slice(0, 100));
    r.recorder.pause();
    await r.recorder.save();
    const stored = (await db.walks.toCollection().first())!;
    expect(stored.pauses).toHaveLength(1);
    expect(stored.pauses![0]!.to).toBe(stored.pauses![0]!.from);
    const r2 = rig({ startAt: r.clock.now + 90_000 });
    await r2.recorder.resume(stored);
    const [pause] = r2.recorder.getSnapshot().pauses;
    expect(pause!.to - pause!.from).toBeGreaterThanOrEqual(90_000);
  });

  it('pauses when Location is switched off (Android), and stays paused until it is on (S1)', async () => {
    const r = rig();
    let onError: (e: Error) => void = () => {};
    r.watch.mockImplementationOnce(async (_o: unknown, _p: unknown, e?: (x: Error) => void) => {
      onError = e!;
      return async () => {};
    });
    await r.recorder.start();
    r.location.on = false;
    onError(new GeoError('off', 'Location is switched off.'));
    expect(r.recorder.getSnapshot()).toMatchObject({ status: 'paused', locationLost: true });
    await r.recorder.resumeFromPause();
    expect(r.recorder.getSnapshot().status).toBe('paused');
    r.location.on = true;
    await r.recorder.resumeFromPause();
    expect(r.recorder.getSnapshot()).toMatchObject({ status: 'recording', locationLost: false });
  });

  it('pauses when the location permission is revoked, and stays paused until it is back', async () => {
    let permission: GeoPermission = 'granted';
    const r = rig();
    r.geo.requestPermission = async () => permission;
    r.geo.permission = async () => permission;
    let onError: (e: Error) => void = () => {};
    r.watch.mockImplementationOnce(async (_o: unknown, _p: unknown, e?: (x: Error) => void) => {
      onError = e!;
      return async () => {};
    });
    await r.recorder.start();
    permission = 'denied';
    onError(new GeoError('denied', 'revoked'));
    expect(r.recorder.getSnapshot()).toMatchObject({ status: 'paused', locationLost: true });
    await r.recorder.resumeFromPause();
    expect(r.recorder.getSnapshot().status).toBe('paused');
    permission = 'granted';
    await r.recorder.resumeFromPause();
    expect(r.recorder.getSnapshot()).toMatchObject({ status: 'recording', locationLost: false });
  });
});

describe('weak GPS', () => {
  it('flags accuracy worse than 50 m for 15 s, and clears on a good fix', async () => {
    const r = rig();
    await r.recorder.start();
    const walk = walkOf();
    await r.feed(walk.fixes.slice(0, 30));
    expect(r.recorder.getSnapshot().weakGps).toBe(false);
    const poor = (i: number): TrackPoint => ({ ...walk.fixes[30 + i]!, accuracy: 80 });
    // 14 s of poor fixes: not yet.
    let i = 0;
    while (poor(i).t - poor(0).t < 14_000) r.emit(poor(i++));
    expect(r.recorder.getSnapshot().weakGps).toBe(false);
    while (poor(i).t - poor(0).t < 15_500) r.emit(poor(i++));
    expect(r.recorder.getSnapshot().weakGps).toBe(true);
    r.emit({ ...walk.fixes[30 + i + 1]!, accuracy: 8 });
    expect(r.recorder.getSnapshot().weakGps).toBe(false);
  });
});

describe('the native journal', () => {
  it('folds fixes the page never saw into the track, by time', async () => {
    const r = rig();
    await r.recorder.start();
    const walk = walkOf();
    await r.feed(walk.fixes.slice(0, 100));
    const id = r.recorder.getSnapshot().walkId!;
    // The page missed fixes 100..199 (frozen WebView); the journal has all of them.
    r.journal.set(id, walk.fixes.slice(0, 200));
    expect(await r.recorder.reconcileJournal()).toBe(100);
    expect(r.recorder.getSnapshot().fixCount).toBe(200);
    // Folding again recovers nothing.
    expect(await r.recorder.reconcileJournal()).toBe(0);
    // The page then received fixes 150..: they are already there, so no duplicates.
    await r.feed(walk.fixes.slice(150, 300));
    expect(r.recorder.getSnapshot().fixCount).toBe(300);
  });

  it('replays when the journal fills a hole in the middle', async () => {
    const r = rig();
    await r.recorder.start();
    const walk = walkOf();
    await r.feed([...walk.fixes.slice(0, 50), ...walk.fixes.slice(100, 150)]);
    const id = r.recorder.getSnapshot().walkId!;
    r.journal.set(id, walk.fixes.slice(0, 150));
    expect(await r.recorder.reconcileJournal()).toBe(50);
    expect(r.recorder.getSnapshot().fixCount).toBe(150);
    const truth = walk.walkedM[149]!;
    expect(Math.abs(r.recorder.getSnapshot().distanceM - truth)).toBeLessThan(truth * 0.1);
  });

  it('keeps journal fixes out of a pause', () => {
    const merged = mergeFixes(
      [],
      [{ lat: 51, lng: 0, t: 5_000, accuracy: 5 }],
      [{ from: 4_000, to: 6_000 }],
    );
    expect(merged.added).toBe(0);
  });
});

describe('performance and battery (S10, S12, S13)', () => {
  it('saves to Dexie every 30 s on Android, where the journal is the durable copy, and 5 s on the web', () => {
    expect(saveCadenceMs(true)).toBe(30_000);
    expect(saveCadenceMs(false)).toBe(5_000);
  });

  it('each save writes only the fixes since the last one, however long the walk (S10)', async () => {
    const meter = meterDb(db);
    const r = rig();
    await r.recorder.start();
    const walk = walkOf();
    const perSave: number[] = [];
    for (const fix of walk.fixes.slice(0, 1_200)) {
      const before = meter.bytesWritten();
      r.emit(fix);
      await r.recorder.settled();
      const written = meter.bytesWritten() - before;
      if (written) perSave.push(written);
    }
    // About 20 minutes at a save every 5 s.
    expect(perSave.length).toBeGreaterThan(190);
    // A save is a handful of fixes (about 80 bytes each), at minute 20 as at minute 1.
    expect(Math.max(...perSave)).toBeLessThan(1_500);
    const early = perSave.slice(2, 22).reduce((a, b) => a + b, 0);
    const late = perSave.slice(-20).reduce((a, b) => a + b, 0);
    expect(late).toBeLessThan(early * 1.5);
    // The draft row itself is written once, at the start.
    expect(meter.table('walks').rowsWritten).toBe(1);
    await r.recorder.save();
    expect((await readWalk(db, r.recorder.getSnapshot().walkId!))!.track).toHaveLength(1_200);
  }, 60_000);

  it('catches up from the journal on screen-on with only the fixes after its last one', async () => {
    const r = rig();
    await r.recorder.start();
    const walk = walkOf();
    await r.feed(walk.fixes.slice(0, 100));
    const id = r.recorder.getSnapshot().walkId!;
    r.journal.set(id, walk.fixes.slice(0, 130));
    const read = vi.spyOn(r.geo.journal, 'read');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(r.recorder.getSnapshot().fixCount).toBe(130));
    expect(read).toHaveBeenCalledWith(id, walk.fixes[99]!.t);
  });

  it('publishes at most every 5 s while the page is hidden, and at once when it is back', async () => {
    const r = rig();
    await r.recorder.start();
    const walk = walkOf();
    await r.feed(walk.fixes.slice(0, 10));
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const listener = vi.fn();
    r.recorder.subscribe(listener);
    await r.feed(walk.fixes.slice(10, 40));
    expect(listener.mock.calls.length).toBeGreaterThan(0);
    expect(listener.mock.calls.length).toBeLessThanOrEqual(10);
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(r.recorder.getSnapshot().fixCount).toBe(40);
  });
});

describe('a phone whose clock is out (N7)', () => {
  // Pauses are in the fix's clock. These walks run with the page's clock 10 minutes ahead of
  // the fixes' and 10 minutes behind: what a phone with automatic time off can do.
  const SKEW = 10 * 60_000;

  it.each([SKEW, -SKEW])(
    'a pause keeps out exactly the fixes taken while paused (page clock %i ms out)',
    async (skewMs) => {
      const r = rig({ skewMs });
      await r.recorder.start();
      const walk = walkOf();
      await r.feed(walk.fixes.slice(0, 300));
      r.recorder.pause();
      const atPause = r.recorder.getSnapshot();
      const elapsedAtPause = elapsedMs(
        atPause.startedAt,
        atPause.pauses,
        r.clock.now,
        atPause.clockOffsetMs,
      );
      // The walker walks on while paused; the native journal keeps every fix.
      await r.feed(walk.fixes.slice(300, 400));
      const paused = r.recorder.getSnapshot();
      // The walking time shown stands still while paused.
      expect(elapsedMs(paused.startedAt, paused.pauses, r.clock.now, paused.clockOffsetMs)).toBe(
        elapsedAtPause,
      );
      await r.recorder.resumeFromPause();
      await r.feed(walk.fixes.slice(400, 600));
      const id = r.recorder.getSnapshot().walkId!;
      r.journal.set(id, walk.fixes.slice(0, 600));
      const [pause] = r.recorder.getSnapshot().pauses;
      expect(pause).toEqual({ from: walk.fixes[299]!.t, to: walk.fixes[399]!.t });

      await r.recorder.end();
      const stored = (await db.walks.get(id))!;
      const kept = new Set(stored.track.map((p) => p.t));
      for (const fix of [...walk.fixes.slice(0, 299), ...walk.fixes.slice(400, 600)]) {
        expect(kept.has(fix.t)).toBe(true);
      }
      for (const fix of walk.fixes.slice(300, 399)) expect(kept.has(fix.t)).toBe(false);
      // Walking time: start to end less the pause, whichever way the clock is out.
      const pauseMs = walk.fixes[399]!.t - walk.fixes[299]!.t;
      expect(stored.durationSec * 1000).toBeCloseTo(
        stored.endedAt - stored.startedAt - pauseMs,
        -3,
      );
    },
  );

  it('a fix that arrives late (a screen-off batch, a replay) does not drag the clock back', async () => {
    const r = rig({ skewMs: SKEW });
    await r.recorder.start();
    const walk = walkOf();
    await r.feed(walk.fixes.slice(0, 50));
    const last = walk.fixes[49]!;
    // 8 s later a batch arrives: a fix taken 7 s ago, then an old one replayed.
    r.clock.now = last.t + SKEW + 8_000;
    r.emit({ ...walk.fixes[50]!, t: last.t + 1_000 });
    r.emit(walk.fixes[10]!);
    r.recorder.pause();
    expect(r.recorder.getSnapshot().pauses[0]!.from).toBe(last.t + 8_000);
  });

  it('a pause before the first fix is moved onto the fix clock when it arrives', async () => {
    const r = rig({ skewMs: SKEW });
    await r.recorder.start();
    const pressedAt = r.clock.now;
    r.recorder.pause();
    const walk = walkOf();
    // The first fix arrives 2 s later, page time; its own clock is 10 minutes behind.
    r.clock.now = pressedAt + 2_000;
    r.emit({ ...walk.fixes[0]!, t: pressedAt + 2_000 - SKEW });
    await r.recorder.resumeFromPause();
    expect(r.recorder.getSnapshot().pauses).toEqual([
      { from: pressedAt - SKEW, to: pressedAt + 2_000 - SKEW },
    ]);
  });

  it.each([SKEW, -SKEW])(
    'the gap before a resume is a pause in the fix clock (page clock %i ms out)',
    async (skewMs) => {
      const r = rig({ skewMs });
      await r.recorder.start();
      const walk = walkOf();
      await r.feed(walk.fixes.slice(0, 100));
      await r.recorder.save();
      await r.recorder.settled();
      const id = r.recorder.getSnapshot().walkId!;
      const stored = (await readWalk(db, id))!;
      const lastT = stored.track.at(-1)!.t;
      // Killed; resumed 5 minutes later (the fix clock), so the page says 5 min + skew.
      const back = lastT + 5 * 60_000;
      const r2 = rig({ startAt: back, skewMs });
      await r2.recorder.resume(stored);
      r2.emit({ ...walk.fixes[100]!, t: back + 1_000 });
      expect(r2.recorder.getSnapshot().pauses).toEqual([{ from: lastT + 1, to: back }]);
    },
  );
});

describe('ending', () => {
  it('finishes the walk, clears the journal after the commit and returns the id', async () => {
    const r = rig();
    await r.recorder.start();
    const walk = walkOf();
    await r.feed(walk.fixes.slice(0, 600));
    const id = r.recorder.getSnapshot().walkId!;
    r.journal.set(id, walk.fixes.slice(0, 650));
    const clear = vi.spyOn(r.geo.journal, 'clear');
    const finished = await r.recorder.end();
    expect(finished).toBe(id);
    expect(r.stopped()).toBe(true);
    const stored = (await db.walks.get(id))!;
    expect(stored.recording).toBeUndefined();
    expect(stored.endedAt).toBeGreaterThan(stored.startedAt);
    // Including the fixes only the journal had.
    expect(stored.track.length).toBe(650);
    expect(stored.distanceM).toBeGreaterThan(0);
    expect(clear).toHaveBeenCalledWith(id);
    expect(r.journal.has(id)).toBe(false);
    expect(r.recorder.getSnapshot().status).toBe('ended');
  });

  it('keeps the draft and the journal when finishing fails, and can try again', async () => {
    const r = rig();
    await r.recorder.start();
    const walk = walkOf();
    await r.feed(walk.fixes.slice(0, 100));
    const id = r.recorder.getSnapshot().walkId!;
    r.journal.set(id, walk.fixes.slice(0, 100));
    // The finish's transaction fails (the draft's own saves still work).
    const realTransaction = db.transaction.bind(db) as (...args: unknown[]) => unknown;
    let failed = false;
    const bad = vi.spyOn(db, 'transaction').mockImplementation(((...args: unknown[]) => {
      if (!failed && Array.isArray(args[1]) && args[1].includes(db.parksSeen)) {
        failed = true;
        return Promise.reject(new Error('disk full'));
      }
      return realTransaction(...args);
    }) as typeof db.transaction);
    await expect(r.recorder.end()).rejects.toThrow('disk full');
    expect(bad).toHaveBeenCalled();
    expect(r.recorder.getSnapshot().failure).toBe('save');
    expect(r.journal.has(id)).toBe(true);
    expect((await db.walks.get(id))!.recording).toBe(true);
    await r.recorder.retry();
    expect((await db.walks.get(id))!.recording).toBeUndefined();
    expect(r.journal.has(id)).toBe(false);
  });

  it('a second end() after the finish changes nothing, and dispose() keeps the walk finished (S3)', async () => {
    const r = rig();
    await r.recorder.start();
    await r.feed(walkOf().fixes.slice(0, 200));
    const id = r.recorder.getSnapshot().walkId!;
    const finish = vi.fn((walkId: string, endedAt: number) => finishWalk(walkId, endedAt, db));
    (r.recorder as unknown as { deps: RecorderDeps }).deps.finish = finish;
    expect(await r.recorder.end()).toBe(id);
    expect(await r.recorder.end()).toBe(id);
    expect(finish).toHaveBeenCalledOnce();
    expect(r.recorder.getSnapshot()).toMatchObject({ status: 'ended', failure: null });
    r.recorder.dispose();
    await r.recorder.settled();
    await tick();
    const stored = (await db.walks.get(id))!;
    expect(stored.recording).toBeUndefined();
    expect(stored.endedAt).toBeGreaterThan(0);
  });

  it('waits for the native stop before folding and clearing the journal, even when it fails (S6)', async () => {
    const order: string[] = [];
    const r = rig({
      stop: async () => {
        await tick();
        order.push('stop failed');
        throw new Error('timed out');
      },
    });
    await r.recorder.start();
    await r.feed(walkOf().fixes.slice(0, 50));
    const id = r.recorder.getSnapshot().walkId!;
    r.journal.set(id, walkOf().fixes.slice(0, 60));
    vi.spyOn(r.geo.journal, 'read').mockImplementation(async (walkId) => {
      order.push('read');
      return r.journal.get(walkId) ?? [];
    });
    vi.spyOn(r.geo.journal, 'clear').mockImplementation(async (walkId) => {
      order.push('clear');
      r.journal.delete(walkId);
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await r.recorder.end()).toBe(id);
    expect(warn).toHaveBeenCalledWith('[walking] could not stop watching', expect.any(Error));
    expect(order).toEqual(['stop failed', 'read', 'clear']);
    expect((await db.walks.get(id))!.track).toHaveLength(60);
  });

  it('a free walk (no loop) records and ends without progress', async () => {
    const r = rig({ withLoop: false });
    await r.recorder.start();
    const walk = walkOf();
    await r.feed(walk.fixes.slice(0, 300));
    expect(r.recorder.getSnapshot().progress).toBeNull();
    expect(r.recorder.getSnapshot().distanceM).toBeGreaterThan(100);
    await r.recorder.end();
    expect((await db.walks.toArray())[0]!.loopId).toBeUndefined();
  });

  it('closing the screen leaves the draft for the recovery prompt', async () => {
    const r = rig();
    await r.recorder.start();
    await r.feed(walkOf().fixes.slice(0, 100));
    r.recorder.dispose();
    await tick();
    expect(r.stopped()).toBe(true);
    const stored = (await readWalk(db, r.recorder.getSnapshot().walkId!))!;
    expect(stored.recording).toBe(true);
    expect(stored.track.length).toBe(100);
  });
});

describe('off route and the way home', () => {
  it('offers a way home after a minute off the loop, and follows it instead', async () => {
    const r = rig();
    await r.recorder.start();
    const walk = walkOf();
    await r.feed(walk.fixes.slice(0, 300));
    const onRoute = r.recorder.getSnapshot();
    expect(onRoute.offerWayHome).toBe(false);
    // 150 m outside the loop (away from its middle), standing there for 70 s.
    const base = walk.fixes[299]!;
    const mid = line.reduce(
      (m, [x, y]) => [m[0] + x / line.length, m[1] + y / line.length],
      [0, 0],
    );
    const away = Math.hypot(base.lng - mid[0], base.lat - mid[1]);
    const dLat = ((base.lat - mid[1]) / away) * 0.00135;
    const dLng = ((base.lng - mid[0]) / away) * 0.00135;
    let t = base.t;
    for (let i = 0; i < 70; i++) {
      t += 1000;
      r.emit({ lat: base.lat + dLat, lng: base.lng + dLng, t, accuracy: 6 });
    }
    expect(r.recorder.getSnapshot().offerWayHome).toBe(true);
    const home: Line = [
      [base.lng + dLng, base.lat + dLat],
      [LONDON_START.lng, LONDON_START.lat],
    ];
    r.recorder.followWayHome(home);
    const view = r.recorder.getSnapshot();
    expect(view.wayHomeLine).toBe(home);
    expect(view.offerWayHome).toBe(false);
    expect(view.walkedLine?.length).toBeGreaterThan(1);
    r.recorder.followLoop();
    expect(r.recorder.getSnapshot().wayHomeLine).toBeNull();
  });

  it('gives its filtered track, oldest first, for a way home along it', async () => {
    const r = rig();
    await r.recorder.start();
    const walk = walkOf();
    await r.feed(walk.fixes.slice(0, 120));
    const track = r.recorder.trackLine;
    expect(track.length).toBeGreaterThan(10);
    const first = walk.fixes[0]!;
    expect(Math.abs(track[0]![0] - first.lng)).toBeLessThan(0.0005);
    expect(Math.abs(track[0]![1] - first.lat)).toBeLessThan(0.0005);
  });
});
