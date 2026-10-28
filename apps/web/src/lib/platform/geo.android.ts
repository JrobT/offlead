// GeoProvider for the Android app, on the app's own walk recorder
// (WalkRecorderService, decision 43). With `background: true` the recorder is
// a foreground service of type "location" (shown as a notification), which
// keeps fixes coming with the screen off on the "while in use" grant alone;
// the app never asks for ACCESS_BACKGROUND_LOCATION. Loaded only on native
// (see geo.ts).
//
// With a `walkId`, the recorder appends every fix to that walk's journal on
// its own thread as it arrives, before the page sees it, so the track
// survives a frozen or killed WebView. Live fixes still reach the page (even
// a frozen one, see WalkRecorderPlugin), and if the page misses some (the fix
// numbers jump) it replays them from the journal, so `onPoint` sees every fix
// in order.
import type { PermissionState } from '@capacitor/core';
import type { TrackPoint } from '@offlead/core';
import { GeoError } from './geoError';
import { OffleadNative } from './offleadNative';
import type { GeoPermission, GeoProvider, WalkJournal } from './types';
import {
  AVAILABILITY_EVENT,
  FIX_EVENT,
  WalkRecorder,
  type AvailabilityEvent,
  type FixEvent,
  type RecorderFix,
} from './walkRecorder';

const FIX_TIMEOUT_MS = 20_000;

/** Walks this page is watching; `journal.clear` leaves their recordings running. */
const attached = new Set<string>();
/** When each walk's last replay started (page clock). */
const replayStartedAt = new Map<string, number>();
/** A partial read this soon after a replay started is left to the replay (review S12). */
const REPLAY_COVERS_MS = 1_000;

function toPermission(state: PermissionState): GeoPermission {
  if (state === 'granted') return 'granted';
  if (state === 'denied') return 'denied';
  return 'prompt';
}

/** A usable fix: finite coordinates in range, a finite time, a finite accuracy ≥ 0. */
export function isValidFix(value: unknown): value is TrackPoint {
  if (typeof value !== 'object' || value === null) return false;
  const { lat, lng, t, accuracy } = value as Record<string, unknown>;
  return (
    typeof lat === 'number' &&
    Number.isFinite(lat) &&
    Math.abs(lat) <= 90 &&
    typeof lng === 'number' &&
    Number.isFinite(lng) &&
    Math.abs(lng) <= 180 &&
    typeof t === 'number' &&
    Number.isFinite(t) &&
    typeof accuracy === 'number' &&
    Number.isFinite(accuracy) &&
    accuracy >= 0
  );
}

function toTrackPoint(fix: TrackPoint): TrackPoint {
  return { lat: fix.lat, lng: fix.lng, t: fix.t, accuracy: fix.accuracy };
}

/** The recorder's error codes (WalkRecorderPlugin) as GeoErrors. */
export function toGeoError(error: unknown): GeoError {
  if (error instanceof GeoError) return error;
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  switch (code) {
    case 'NOT_AUTHORIZED':
      return new GeoError('denied', message || 'Location not allowed.');
    case 'LOCATION_OFF':
      return new GeoError('off', message || 'Location is switched off.');
    case 'TIMEOUT':
      return new GeoError('timeout', message || 'No location fix yet.');
    default:
      return new GeoError('failed', message || String(error));
  }
}

/** Asks for location if it isn't granted yet; throws a denied GeoError if refused. */
async function ensureLocation(): Promise<void> {
  try {
    const { location } = await WalkRecorder.checkPermissions();
    if (location === 'granted') return;
    const result = await WalkRecorder.requestPermissions({ permissions: ['location'] });
    if (result.location === 'granted') return;
  } catch (error) {
    throw toGeoError(error);
  }
  throw new GeoError('denied', 'Location not allowed.');
}

/** Android 13+: the recording notification needs its own permission. Best effort. */
async function ensureNotificationPermission(): Promise<void> {
  try {
    const state = await OffleadNative.notificationPermission();
    if (state.notifications !== 'granted' && state.notifications !== 'denied') {
      await OffleadNative.requestNotificationPermission();
    }
  } catch {
    // Without it the service still records; only the notification is hidden.
  }
}

/** The journal's points, sorted; with `afterT`, only the ones after it (review S12). */
async function readJournal(walkId: string, afterT?: number): Promise<TrackPoint[]> {
  const options = Number.isFinite(afterT) ? { walkId, afterT } : { walkId };
  const { points } = await OffleadNative.journalRead(options);
  return (points as unknown[])
    .filter(isValidFix)
    .map(toTrackPoint)
    .sort((a, b) => a.t - b.t);
}

