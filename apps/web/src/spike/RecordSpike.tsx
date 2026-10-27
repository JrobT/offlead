// T5: the /?spike=record screen-off recording spike (the Android app opens
// here; see capacitor.config.ts). Records with the platform GeoProvider, keeps
// the track in a real `Walk` record in Dexie (saved every 5 s, SPEC F5 asks
// for at least every 10 s) and exports it as GeoJSON.
//
// T5 finding: about 5 minutes after the screen goes off, the WebView stops
// delivering IndexedDB results, so Dexie writes wait until the screen is back
// on. Fixes still arrive and plugin calls still work, so on Android every save
// also appends to a native journal (OffleadNative.journal*), which is folded
// back into Dexie on the next launch if the app was killed meanwhile.
// Dev surface: strings stay inline.
import { Capacitor } from '@capacitor/core';
import { DEFAULT_PACE, SCHEMA_VERSION, type TrackPoint, type Walk } from '@offlead/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { db } from '../lib/db/schema';
import { geo } from '../lib/platform/geo';
import { GeoError } from '../lib/platform/geoError';
import type { GeoPermission } from '../lib/platform/types';
import {
  OffleadNative,
  type NotificationPermissionState,
  type PowerStatus,
} from '../lib/platform/offleadNative';
import { createDistanceAccumulator, trackDistance, uuidv7, walkToGeoJSON } from './track';
import './RecordSpike.css';

/** Save cadence; SPEC F5 asks for at least every 10 s. */
const SAVE_EVERY_MS = 5_000;
const NOTIFICATION_TITLE = 'Offlead is recording your walk';
const NOTIFICATION_TEXT = 'Tap to go back to your walk.';
const LOG_LINES = 8;
const isNative = Capacitor.isNativePlatform();

type Status = 'idle' | 'starting' | 'recording' | 'stopping' | 'stopped';

interface Recording {
  walk: Walk;
  distance: ReturnType<typeof createDistanceAccumulator>;
  /** True from Start until Stop; fixes are only kept while active. */
  active: boolean;
  stop?: () => Promise<void>;
  /** When the last save (journal + Dexie) was attempted. */
  lastFlushAt?: number;
  saving?: Promise<void>;
  savedPoints: number;
  lastSavedAt?: number;
  /** Points handed to the native journal, and how many it has confirmed. */
  journalQueued: number;
  journaledPoints: number;
  lastJournaledAt?: number;
  journalChain: Promise<void>;
  /** Longest wait between a fix being taken and reaching the page. */
  maxLagMs: number;
  maxGapMs: number;
  /** Longest the page went without a delivery, on the page's clock: catches a stalled WebView. */
  maxDeliveryGapMs: number;
  lastDeliveryAt?: number;
}

interface View {
  points: number;
  distanceM: number;
  rawM: number;
  accuracy?: number;
  lastFixAt?: number;
  savedPoints: number;
  lastSavedAt?: number;
  journaledPoints: number;
  lastJournaledAt?: number;
  maxGapMs: number;
  maxLagMs: number;
  maxDeliveryGapMs: number;
  startedAt?: number;
  endedAt?: number;
}

interface Checks {
  location?: GeoPermission;
  notifications?: NotificationPermissionState;
  power?: PowerStatus;
}

const EMPTY_VIEW: View = {
  points: 0,
  distanceM: 0,
  rawM: 0,
  savedPoints: 0,
  journaledPoints: 0,
  maxGapMs: 0,
  maxLagMs: 0,
  maxDeliveryGapMs: 0,
};

function viewOf(rec: Recording): View {
  const last = rec.walk.track.at(-1);
  return {
    points: rec.walk.track.length,
    distanceM: rec.distance.distanceM,
    rawM: rec.distance.rawM,
    accuracy: last?.accuracy,
    lastFixAt: last?.t,
    savedPoints: rec.savedPoints,
    lastSavedAt: rec.lastSavedAt,
    journaledPoints: rec.journaledPoints,
    lastJournaledAt: rec.lastJournaledAt,
    maxGapMs: rec.maxGapMs,
    maxLagMs: rec.maxLagMs,
    maxDeliveryGapMs: rec.maxDeliveryGapMs,
    startedAt: rec.walk.startedAt,
    endedAt: rec.active ? undefined : rec.walk.endedAt,
  };
}

