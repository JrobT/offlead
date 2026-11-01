// The screen a loop link opens (plan §3): the loop on the map, ready to start. The link's
// payload was cut from the address fragment on this phone (sharedLoopBoot.ts) and reaches here
// in router state, where it is decoded, so nothing was asked of the Worker. A link that did not open says so calmly and offers the
// usual way in.
import { CaretLeft } from '@phosphor-icons/react/dist/csr/CaretLeft';
import { formatDistance, type Line } from '@offlead/core';
import { useMemo } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { useDocumentTitle, Screen } from '../../app/Screen';
import { configuredDogData } from '../../lib/dogData/config';
import { WalkMap } from '../../lib/map';
import { useSettings } from '../../lib/settings';
import { strings } from '../../strings';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { useScrollable } from '../../ui/useScrollable';
import { cx, focusRing } from '../../ui/cx';
import { MapCredits } from '../loops/MapCredits';
import { EmptyState } from '../../ui/EmptyState';
import { loopMinutes, LoopThumbnail } from '../loops/LoopCard';
import { loopStrings } from '../loops/loopStrings';
import { decodeLoopLine } from '../loops/polyline';
import { WALKING_PATH } from '../walking/paths';
import {
  decodeLoopPayload,
  loopFromShared,
  type LoopLinkProblem,
  type SharedLoop,
} from './loopLink';
import { loopLinkStrings } from './loopLinkStrings';

/** What opening a link gave: the loop, or why it did not open. */
export type SharedLoopArrival =
  { loop: SharedLoop; problem?: undefined } | { loop?: undefined; problem: LoopLinkProblem };

/** Router state that holds a link's payload, decoded; null for a visit with no link. */
export function readArrival(state: unknown): SharedLoopArrival | null {
  if (typeof state !== 'object' || state === null) return null;
  const payload = (state as Record<string, unknown>).loopPayload;
  if (typeof payload !== 'string') return null;
  const decoded = decodeLoopPayload(payload);
  return decoded.ok ? { loop: decoded.loop } : { problem: decoded.problem };
}

export function SharedLoopScreen() {
  const state: unknown = useLocation().state;
  const arrival = useMemo(() => readArrival(state), [state]);
  // Nothing was sent, or the state is gone: Walk is the way in.
  if (!arrival) return <Navigate to="/" replace />;
  return arrival.loop ? <Opened shared={arrival.loop} /> : <NotOpened problem={arrival.problem} />;
}

function NotOpened({ problem }: { problem: keyof typeof loopLinkStrings.problem.reasons }) {
  const t = loopLinkStrings.problem;
  const navigate = useNavigate();
  useDocumentTitle(t.title);
  return (
    <Screen as="main" insetTop>
      <div data-testid="shared-loop-problem" data-problem={problem}>
        <EmptyState
          as="h1"
          className="mt-space-5"
          pose="oops"
          title={t.title}
          body={t.reasons[problem]}
          action={<Button onPress={() => void navigate('/', { replace: true })}>{t.action}</Button>}
        />
      </div>
    </Screen>
  );
}

