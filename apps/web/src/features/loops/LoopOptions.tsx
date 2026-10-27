import { CaretLeft } from '@phosphor-icons/react/dist/csr/CaretLeft';
import { Shuffle } from '@phosphor-icons/react/dist/csr/Shuffle';
import type { Goal, Loop } from '@offlead/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { useDocumentTitle } from '../../app/Screen';
import { useGoBack } from '../../app/back';
import { lineBounds, WalkMap, type WalkMapHandle } from '../../lib/map';
import { useSettings } from '../../lib/settings';
import { strings } from '../../strings';
import { Button } from '../../ui/Button';
import { cx, focusRing } from '../../ui/cx';
import { Sheet, type SheetSnap } from '../../ui/Sheet';
import { TeemoSlot } from '../../ui/TeemoSlot';
import { useMediaQuery, WIDE_QUERY } from '../../ui/useMediaQuery';
import { WALKING_PATH } from '../walking/paths';
import { type LoopQuery, type LoopsState, type UseLoopsResult } from './contract';
import { LoopCarousel } from './LoopCarousel';
import { MapCredits } from './MapCredits';
import { loopStrings } from './loopStrings';
import { decodeLoopLine } from './polyline';
import { contains, useMapSignals } from './useMapSignals';
import { useLoops } from './useLoopsSource';
import { loopsStateCopy } from './useLoops';

const EMPTY: Loop[] = [];

function isGoal(value: unknown): value is Goal {
  if (typeof value !== 'object' || value === null) return false;
  const g = value as Record<string, unknown>;
  if (g.kind === 'time') return typeof g.minutes === 'number' && g.minutes > 0;
  if (g.kind === 'steps') return typeof g.steps === 'number' && g.steps > 0;
  return false;
}

/** Router state that is really a `LoopQuery`, or null (a deep link has none). */
export function readLoopQuery(state: unknown): LoopQuery | null {
  if (typeof state !== 'object' || state === null) return null;
  const q = state as Record<string, unknown>;
  const start = q.start as Record<string, unknown> | null | undefined;
  const ok =
    isGoal(q.goal) &&
    (q.startSource === 'gps' || q.startSource === 'postcode') &&
    typeof start === 'object' &&
    start !== null &&
    Number.isFinite(start.lat) &&
    Number.isFinite(start.lng);
  return ok ? (state as LoopQuery) : null;
}

/**
 * Route options (SPEC §9, J1): the map with up to three loops on a bottom
 * sheet. Reads the `LoopQuery` the goal screen sent; with none (a deep link)
 * it goes back to Walk.
 */
export function LoopOptions() {
  const query = readLoopQuery(useLocation().state);
  const result = useLoops(query);
  if (!query) return <Navigate to="/" replace />;
  // Keyed by the query, so a new goal starts with nothing left over from the last.
  return <LoopOptionsView key={JSON.stringify(query)} query={query} result={result} />;
}

type WithLoops = Extract<LoopsState, { loops: Loop[] }>;

const keyOf = (loops: readonly Loop[]) => loops.map((l) => l.id).join('|');

/**
 * "Try again", counting down when the Worker said how long to wait (a 429 carries
 * Retry-After), so quick repeats don't just bounce off the limit. It remounts for each
 * failure, so each one starts its own count.
 */
function RetryButton({
  seconds,
  onPress,
  variant = 'primary',
  className,
  icon,
}: {
  seconds?: number;
  onPress: () => void;
  variant?: 'primary' | 'secondary';
  className?: string;
  icon?: ReactNode;
}) {
  const [left, setLeft] = useState(seconds ?? 0);
  useEffect(() => {
    if (!seconds) return;
    const id = window.setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    return () => window.clearInterval(id);
  }, [seconds]);
  return (
    <Button
      variant={variant}
      onPress={onPress}
      isDisabled={left > 0}
      data-testid="loop-retry"
      className={className}
    >
      {icon}
      {left > 0 ? loopStrings.retryIn(left) : loopStrings.retry}
    </Button>
  );
}

