// The walk recorder (plan T12): the part of the walking screen that isn't
// React, so it can be tested with a fake location stream and a fake clock.
//
// - On start, the Dexie draft is written BEFORE the watcher starts, so a
//   journal that has no walk means the walk was deleted, not lost.
// - Persistence stores raw fixes only (lat, lng, t, accuracy), at least every
//   `saveEveryMs` (5 s; the SPEC asks for 10 s) and whenever the page is hidden.
//   Each save appends only the fixes not yet stored, as one chunk row (schema
//   v2, review S10), so a save costs the same at minute 90 as at minute 1.
//   The live distance and line come from an in-memory `TrackFilter`; the
//   summary re-filters the saved raw track (CORE-W2).
// - Everything is driven by fix timestamps, never page timers, because Android
//   freezes the page's timers with the screen off (T5 lesson). The save timer
//   below is only a backstop for when fixes stop arriving.
// - The native journal (Android) is folded back into the track when the page
//   comes back to the front, and at the end, deduplicated by `t`.
// - Pause edges are times in the fix's clock, not the page's (review N7): a
//   phone with automatic time off can be minutes out, and pauses decide which
//   fixes count. The offset between the two clocks is learned from live fixes
//   (`learnClock`); an edge set before any fix has arrived is moved onto the
//   fix clock when the first one does.
import {
  distanceMeters,
  LoopProgress,
  OffRouteDetector,
  TrackFilter,
  type LatLng,
  type Line,
  type Loop,
  type OffRouteUpdate,
  type Position,
  type ProgressState,
  type TrackPoint,
  type Walk,
} from '@offlead/core';
import type { OffleadDB } from '../../lib/db/schema';
import { appendToDraft, deleteWalk, readWalk } from '../../lib/db/walks';
import { GeoError } from '../../lib/platform/geoError';
import type { GeoProvider } from '../../lib/platform/types';
import { isOpenPause, mergeFixes, newDraft, type Pause } from './draft';
import { markWalkDeleted } from './draftHints';
import { requestPersistence } from '../../lib/settings';
import { trackWalkStarted } from '../../lib/telemetry';
import { isValidPoint } from './trackUtils';
import { walkingStrings } from './walkingStrings';

/** The slice of the platform's GeoProvider the recorder uses. */
export type RecorderGeo = Pick<
  Required<GeoProvider>,
  | 'requestPermission'
  | 'permission'
  | 'watch'
  | 'journal'
  | 'updateNotification'
  | 'recordingStatus'
  | 'locationEnabled'
>;

export interface RecorderDeps {
  db: OffleadDB;
  geo: RecorderGeo;
  /** The clock; tests drive it from the fix times. */
  now: () => number;
  /** Warms the map tiles for the loop; never awaited for recording. */
  prefetch: (loop: Loop) => Promise<void>;
  /**
   * Turns the draft into a finished walk (T15's `finishWalk`). `clockOffsetMs` is the fix clock
   * minus the page clock (N7): `endedAt` is on the page's, the pauses on the fix's.
   */
  finish: (walkId: string, endedAt: number, clockOffsetMs: number) => Promise<Walk>;
  /** Raw fixes are saved at least this often. */
  saveEveryMs: number;
}

export const SAVE_EVERY_MS = 5_000;
/**
 * On Android the native journal is the durable copy of every fix, so Dexie is written far
 * less often (review S10): each save clones the whole track. Saves still happen on pause,
 * resume and whenever the page is hidden.
 */
export const NATIVE_SAVE_EVERY_MS = 30_000;
/** How often raw fixes are saved to Dexie on this platform. */
export const saveCadenceMs = (native: boolean): number =>
  native ? NATIVE_SAVE_EVERY_MS : SAVE_EVERY_MS;
