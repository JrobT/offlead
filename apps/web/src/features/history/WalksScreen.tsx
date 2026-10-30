// The Walks tab (SPEC J4): favourites pinned at the top, then finished walks
// grouped by month in a windowed list.
import { Link, useNavigate } from 'react-router';
import { Screen, useDocumentTitle } from '../../app/Screen';
import { strings } from '../../strings';
import { Button } from '../../ui/Button';
import { cx, focusRing } from '../../ui/cx';
import { EmptyState } from '../../ui/EmptyState';
import { WALKING_PATH, type WalkingRouteState } from '../walking/paths';
import { distanceText, durationText, whenText } from './format';
import { groupByMonth, type ListItem } from './groupByMonth';
import { historyStrings as t } from './historyStrings';
import { walkDetailPath } from './paths';
import { useWalkHistory, type FavouriteEntry } from './useWalkHistory';
import { useWindow } from './useWindow';

const ESTIMATES = { header: 48, walk: 88 };
const rowClass = cx(
  // A list row presses to 0.985 (DESIGN.md §5, M4).
  'ol-press ol-press-card block rounded-lg bg-surface px-space-3 py-space-2 text-text no-underline',
  'hov:bg-primary-soft',
  focusRing,
);

export function WalksScreen() {
  useDocumentTitle(strings.walks.title);
  const navigate = useNavigate();
  const history = useWalkHistory();

  return (
    <Screen>
      <h1 className="font-display text-display-l font-black">{strings.walks.title}</h1>
      {history.status === 'loading' && (
        <p role="status" className="mt-space-4 text-body text-text-muted">
          {t.loading}
        </p>
      )}
      {history.status === 'failed' && (
        <p role="alert" className="mt-space-4 text-body text-text-muted">
          {t.loadFailed}
        </p>
      )}
      {history.status === 'ready' &&
        (history.walks.length === 0 && history.favourites.length === 0 ? (
          <EmptyState
            as="h2"
            className="mt-space-6"
            title={strings.walks.emptyTitle}
            body={strings.walks.emptyBody}
            action={
              <Button onPress={() => navigate('/', { replace: true })}>
                {strings.walks.emptyAction}
              </Button>
            }
          />
        ) : (
          <>
            <Favourites entries={history.favourites} units={history.units} />
            <WalkList history={history} />
          </>
        ))}
    </Screen>
  );
}

type Ready = Extract<ReturnType<typeof useWalkHistory>, { status: 'ready' }>;

function Favourites({ entries, units }: { entries: FavouriteEntry[]; units: Ready['units'] }) {
  const navigate = useNavigate();
  if (entries.length === 0) return null;
  return (
    <section aria-labelledby="favourites-heading" className="mt-space-4">
      <h2 id="favourites-heading" className="font-display text-subtitle font-extrabold">
        {t.favouritesHeading}
      </h2>
      <ul className="m-0 mt-space-2 flex list-none flex-col gap-space-2 p-0">
        {entries.map(({ favourite, loop, latestWalkId }) => {
          const name = loop?.autoName || t.unnamedLoop;
          const detail = loop ? distanceText(loop.distanceM, units) : '';
          const body = (
            <>
              <span className="block font-semibold">{name}</span>
              {detail && <span className="block text-caption text-text-muted">{detail}</span>}
            </>
          );
          return (
            <li key={favourite.loopId} data-testid="favourite">
              {latestWalkId ? (
                <Link to={walkDetailPath(latestWalkId)} className={rowClass}>
                  {body}
                </Link>
              ) : (
                <div className={cx(rowClass, 'flex items-center justify-between gap-space-2')}>
                  <div>{body}</div>
                  {loop && (
                    <Button
                      variant="secondary"
                      onPress={() => {
                        const state: WalkingRouteState = { loopId: loop.id, loop };
                        void navigate(WALKING_PATH, { state });
                      }}
                    >
                      {t.walkNow}
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function WalkList({ history }: { history: Ready }) {
  const items = groupByMonth(history.walks);
  const { start, end, before, after, listRef, measureRef } = useWindow(items, ESTIMATES);
  if (items.length === 0) return null;
  const slice = items.slice(start, end);
  const firstOfKind = new Set<string>();
  return (
    <section aria-label={t.listLabel} className="mt-space-4">
      <ul
        ref={listRef}
        data-testid="walk-list"
        className="m-0 list-none p-0"
        style={{ paddingTop: before, paddingBottom: after }}
      >
        {slice.map((item) => {
          const first = !firstOfKind.has(item.kind);
          firstOfKind.add(item.kind);
          return (
            <li
              key={item.key}
              ref={first ? (el: HTMLElement | null) => measureRef(item.kind)(el) : undefined}
              className={item.kind === 'header' ? 'pt-space-3 pb-space-1' : 'pb-space-2'}
            >
              <Item item={item} history={history} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Item({ item, history }: { item: ListItem; history: Ready }) {
  if (item.kind === 'header') {
    return (
      <h2 className="m-0 flex items-baseline justify-between font-display text-subtitle font-extrabold">
        {item.label}
        <span className="text-caption font-semibold text-text-muted">
          {t.walkCount(item.count)}
        </span>
      </h2>
    );
  }
  const { walk } = item;
  const name = (walk.loopId && history.loops.get(walk.loopId)?.autoName) || t.freeWalk;
  const when = whenText(walk.startedAt);
  const distance = distanceText(walk.distanceM, history.units);
  const duration = durationText(walk.durationSec);
  return (
    <Link to={walkDetailPath(walk.id)} data-testid="walk-row" className={rowClass}>
      <span className="block font-semibold">{name}</span>
      <span className="block text-caption text-text-muted">{when}</span>
      <span className="block text-body">
        {distance} · {duration}
      </span>
    </Link>
  );
}