export interface LoopOptionsViewProps {
  query: LoopQuery;
  result: UseLoopsResult;
}

/** The screen without the hook, so tests can hand it any state. */
export function LoopOptionsView({ query, result }: LoopOptionsViewProps) {
  useDocumentTitle(loopStrings.title);
  const { state, shuffle, shuffling, retry } = result;
  const navigate = useNavigate();
  const goBack = useGoBack();
  const docked = useMediaQuery(WIDE_QUERY);
  const { settings } = useSettings();
  const mapRef = useRef<WalkMapHandle>(null);
  const [snap, setSnap] = useState<SheetSnap>('half');
  const [sheetHeight, setSheetHeight] = useState(0);
  const signals = useMapSignals(mapRef, docked ? 0 : sheetHeight);

  // The last loops we had. A shuffle that fails (the Worker allows 6 /loops a minute and a
  // shuffle can use 2) replaces the state with busy, offline or error; the loops are still
  // good, so they stay on the cards and the message goes in the header.
  const fresh = state.status === 'ready' || state.status === 'partial' ? state : null;
  const [kept, setKept] = useState<WithLoops | null>(null);
  if (fresh && (!kept || keyOf(kept.loops) !== keyOf(fresh.loops))) setKept(fresh);
  const failed = state.status === 'busy' || state.status === 'offline' || state.status === 'error';
  const holding = !fresh && kept !== null && (failed || state.status === 'loading');
  const shown: WithLoops | null = fresh ?? (holding ? kept : null);
  const busyShuffle = shuffling || (holding && state.status === 'loading');

  const loops = shown?.loops ?? EMPTY;
  const loopsKey = keyOf(loops);
  // Which card is showing, reset to the first whenever the set of loops changes.
  const [pick, setPick] = useState({ key: loopsKey, index: 0 });
  const index = Math.min(pick.key === loopsKey ? pick.index : 0, Math.max(loops.length - 1, 0));
  const selected = loops[index] ?? null;
  const routeLine = selected ? decodeLoopLine(selected.geometry) : null;
  const line = routeLine && routeLine.length >= 2 ? routeLine : null;
  const framed = contains(signals.view, line ? lineBounds(line) : null) ? selected?.id : '';

  const units = settings?.units ?? 'km';
  const text = loopsStateCopy(holding && state.status === 'loading' ? kept : state);
  const retryAfter = state.status === 'busy' ? state.retryAfterSec : undefined;

  function start() {
    if (!selected) return;
    void navigate(WALKING_PATH, { state: { loopId: selected.id, loop: selected } });
  }

  const padding = docked
    ? { top: 48, right: 48, bottom: 48, left: 48 }
    : { top: 72, right: 32, bottom: sheetHeight + 48, left: 32 };

  const shuffleIcon = <Shuffle size={20} weight="regular" aria-hidden />;
  let actions: ReactNode;
  if (shown) {
    actions = (
      <>
        {holding && failed ? (
          <RetryButton
            variant="secondary"
            onPress={retry}
            seconds={retryAfter}
            icon={shuffleIcon}
            className="shrink-0"
          />
        ) : (
          <Button
            variant="secondary"
            onPress={shuffle}
            isLoading={busyShuffle}
            className="shrink-0"
          >
            {shuffleIcon}
            {loopStrings.shuffle}
          </Button>
        )}
        <Button onPress={start} className="min-w-0 flex-1">
          {loopStrings.start}
        </Button>
      </>
    );
  } else if (state.status === 'loading') {
    actions = null;
  } else if (state.status === 'none') {
    actions = (
      <>
        <Button variant="secondary" onPress={shuffle} isLoading={shuffling} className="shrink-0">
          {shuffleIcon}
          {loopStrings.retry}
        </Button>
        <Button onPress={goBack} className="min-w-0 flex-1">
          {loopStrings.changeTime}
        </Button>
      </>
    );
  } else {
    actions = (
      <>
        <Button variant="secondary" onPress={goBack} className="shrink-0">
          {loopStrings.changeTime}
        </Button>
        <RetryButton onPress={retry} seconds={retryAfter} className="min-w-0 flex-1" />
      </>
    );
  }

  return (
    <main
      data-testid="loop-options"
      data-loops-state={state.status}
      data-holding={holding ? 'true' : 'false'}
      data-shuffling={busyShuffle ? 'true' : 'false'}
      data-selected-loop={selected?.id ?? ''}
      data-selected-index={selected ? index : ''}
      data-framed-loop={framed ?? ''}
      data-map-moves={signals.moves}
      data-map-last-move-ms={signals.lastMoveMs}
      data-map-moving={signals.moving ? 'true' : 'false'}
      data-map-idle={signals.idle ? 'true' : 'false'}
      className="relative flex h-dvh flex-col overflow-hidden bg-bg text-text md:flex-row"
    >
      {/* Under the sheet the map's own credit line is hidden; MapCredits rides on the sheet's edge. */}
      <div className="absolute inset-0 md:static md:min-w-0 md:flex-1 max-md:[&_[data-testid=map-credits]]:hidden">
        <WalkMap
          ref={mapRef}
          className="size-full"
          aria-label={loopStrings.mapLabel}
          route={line}
          initialView={{ center: [query.start.lng, query.start.lat], zoom: 14 }}
          padding={padding}
        />
        <button
          type="button"
          onClick={goBack}
          aria-label={strings.nav.back}
          className={cx(
            'absolute left-[max(var(--ol-space-3),var(--ol-inset-left))] top-[calc(var(--ol-inset-top)+var(--ol-space-3))] z-20',
            'flex size-touch cursor-pointer items-center justify-center rounded-pill bg-bg text-text',
            'hover:bg-surface active:scale-95 motion-reduce:transition-none',
            focusRing,
          )}
        >
          <CaretLeft size={24} weight="regular" aria-hidden />
        </button>
      </div>

      <Sheet
        label={loopStrings.sheetLabel}
        handleLabel={loopStrings.handleLabel}
        snap={snap}
        onSnapChange={setSnap}
        onSettled={(info) => setSheetHeight(info.height)}
        header={
          <div className="flex flex-col gap-space-1 px-space-3 pb-space-2 md:pt-[calc(var(--ol-inset-top)+var(--ol-space-5))]">
            <h1
              aria-live="polite"
              data-testid="loop-status"
              className="m-0 font-display text-subtitle font-extrabold"
            >
              {text}
            </h1>
            {shown && !holding && selected && selected.pins.length === 0 && (
              <p className="m-0 text-small text-text-muted">{strings.loops.noDogData}</p>
            )}
          </div>
        }
        footer={
          actions && (
            <div className="flex gap-space-2 px-space-3 pt-space-2 pb-[max(var(--ol-space-3),var(--ol-inset-bottom))]">
              {actions}
            </div>
          )
        }
        expanded={selected && <LoopDetails loop={selected} />}
        aboveEdge={<MapCredits />}
      >
        {shown ? (
          <LoopCarousel
            key={loopsKey}
            loops={loops}
            units={units}
            activeIndex={index}
            onActiveChange={(i) => setPick({ key: loopsKey, index: i })}
          />
        ) : (
          <div
            data-testid="loop-teemo"
            data-pose={state.status === 'loading' ? 'sniff' : 'oops'}
            className="flex justify-center pt-space-2 pb-space-3"
          >
            <TeemoSlot size={96} />
          </div>
        )}
      </Sheet>
    </main>
  );
}

/** What only the full sheet has room for: the parks on the way, and why "estimate". */
function LoopDetails({ loop }: { loop: Loop }) {
  return (
    <section
      aria-label={loopStrings.detailsTitle}
      className="flex flex-col gap-space-2 px-space-3 pb-space-3"
    >
      {loop.parksPassed.length > 0 && (
        <p className="m-0 text-body">{loopStrings.passes(loop.parksPassed)}</p>
      )}
      <p className="m-0 text-small text-text-muted">{loopStrings.offLeadWhy}</p>
    </section>
  );
}