/** With the page hidden, fixes are published to the screen at most this often (review S13). */
export const HIDDEN_PUBLISH_MS = 5_000;
/** Accuracy worse than this for `WEAK_GPS_SEC` is "GPS is weak here" (SPEC J2). */
export const WEAK_ACCURACY_M = 50;
export const WEAK_GPS_SEC = 15;
/** Auto-end at the way home's destination within this distance (m). */
const ARRIVED_M = 30;
/** A gap this long between sessions is recorded as a pause on resume (ms). */
const RESUME_GAP_MS = 10_000;
/** The fix clock's offset is the highest reading over this long (ms); see `learnClock`. */
const CLOCK_WINDOW_MS = 10_000;

export type RecorderStatus = 'idle' | 'starting' | 'recording' | 'paused' | 'ending' | 'ended';
/** `off`: the phone's Location switch is off, though the app may use it (Android can tell). */
export type RecorderFailure = 'denied' | 'off' | 'unavailable' | 'storage' | 'save';

export interface RecorderView {
  status: RecorderStatus;
  failure: RecorderFailure | null;
  walkId: string | null;
  startedAt: number;
  pauses: readonly Pause[];
  distanceM: number;
  fixCount: number;
  /** The walker's smoothed position (the raw fix before the filter has one). */
  position: Position | null;
  lastFix: TrackPoint | null;
  /** The page's clock when the last fix arrived; `watchStartedAt` before any. */
  lastFixAt: number;
  /**
   * The fix clock minus the page clock (ms), learned from live fixes; 0 until one arrives.
   * Pauses are in the fix clock: add this to the page's now before comparing (N7).
   */
  clockOffsetMs: number;
  /** Fix-time based: accuracy worse than 50 m for 15 s. */
  weakGps: boolean;
  /** Null without a loop (a free walk). */
  progress: ProgressState | null;
  /** The loop as it is being walked (re-started where joined, maybe reversed). */
  routeLine: Line | null;
  /** The walked part of the loop, while the way home replaces the remaining loop. */
  walkedLine: Line | null;
  wayHomeLine: Line | null;
  offRoute: OffRouteUpdate | null;
  /** From the detector's `offerWayHome` until back on route or dismissed. */
  offerWayHome: boolean;
  /** The walk should end now (50% of the loop and back at the start, or home). */
  autoEnd: boolean;
  /** Location was switched off mid-walk; the walk is paused. */
  locationLost: boolean;
  savedCount: number;
  savedAt: number;
}

export interface RecorderOptions {
  loop: Loop | null;
  /** The decoded loop line, or null for a free walk. */
  line: Line | null;
  /** Where the walk began (home): the loop's start unless told otherwise. */
  start: LatLng | null;
}

export class WalkRecorder {
  private readonly listeners = new Set<() => void>();
  private view: RecorderView;
  private status: RecorderStatus = 'idle';
  private failure: RecorderFailure | null = null;
  private draft: Walk | null = null;
  private resumeSource: Walk | null = null;
  private track: TrackPoint[] = [];
  private pauses: Pause[] = [];
  private filter = new TrackFilter();
  private progress: LoopProgress | null = null;
  private detector: OffRouteDetector | null = null;
  private wayHomeLine: Line | null = null;
  private offRoute: OffRouteUpdate | null = null;
  private offerWayHome = false;
  private arrived = false;
  private locationLost = false;
  private weakSince: number | undefined;
  private weakGps = false;
  private position: Position | null = null;
  private lastFixAt = 0;
  /** Fix clock minus page clock, from live fixes; undefined until one arrives (N7). */
  private clockOffset: number | undefined;
  /** The page time of that reading, and the newest fix time seen. */
  private clockAt = 0;
  private lastClockT = -Infinity;
  /** Until then (page time), edges set before the clock was known follow each new reading. */
  private pinUntil = 0;
  /** Pause edges set from the page clock before the offset was known. */
  private unpinned: { pause: Pause; edge: 'open' | 'to'; at: number }[] = [];
  /** A resume after a stop: whether the gap is a pause is decided again on the fix clock. */
  private resumeGap: { lastT: number; at: number; pause: Pause } | null = null;
  /** Times of the fixes already stored, so a save writes only the rest (S10). */
  private persisted = new Set<number>();
  private publishedAt = 0;
  private publishPending = false;
  private stopWatch: (() => Promise<void>) | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private saveChain: Promise<void> = Promise.resolve();
  private saveQueued = false;
  private dirty = false;
  private savedCount = 0;
  private savedAt = 0;
  private lastSaveAt = 0;
  private closed = false;
  private disposed = false;
  /** Set once `deps.finish` has committed, and never reset: nothing may write the draft again. */
  private finished = false;
  private ending: Promise<string> | undefined;
  private detach: (() => void) | undefined;

