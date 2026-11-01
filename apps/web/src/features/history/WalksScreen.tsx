// The Walks tab (SPEC J4): favourites pinned at the top, then finished walks
// grouped by month in a windowed list.
import type { Walk } from '@offlead/core';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Screen, useDocumentTitle } from '../../app/Screen';
import { canShowWalks } from '../../lib/entitlement/limits';
import { useEntitlement } from '../../lib/entitlement/useEntitlement';
import { LockChip } from '../unlock/LockChip';
import { strings } from '../../strings';
import { Button } from '../../ui/Button';
import { cx, focusRing } from '../../ui/cx';
import { EmptyState } from '../../ui/EmptyState';
import { Handover } from '../../ui/Handover';
import { Presence } from '../../ui/motion/Presence';
import { usePresentItems } from '../../ui/motion/usePresentItems';
import { RiseItem, useFirstBatch } from '../../ui/riseIn';
import { WALKING_PATH, type WalkingRouteState } from '../walking/paths';
import { forgetDeletedWalk, recentDeletedWalk } from './deletedWalk';
import { distanceText, durationText, whenText } from './format';
import { groupByMonth, type ListItem, type WalkRowData } from './groupByMonth';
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
  const history = useWalkHistory();
  const { unlocked } = useEntitlement();

  return (
    <Screen>
      <h1 className="font-display text-display-l font-black">{strings.walks.title}</h1>
      {/* Loading hands over to the content with a crossfade and a light blur (M9). */}
      <Handover
        loading={history.status === 'loading'}
        fallback={
          <p role="status" className="mt-space-4 text-body text-text-muted">
            {t.loading}
          </p>
        }
      >
        {history.status === 'failed' && (
          <p role="alert" className="mt-space-4 text-body text-text-muted">
            {t.loadFailed}
          </p>
        )}
        {history.status === 'ready' && <WalksReady history={history} unlocked={unlocked} />}
      </Handover>
    </Screen>
  );
}

type Ready = Extract<ReturnType<typeof useWalkHistory>, { status: 'ready' }>;

/** The loaded Walks tab: the empty state, or favourites and the list, rising in as one batch. */
function WalksReady({ history, unlocked }: { history: Ready; unlocked: boolean }) {
  const navigate = useNavigate();
  const batch = useFirstBatch();
  const visibleCount = canShowWalks(history.walks.length, unlocked);
  if (history.walks.length === 0 && history.favourites.length === 0) {
    return (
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
    );
  }
  return (
    <>
      <Favourites entries={history.favourites} units={history.units} firstBatch={batch.current} />
      <WalkList
        history={history}
        firstBatch={batch.current}
        offset={history.favourites.length}
        visibleCount={visibleCount}
      />
      {!unlocked && history.walks.length > visibleCount && <LockRow />}
    </>
  );
}

