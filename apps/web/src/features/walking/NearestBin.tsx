import { useEffect, useRef } from 'react';
import { compassPoint, formatDistance, type Position, type Units } from '@offlead/core';
import { Button } from '../../ui/Button';
import { Presence } from '../../ui/motion/Presence';
import { useHeld } from '../../ui/useHeld';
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
 * is spoken); empty, it takes no room. The words fade in and rise, and leave by fading while
 * their space closes (M3, `Presence`), so what is below does not jump.
 */
export function BinNote({ bin, units }: { bin: UseNearestBin; units: Units }) {
  const { view } = bin;
  let text = '';
  let fixAt: Position | null = null;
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
      fixAt = view.at;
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
  // The words stay while they fade out, after the search has gone back to idle.
  const held = useHeld(text ? { text, fixAt } : null, text);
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
      <Presence show={text !== ''}>
        {held && (
          <>
            {held.text}
            {held.fixAt && (
              <>
                {' '}
                <FixTheMapLink at={held.fixAt}>{fixMapStrings.addBin}</FixTheMapLink>.
              </>
            )}
          </>
        )}
      </Presence>
    </div>
  );
}