  constructor(
    private readonly options: RecorderOptions,
    private readonly deps: RecorderDeps,
  ) {
    this.resetStreams();
    this.view = this.build();
  }

  // -- subscription (useSyncExternalStore) ---------------------------------------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): RecorderView => this.view;

  get startPoint(): LatLng | null {
    return this.options.start;
  }

  /** The filtered track so far, oldest first (the way back on a free walk). */
  get trackLine(): Line {
    return this.filter.points.map((p): Position => [p.lng, p.lat]);
  }

  // -- lifecycle -------------------------------------------------------------------

  /** Asks for location, writes the draft, then starts watching. */
  async start(): Promise<void> {
    if (this.status !== 'idle') return;
    this.status = 'starting';
    this.failure = null;
    this.publish();
    if (!(await this.locationAllowed())) return this.failToIdle('denied');
    // The walker left while the permission prompt was up: no walk was started.
    if (this.disposed) return;
    // Location switched off for the whole phone (release test, 29 Oct): say so, rather than
    // "couldn't start". Only Android can tell; a browser answers true.
    if (!(await this.locationOn())) return this.failToIdle('off');
    if (this.disposed) return;
    const draft = this.draft ?? newDraft(this.deps.now(), this.options.loop, this.options.start);
    try {
      // The draft goes in first: a journal with no walk means the walk was deleted.
      await this.deps.db.walks.put(draft);
    } catch (error) {
      console.warn('[walking] could not write the draft', error);
      return this.failToIdle('storage');
    }
    if (this.disposed) {
      this.closed = true;
      await this.dropDraft(draft.id);
      return;
    }
    this.draft = draft;
    // Ask the browser to keep this walk when storage is tight (S5). Start is a user action.
    void requestPersistence({ afterUserAction: true });
    if (await this.begin()) trackWalkStarted();
  }

  /**
   * Continues a draft: folds in what the native service journaled since, replays the raw
   * fixes into the filter, then watches again.
   *
   * On Android the service goes on recording after the app is swiped away, and while the
   * "Resume or save" prompt is open. So the draft is read again from Dexie (the prompt's
   * copy can be minutes old), the journal is folded in with the draft's own pauses, and the
   * time since the last fix counts as a pause only if the recording really stopped (a kill,
   * or Back). A walk that never stopped recording has no gap to pause.
   */
  async resume(snapshot: Walk): Promise<void> {
    if (this.status !== 'idle') return;
    this.status = 'starting';
    this.failure = null;
    this.resumeSource = snapshot;
    this.publish();
    let draft: Walk;
    try {
      draft = (await readWalk(this.deps.db, snapshot.id)) ?? snapshot;
    } catch (error) {
      console.warn('[walking] could not read the draft', error);
      draft = snapshot;
    }
    if (this.disposed) return;
    // Finished meanwhile (another tab): resuming it would turn it back into a draft.
    if (!draft.recording) return this.failToIdle('storage');
    const pauses = (draft.pauses ?? []).map((p) => ({ ...p }));
    const journaled = await this.deps.geo.journal.read(draft.id).catch(() => []);
    const native = await this.deps.geo
      .recordingStatus()
      .catch(() => ({ recording: false, walkId: undefined }));
    if (this.disposed) return;
    const stillRecording = native.recording && native.walkId === draft.id;
    this.draft = draft;
    this.track = mergeFixes(mergeFixes([], draft.track).track, journaled, pauses).track;
    this.pauses = pauses;
    this.rebuild();
    const now = this.deps.now();
    const open = this.pauses.find(isOpenPause);
    const lastT = this.track.at(-1)?.t ?? draft.startedAt;
    // Fixes up to the last one already here (a journal replay) say nothing about the clock.
    this.lastClockT = this.track.at(-1)?.t ?? -Infinity;
    if (open) this.closePause(open, now);
    else if (!stillRecording) {
      // The page's clock against the last fix's: right unless the phone's clock is out, so
      // the first fix decides again in its own clock (N7).
      const pause = { from: lastT + 1, to: Math.max(now, lastT + 2) };
      if (now - lastT > RESUME_GAP_MS) this.pauses.push(pause);
      this.resumeGap = { lastT, at: now, pause };
    }
    if (open || !stillRecording) this.filter.breakSegment();
    this.persisted = new Set(draft.track.map((p) => p.t));
    this.savedCount = this.persisted.size;
    this.dirty = true;
    this.publish();
    if (!(await this.locationAllowed())) return this.failToIdle('denied');
    if (this.disposed) return;
    await this.begin();
  }

