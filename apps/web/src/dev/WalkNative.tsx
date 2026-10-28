// /dev/walk-native: T14's harness for the Android walk recorder. Dev only
// (left out of production builds; see app/dev/registry.ts). Dev surface:
// strings stay inline.
//
// It does what the walking screen (T12) does with the platform contracts, so
// the native side can be proven before that screen lands:
//
// - on mount, re-attaches to a recording that is still running, then folds
//   every native journal into its Dexie walk, clears it once that commit is
//   done, and deletes orphans (journals with no walk);
// - Start writes the Dexie draft first, then geo.watch({ background, walkId })
//   (the recorder journals every fix natively), prefetches the loop's tiles,
//   and updates the notification once;
// - Stop folds the journal in (anything the page missed), commits, clears.
//
// It also shows the T05 test loop on the map with the live track, the tile
// cache's hit counts, and PowerNotice. apps/web/scripts/record-spike/drive.mjs
// drives it (HARNESS=walk-native): it taps "Start", "Stop" and "Export GeoJSON"
// and reads the `[T14]` console lines and the recorder's `[walk]` lines from
// logcat. No coordinates are logged.
import { Capacitor } from '@capacitor/core';
import {
  encodePolyline,
  SCHEMA_VERSION,
  type Line,
  type Loop,
  type TrackPoint,
  type Walk,
} from '@offlead/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PowerNotice } from '../features/walking/PowerNotice';
import { db } from '../lib/db/schema';
import { WalkMap, type BasemapStatus, type WalkMapHandle } from '../lib/map';
import { prefetchLoopTiles } from '../lib/map/prefetch';
import { TILE_CACHE, tileCacheEnabled, tileCacheStats } from '../lib/map/tileCache';
import { geo } from '../lib/platform/geo';
import { OffleadNative } from '../lib/platform/offleadNative';
import { WalkRecorder } from '../lib/platform/walkRecorder';
import {
  createDistanceAccumulator,
  foldJournal,
  uuidv7,
  walkToGeoJSON,
  withTrack,
} from '../spike/track';
import { isOnline } from '../lib/platform/network';

const isNative = Capacitor.isNativePlatform();
const SAVE_EVERY_MS = 5_000;
const LOG_LINES = 8;

// The T05 fed route (apps/web/scripts/record-spike/route.mjs): OpenStreetMap's
// Clapham Common outline, scaled about its centre to 2.90 km. Never anyone's
// real walk.
const OUTLINE: Line = [
  [-0.14163, 51.45953],
  [-0.14341, 51.46115],
  [-0.14791, 51.46125],
  [-0.15618, 51.46121],
  [-0.15643, 51.45975],
  [-0.15422, 51.45716],
  [-0.15113, 51.45573],
  [-0.14814, 51.45645],
  [-0.14521, 51.45699],
  [-0.14552, 51.45759],
  [-0.14274, 51.45815],
];

function haversine([lng1, lat1]: [number, number], [lng2, lat2]: [number, number]) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function testLoopLine(targetM = 2900): Line {
  let ring = OUTLINE;
  for (let pass = 0; pass < 2; pass++) {
    const closed = [...ring, ring[0]!];
    let length = 0;
    for (let i = 1; i < closed.length; i++) length += haversine(closed[i - 1]!, closed[i]!);
    const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length;
    const cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
    const f = targetM / length;
    ring = ring.map(([x, y]) => [cx + (x - cx) * f, cy + (y - cy) * f]);
  }
  return [...ring, ring[0]!];
}

function testLoop(line: Line): Loop {
  const geometry = encodePolyline(line);
  return {
    id: 'test-loop-clapham',
    geometry,
    distanceM: 2900,
    estDurationSec: 2400,
    greenShare: 0.9,
    offLead: { score: 0, confidence: 0, source: 'estimate' },
    pins: [],
    parksPassed: [],
    autoName: 'Test loop',
    seed: 0,
    start: { lat: line[0]![1], lng: line[0]![0] },
    createdAt: 0,
  };
}

