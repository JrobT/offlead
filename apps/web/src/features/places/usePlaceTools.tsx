import { useState, type ReactNode } from 'react';
import type { Place } from '@offlead/core';
import { withinFavouritesLimit, withinPlacesLimit } from '../../lib/entitlement/limits';
import { useEntitlement } from '../../lib/entitlement/useEntitlement';
import { usePlaces } from '../../lib/places';
import { PlaceDialog, type PlaceOutcome, type PlaceTarget } from './PlaceDialog';

const SAID: Record<PlaceOutcome, string> = {
  saved: 'Place saved.',
  updated: 'Place changed.',
  deleted: 'Place deleted.',
};

export interface PlaceTools {
  places: readonly Place[];
  /** Spread onto `<WalkMap>`: draws the places and reports a tap on one and a press and hold. */
  mapProps: {
    places: readonly Place[];
    onPlacePress: (id: string) => void;
    onPlaceLongPress: (at: { lat: number; lng: number }) => void;
  };
  /** Opens the dialog for a new place at this spot. */
  addAt: (at: { lat: number; lng: number }) => void;
  /** Opens the dialog for a place the walker already has. */
  edit: (place: Place) => void;
  /** Render this once on the screen: the dialog, and the live region that says what was done. */
  dialog: ReactNode;
}

/**
 * Everything a map screen needs for "My places": the list, the props for its map, and the
 * dialog that adds, changes and deletes one. The screen renders `dialog` and may add a button
 * that calls `addAt`.
 */
export function usePlaceTools({
  onDone,
  targetKind = 'place',
}: {
  /** After the dialog has saved, changed or deleted a place (and asked to close). */
  onDone?: (outcome: PlaceOutcome) => void;
  /** Which limit to check: 'place' for the places screen, 'favourite' for the loops screen. */
  targetKind?: 'place' | 'favourite';
} = {}): PlaceTools {
  const { places } = usePlaces();
  const { unlocked } = useEntitlement();
  const [target, setTarget] = useState<PlaceTarget | null>(null);
  const [said, setSaid] = useState('');

  const limitCheck = targetKind === 'favourite' ? withinFavouritesLimit : withinPlacesLimit;

  const featureLocked = !limitCheck(places.length, unlocked);

  const addAt = (at: { lat: number; lng: number }) => {
    setSaid('');
    setTarget({ kind: 'new', lat: at.lat, lng: at.lng });
  };
  const edit = (place: Place) => {
    setSaid('');
    setTarget({ kind: 'edit', place });
  };

  return {
    places,
    mapProps: {
      places,
      onPlacePress: (id) => {
        const place = places.find((p) => p.id === id);
        if (place) edit(place);
      },
      onPlaceLongPress: addAt,
    },
    addAt,
    edit,
    dialog: (
      <>
        {/* `aria-live`, not `role="status"`: a screen that already has its own status region
            (the loops sheet) keeps exactly one. It stays mounted, so what it says is spoken. */}
        <div aria-live="polite" className="sr-only" data-testid="place-live">
          {said}
        </div>
        <PlaceDialog
          target={target}
          onClose={() => setTarget(null)}
          onDone={(outcome) => {
            setSaid(SAID[outcome]);
            onDone?.(outcome);
          }}
          locked={featureLocked}
        />
      </>
    ),
  };
}