  /** Try again, after a failed start, a failed resume or a failed finish. */
  retry(): Promise<void> {
    if (this.failure === 'save') return this.end().then(() => undefined);
    if (this.status === 'idle' && this.failure) {
      return this.resumeSource ? this.resume(this.resumeSource) : this.start();
    }
    return Promise.resolve();
  }

  /** The phone's Location switch (Android); true where it can't be read (browsers). */
  private locationOn(): Promise<boolean> {
    return this.deps.geo.locationEnabled().catch(() => true);
  }

  /** Why the watcher didn't start: refused, Location switched off, or something else. */
  private async startFailure(error: unknown): Promise<RecorderFailure> {
    if (error instanceof GeoError && error.code === 'denied') return 'denied';
    if (error instanceof GeoError && error.code === 'off') return 'off';
    // A start that failed some other way just as Location went off still says why.
    return (await this.locationOn()) ? 'unavailable' : 'off';
  }

  /** Already allowed, or asks (a browser prompts only when it is given a position to find). */
  private async locationAllowed(): Promise<boolean> {
    try {
      if ((await this.deps.geo.permission()) === 'granted') return true;
      return (await this.deps.geo.requestPermission()) === 'granted';
    } catch {
      return false;
    }
  }

  pause(): void {
    if (this.status !== 'recording') return;
    const pause: Pause = { from: 0, to: 0 };
    this.openPause(pause, this.deps.now());
    this.pauses.push(pause);
    this.filter.breakSegment();
    this.status = 'paused';
    this.dirty = true;
    this.publish();
    void this.save();
  }

  async resumeFromPause(): Promise<void> {
    if (this.status !== 'paused') return;
    if (this.locationLost) {
      // Still switched off, or still not allowed? Stay paused and keep saying why.
      const locationOn = await this.locationOn();
      if (!locationOn || !(await this.locationAllowed())) return;
      if (this.status !== 'paused') return;
      this.locationLost = false;
    }
    const open = this.pauses.find(isOpenPause);
    if (open) this.closePause(open, this.deps.now());
    this.filter.breakSegment();
    this.status = 'recording';
    this.dirty = true;
    this.publish();
    void this.save();
  }

  /** Stops watching, folds the journal, finishes the walk and returns its id. */
  end(): Promise<string> {
    // Already finished: a second caller gets the same walk, and nothing runs again.
    if (this.finished && this.draft) return Promise.resolve(this.draft.id);
    this.ending ??= this.finishWalk().finally(() => {
      this.ending = undefined;
    });
    return this.ending;
  }

  /** Leaves the screen without finishing: the draft stays for the recovery prompt. */
  dispose(): void {
    if (this.finished || this.status === 'ended' || this.disposed) return;
    this.disposed = true;
    this.teardown();
    // One last save of whatever arrived, then no more.
    void this.save().then(() => {
      this.closed = true;
    });
  }