function newWalk(startedAt: number): Walk {
  return {
    id: uuidv7(startedAt),
    startedAt,
    endedAt: 0,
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
    loopId: 'test-loop-clapham',
    recording: true,
  };
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const km = (m: number) => `${(m / 1000).toFixed(2)} km`;
const s1 = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
function log(message: string) {
  console.log(`[T14] ${message}`);
}

interface Recording {
  walk: Walk;
  distance: ReturnType<typeof createDistanceAccumulator>;
  active: boolean;
  stop?: () => Promise<void>;
  lastFlushAt: number;
  saving?: Promise<void>;
  savedPoints: number;
  maxGapMs: number;
  maxDeliveryGapMs: number;
  lastDeliveryAt?: number;
  delivered: number;
}

type Status = 'idle' | 'starting' | 'recording' | 'stopping' | 'stopped';

/** Every journal on disk into its Dexie walk; clears each after the commit; deletes orphans. */
async function recoverJournals(): Promise<{ walkId: string; recovered: number; total: number }[]> {
  const results = [];
  for (const walkId of await geo.journal.list()) {
    const walk = await db.walks.get(walkId);
    if (!walk) {
      await geo.journal.clear(walkId);
      log(`orphan journal deleted walk=${walkId}`);
      continue;
    }
    const points = await geo.journal.read(walkId);
    const folded = foldJournal(walk, points);
    if (folded.recovered) await db.walks.put(folded.walk);
    await geo.journal.clear(walkId);
    log(`recovered points=${folded.recovered} total=${folded.walk.track.length} walk=${walkId}`);
    results.push({ walkId, recovered: folded.recovered, total: folded.walk.track.length });
  }
  return results;
}

export default function WalkNative() {
  const line = useMemo(() => testLoopLine(), []);
  const loop = useMemo(() => testLoop(line), [line]);
  const recRef = useRef<Recording | null>(null);
  const mapRef = useRef<WalkMapHandle>(null);
  const [status, setStatus] = useState<Status>('idle');
  const [track, setTrack] = useState<TrackPoint[]>([]);
  const [stats, setStats] = useState({
    points: 0,
    distanceM: 0,
    saved: 0,
    maxGapMs: 0,
    maxDeliveryGapMs: 0,
  });
  const [notes, setNotes] = useState<string[]>([]);
  const [mapKey, setMapKey] = useState(0);
  const [basemap, setBasemap] = useState<BasemapStatus>('loading');
  const [cacheLine, setCacheLine] = useState('');
  const [lastWalkId, setLastWalkId] = useState<string>();

  const note = useCallback((message: string) => {
    log(message);
    const time = new Date().toLocaleTimeString('en-GB');
    setNotes((lines) => [`${time}  ${message}`, ...lines].slice(0, LOG_LINES));
  }, []);

  const refreshCacheLine = useCallback(() => {
    setCacheLine(
      `cache hits ${tileCacheStats.cacheHits} · fetch ${tileCacheStats.network} · failed ${tileCacheStats.failed}` +
        Object.entries(tileCacheStats.failures)
          .map(([kind, n]) => ` (${kind} ×${n})`)
          .join(''),
    );
  }, []);

  const show = (rec: Recording) => {
    setTrack(rec.walk.track.slice());
    setStats({
      points: rec.walk.track.length,
      distanceM: rec.distance.distanceM,
      saved: rec.savedPoints,
      maxGapMs: rec.maxGapMs,
      maxDeliveryGapMs: rec.maxDeliveryGapMs,
    });
  };

  const save = useCallback(async (reason: 'interval' | 'stop') => {
    const rec = recRef.current;
    if (!rec) return;
    rec.lastFlushAt = Date.now();
    if (rec.saving) {
      if (reason !== 'stop') return;
      await rec.saving;
    }
    const endedAt = rec.walk.track.at(-1)?.t ?? Date.now();
    const walk: Walk = {
      ...withTrack(rec.walk, rec.walk.track.slice(), endedAt, rec.distance.distanceM),
      recording: rec.active,
    };
    const started = Date.now();
    const job = db.walks.put(walk).then(
      () => {
        rec.savedPoints = walk.track.length;
        log(
          `saved points=${walk.track.length} distanceM=${walk.distanceM} reason=${reason} ` +
            `tookMs=${Date.now() - started} visibility=${document.visibilityState}`,
        );
      },
      (error: unknown) => console.error(`[T14] save failed: ${errorText(error)}`),
    );
    rec.saving = job;
    await job;
    rec.saving = undefined;
  }, []);

  const onPoint = useCallback(
    (point: TrackPoint) => {
      const rec = recRef.current;
      if (!rec?.active) return;
      const now = Date.now();
      if (rec.lastDeliveryAt !== undefined)
        rec.maxDeliveryGapMs = Math.max(rec.maxDeliveryGapMs, now - rec.lastDeliveryAt);
      rec.lastDeliveryAt = now;
      const prev = rec.walk.track.at(-1);
      if (prev && point.t <= prev.t) return;
      if (prev) rec.maxGapMs = Math.max(rec.maxGapMs, point.t - prev.t);
      rec.walk.track.push(point);
      rec.distance.add(point);
      if (++rec.delivered % 30 === 0)
        log(`delivered n=${rec.delivered} visibility=${document.visibilityState}`);
      if (rec.delivered === 20)
        void geo.updateNotification('Recording your walk', '{time} · {distance} · test loop');
      if (now - rec.lastFlushAt >= SAVE_EVERY_MS) void save('interval');
      show(rec);
    },
    [save],
  );

  const attach = useCallback(
    async (walk: Walk) => {
      const rec: Recording = {
        walk,
        distance: createDistanceAccumulator(),
        active: true,
        lastFlushAt: Date.now(),
        savedPoints: walk.track.length,
        maxGapMs: 0,
        maxDeliveryGapMs: 0,
        delivered: 0,
      };
      for (const p of walk.track) rec.distance.add(p);
      recRef.current = rec;
      rec.stop = await geo.watch({ background: true, walkId: walk.id }, onPoint, (error) =>
        note(`Location error: ${errorText(error)}`),
      );
      setLastWalkId(walk.id);
      show(rec);
      setStatus('recording');
    },
    [note, onPoint],
  );

  // drive.mjs (OFFLINE=1) moves the map over CDP.
  useEffect(() => {
    const w = window as unknown as { __walkMap?: WalkMapHandle | null };
    const timer = setInterval(() => {
      w.__walkMap = mapRef.current;
    }, 500);
    return () => {
      clearInterval(timer);
      w.__walkMap = null;
    };
  }, []);

  // Launch: re-attach to a recording still running, then recover every journal.
  useEffect(() => {
    if (!isNative) return;
    let cancelled = false;
    void (async () => {
      try {
        const running = await WalkRecorder.status();
        const draft =
          running.recording && running.walkId ? await db.walks.get(running.walkId) : undefined;
        if (draft && !cancelled) {
          note(`Re-attached to the recording of ${draft.id}`);
          await attach(draft);
        }
        for (const r of await recoverJournals()) {
          if (r.recovered)
            note(`Recovered ${r.recovered} points from the journal (${r.total} in all)`);
          setLastWalkId((id) => id ?? r.walkId);
          const rec = recRef.current;
          const walk = rec?.walk.id === r.walkId ? await db.walks.get(r.walkId) : undefined;
          if (rec && walk) {
            // The re-attached walk: add what the journal held to the live track.
            rec.walk = foldJournal(rec.walk, walk.track).walk;
            rec.distance = createDistanceAccumulator();
            for (const p of rec.walk.track) rec.distance.add(p);
            show(rec);
          }
        }
      } catch (error) {
        note(`Launch check failed: ${errorText(error)}`);
      }
    })();
    const onVisibility = () => log(`visibility=${document.visibilityState}`);
    const onFreeze = () => log('lifecycle=freeze');
    const onResume = () => log('lifecycle=resume');
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('freeze', onFreeze);
    document.addEventListener('resume', onResume);
    const timer = setInterval(refreshCacheLine, 1000);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('freeze', onFreeze);
      document.removeEventListener('resume', onResume);
      clearInterval(timer);
    };
  }, [attach, note, refreshCacheLine]);

  const start = async () => {
    setStatus('starting');
    try {
      if ((await geo.requestPermission()) !== 'granted') throw new Error('Location not allowed');
      const walk = newWalk(Date.now());
      await db.walks.put(walk); // the draft first, so a journal never lacks its walk
      await attach(walk);
      note(`Recording walk ${walk.id}`);
      // As the walking screen does: not awaited, never throws. It logs "[map] prefetch: …".
      if (tileCacheEnabled()) void prefetchLoopTiles(loop).then(() => note('Prefetch done'));
    } catch (error) {
      note(`Couldn't start: ${errorText(error)}`);
      setStatus('idle');
    }
  };

  const stop = async () => {
    const rec = recRef.current;
    if (!rec?.active) return;
    setStatus('stopping');
    try {
      await rec.stop?.();
    } catch (error) {
      note(`Couldn't stop: ${errorText(error)}. Tap Stop again.`);
      setStatus('recording');
      return;
    }
    // Anything the page missed is in the journal: fold it in, commit, clear.
    const folded = foldJournal(rec.walk, await geo.journal.read(rec.walk.id));
    rec.walk = folded.walk;
    rec.distance = createDistanceAccumulator();
    for (const p of rec.walk.track) rec.distance.add(p);
    rec.active = false;
    await save('stop');
    if (rec.savedPoints === rec.walk.track.length) await geo.journal.clear(rec.walk.id);
    show(rec);
    setStatus('stopped');
    note(
      `Stopped: ${rec.walk.track.length} points (${folded.recovered} from the journal), ${km(rec.distance.distanceM)}`,
    );
  };

  const exportWalk = async () => {
    const id =
      recRef.current?.walk.id ?? lastWalkId ?? (await db.walks.orderBy('startedAt').last())?.id;
    const walk = id ? await db.walks.get(id) : undefined;
    if (!walk) return note('Nothing to export yet.');
    const rec = recRef.current;
    const extra: Record<string, number> =
      rec?.walk.id === walk.id ? { maxDeliveryGapMs: rec.maxDeliveryGapMs } : {};
    // A walk from the real walking screen: its loop's length is the planned distance.
    const planned = walk.loopId ? await db.loops.get(walk.loopId) : undefined;
    if (planned) extra.loopDistanceM = planned.distanceM;
    const data = JSON.stringify(walkToGeoJSON(walk, extra));
    try {
      const { path } = await OffleadNative.writeTextFile({ name: `walk-${walk.id}.geojson`, data });
      note(`Exported ${walk.track.length} points to ${path}`);
    } catch (error) {
      note(`Export failed: ${errorText(error)}`);
    }
  };

  const clearTileCache = async () => {
    await caches.delete(TILE_CACHE);
    note('Tile cache cleared');
  };

  const reloadMap = () => {
    tileCacheStats.cacheHits = 0;
    tileCacheStats.network = 0;
    tileCacheStats.failed = 0;
    tileCacheStats.failures = {};
    setMapKey((k) => k + 1);
    note(`Map reloaded (online=${isOnline()})`);
  };

  const position = track.at(-1);
  const recording = status === 'recording';
  const button = 'min-h-touch rounded-md px-space-3 text-small font-semibold disabled:opacity-40';

  return (
    <main className="flex h-dvh flex-col bg-bg text-text">
      <header className="px-space-3 pt-[max(var(--ol-space-2),var(--safe-area-inset-top,0px))]">
        <p className="text-caption font-semibold text-text-muted">T14 harness · not the real app</p>
        <h1 className="text-subtitle font-black">Walk recorder</h1>
        <p className="text-caption text-text-muted tabular-nums">
          {status} · {stats.points} points (saved {stats.saved}) · {km(stats.distanceM)} · gap{' '}
          {s1(stats.maxGapMs)} · page wait {s1(stats.maxDeliveryGapMs)}
        </p>
        <p className="text-caption text-text-muted tabular-nums" data-testid="tile-cache">
          basemap {basemap} · {cacheLine}
        </p>
      </header>
      <div className="px-space-3 pt-space-2">
        <PowerNotice />
      </div>
      <WalkMap
        key={mapKey}
        ref={mapRef}
        className="min-h-0 flex-1"
        aria-label="Test loop map"
        route={line}
        animateRoute={false}
        position={position ? [position.lng, position.lat] : null}
        track={track.length > 1 ? track.map((p) => [p.lng, p.lat]) : null}
        padding={{ top: 24, bottom: 24, left: 24, right: 24 }}
        onBasemapStatus={setBasemap}
      />
      <section className="flex flex-col gap-space-2 px-space-3 pt-space-2 pb-[max(var(--ol-space-2),var(--safe-area-inset-bottom,0px))]">
        <div className="grid grid-cols-3 gap-space-2">
          <button
            type="button"
            onClick={() => void start()}
            disabled={status !== 'idle' && status !== 'stopped'}
            className={`${button} bg-primary text-on-primary`}
          >
            Start
          </button>
          <button
            type="button"
            onClick={() => void stop()}
            disabled={!recording}
            className={`${button} border-2 border-error text-error`}
          >
            Stop
          </button>
          <button
            type="button"
            onClick={() => void exportWalk()}
            disabled={recording}
            className={`${button} bg-primary-soft text-primary`}
          >
            Export GeoJSON
          </button>
        </div>
        <div className="grid grid-cols-2 gap-space-2">
          <button type="button" onClick={reloadMap} className={`${button} bg-surface`}>
            Reload map
          </button>
          <button
            type="button"
            onClick={() => void clearTileCache()}
            className={`${button} bg-surface`}
          >
            Clear tile cache
          </button>
        </div>
        <ol className="font-mono text-caption break-all text-text-muted">
          {notes.map((line, i) => (
            <li key={`${i}-${line}`}>{line}</li>
          ))}
        </ol>
      </section>
    </main>
  );
}
