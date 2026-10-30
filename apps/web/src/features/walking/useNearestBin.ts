// "Bin" on the walking screen: the nearest dog bin (else any bin) from the pins on the phone.
//
// The tiles round the walker are read in the background as the walk goes (and kept in memory), so
// pressing "Bin" with no signal still answers. The distance and the line follow the walker; the
// search is not repeated until "Bin" is pressed again. Nothing leaves the phone.
import {
  lngLatToTile,
  nearestBin,
  tileKey,
  type NearestBin,
  type Pin,
  type Position,
} from '@offlead/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { configuredDogData } from '../../lib/dogData/config';
import { loadBinsNear, type BinsNear } from '../../lib/dogData/bins';

export type BinView =
  | { status: 'idle' }
  | { status: 'searching' }
  | { status: 'noLocation' }
  | { status: 'noData' }
  | { status: 'unreadable' }
  | { status: 'none'; at: Position }
  | { status: 'found'; bin: NearestBin; line: [Position, Position] };

export interface UseNearestBin {
  view: BinView;
  shown: boolean;
  /** Shows the nearest bin (searching first), or hides it again. */
  toggle: () => void;
}

export function useNearestBin(
  position: Position | null,
  locationLost: boolean,
  /** Runs once each time a search finds a bin, with the line to it. */
  onShow?: (line: [Position, Position]) => void,
): UseNearestBin {
  const urls = useMemo(() => configuredDogData(), []);
  const [shown, setShown] = useState(false);
  const [searching, setSearching] = useState(false);
  const [loaded, setLoaded] = useState<BinsNear | null>(null);
  const latest = useRef({ position, onShow });
  useEffect(() => {
    latest.current = { position, onShow };
  });

  const here = locationLost ? null : position;
  const centre = here ? tileKey(lngLatToTile(here[0], here[1], 14)) : null;

  // Read the area in the background when the walker enters a new tile, so the answer is on the
  // phone before it is asked for.
  useEffect(() => {
    const at = latest.current.position;
    if (!urls || !centre || !at) return;
    let live = true;
    void loadBinsNear(at, urls).then((result) => {
      if (live) setLoaded(result);
    });
    return () => {
      live = false;
    };
  }, [urls, centre]);

  const toggle = useCallback(() => {
    if (shown) {
      setShown(false);
      return;
    }
    setShown(true);
    const at = latest.current.position;
    if (!urls || !at) return;
    setSearching(true);
    void loadBinsNear(at, urls).then((result) => {
      setLoaded(result);
      setSearching(false);
      const found = nearestBin(at, result.bins);
      if (found) latest.current.onShow?.([at, [found.pin.lng, found.pin.lat]]);
    });
  }, [shown, urls]);

  const bins = useMemo<Pin[]>(() => loaded?.bins ?? [], [loaded]);
  const found = useMemo(() => (here ? nearestBin(here, bins) : null), [here, bins]);

  let view: BinView = { status: 'idle' };
  if (shown) {
    if (!here) view = { status: 'noLocation' };
    else if (!urls) view = { status: 'noData' };
    else if (found)
      view = { status: 'found', bin: found, line: [here, [found.pin.lng, found.pin.lat]] };
    else if (searching || !loaded) view = { status: 'searching' };
    else if (loaded.complete) view = { status: 'none', at: here };
    else view = { status: 'unreadable' };
  }
  return { view, shown, toggle };
}