  // -- the loop's line, the way home and the nudge ------------------------------------

  /** The way home replaces the remaining loop: draw it, and point the detector at it. */
  followWayHome(line: Line): void {
    this.wayHomeLine = line;
    this.offerWayHome = false;
    this.arrived = false;
    this.detector?.setRoute(line);
    this.offRoute = null;
    this.publish();
  }

  /** Back to the loop after a dismissed way home. */
  followLoop(): void {
    if (!this.wayHomeLine) return;
    this.wayHomeLine = null;
    this.offerWayHome = false;
    this.arrived = false;
    if (this.options.line) this.detector?.setRoute(this.options.line);
    this.offRoute = null;
    this.publish();
  }

  dismissOffer(): void {
    if (!this.offerWayHome) return;
    this.offerWayHome = false;
    this.publish();
  }

  // -- fixes -----------------------------------------------------------------------

  private onFix = (raw: TrackPoint): void => {
    if (this.disposed || !isValidPoint(raw)) return;
    // Fixes that arrive while paused aren't kept, but they still tell the time.
    this.learnClock(raw.t);
    if (this.status !== 'recording') return;
    const last = this.track.at(-1);
    if (last && raw.t <= last.t) return; // repeated or out of order
    const fix: TrackPoint = { lat: raw.lat, lng: raw.lng, t: raw.t, accuracy: raw.accuracy };
    this.track.push(fix);
    this.dirty = true;
    this.lastFixAt = this.deps.now();
    this.trackWeakness(fix);
    this.ingest(fix, true);
    this.publishFix();
    if (this.dirty && this.lastFixAt - this.lastSaveAt >= this.deps.saveEveryMs) void this.save();
  };

  private onGeoError = (error: Error): void => {
    // Weak signal errors repeat every second; only Location switched off (Android's
    // `off`) or a revoked permission (`denied`) pauses the walk.
    const lost = error instanceof GeoError && (error.code === 'off' || error.code === 'denied');
    if (lost && this.status === 'recording') {
      this.locationLost = true;
      this.pause();
    }
  };

  /** Feeds one fix to the filter, the progress and (when live) the nudge detector. */
  private ingest(fix: TrackPoint, live: boolean): void {
    this.filter.push(fix);
    const current = this.filter.currentPosition;
    this.position = current ?? [fix.lng, fix.lat];
    if (current && this.progress) this.progress.update(current, this.filter.distanceM);
    if (!live) return;
    const phase = this.progress?.state.phase;
    if (this.detector && phase && phase !== 'locating') {
      // The fix's own time: a fix folded in from the journal was taken minutes ago.
      const update = this.detector.update(fix, fix.t);
      this.offRoute = update;
      if (update.event === 'offerWayHome' && !this.wayHomeLine) this.offerWayHome = true;
      else if (update.event === 'backOnRoute') this.offerWayHome = false;
    }
    if (this.wayHomeLine && !this.arrived) {
      const end = this.wayHomeLine.at(-1);
      if (end && distanceMeters(this.position, end) <= ARRIVED_M) this.arrived = true;
    }
  }

  private trackWeakness(fix: TrackPoint): void {
    if (fix.accuracy > WEAK_ACCURACY_M) this.weakSince ??= fix.t;
    else this.weakSince = undefined;
    this.weakGps = this.weakSince !== undefined && fix.t - this.weakSince >= WEAK_GPS_SEC * 1000;
  }

  /** Rebuilds the filter, progress and position from the raw track (resume, journal fold). */
  private rebuild(): void {
    this.resetStreams();
    let prev: TrackPoint | undefined;
    for (const fix of this.track) {
      if (prev && this.pauses.some((p) => !isOpenPause(p) && prev!.t < p.to && fix.t >= p.to)) {
        this.filter.breakSegment();
      }
      this.ingest(fix, false);
      this.trackWeakness(fix);
      prev = fix;
    }
  }

