import {
  favouriteSpots,
  formatDistance,
  newParksDiscovered,
  periodOf,
  periodStats,
  shiftPeriod,
  walkStreak,
  type Period,
  type Walk,
} from '@offlead/core';
import { CaretLeft } from '@phosphor-icons/react/dist/csr/CaretLeft';
import { CaretRight } from '@phosphor-icons/react/dist/csr/CaretRight';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Screen, useDocumentTitle } from '../../app/Screen';
import { isLocked } from '../../lib/entitlement/limits';
import { useEntitlement } from '../../lib/entitlement/useEntitlement';
import { LockChip } from '../unlock/LockChip';
import { openPaywall } from '../unlock/paywallStore';
import { useSettings } from '../../lib/settings';
import { strings } from '../../strings';
import { Button } from '../../ui/Button';
import { EmptyState } from '../../ui/EmptyState';
import { Handover } from '../../ui/Handover';
import { RiseItem, useFirstBatch } from '../../ui/riseIn';
import { Segmented } from '../../ui/Segmented';
import { AllWalksMap } from './AllWalksMap';
import { statsStrings as t } from './statsStrings';
import { formatDuration, parkName, periodLabel } from './statsView';
import { useFinishedWalks } from './useFinishedWalks';

const PERIODS: Period[] = ['week', 'month', 'year'];

/** J4: totals and averages by week, month and year, a map of all walks, favourite spots, new parks. */
export function StatsScreen() {
  useDocumentTitle(strings.stats.title);
  const navigate = useNavigate();
  const { unlocked } = useEntitlement();
  const state = useFinishedWalks();
  const locked = isLocked('stats', unlocked);
  return (
    <Screen>
      <div className="flex items-center gap-space-2">
        <h1 className="font-display text-display-l font-black">{strings.stats.title}</h1>
        {locked && <LockChip feature="stats" />}
      </div>
      {/* Loading hands over to the content with a crossfade and a light blur (M9). */}
      <Handover
        loading={state.status === 'loading'}
        fallback={
          <p role="status" className="mt-space-6 text-body text-text-muted">
            {t.loading}
          </p>
        }
      >
        {state.status === 'error' && (
          <p role="alert" className="mt-space-6 text-body">
            {t.loadFailed}
          </p>
        )}
        {state.status === 'ready' && state.walks.length === 0 && (
          <EmptyState
            className="mt-space-6"
            title={strings.stats.emptyTitle}
            body={strings.stats.emptyBody}
            action={
              <Button onPress={() => navigate('/', { replace: true })}>
                {strings.stats.emptyAction}
              </Button>
            }
          />
        )}
        {locked && state.status === 'ready' && state.walks.length > 0 && (
          <LockedStats walks={state.walks} />
        )}
        {state.status === 'ready' && state.walks.length > 0 && !locked && (
          <Dashboard walks={state.walks} />
        )}
      </Handover>
    </Screen>
  );
}

