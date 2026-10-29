// The walk draft: a `Walk` with `recording: true` that holds raw fixes only
// (lat, lng, t, accuracy), never the filter's kept points (CORE-W2). The
// summary re-filters the saved raw track, so the filter can improve later.
import { SCHEMA_VERSION, type LatLng, type Loop, type TrackPoint, type Walk } from '@offlead/core';
import { isValidPoint, uuidv7 } from './trackUtils';

export type Pause = NonNullable<Walk['pauses']>[number];

/** A pause that has begun but not ended is stored with `to === from`. */
export const isOpenPause = (p: Pause) => p.to === p.from;

export function newDraft(startedAt: number, loop: Loop | null, startPoint?: LatLng | null): Walk {
  const minutes = loop ? Math.max(1, Math.round(loop.estDurationSec / 60)) : 40;
  return {
    id: uuidv7(startedAt),
    startedAt,
    endedAt: 0,
    durationSec: 0,
    movingSec: 0,
    distanceM: 0,
    stepsEst: 0,
    goal: { kind: 'time', minutes },
    track: [],
    greenShare: 0,
    parksPassed: [],
    newParks: [],
    ...(loop ? { loopId: loop.id } : {}),
    ...(startPoint ? { startPoint } : {}),
    pauses: [],
    schemaVersion: SCHEMA_VERSION,
    syncState: 'local',
    recording: true,
  };
}

/** True when `t` falls inside a pause (an open one runs to the end of time). */
export function inPause(t: number, pauses: readonly Pause[]): boolean {
  return pauses.some((p) => t >= p.from && (isOpenPause(p) || t < p.to));
}

/** Milliseconds paused up to `now`, counting an open pause to `now`. */
export function pausedMs(pauses: readonly Pause[], now: number): number {
  let total = 0;
  for (const p of pauses) total += Math.max(0, (isOpenPause(p) ? now : p.to) - p.from);
  return total;
}

/**
 * Walking time so far: wall clock from the start, less every pause. Pauses are in the fix's
 * clock (review N7): `pauseClockOffsetMs` (the recorder's `clockOffsetMs`) puts `now` on it.
 */
export function elapsedMs(
  startedAt: number,
  pauses: readonly Pause[],
  now: number,
  pauseClockOffsetMs = 0,
): number {
  return Math.max(0, now - startedAt - pausedMs(pauses, now + pauseClockOffsetMs));
}

/**
 * Merges journal fixes into a track: the union by time `t` (the track's own
 * point wins a tie), sorted, invalid points and points inside a pause dropped.
 * Idempotent. `added` counts the fixes the track didn't have; `inserted` is
 * true when one of them is earlier than the track's last fix (so a streaming
 * consumer must replay rather than append).
 */
export function mergeFixes(
  track: readonly TrackPoint[],
  journal: readonly unknown[],
  pauses: readonly Pause[] = [],
): { track: TrackPoint[]; added: number; inserted: boolean } {
  const byTime = new Map<number, TrackPoint>();
  for (const point of track) byTime.set(point.t, point);
  const lastT = track.at(-1)?.t ?? -Infinity;
  let added = 0;
  let inserted = false;
  for (const point of journal) {
    if (!isValidPoint(point) || byTime.has(point.t) || inPause(point.t, pauses)) continue;
    byTime.set(point.t, { lat: point.lat, lng: point.lng, t: point.t, accuracy: point.accuracy });
    added++;
    if (point.t < lastT) inserted = true;
  }
  if (!added) return { track: track.slice(), added: 0, inserted: false };
  return { track: [...byTime.values()].sort((a, b) => a.t - b.t), added, inserted };
}