const journal: WalkJournal = {
  async list() {
    const { walkIds } = await OffleadNative.journalList();
    return walkIds;
  },
  /**
   * With `afterT` (the page catching up when it comes back to the front): if a replay of
   * this walk started within the last second, it is already delivering those fixes
   * through `onPoint`, so nothing is read twice.
   */
  read(walkId, afterT) {
    const replayed = replayStartedAt.get(walkId);
    if (
      afterT !== undefined &&
      replayed !== undefined &&
      Date.now() - replayed < REPLAY_COVERS_MS
    ) {
      return Promise.resolve([]);
    }
    return readJournal(walkId, afterT);
  },
  /**
   * Deletes the walk's journal. If the recorder is still recording that walk
   * and no watch in this page is attached to it (the app was swiped away and
   * relaunched, and the walk is being saved or dropped), the recording stops
   * first, so it can't run on with nobody to end it. While a watch is
   * attached, the recording carries on and starts a fresh journal file with
   * its next fix.
   */
  async clear(walkId) {
    if (!attached.has(walkId)) {
      const status = await WalkRecorder.status();
      if (status.recording && status.walkId === walkId) await WalkRecorder.stop();
    }
    await OffleadNative.journalClear({ walkId });
  },
};

export const androidGeo: GeoProvider = {
  async permission() {
    const { location } = await WalkRecorder.checkPermissions();
    return toPermission(location);
  },

  async requestPermission() {
    const { location } = await WalkRecorder.requestPermissions({ permissions: ['location'] });
    const result = toPermission(location);
    if (result === 'granted') await ensureNotificationPermission();
    return result;
  },

  async currentPosition() {
    await ensureLocation();
    try {
      return toTrackPoint(await WalkRecorder.currentPosition({ timeoutMs: FIX_TIMEOUT_MS }));
    } catch (error) {
      throw toGeoError(error);
    }
  },

  async watch(options, onPoint, onError) {
    await ensureLocation();
    if (options.background) await ensureNotificationPermission();
    const { walkId } = options;
    // Set only once stop has succeeded, so a failed stop can be retried.
    let stopped = false;
    let stopping: Promise<void> | undefined;
    let lastT = -Infinity;
    let lastN = 0;
    let replaying = false;
    const held: RecorderFix[] = [];

    const deliver = (point: TrackPoint) => {
      if (stopped || point.t <= lastT) return; // a repeat, or already replayed
      lastT = point.t;
      onPoint(toTrackPoint(point));
    };
    // The page missed fixes (numbers jumped): hold the live ones, replay the
    // journal in order, then release them.
    const replay = (id: string) => {
      replaying = true;
      replayStartedAt.set(id, Date.now());
      // Only what the page hasn't had yet: `deliver` drops anything up to lastT anyway.
      readJournal(id, lastT)
        .then(
          (points) => points.forEach(deliver),
          () => {
            // No journal to read: carry on with the live fixes.
          },
        )
        .finally(() => {
          replaying = false;
          held.splice(0).forEach(deliver);
        });
    };
    const onFix = (event: Event) => {
      const { fixes, fix } = event as FixEvent;
      for (const one of Array.isArray(fixes) ? fixes : [fix]) onOne(one);
    };
    const onOne = (fix: RecorderFix | undefined) => {
      if (stopped || !isValidFix(fix)) return;
      const missed = lastN > 0 && fix.n > lastN + 1;
      lastN = fix.n;
      if (replaying || (missed && walkId)) {
        held.push(fix);
        if (!replaying && walkId) replay(walkId);
        return;
      }
      deliver(fix);
    };
    const onAvailability = (event: Event) => {
      const { available, locationEnabled } = event as AvailabilityEvent;
      if (stopped || available !== false || locationEnabled !== false) return;
      onError(new GeoError('off', 'Location is switched off.'));
    };
    const detach = () => {
      window.removeEventListener(FIX_EVENT, onFix);
      window.removeEventListener(AVAILABILITY_EVENT, onAvailability);
      if (walkId) attached.delete(walkId);
    };

    window.addEventListener(FIX_EVENT, onFix);
    window.addEventListener(AVAILABILITY_EVENT, onAvailability);
    if (walkId) attached.add(walkId);
    try {
      await WalkRecorder.start({
        walkId,
        background: options.background,
        title: options.notificationTitle,
        text: options.notificationText,
        startedAt: options.startedAt,
      });
    } catch (error) {
      detach();
      throw toGeoError(error);
    }

    return () => {
      if (stopped) return Promise.resolve();
      stopping ??= WalkRecorder.stop()
        .then(
          () => {
            stopped = true;
            detach();
          },
          (error: unknown) => {
            // The page has given up on this walk: `journal.clear` must now stop the
            // recording itself rather than leave it running. Fixes still arrive until a
            // retried stop succeeds.
            if (walkId) attached.delete(walkId);
            throw error;
          },
        )
        .finally(() => {
          stopping = undefined;
        });
      return stopping;
    };
  },

  journal,

  async updateNotification(title, text, pausedMs, paused) {
    await WalkRecorder.updateNotification({ title, text, pausedMs, paused });
  },

  async recordingStatus() {
    const { recording, walkId } = await WalkRecorder.status();
    return walkId === undefined ? { recording } : { recording, walkId };
  },

  async locationEnabled() {
    return (await OffleadNative.locationEnabled()).enabled;
  },
};