  private resetStreams(): void {
    const { line, start } = this.options;
    this.filter = new TrackFilter();
    this.position = null;
    this.weakSince = undefined;
    this.weakGps = false;
    this.progress =
      line && line.length >= 2 ? new LoopProgress(line, { start: start ?? undefined }) : null;
    this.detector =
      line && line.length >= 2 ? new OffRouteDetector(this.wayHomeLine ?? line) : null;
    this.offRoute = null;
  }

  // -- the fix clock (N7) ------------------------------------------------------------------

  /** A page-clock instant on the fix clock, as well as it is known. */
  private fixTime(pageT: number): number {
    return pageT + (this.clockOffset ?? 0);
  }

  /** Starts a pause at the page-clock instant `at` (an open pause has `to === from`). */
  private openPause(pause: Pause, at: number): void {
    if (this.clockOffset === undefined) this.unpinned.push({ pause, edge: 'open', at });
    pause.from = pause.to = this.fixTime(at);
  }

  /** Ends a pause at the page-clock instant `at`. */
  private closePause(pause: Pause, at: number): void {
    // An edge still waiting for the clock keeps its partner in step.
    if (this.clockOffset === undefined || this.unpinned.some((e) => e.pause === pause)) {
      this.unpinned.push({ pause, edge: 'to', at });
    }
    pause.to = Math.max(this.fixTime(at), pause.from + 1);
  }

  /**
   * Learns the offset from a live fix. A fix that arrives late (a batch with the screen off,
   * S13, or a journal replay) reads low, never high, so the highest reading of the last
   * CLOCK_WINDOW_MS wins; after that a new reading replaces it (the phone's clock may be
   * changed mid-walk). Fixes no newer than one already seen tell nothing. Edges waiting for
   * the clock are placed at the first reading and refined for CLOCK_WINDOW_MS.
   */
  private learnClock(fixT: number): void {
    if (fixT <= this.lastClockT) return;
    this.lastClockT = fixT;
    const now = this.deps.now();
    const offset = fixT - now;
    const first = this.clockOffset === undefined;
    if (!first && offset <= this.clockOffset! && now - this.clockAt < CLOCK_WINDOW_MS) return;
    this.clockOffset = offset;
    this.clockAt = now;
    if (first) this.pinUntil = now + CLOCK_WINDOW_MS;
    if (now > this.pinUntil) {
      this.unpinned = [];
      this.resumeGap = null;
      return;
    }
    for (const { pause, edge, at } of this.unpinned) {
      if (edge === 'open') pause.from = pause.to = at + offset;
      else pause.to = Math.max(at + offset, pause.from + 1);
    }
    const gap = this.resumeGap;
    if (gap) {
      gap.pause.to = Math.max(gap.at + offset, gap.pause.from + 1);
      const isGap = gap.at + offset - gap.lastT > RESUME_GAP_MS;
      const listed = this.pauses.includes(gap.pause);
      if (isGap && !listed) this.pauses.push(gap.pause);
      else if (!isGap && listed) this.pauses = this.pauses.filter((p) => p !== gap.pause);
    }
    this.dirty = true;
  }

  // -- the watcher ---------------------------------------------------------------------

  /** Starts watching; resolves true once the watcher runs for this (still open) screen. */
  private async begin(): Promise<boolean> {
    const draft = this.draft!;
    const { loop } = this.options;
    this.status = 'recording';
    this.failure = null;
    this.lastFixAt = this.deps.now();
    this.lastSaveAt = this.lastFixAt;
    this.publish();
    try {
      this.stopWatch = await this.deps.geo.watch(
        {
          background: true,
          walkId: draft.id,
          notificationTitle: walkingStrings.notification.title,
          notificationText: walkingStrings.notification.waiting,
          startedAt: draft.startedAt,
        },
        this.onFix,
        this.onGeoError,
      );
    } catch (error) {
      console.warn('[walking] could not start watching', error);
      this.stopWatch = undefined;
      // Nothing was recorded; don't leave a draft that would prompt for a resume.
      if (!this.resumeSource) {
        await this.dropDraft(draft.id);
        this.draft = null;
      }
      this.failToIdle(await this.startFailure(error));
      return false;
    }
    if (this.disposed) {
      // The screen went away while the watcher started: stop it again. A new walk
      // recorded nothing, so its draft goes too; a resumed one keeps its draft.
      await this.stopWatcher();
      if (!this.resumeSource) {
        this.closed = true;
        await this.dropDraft(draft.id);
      }
      return false;
    }
    this.attach();
    if (this.dirty) void this.save();
    if (loop) void this.deps.prefetch(loop).catch(() => {});
    return true;
  }

