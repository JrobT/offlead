import { useEffect, useRef, useState, type RefObject } from 'react';
import type { Bounds, WalkMapHandle } from '../../lib/map';

/**
 * What the screen publishes about the map's camera, as data attributes, so a
 * test can wait on the app's own events rather than on the clock:
 *
 * - `moves`: how many camera moves have finished (a jump or a fly);
 * - `lastMoveMs`: how long the last one took by the page's clock, about 600 for
 *   a fly (DESIGN.md §5) and 0 for a jump;
 * - `moving`: a move is under way;
 * - `view`: the part of the map the sheet doesn't cover, as bounds, after the last move: a loop
 *   inside it is really in view, not hidden under the sheet;
 * - `idle`: MapLibre has drawn everything it has (tiles in, no move under way).
 */
export interface MapSignals {
  moves: number;
  lastMoveMs: number;
  moving: boolean;
  view: Bounds | null;
  idle: boolean;
}

const IDLE: MapSignals = { moves: 0, lastMoveMs: 0, moving: false, view: null, idle: false };

/** True when `inner` lies wholly inside `outer`. */
export function contains(outer: Bounds | null, inner: Bounds | null): boolean {
  if (!outer || !inner) return false;
  return (
    inner[0][0] >= outer[0][0] &&
    inner[0][1] >= outer[0][1] &&
    inner[1][0] <= outer[1][0] &&
    inner[1][1] <= outer[1][1]
  );
}

/**
 * Listens to the map's `movestart` and `moveend`. The map is created inside the
 * lazy `WalkMap` chunk, after this screen has mounted, so this waits a frame at
 * a time until the handle has one. (A map `onReady` callback would remove the
 * wait; `WalkMap` is T8's, so the screen doesn't ask for one.)
 */
export function useMapSignals(
  handle: RefObject<WalkMapHandle | null>,
  /** How much of the map's bottom edge a sheet covers, in px. */
  coveredBottom = 0,
): MapSignals {
  const [signals, setSignals] = useState<MapSignals>(IDLE);
  const covered = useRef(coveredBottom);
  useEffect(() => {
    covered.current = coveredBottom;
  });

  useEffect(() => {
    let frame = 0;
    let detach: (() => void) | undefined;
    const attach = () => {
      const map = handle.current?.map;
      if (!map) {
        frame = requestAnimationFrame(attach);
        return;
      }
      let startedAt = 0;
      const bounds = (): Bounds => {
        const box = map.getContainer();
        const sw = map.unproject([0, Math.max(0, box.clientHeight - covered.current)]);
        const ne = map.unproject([box.clientWidth, 0]);
        return [
          [sw.lng, sw.lat],
          [ne.lng, ne.lat],
        ];
      };
      const onStart = () => {
        startedAt = performance.now();
        setSignals((s) => ({ ...s, moving: true, idle: false }));
      };
      const onBusy = () => setSignals((s) => (s.idle ? { ...s, idle: false } : s));
      const onIdle = () => setSignals((s) => (s.idle ? s : { ...s, idle: true }));
      const onEnd = () => {
        const took = Math.round(performance.now() - startedAt);
        setSignals((s) => ({
          ...s,
          moves: s.moves + 1,
          lastMoveMs: took,
          moving: false,
          view: bounds(),
        }));
      };
      map.on('movestart', onStart);
      map.on('moveend', onEnd);
      map.on('dataloading', onBusy);
      map.on('idle', onIdle);
      setSignals((s) => ({ ...s, view: bounds(), idle: map.loaded() && !map.isMoving() }));
      detach = () => {
        map.off('movestart', onStart);
        map.off('moveend', onEnd);
        map.off('dataloading', onBusy);
        map.off('idle', onIdle);
      };
    };
    attach();
    return () => {
      cancelAnimationFrame(frame);
      detach?.();
    };
  }, [handle]);

  return signals;
}
