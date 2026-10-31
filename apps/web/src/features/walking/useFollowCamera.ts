import { useEffect, useRef, useState, type RefObject } from 'react';
import type { Position } from '@offlead/core';
import type { WalkMapHandle } from '../../lib/map';
import { mapMs } from '../../lib/map/motion';

/** Street level: close enough to see which path you're on. */
export const FOLLOW_ZOOM = 16.5;
const FOLLOW_MOVE_MS = 900;

export interface FollowCamera {
  /** The map is following the walker. A drag turns it off; `recentre` turns it on. */
  following: boolean;
  recentre: () => void;
  /** Stops following, as a drag does, so the map can show somewhere else (the nearest bin). */
  release: () => void;
}

/**
 * The map follows the walker (DESIGN.md §3, §5): the first fix jumps to street
 * level; later fixes ease along over about a second (a jump under reduced
 * motion). The walker can pan away: that stops following and the screen shows
 * a "Centre on me" control. Zooming keeps the walker's own zoom level.
 *
 * `WalkMap` creates its map inside a lazy chunk, after this screen mounts, so
 * this waits a frame at a time until the handle has one.
 */
export function useFollowCamera(
  handle: RefObject<WalkMapHandle | null>,
  position: Position | null,
  reducedMotion: boolean,
): FollowCamera {
  const [following, setFollowing] = useState(true);
  const [attached, setAttached] = useState(false);
  const placed = useRef(false);
  const latest = useRef({ position, reducedMotion });
  useEffect(() => {
    latest.current = { position, reducedMotion };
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
      // Only a gesture by the walker (it carries the DOM event) stops following.
      const onDrag = (event: { originalEvent?: unknown }) => {
        if (event.originalEvent) setFollowing(false);
      };
      map.on('dragstart', onDrag);
      setAttached(true);
      detach = () => map.off('dragstart', onDrag);
    };
    attach();
    return () => {
      cancelAnimationFrame(frame);
      detach?.();
    };
  }, [handle]);

  useEffect(() => {
    const map = handle.current?.map;
    if (!attached || !map || !following || !position) return;
    if (!placed.current) {
      placed.current = true;
      map.jumpTo({ center: position, zoom: FOLLOW_ZOOM });
    } else if (latest.current.reducedMotion) {
      map.jumpTo({ center: position });
    } else {
      map.easeTo({ center: position, duration: mapMs(FOLLOW_MOVE_MS), essential: true });
    }
  }, [attached, following, position, handle]);

  return {
    following,
    release: () => setFollowing(false),
    recentre: () => {
      const { position: here, reducedMotion } = latest.current;
      setFollowing(true);
      const map = handle.current?.map;
      if (map && here) {
        if (reducedMotion) map.jumpTo({ center: here, zoom: FOLLOW_ZOOM });
        else
          map.easeTo({
            center: here,
            zoom: FOLLOW_ZOOM,
            duration: mapMs(FOLLOW_MOVE_MS),
            essential: true,
          });
      }
    },
  };
}