function Favourites({
  entries,
  units,
  firstBatch,
}: {
  entries: FavouriteEntry[];
  units: Ready['units'];
  firstBatch: boolean;
}) {
  const navigate = useNavigate();
  if (entries.length === 0) return null;
  return (
    <section aria-labelledby="favourites-heading" className="mt-space-4">
      <h2 id="favourites-heading" className="font-display text-subtitle font-extrabold">
        {t.favouritesHeading}
      </h2>
      <ul className="m-0 mt-space-2 flex list-none flex-col gap-space-2 p-0">
        {entries.map(({ favourite, loop, latestWalkId }, i) => {
          const name = loop?.autoName || t.unnamedLoop;
          const detail = loop ? distanceText(loop.distanceM, units) : '';
          const body = (
            <>
              <span className="block font-semibold">{name}</span>
              {detail && <span className="block text-small text-text-muted">{detail}</span>}
            </>
          );
          return (
            <RiseItem
              key={favourite.loopId}
              index={i}
              firstBatch={firstBatch}
              data-testid="favourite"
            >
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
            </RiseItem>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * The month-grouped walks. Rows fade and rise in, staggered, on the first batch only (rows that
 * scroll into the window later arrive at rest). A walk deleted a moment ago (from its detail
 * screen) is drawn once more, at its place, and collapses away: the data is already gone.
 */
function WalkList({
  history,
  firstBatch,
  offset,
  visibleCount,
}: {
  history: Ready;
  firstBatch: boolean;
  offset: number;
  visibleCount: number;
}) {
  const [ghost] = useState(recentDeletedWalk);
  const [ghosted, setGhosted] = useState(ghost !== null);
  useEffect(() => {
    // Shown once: a frame after the first paint the walk leaves the list and its row plays its
    // exit. (If frames are paused, the row just stays until they run: nothing is lost.)
    forgetDeletedWalk();
    const frame = requestAnimationFrame(() => setGhosted(false));
    return () => cancelAnimationFrame(frame);
  }, []);
  const walks = useMemo(
    () => (ghosted && ghost ? withWalk(history.walks, ghost) : history.walks),
    [ghosted, ghost, history.walks],
  );
  const visibleWalks = useMemo(() => walks.slice(0, visibleCount), [walks, visibleCount]);
  const rows = usePresentItems(visibleWalks, (w) => w.id);
  const byId = new Map(rows.map((r) => [r.key, r]));
  const items = groupByMonth(rows.map((r) => r.item));
  const { start, end, before, after, listRef, measureRef } = useWindow(items, ESTIMATES);

  // A month's header shows while any of its rows does, and counts only the walks that are
  // staying: a month of only the walk being deleted takes its header with it.
  const months = new Map<string, { shown: number; staying: number }>();
  let month = '';
  for (const item of items) {
    if (item.kind === 'header') {
      month = item.key;
      months.set(month, { shown: 0, staying: 0 });
    } else if (byId.get(item.key)?.show) {
      const entry = months.get(month)!;
      entry.shown += 1;
      if (item.walk.id !== ghost?.id) entry.staying += 1;
    }
  }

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
        {slice.map((item, i) => {
          const row = item.kind === 'walk' ? byId.get(item.key) : undefined;
          const info = item.kind === 'header' ? months.get(item.key) : undefined;
          const show = item.kind === 'header' ? (info?.shown ?? 0) > 0 : (row?.show ?? true);
          const isGhost = item.kind === 'walk' && item.walk.id === ghost?.id;
          // The row that stands for its kind's height: one that is staying, never one leaving.
          const measure = show && !isGhost && !firstOfKind.has(item.kind);
          firstOfKind.add(item.kind);
          return (
            <Presence
              key={item.key}
              as="li"
              show={show}
              index={offset + start + i}
              // The first batch rises in; a deleted walk's row starts at rest, to leave from.
              appear={firstBatch && (item.kind === 'header' ? (info?.staying ?? 0) > 0 : !isGhost)}
              onExited={row?.onExited}
            >
              <div
                ref={measure ? (el: HTMLElement | null) => measureRef(item.kind)(el) : undefined}
                className={item.kind === 'header' ? 'pt-space-3 pb-space-1' : 'pb-space-2'}
              >
                <Item item={item} history={history} staying={info?.staying} ghost={isGhost} />
              </div>
            </Presence>
          );
        })}
      </ul>
    </section>
  );
}

/** The walks with `walk` put back where its start time puts it (the list is newest first). */
function withWalk(walks: readonly Walk[], walk: WalkRowData): WalkRowData[] {
  if (walks.some((w) => w.id === walk.id)) return [...walks];
  const at = walks.findIndex((w) => w.startedAt < walk.startedAt);
  const next: WalkRowData[] = [...walks];
  next.splice(at < 0 ? next.length : at, 0, walk);
  return next;
}

function Item({
  item,
  history,
  staying,
  ghost,
}: {
  item: ListItem;
  history: Ready;
  /** A header's walks that are staying (the one being deleted is not counted). */
  staying?: number;
  /** The walk being deleted: its row is for looking at only. */
  ghost: boolean;
}) {
  if (item.kind === 'header') {
    return (
      <h2 className="m-0 flex items-baseline justify-between font-display text-subtitle font-extrabold">
        {item.label}
        <span className="ml-space-2 shrink-0 whitespace-nowrap text-small font-semibold text-text-muted">
          {t.walkCount(staying ?? item.count)}
        </span>
      </h2>
    );
  }
  const { walk } = item;
  const name = (walk.loopId && history.loops.get(walk.loopId)?.autoName) || t.freeWalk;
  const when = whenText(walk.startedAt);
  const distance = distanceText(walk.distanceM, history.units);
  const duration = durationText(walk.durationSec);
  const body = (
    <>
      <span className="block font-semibold">{name}</span>
      <span className="block text-small text-text-muted">{when}</span>
      <span className="block text-body">
        {distance} · {duration}
      </span>
    </>
  );
  if (ghost)
    return (
      <div aria-hidden className={rowClass}>
        {body}
      </div>
    );
  return (
    <Link to={walkDetailPath(walk.id)} data-testid="walk-row" className={rowClass}>
      {body}
    </Link>
  );
}

/** A quiet row under the walk list when locked: text + LockChip. */
function LockRow() {
  return (
    <div className="mt-space-4 flex items-center justify-center gap-space-2">
      <span className="font-body text-body text-text-muted">{t.unlock.lockedRow}</span>
      <LockChip feature="history" />
    </div>
  );
}
