import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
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
 * - `routeBox`: where the loop is on the screen after the last move, in px from the map's
 *   top-left corner, as [left, top, right, bottom] (null with no loop). A test checks it against
 *   the sheet and the buttons, so "the loop is in view" is a measurement, not a hope;
 * - `idle`: MapLibre has drawn everything it has (tiles in, no move under way).
 */
export interface MapSignals {
  moves: number;
  lastMoveMs: number;
  moving: boolean;
  view: Bounds | null;
  routeBox: [number, number, number, number] | null;
  idle: boolean;
}

const IDLE: MapSignals = {
  moves: 0,
  lastMoveMs: 0,
  moving: false,
  view: null,
  routeBox: null,
  idle: false,
};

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
  /** The loop on show, for `routeBox`. */
  loopBounds: Bounds | null = null,
): MapSignals {
  const [signals, setSignals] = useState<MapSignals>(IDLE);
  const covered = useRef(coveredBottom);
  const loop = useRef(loopBounds);
  const refresh = useRef<(() => void) | null>(null);
  // A layout effect, not a passive one: the map (a child) frames the route in a passive effect
  // when the sheet's height changes, and the move it fires must read the new height.
  const loopKey = loopBounds ? loopBounds.flat().join(',') : '';
  useLayoutEffect(() => {
    covered.current = coveredBottom;
    loop.current = loopBounds;
    refresh.current?.();
    // `loopKey` stands for `loopBounds`, which is a new array on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coveredBottom, loopKey]);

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
      const box = (): MapSignals['routeBox'] => {
        const b = loop.current;
        if (!b) return null;
        const sw = map.project(b[0]);
        const ne = map.project(b[1]);
        return [Math.round(sw.x), Math.round(ne.y), Math.round(ne.x), Math.round(sw.y)];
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
          routeBox: box(),
        }));
      };
      // The sheet or the loop changed without the map moving: re-read what is on screen.
      refresh.current = () => {
        if (map.isMoving()) return; // its moveend reads them
        const view = bounds();
        const routeBox = box();
        setSignals((s) =>
          JSON.stringify([s.view, s.routeBox]) === JSON.stringify([view, routeBox])
            ? s
            : { ...s, view, routeBox },
        );
      };
      map.on('movestart', onStart);
      map.on('moveend', onEnd);
      map.on('dataloading', onBusy);
      map.on('idle', onIdle);
      setSignals((s) => ({
        ...s,
        view: bounds(),
        routeBox: box(),
        idle: map.loaded() && !map.isMoving(),
      }));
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
      refresh.current = null;
      detach?.();
    };
  }, [handle]);

  return signals;
}