  /** Deletes a new walk's draft that recorded nothing (its journal, if any, goes on launch). */
  private async dropDraft(walkId: string): Promise<void> {
    markWalkDeleted(walkId);
    await deleteWalk(this.deps.db, walkId).catch(() => {});
  }

  private attach(): void {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        void this.save();
        return;
      }
      if (this.publishPending) this.publish();
      // Only the fixes after the last one the page has (review S12).
      void this.reconcileJournal({ after: this.track.at(-1)?.t });
    };
    const onHide = () => void this.save();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onHide);
    // A backstop: fixes drive the saves, but they can stop arriving.
    this.timer = setInterval(() => {
      if (this.dirty && this.deps.now() - this.lastSaveAt >= this.deps.saveEveryMs)
        void this.save();
    }, this.deps.saveEveryMs);
    this.detach = () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onHide);
      if (this.timer) clearInterval(this.timer);
      this.timer = undefined;
    };
  }

  /** Stops the watcher; resolves false if the stop failed (the platform may still record). */
  private async stopWatcher(): Promise<boolean> {
    const stop = this.stopWatch;
    this.stopWatch = undefined;
    try {
      await stop?.();
      return true;
    } catch (error) {
      console.warn('[walking] could not stop watching', error);
      return false;
    }
  }

  private teardown(): Promise<boolean> {
    this.detach?.();
    this.detach = undefined;
    return this.stopWatcher();
  }

  // -- persistence -----------------------------------------------------------------------

  /**
   * Saves the draft: the fixes not yet stored (one chunk) and, when they changed, the pauses.
   * Saves run one at a time.
   */
  save(): Promise<void> {
    const run = async () => {
      const draft = this.draft;
      if (!draft || this.closed || this.finished) return;
      const track = this.track.slice();
      const fixes = track.filter((p) => !this.persisted.has(p.t));
      const pauses = this.pauses.map((p) => ({ ...p }));
      this.dirty = false;
      this.lastSaveAt = this.deps.now();
      try {
        const result = await appendToDraft(this.deps.db, draft, { fixes, track, pauses });
        // Finished elsewhere (another tab): nothing more is written, and nothing is counted.
        if (result !== 'finished') {
          for (const p of result === 'recreated' ? track : fixes) this.persisted.add(p.t);
          this.savedCount = this.persisted.size;
          this.savedAt = this.deps.now();
        }
      } catch (error) {
        this.dirty = true;
        console.warn('[walking] save failed', error);
      }
      this.publish();
    };
    // One save may wait behind the one in flight; further requests join it, so a stalled
    // IndexedDB (Android, screen off) never builds a queue.
    if (this.saveQueued) return this.saveChain;
    this.saveQueued = true;
    const queued = () => {
      this.saveQueued = false;
      return run();
    };
    this.saveChain = this.saveChain.then(queued, queued);
    return this.saveChain;
  }

  /** Resolves when every requested save has finished. */
  settled(): Promise<void> {
    return this.saveChain;
  }

  /**
   * Folds the native journal into the track (Android: fixes the page never
   * received because its WebView was frozen). A fix that falls before the last
   * one means a replay of the filter; later ones are just fed on.
   */
  async reconcileJournal(options: { after?: number } = {}): Promise<number> {
    const draft = this.draft;
    if (!draft || this.closed) return 0;
    let points: TrackPoint[];
    try {
      points = await this.deps.geo.journal.read(draft.id, options.after);
    } catch {
      return 0;
    }
    if (!points.length) return 0;
    const merged = mergeFixes(this.track, points, this.pauses);
    if (!merged.added) return 0;
    const known = new Set(this.track.map((p) => p.t));
    this.track = merged.track;
    if (merged.inserted || this.status !== 'recording') this.rebuild();
    else for (const fix of this.track) if (!known.has(fix.t)) this.ingest(fix, true);
    this.dirty = true;
    this.publish();
    return merged.added;
  }

  private async finishWalk(): Promise<string> {
    const draft = this.draft;
    if (!draft) throw new Error('No walk to finish');
    this.status = 'ending';
    this.failure = null;
    this.publish();
    const endedAt = this.deps.now();
    // Wait for the stop, so the journal is complete when it is folded in. If the stop failed
    // the platform may still be recording: `journal.clear` below stops a recording that no
    // watch is attached to before it deletes the file (geo.android.ts).
    await this.teardown();
    const open = this.pauses.find(isOpenPause);
    if (open) this.closePause(open, endedAt);
    await this.saveChain;
    await this.reconcileJournal();
    this.filter.flush();
    try {
      this.dirty = true;
      await this.save();
      if (this.dirty) throw new Error('The draft could not be saved');
      this.closed = true;
      await this.deps.finish(draft.id, endedAt, this.clockOffset ?? 0);
      this.finished = true;
    } catch (error) {
      console.warn('[walking] could not finish the walk', error);
      // Only a finish that did not commit may write the draft again.
      if (!this.finished) this.closed = false;
      this.failure = 'save';
      this.publish();
      throw error instanceof Error ? error : new Error(String(error));
    }
    // The finished walk is in Dexie, so the journal has done its job.
    await this.deps.geo.journal.clear(draft.id).catch(() => {});
    this.status = 'ended';
    this.publish();
    return draft.id;
  }

  // -- view ------------------------------------------------------------------------------

  /** A start that didn't happen: back to idle, with the reason for the screen to show. */
  private failToIdle(failure: RecorderFailure): void {
    this.status = 'idle';
    this.failure = failure;
    this.publish();
  }

  /**
   * A fix's publish. Each one re-renders the walking screen; with the page hidden nobody
   * sees it, so it waits (at most HIDDEN_PUBLISH_MS) and goes out when the page is back.
   */
  private publishFix(): void {
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    if (hidden && this.deps.now() - this.publishedAt < HIDDEN_PUBLISH_MS) {
      this.publishPending = true;
      return;
    }
    this.publish();
  }

  private publish(): void {
    this.publishedAt = this.deps.now();
    this.publishPending = false;
    this.view = this.build();
    for (const listener of this.listeners) listener();
  }

  private build(): RecorderView {
    const progress = this.progress?.state ?? null;
    const last = this.track.at(-1) ?? null;
    return {
      status: this.status,
      failure: this.failure,
      walkId: this.draft?.id ?? null,
      startedAt: this.draft?.startedAt ?? 0,
      pauses: this.pauses.map((p) => ({ ...p })),
      distanceM: this.filter.distanceM,
      fixCount: this.track.length,
      position: this.position,
      lastFix: last,
      lastFixAt: this.lastFixAt,
      clockOffsetMs: this.clockOffset ?? 0,
      weakGps: this.weakGps,
      progress,
      routeLine: this.progress ? this.progress.route.line : null,
      walkedLine: this.wayHomeLine && this.progress ? this.progress.walkedLine() : null,
      wayHomeLine: this.wayHomeLine,
      offRoute: this.offRoute,
      offerWayHome: this.offerWayHome,
      autoEnd: Boolean(progress?.autoEnd) || this.arrived,
      locationLost: this.locationLost,
      savedCount: this.savedCount,
      savedAt: this.savedAt,
    };
  }
}
