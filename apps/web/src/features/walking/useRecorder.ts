import type { Line, LatLng, Loop, Walk } from '@offlead/core';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { db } from '../../lib/db/schema';
import { prefetchLoopTiles } from '../../lib/map/prefetch';
import { geo } from '../../lib/platform/geo';
import { finishWalk } from '../summary/finishWalk';
import { decodeLoopLine } from '../loops/polyline';
import { Capacitor } from '@capacitor/core';
import { saveCadenceMs, WalkRecorder, type RecorderView } from './WalkRecorder';

/** What the screen is going to record: a new walk, or a draft being resumed. */
export type RecordingPlan =
  { kind: 'start'; loop: Loop; start: LatLng } | { kind: 'resume'; draft: Walk; loop: Loop | null };

export function lineOf(loop: Loop | null): Line | null {
  if (!loop) return null;
  const line = decodeLoopLine(loop.geometry);
  return line.length >= 2 ? line : null;
}

function createRecorder(plan: RecordingPlan): WalkRecorder {
  const loop = plan.loop;
  return new WalkRecorder(
    {
      loop,
      line: lineOf(loop),
      start: plan.kind === 'start' ? plan.start : (plan.draft.startPoint ?? loop?.start ?? null),
    },
    {
      db,
      geo,
      now: () => Date.now(),
      prefetch: prefetchLoopTiles,
      finish: (walkId, endedAt, clockOffsetMs) =>
        finishWalk(walkId, endedAt, undefined, clockOffsetMs),
      saveEveryMs: saveCadenceMs(Capacitor.isNativePlatform()),
    },
  );
}

/** How many times each recorder's screen has mounted or unmounted, to tell StrictMode's remount from a real unmount. */
const mounts = new WeakMap<WalkRecorder, number>();

/**
 * Owns one `WalkRecorder` for the screen's lifetime: starts (or resumes) it on
 * mount, and stops it, leaving the draft for the recovery prompt, on unmount.
 * StrictMode mounts, unmounts and remounts at once; disposing waits a
 * microtask, and the remount cancels it, so the walk isn't stopped or started twice.
 */
export function useRecorder(plan: RecordingPlan): { recorder: WalkRecorder; view: RecorderView } {
  const [recorder] = useState(() => createRecorder(plan));
  useEffect(() => {
    mounts.set(recorder, (mounts.get(recorder) ?? 0) + 1);
    void (plan.kind === 'start' ? recorder.start() : recorder.resume(plan.draft));
    return () => {
      const mine = (mounts.get(recorder) ?? 0) + 1;
      mounts.set(recorder, mine);
      queueMicrotask(() => {
        if (mounts.get(recorder) === mine) recorder.dispose();
      });
    };
    // The plan is fixed for the screen's life: a new walk is a new screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recorder]);
  const view = useSyncExternalStore(recorder.subscribe, recorder.getSnapshot);
  return { recorder, view };
}

/** The current time, refreshed every `everyMs` while `active`. */
export function useNow(everyMs: number, active = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs, active]);
  return now;
}
