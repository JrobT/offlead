import { PencilSimple } from '@phosphor-icons/react/dist/csr/PencilSimple';
import { cx, focusRing } from '../../ui/cx';
import { placeStrings } from './placeStrings';
import { usePlaceTools } from './usePlaceTools';

const t = placeStrings.settings;

/**
 * Settings: the walker's places as a list, so they can be found, renamed and deleted without
 * the map (the pins on the map canvas can't be reached with a keyboard or a screen reader).
 */
export function PlacesSection() {
  const { places, edit, dialog } = usePlaceTools();
  return (
    <section className="mt-space-5" aria-labelledby="places-heading" data-testid="places-section">
      <h2 id="places-heading" className="font-display text-subtitle font-extrabold">
        {t.title}
      </h2>
      <p className="mt-space-2 font-body text-body text-text-muted">{t.intro}</p>
      {places.length === 0 ? (
        <p data-testid="places-empty" className="mt-space-3 font-body text-body">
          {t.empty}
        </p>
      ) : (
        <>
          <p
            data-testid="places-count"
            className="mt-space-3 mb-0 font-body text-small font-semibold text-text-muted"
          >
            {t.count(places.length)}
          </p>
          <ul
            aria-label={t.listLabel}
            className="m-0 mt-space-1 flex list-none flex-col p-0"
            data-testid="places-list"
          >
            {places.map((place) => (
              <li
                key={place.id}
                className="flex min-h-touch items-center justify-between gap-space-2 border-b border-border-subtle last:border-b-0"
              >
                <span className="min-w-0 flex-1 font-body text-body break-words">
                  {place.label}
                </span>
                <button
                  type="button"
                  onClick={() => edit(place)}
                  aria-label={t.edit(place.label)}
                  className={cx(
                    'flex size-touch shrink-0 cursor-pointer items-center justify-center rounded-pill text-primary',
                    'hover:bg-surface active:scale-95 motion-reduce:transition-none',
                    focusRing,
                  )}
                >
                  <PencilSimple size={24} weight="regular" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {dialog}
    </section>
  );
}