/** The walk with its totals worked out for `track`, ready to store. */
function withTrack(walk: Walk, track: TrackPoint[], endedAt: number, distanceM: number): Walk {
  const durationSec = Math.max(0, Math.round((endedAt - walk.startedAt) / 1000));
  const rounded = Math.round(distanceM * 10) / 10;
  return {
    ...walk,
    track,
    endedAt,
    durationSec,
    movingSec: durationSec,
    distanceM: rounded,
    stepsEst: Math.round(rounded / DEFAULT_PACE.metresPerStep),
  };
}

/** A copy of the walk being recorded, ready to store. */
function snapshotWalk(rec: Recording, endedAt: number): Walk {
  return withTrack(rec.walk, rec.walk.track.slice(), endedAt, rec.distance.distanceM);
}

function newWalk(startedAt: number): Walk {
  return {
    id: uuidv7(startedAt),
    startedAt,
    endedAt: startedAt,
    durationSec: 0,
    movingSec: 0,
    distanceM: 0,
    stepsEst: 0,
    goal: { kind: 'time', minutes: 40 },
    track: [],
    greenShare: 0,
    parksPassed: [],
    newParks: [],
    schemaVersion: SCHEMA_VERSION,
    syncState: 'local',
  };
}

const km = (m: number) => `${(m / 1000).toFixed(2)} km`;
const seconds = (ms: number) => `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
const ago = (now: number, t?: number) =>
  t === undefined ? '—' : `${Math.max(0, Math.round((now - t) / 1000))} s ago`;
function clock(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const mm = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function readChecks(): Promise<Checks> {
  const checks: Checks = {};
  try {
    checks.location = await geo.permission();
    if (isNative) {
      checks.notifications = await OffleadNative.notificationPermission();
      checks.power = await OffleadNative.powerStatus();
    }
  } catch (error) {
    console.warn(`[T05] checks failed: ${errorText(error)}`);
  }
  return checks;
}

/** Hands points not yet journaled to the native journal; calls run in order. */
function appendJournal(rec: Recording): Promise<void> {
  const from = rec.journalQueued;
  const to = rec.walk.track.length;
  if (!isNative || to <= from) return rec.journalChain;
  rec.journalQueued = to;
  const walkId = rec.walk.id;
  const points = rec.walk.track.slice(from, to);
  rec.journalChain = rec.journalChain
    .then(() => OffleadNative.journalAppend({ walkId, points }))
    .then(
      ({ bytes }) => {
        rec.journaledPoints = to;
        rec.lastJournaledAt = Date.now();
        console.log(
          `[T05] journal points=${to} bytes=${bytes} visibility=${document.visibilityState}`,
        );
      },
      (error: unknown) => console.error(`[T05] journal failed: ${errorText(error)}`),
    );
  return rec.journalChain;
}

/**
 * The latest walk in Dexie. On Android, any points the native journal holds
 * beyond it (the app was killed while Dexie was paused) are folded back in.
 */
async function loadLastWalk(): Promise<{ walk: Walk; recovered: number } | undefined> {
  const walk = await db.walks.orderBy('startedAt').last();
  if (!walk || !isNative) return walk && { walk, recovered: 0 };
  const { points } = await OffleadNative.journalRead({ walkId: walk.id });
  const lastT = walk.track.at(-1)?.t ?? -Infinity;
  const extra = points.filter((p) => p.t > lastT);
  if (!extra.length) return { walk, recovered: 0 };
  const track = [...walk.track, ...extra];
  const recovered = withTrack(walk, track, track.at(-1)!.t, trackDistance(track).distanceM);
  await db.walks.put(recovered);
  return { walk: recovered, recovered: extra.length };
}

const STATUS_LABEL: Record<Status, string> = {
  idle: 'Ready',
  starting: 'Starting…',
  recording: 'Recording',
  stopping: 'Stopping…',
  stopped: 'Stopped',
};

export default function RecordSpike() {
  const recRef = useRef<Recording | null>(null);
  const [status, setStatus] = useState<Status>('idle');
  const [view, setView] = useState<View>(EMPTY_VIEW);
  const [now, setNow] = useState(() => Date.now());
  const [checks, setChecks] = useState<Checks>({});
  const [exportPath, setExportPath] = useState<string>();
  const [lastWalk, setLastWalk] = useState<{
    id: string;
    points: number;
    distanceM: number;
    recovered?: number;
  }>();
  const [log, setLog] = useState<string[]>([]);

  const note = useCallback((message: string) => {
    console.log(`[T05] ${message}`);
    const time = new Date().toLocaleTimeString('en-GB');
    setLog((lines) => [`${time}  ${message}`, ...lines].slice(0, LOG_LINES));
  }, []);

  const refreshChecks = useCallback(() => readChecks().then(setChecks), []);

  const save = useCallback(async (reason: 'interval' | 'timer' | 'stop') => {
    const rec = recRef.current;
    if (!rec) return;
    rec.lastFlushAt = Date.now();
    // The journal goes first and never waits on Dexie, which can be paused.
    void appendJournal(rec).then(() => setView(viewOf(rec)));
    if (rec.saving) {
      // The final save must not be skipped: wait for the one in flight.
      if (reason !== 'stop') return;
      await rec.saving;
    }
    if (reason !== 'stop' && rec.walk.track.length === rec.savedPoints) return;
    const endedAt = rec.active ? (rec.walk.track.at(-1)?.t ?? Date.now()) : rec.walk.endedAt;
    const walk = snapshotWalk(rec, endedAt);
    const startedAt = Date.now();
    const job = db.walks.put(walk).then(
      () => {
        rec.savedPoints = walk.track.length;
        rec.lastSavedAt = Date.now();
        console.log(
          `[T05] saved points=${walk.track.length} distanceM=${walk.distanceM} reason=${reason} ` +
            `tookMs=${rec.lastSavedAt - startedAt} maxGapMs=${rec.maxGapMs} ` +
            `maxDeliveryGapMs=${rec.maxDeliveryGapMs} maxLagMs=${rec.maxLagMs} ` +
            `visibility=${document.visibilityState}`,
        );
        setView(viewOf(rec));
      },
      (error: unknown) => console.error(`[T05] save failed: ${errorText(error)}`),
    );
    rec.saving = job;
    await job;
    rec.saving = undefined;
  }, []);

  const onPoint = useCallback(
    (point: TrackPoint) => {
      const rec = recRef.current;
      if (!rec?.active) return;
      const receivedAt = Date.now();
      if (rec.lastDeliveryAt !== undefined) {
        rec.maxDeliveryGapMs = Math.max(rec.maxDeliveryGapMs, receivedAt - rec.lastDeliveryAt);
      }
      rec.lastDeliveryAt = receivedAt;
      const track = rec.walk.track;
      const prev = track.at(-1);
      if (prev && point.t <= prev.t) return; // repeated or out-of-order fix
      rec.maxLagMs = Math.max(rec.maxLagMs, receivedAt - point.t);
      if (prev) rec.maxGapMs = Math.max(rec.maxGapMs, point.t - prev.t);
      track.push(point);
      rec.distance.add(point);
      if (receivedAt - (rec.lastFlushAt ?? 0) >= SAVE_EVERY_MS) void save('interval');
      setView(viewOf(rec));
    },
    [save],
  );

  // Errors can repeat every second (weak GPS); log each kind once per 30 s.
  const lastErrorRef = useRef<{ key: string; at: number }>(undefined);
  const onError = useCallback(
    (error: Error) => {
      const code = error instanceof GeoError ? error.code : 'failed';
      const key = `${code}:${error.message}`;
      const now = Date.now();
      const last = lastErrorRef.current;
      if (last?.key === key && now - last.at < 30_000) return;
      lastErrorRef.current = { key, at: now };
      note(`Location error (${code}): ${errorText(error)}`);
    },
    [note],
  );

  const start = async () => {
    setStatus('starting');
    setExportPath(undefined);
    try {
      const permission = await geo.requestPermission();
      if (permission !== 'granted') {
        note(`Location is ${permission}. Allow it in Settings, then try again.`);
        setStatus('idle');
        void refreshChecks();
        return;
      }
      void navigator.storage?.persist?.();
      const rec: Recording = {
        walk: newWalk(Date.now()),
        distance: createDistanceAccumulator(),
        active: true,
        savedPoints: 0,
        journalQueued: 0,
        journaledPoints: 0,
        journalChain: Promise.resolve(),
        maxLagMs: 0,
        maxGapMs: 0,
        maxDeliveryGapMs: 0,
      };
      await db.walks.put(snapshotWalk(rec, rec.walk.startedAt));
      recRef.current = rec;
      try {
        rec.stop = await geo.watch(
          {
            background: true,
            notificationTitle: NOTIFICATION_TITLE,
            notificationText: NOTIFICATION_TEXT,
          },
          onPoint,
          onError,
        );
      } catch (error) {
        rec.active = false;
        throw error;
      }
      setView(viewOf(rec));
      setStatus('recording');
      note(`Recording walk ${rec.walk.id}`);
    } catch (error) {
      note(`Couldn't start: ${errorText(error)}`);
      setStatus('idle');
    }
    void refreshChecks();
  };

  const stop = async () => {
    const rec = recRef.current;
    if (!rec?.active) return;
    setStatus('stopping');
    try {
      await rec.stop?.();
    } catch (error) {
      note(`Stop failed: ${errorText(error)}`);
    }
    rec.active = false;
    rec.stop = undefined;
    rec.walk.endedAt = Date.now();
    await save('stop');
    await rec.journalChain;
    // Dexie has the whole walk now, so the journal has done its job.
    if (isNative && rec.savedPoints === rec.walk.track.length) {
      await OffleadNative.journalClear({ walkId: rec.walk.id }).catch((error: unknown) =>
        console.warn(`[T05] couldn't clear the journal: ${errorText(error)}`),
      );
    }
    setView(viewOf(rec));
    setLastWalk({
      id: rec.walk.id,
      points: rec.walk.track.length,
      distanceM: rec.distance.distanceM,
    });
    setStatus('stopped');
    note(`Stopped: ${rec.walk.track.length} points, ${km(rec.distance.distanceM)}`);
  };

  const exportWalk = async () => {
    const id = recRef.current?.walk.id ?? lastWalk?.id;
    try {
      const walk = id ? await db.walks.get(id) : undefined;
      if (!walk) {
        note('Nothing to export yet.');
        return;
      }
      const name = `walk-${walk.id}.geojson`;
      const rec = recRef.current;
      const pageStats: Record<string, number> =
        rec?.walk.id === walk.id
          ? { maxDeliveryGapMs: rec.maxDeliveryGapMs, maxLagMs: rec.maxLagMs }
          : {};
      const data = JSON.stringify(walkToGeoJSON(walk, pageStats));
      if (isNative) {
        const { path } = await OffleadNative.writeTextFile({ name, data });
        setExportPath(path);
        note(`Exported ${walk.track.length} points to ${path}`);
      } else {
        const url = URL.createObjectURL(new Blob([data], { type: 'application/geo+json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        link.click();
        URL.revokeObjectURL(url);
        note(`Downloaded ${name} (${walk.track.length} points)`);
      }
    } catch (error) {
      note(`Export failed: ${errorText(error)}`);
    }
  };

  // Clock for the "x s ago" figures, plus a backup save while recording. The
  // tick log shows whether timers keep running with the screen off.
  useEffect(() => {
    let ticks = 0;
    const id = setInterval(() => {
      setNow(Date.now());
      if (++ticks % 30 === 0)
        console.log(`[T05] tick=${ticks} visibility=${document.visibilityState}`);
      const rec = recRef.current;
      if (rec?.active && Date.now() - (rec.lastFlushAt ?? 0) >= SAVE_EVERY_MS) void save('timer');
    }, 1000);
    return () => clearInterval(id);
  }, [save]);

  // The last saved walk survives a restart, so it can still be exported.
  useEffect(() => {
    let cancelled = false;
    loadLastWalk()
      .then((last) => {
        if (cancelled || !last) return;
        const { walk, recovered } = last;
        setLastWalk({
          id: walk.id,
          points: walk.track.length,
          distanceM: walk.distanceM,
          recovered,
        });
        if (recovered) {
          console.log(
            `[T05] recovered points=${recovered} total=${walk.track.length} walk=${walk.id}`,
          );
          const time = new Date().toLocaleTimeString('en-GB');
          setLog((lines) => [`${time}  Recovered ${recovered} points from the journal`, ...lines]);
        }
      })
      .catch((error: unknown) => console.warn(`[T05] couldn't read walks: ${errorText(error)}`));
    void readChecks().then((next) => {
      if (!cancelled) setChecks(next);
    });
    const onVisibility = () => {
      console.log(`[T05] visibility=${document.visibilityState}`);
      if (document.visibilityState === 'visible') void refreshChecks();
    };
    // Page Lifecycle: does the WebView freeze the page while hidden?
    const onFreeze = () => console.log('[T05] lifecycle=freeze');
    const onResume = () => console.log('[T05] lifecycle=resume');
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('freeze', onFreeze);
    document.addEventListener('resume', onResume);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('freeze', onFreeze);
      document.removeEventListener('resume', onResume);
    };
  }, [refreshChecks]);

  const recording = status === 'recording';
  const elapsed = view.startedAt === undefined ? 0 : (view.endedAt ?? now) - view.startedAt;
  const stats: { label: string; value: string; sub?: string }[] = [
    {
      label: 'Points',
      value: String(view.points),
      sub: isNative
        ? `saved ${view.savedPoints} · journal ${view.journaledPoints}`
        : `saved ${view.savedPoints}`,
    },
    { label: 'Distance', value: km(view.distanceM), sub: `raw ${km(view.rawM)}` },
    {
      label: 'Last accuracy',
      value: view.accuracy === undefined ? '—' : `${Math.round(view.accuracy)} m`,
      sub: `fix ${ago(now, view.lastFixAt)}`,
    },
    { label: 'Time', value: clock(elapsed), sub: `saved ${ago(now, view.lastSavedAt)}` },
    { label: 'Longest gap', value: seconds(view.maxGapMs), sub: 'between fixes' },
    {
      label: 'Longest wait',
      value: seconds(view.maxDeliveryGapMs),
      sub: `page side · lag ${seconds(Math.max(0, view.maxLagMs))}`,
    },
  ];
  const checkRows: [string, string, boolean][] = isNative
    ? [
        ['Location', checks.location ?? '…', checks.location === 'granted'],
        [
          'Notifications',
          checks.notifications
            ? `${checks.notifications.notifications}${checks.notifications.enabled ? '' : ' (turned off)'}`
            : '…',
          checks.notifications?.notifications === 'granted' && checks.notifications.enabled,
        ],
        [
          'Battery optimisation',
          checks.power
            ? checks.power.ignoringBatteryOptimizations
              ? 'off (unrestricted)'
              : 'on'
            : '…',
          checks.power?.ignoringBatteryOptimizations ?? false,
        ],
        [
          'Battery saver',
          checks.power ? (checks.power.powerSaveMode ? 'on' : 'off') : '…',
          checks.power ? !checks.power.powerSaveMode : false,
        ],
      ]
    : [['Location', checks.location ?? '…', checks.location === 'granted']];

  return (
    <main className="spike mx-auto min-h-dvh max-w-[560px] bg-(--bg) px-4 font-sans text-(--text)">
      <header className="mb-4">
        <p className="text-sm font-semibold text-(--muted)">Spike T5 · not the real app</p>
        <h1 className="text-2xl leading-tight font-black">Screen-off recording</h1>
      </header>

      <p
        role="status"
        aria-live="polite"
        className="mb-4 inline-flex items-center gap-2 rounded-full bg-(--surface) px-3 py-1 text-sm font-bold"
      >
        <span
          aria-hidden="true"
          className={`inline-block size-2.5 rounded-full ${recording ? 'bg-(--accent)' : status === 'stopped' ? 'bg-(--success)' : 'bg-(--muted)'}`}
        />
        {STATUS_LABEL[status]}
      </p>

      <dl className="mb-5 grid grid-cols-2 gap-3">
        {stats.map((stat) => (
          <div key={stat.label} className="rounded-2xl bg-(--surface) px-4 py-3">
            <dt className="text-xs font-semibold tracking-wide text-(--muted) uppercase">
              {stat.label}
            </dt>
            <dd className="text-2xl font-black tabular-nums">{stat.value}</dd>
            {stat.sub && <dd className="text-xs text-(--muted) tabular-nums">{stat.sub}</dd>}
          </div>
        ))}
      </dl>

      <div className="mb-3 grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => void start()}
          disabled={status === 'starting' || recording || status === 'stopping'}
          className="min-h-12 rounded-xl bg-(--primary) text-lg font-bold text-(--on-primary) shadow-[0_4px_0_var(--primary-lip)] disabled:opacity-40 disabled:shadow-none"
        >
          Start
        </button>
        <button
          type="button"
          onClick={() => void stop()}
          disabled={!recording}
          className="min-h-12 rounded-xl border-2 border-(--error) bg-(--bg) text-lg font-bold text-(--error) disabled:opacity-40"
        >
          Stop
        </button>
      </div>
      <button
        type="button"
        onClick={() => void exportWalk()}
        disabled={recording || (!lastWalk && view.points === 0)}
        className="mb-2 min-h-12 w-full rounded-xl bg-(--primary-soft) text-lg font-bold text-(--primary) disabled:opacity-40"
      >
        Export GeoJSON
      </button>
      <p className="mb-5 text-sm break-all text-(--muted)">
        {exportPath
          ? `Saved to ${exportPath}`
          : lastWalk
            ? `Last walk on this device: ${lastWalk.points} points, ${km(lastWalk.distanceM)}` +
              (lastWalk.recovered ? ` (${lastWalk.recovered} recovered from the journal)` : '')
            : 'No walks on this device yet.'}
      </p>

      <section
        aria-labelledby="checks"
        className="mb-5 rounded-2xl border border-(--border) px-4 py-3"
      >
        <h2 id="checks" className="mb-2 text-sm font-bold">
          {isNative ? 'Phone checks' : 'Browser checks'}
        </h2>
        <ul className="space-y-1 text-sm">
          {checkRows.map(([label, value, ok]) => (
            <li key={label} className="flex justify-between gap-3">
              <span>{label}</span>
              <span className={`font-semibold ${ok ? 'text-(--success)' : 'text-(--warning)'}`}>
                {value}
              </span>
            </li>
          ))}
        </ul>
        {!isNative && (
          <p className="mt-2 text-xs text-(--muted)">On the web, recording needs the screen on.</p>
        )}
      </section>

      <section aria-labelledby="log">
        <h2 id="log" className="mb-1 text-sm font-bold">
          Log
        </h2>
        <ol className="space-y-0.5 font-mono text-xs break-all text-(--muted)">
          {log.length ? (
            log.map((line, i) => <li key={`${i}-${line}`}>{line}</li>)
          ) : (
            <li>Nothing yet.</li>
          )}
        </ol>
      </section>
    </main>
  );
}
