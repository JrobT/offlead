import { useEffect, useRef } from 'react';
import { compassPoint, formatDistance, type Units } from '@offlead/core';
import { Button } from '../../ui/Button';
import { binStrings, fixMapStrings } from './binStrings';
import { FixTheMapLink } from './FixTheMap';
import type { UseNearestBin } from './useNearestBin';

/** The "Bin" button; it turns into "Hide bin" while the bin is shown. */
export function BinButton({ bin }: { bin: UseNearestBin }) {
  return (
    <Button
      variant="quiet"
      data-testid="bin-button"
      className="shrink-0 self-center"
      onPress={bin.toggle}
    >
      {bin.shown ? binStrings.hide : binStrings.button}
    </Button>
  );
}

/**
 * What the search found, in words. A live region that stays mounted (a message written into one
 * is spoken); empty, it takes no room.
 */
export function BinNote({ bin, units }: { bin: UseNearestBin; units: Units }) {
  const { view } = bin;
  let text = '';
  let extra = null;
  switch (view.status) {
    case 'searching':
      text = binStrings.searching;
      break;
    case 'found': {
      const distance = formatDistance(view.bin.distanceM, units);
      const point = compassPoint(view.bin.bearing);
      text = view.bin.dogBin
        ? binStrings.dogBin(distance, point)
        : binStrings.plainBin(distance, point);
      break;
    }
    case 'none':
      text = binStrings.none;
      extra = <FixTheMapLink at={view.at}>{fixMapStrings.addBin}</FixTheMapLink>;
      break;
    case 'noData':
      text = binStrings.noData;
      break;
    case 'unreadable':
      text = binStrings.unreadable;
      break;
    case 'noLocation':
      text = binStrings.noLocation;
      break;
    case 'idle':
      break;
  }
  // At large text the numbers above scroll and the note can be out of sight: bring it in view
  // when it says something new.
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (text) ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [text]);
  return (
    <div
      ref={ref}
      role="status"
      data-testid="bin-note"
      data-bin-status={view.status}
      data-bin-distance={view.status === 'found' ? Math.round(view.bin.distanceM) : ''}
      data-bin-id={view.status === 'found' ? view.bin.pin.id : ''}
      className="m-0 shrink-0 text-body text-text"
    >
      {text}
      {extra && <> {extra}.</>}
    </div>
  );
}
