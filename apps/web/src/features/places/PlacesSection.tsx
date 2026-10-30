import { PencilSimple } from '@phosphor-icons/react/dist/csr/PencilSimple';
import { useRef } from 'react';
import { cx, focusRing } from '../../ui/cx';
import { Presence } from '../../ui/motion/Presence';
import { usePresentItems } from '../../ui/motion/usePresentItems';
import { focusAfterClose } from '../../ui/useFocusRescue';
import { placeStrings } from './placeStrings';
import { usePlaceTools } from './usePlaceTools';

const t = placeStrings.settings;

/**
 * Settings: the walker's places as a list, so they can be found, renamed and deleted without
 * the map (the pins on the map canvas can't be reached with a keyboard or a screen reader).
 *
 * Motion (DESIGN.md §5, M7): the rows fade and rise in, staggered, the first time the list
 * appears; a place that is added opens its space and rises in; one that is deleted fades while
 * its space closes. The data is changed before any of that plays, so an interrupted exit (the
 * walker leaves Settings) loses nothing.
 */
export function PlacesSection() {
  const heading = useRef<HTMLHeadingElement>(null);
  const { places, edit, dialog } = usePlaceTools({
    // The deleted place's row, and the edit button that opened the dialog, leave with it: focus
    // goes to the section's heading instead of the top of the page (A1). "Place deleted." is said.
    onDone: (outcome) => {
      if (outcome !== 'deleted') return;
      focusAfterClose(
        () => !document.querySelector('[data-testid=place-dialog]'),
        () => heading.current,
      );
    },
  });
  const rows = usePresentItems(places, (p) => p.id);
  return (
    <section className="mt-space-5" aria-labelledby="places-heading" data-testid="places-section">
      <h2 ref={heading} id="places-heading" className="font-display text-subtitle font-extrabold">
        {t.title}
      </h2>
      <p className="mt-space-2 font-body text-body text-text-muted">{t.intro}</p>
      <Presence show={places.length === 0} appear={false}>
        <p data-testid="places-empty" className="mt-space-3 font-body text-body">
          {t.empty}
        </p>
      </Presence>
      <Presence show={places.length > 0} appear={false}>
        <p
          data-testid="places-count"
          className="mt-space-3 mb-0 font-body text-small font-semibold text-text-muted"
        >
          {t.count(places.length)}
        </p>
      </Presence>
      {rows.length > 0 && (
        <ul
          aria-label={t.listLabel}
          className="m-0 mt-space-1 flex list-none flex-col p-0"
          data-testid="places-list"
        >
          {rows.map(({ item: place, key, show, isNew, onExited }, i) => (
            <Presence
              key={key}
              as="li"
              show={show}
              index={isNew ? 0 : i}
              grow={isNew}
              onExited={onExited}
              className="group/place"
            >
              <div className="flex min-h-touch items-center justify-between gap-space-2 border-b border-border-subtle group-last/place:border-b-0">
                <span className="min-w-0 flex-1 font-body text-body break-words">
                  {place.label}
                </span>
                <button
                  type="button"
                  onClick={() => edit(place)}
                  aria-label={t.edit(place.label)}
                  className={cx(
                    'flex size-touch shrink-0 cursor-pointer items-center justify-center rounded-pill text-primary',
                    'hover:bg-surface ol-press',
                    focusRing,
                  )}
                >
                  <PencilSimple size={24} weight="regular" aria-hidden />
                </button>
              </div>
            </Presence>
          ))}
        </ul>
      )}
      {dialog}
    </section>
  );
}