function Opened({ shared }: { shared: SharedLoop }) {
  const t = loopLinkStrings.open;
  const navigate = useNavigate();
  const { settings } = useSettings();
  const units = settings?.units ?? 'km';
  useDocumentTitle(t.title);
  const loop = useMemo(
    () => loopFromShared({ ...shared, name: shared.name || t.unnamed }, settings?.metresPerMinute),
    [shared, settings?.metresPerMinute, t.unnamed],
  );
  const line: Line = decodeLoopLine(loop.geometry);
  const pinsUrl = configuredDogData()?.pins ?? null;
  const percent = shared.greenPercent;
  const [bodyRef, scrolls] = useScrollable<HTMLDivElement>();

  async function start() {
    try {
      // Saved like every loop the loops screen shows, so the walk's history and GPX can name it.
      const { db } = await import('../../lib/db/schema');
      await db.loops.put(loop);
    } catch {
      // The walk still starts: the loop travels in the router state.
    }
    void navigate(WALKING_PATH, { state: { loopId: loop.id, loop } });
  }

  return (
    <main
      data-testid="shared-loop"
      data-loop-id={loop.id}
      className="relative flex h-dvh flex-col overflow-hidden bg-bg text-text md:flex-row"
    >
      <div className="relative min-h-0 flex-1 max-md:[&_[data-testid=map-credits]]:hidden">
        {/* Credits as the "i" on a phone, like the loops screen (X3, finding 20). */}
        <div className="absolute right-[max(var(--ol-space-2),var(--ol-inset-right))] top-[calc(var(--ol-inset-top)+var(--ol-space-3))] z-20 md:hidden">
          <MapCredits placement="below" />
        </div>
        <button
          type="button"
          onClick={() => void navigate('/', { replace: true })}
          aria-label={strings.nav.back}
          className={cx(
            'absolute left-[max(var(--ol-space-3),var(--ol-inset-left))] top-[calc(var(--ol-inset-top)+var(--ol-space-3))] z-20',
            'flex size-touch cursor-pointer items-center justify-center rounded-pill bg-bg text-text',
            'hover:bg-surface ol-press',
            focusRing,
          )}
        >
          <CaretLeft size={24} weight="regular" aria-hidden />
        </button>
        <WalkMap
          className="size-full"
          aria-label={t.mapLabel}
          description={
            percent === null
              ? t.mapDescription(formatDistance(loop.distanceM, units))
              : loopStrings.mapDescription(formatDistance(loop.distanceM, units), percent)
          }
          zoomControls
          route={line.length >= 2 ? line : null}
          pinsUrl={pinsUrl}
          initialView={{ center: [loop.start.lng, loop.start.lat], zoom: 14 }}
          padding={{ top: 80, right: 32, bottom: 32, left: 32 }}
        />
      </div>

      <section
        aria-label={t.sheetLabel}
        className={cx(
          'z-10 flex max-h-[60dvh] flex-col rounded-t-lg bg-surface',
          'md:max-h-none md:w-[24rem] md:shrink-0 md:rounded-none md:pt-[calc(var(--ol-inset-top)+var(--ol-space-5))]',
        )}
      >
        {/* What there is to read scrolls (large text); the buttons stay where they can be reached. */}
        <div
          ref={bodyRef}
          tabIndex={scrolls ? 0 : undefined}
          role={scrolls ? 'region' : undefined}
          aria-label={scrolls ? t.bodyLabel : undefined}
          className={cx(
            'relative flex min-h-0 flex-1 flex-col gap-space-3 overflow-y-auto pt-space-3',
            'px-[max(var(--ol-space-3),var(--ol-inset-left))]',
          )}
        >
          <div className="flex items-center gap-space-3">
            <LoopThumbnail line={line} />
            <div className="min-w-0">
              <h1 className="m-0 font-display text-subtitle font-extrabold">{t.title}</h1>
              <p data-testid="shared-loop-name" className="m-0 text-body text-text-muted">
                {loop.autoName}
              </p>
            </div>
          </div>
          <dl className="m-0 flex flex-wrap gap-x-space-4 gap-y-space-2">
            <div className="flex flex-col-reverse">
              <dt className="text-small text-text-muted">{t.distanceLabel}</dt>
              <dd className="m-0 font-display text-title font-black tabular-nums">
                {formatDistance(loop.distanceM, units, { nbsp: true })}
              </dd>
            </div>
            <div className="flex flex-col-reverse">
              <dt className="text-small text-text-muted">{t.timeLabel}</dt>
              <dd className="m-0 font-display text-title font-black tabular-nums">
                {loopStrings.minutes(loopMinutes(loop))}
              </dd>
            </div>
          </dl>
          {percent !== null && (
            <div className="flex flex-wrap gap-space-2">
              <Badge variant="green">{t.green(percent)}</Badge>
            </div>
          )}
          <p className="m-0 text-small text-text-muted">{t.startsHint}</p>
          <p data-testid="shared-loop-private" className="m-0 text-small text-text-muted">
            {t.private}
          </p>
        </div>
        <div
          className={cx(
            'flex flex-wrap gap-space-2 pt-space-2',
            'px-[max(var(--ol-space-3),var(--ol-inset-left))]',
            'pb-[max(var(--ol-space-3),var(--ol-inset-bottom))]',
          )}
        >
          <Button
            onPress={() => void start()}
            className="min-w-fit flex-1"
            data-testid="shared-start"
          >
            {t.start}
          </Button>
          <Button
            variant="secondary"
            onPress={() => void navigate('/', { replace: true })}
            className="shrink-0"
          >
            {t.notNow}
          </Button>
        </div>
      </section>
    </main>
  );
}

export default SharedLoopScreen;