export function Dashboard({ walks, now }: { walks: Walk[]; now?: number }) {
  const { settings } = useSettings();
  const units = settings?.units ?? 'km';
  const [period, setPeriod] = useState<Period>('week');
  const [offset, setOffset] = useState(0);
  const [clock] = useState(() => now ?? Date.now());
  // Tiles and rows rise in, staggered across the page, on the first batch only (M7).
  const batch = useFirstBatch();

  const range = useMemo(
    () => shiftPeriod(periodOf(clock, period), offset),
    [clock, period, offset],
  );
  const stats = useMemo(() => periodStats(walks, range), [walks, range]);
  const streak = useMemo(() => walkStreak(walks, clock), [walks, clock]);
  const favourites = useMemo(() => favouriteSpots(walks), [walks]);
  const newParks = useMemo(() => newParksDiscovered(walks).reverse(), [walks]);
  const label = periodLabel(range);
  const dist = (m: number) => formatDistance(m, units, { nbsp: true });
  const steps = (n: number) => Math.round(n).toLocaleString('en-GB');

  const tiles = [
    { id: 'walks', label: t.tiles.walks, value: String(stats.walks) },
    { id: 'steps', label: t.tiles.steps, value: steps(stats.steps) },
    { id: 'distance', label: t.tiles.distance, value: dist(stats.distanceM) },
    { id: 'time', label: t.tiles.time, value: formatDuration(stats.durationSec) },
  ];
  const averages = [
    { id: 'steps', label: t.averages.steps, value: steps(stats.average.steps) },
    { id: 'distance', label: t.averages.distance, value: dist(stats.average.distanceM) },
    { id: 'time', label: t.averages.time, value: formatDuration(stats.average.durationSec) },
  ];

  return (
    <div className="mt-space-4 flex flex-col gap-space-5">
      {streak.current > 0 && (
        <p
          data-testid="streak"
          className="m-0 self-start rounded-pill bg-primary-soft px-space-3 py-space-1 text-small font-semibold text-primary"
        >
          {t.streak(streak.current)}
        </p>
      )}

      <section aria-label={t.periodLabel} className="flex flex-col gap-space-3">
        <Segmented
          aria-label={t.periodLabel}
          value={period}
          onChange={(v) => {
            setPeriod(v as Period);
            setOffset(0);
          }}
          options={PERIODS.map((p) => ({ value: p, label: t.periods[p] }))}
          className="w-full"
        />
        <div className="flex items-center justify-between gap-space-2">
          <Button
            variant="quiet"
            className="min-w-touch"
            aria-label={t.previous}
            onPress={() => setOffset((o) => o - 1)}
          >
            <CaretLeft size={24} weight="bold" aria-hidden />
          </Button>
          <h2 data-testid="period-label" className="text-center text-subtitle font-extrabold">
            {label}
          </h2>
          <Button
            variant="quiet"
            className="min-w-touch"
            aria-label={t.next}
            isDisabled={offset >= 0}
            onPress={() => setOffset((o) => Math.min(0, o + 1))}
          >
            <CaretRight size={24} weight="bold" aria-hidden />
          </Button>
        </div>

        <dl
          aria-label={t.totalsLabel(label)}
          className="m-0 grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-space-3"
        >
          {tiles.map((tile, i) => (
            <Tile key={tile.id} {...tile} index={i} firstBatch={batch.current} />
          ))}
        </dl>
        {stats.walks === 0 && <p className="text-body text-text-muted">{t.noWalksInPeriod}</p>}
      </section>

      <section className="flex flex-col gap-space-3">
        <h2 className="text-subtitle font-extrabold">{t.mapTitle}</h2>
        <AllWalksMap walks={walks} />
      </section>

      {/* One walk's average is the walk itself, so averages wait for a second walk (X3, finding 18). */}
      {stats.walks >= 2 && (
        <section aria-label={t.averagesLabel} className="flex flex-col gap-space-3">
          <h3 className="m-0 text-body font-semibold text-text-muted">{t.averagesLabel}</h3>
          <dl
            aria-label={t.averagesLabel}
            className="m-0 grid grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] gap-space-3"
          >
            {averages.map((a, i) => (
              <Tile
                key={a.id}
                small
                id={`avg-${a.id}`}
                label={a.label}
                value={a.value}
                index={tiles.length + i}
                firstBatch={batch.current}
              />
            ))}
          </dl>
        </section>
      )}

      <section className="flex flex-col gap-space-2" aria-labelledby="favourites-h">
        <h2 id="favourites-h" className="text-subtitle font-extrabold">
          {t.favouritesTitle}
        </h2>
        {favourites.length === 0 ? (
          <p className="text-body text-text-muted">{t.newParksNone}</p>
        ) : (
          <ol data-testid="favourites" className="m-0 flex list-none flex-col gap-space-2 p-0">
            {favourites.map((f, i) => (
              <RiseItem
                key={f.parkId}
                index={tiles.length + averages.length + i}
                firstBatch={batch.current}
                className="flex items-baseline justify-between gap-space-3 rounded-md bg-surface px-space-3 py-space-2"
              >
                <span className="text-body font-semibold">{parkName(f.parkId)}</span>
                <span className="text-body tabular-nums text-text-muted">{t.visits(f.visits)}</span>
              </RiseItem>
            ))}
          </ol>
        )}
      </section>

      <section className="flex flex-col gap-space-2" aria-labelledby="new-parks-h">
        <h2 id="new-parks-h" className="text-subtitle font-extrabold">
          {t.newParksTitle}
        </h2>
        <p data-testid="new-parks-count" className="text-body text-text-muted">
          {t.newParksCount(newParks.length)}
        </p>
        {newParks.length > 0 && (
          <ul data-testid="new-parks" className="m-0 flex list-none flex-col gap-space-2 p-0">
            {newParks.map((p, i) => (
              <RiseItem
                key={p.parkId}
                index={tiles.length + averages.length + i}
                firstBatch={batch.current}
                className="rounded-md bg-surface px-space-3 py-space-2 text-body"
              >
                {parkName(p.parkId)}
              </RiseItem>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Tile({
  id,
  label,
  value,
  index,
  firstBatch,
  small = false,
}: {
  id: string;
  label: string;
  value: string;
  index: number;
  firstBatch: boolean;
  small?: boolean;
}) {
  // The tile itself is the `dl` group (a wrapper `div` would break the list's structure), so it
  // rises in with a CSS enter rather than <Presence>.
  return (
    <RiseItem
      as="div"
      index={index}
      firstBatch={firstBatch}
      className="flex flex-col gap-space-1 rounded-lg bg-surface p-space-3"
    >
      <dt className="text-small text-text-muted">{label}</dt>
      <dd
        data-testid={`stat-${id}`}
        className={`m-0 font-display font-black tabular-nums [font-variant-numeric:tabular-nums] [overflow-wrap:anywhere] ${small ? 'text-title' : 'text-display-l'}`}
      >
        {value}
      </dd>
    </RiseItem>
  );
}

/**
 * The free Stats tab (X1, review finding 6): this week's own totals, which the phone already has,
 * and one card that says what Unlock adds. Only the display changes; `isLocked('stats')` is the
 * same, and the month, year, map and favourite spots stay behind it.
 */
export function LockedStats({ walks, now }: { walks: Walk[]; now?: number }) {
  const { settings } = useSettings();
  const units = settings?.units ?? 'km';
  const [clock] = useState(() => now ?? Date.now());
  const week = useMemo(() => periodStats(walks, periodOf(clock, 'week')), [walks, clock]);
  const tiles = [
    { id: 'walks', label: t.tiles.walks, value: String(week.walks) },
    {
      id: 'distance',
      label: t.tiles.distance,
      value: formatDistance(week.distanceM, units, { nbsp: true }),
    },
    { id: 'time', label: t.tiles.time, value: formatDuration(week.durationSec) },
  ];
  return (
    <div className="mt-space-4 flex flex-col gap-space-4">
      <section aria-labelledby="free-week-h" className="flex flex-col gap-space-3">
        <h2 id="free-week-h" className="text-subtitle font-extrabold">
          {t.thisPeriod.week}
        </h2>
        <dl
          aria-label={t.totalsLabel(t.thisPeriod.week)}
          className="m-0 grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-space-3"
        >
          {tiles.map((tile) => (
            <div
              key={tile.id}
              className={`flex flex-col gap-space-1 rounded-lg bg-surface p-space-3${tile.id === 'time' ? ' col-span-full' : ''}`}
            >
              <dt className="text-small text-text-muted">{tile.label}</dt>
              <dd
                data-testid={`free-stat-${tile.id}`}
                className="m-0 font-display text-display-l font-black tabular-nums [overflow-wrap:anywhere]"
              >
                {tile.value}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <section
        data-testid="stats-locked-card"
        aria-labelledby="free-more-h"
        className="flex flex-col gap-space-2 rounded-lg bg-surface p-space-3"
      >
        <h2 id="free-more-h" className="text-subtitle font-extrabold">
          {t.unlock.lockedTitle}
        </h2>
        <p className="m-0 text-body text-text-muted">{t.unlock.lockedBody}</p>
        <p className="m-0 text-body text-text-muted">{t.unlock.comesWith}</p>
        <Button variant="secondary" onPress={() => openPaywall('stats')}>
          {t.unlock.lockedAction}
        </Button>
      </section>
    </div>
  );
}
